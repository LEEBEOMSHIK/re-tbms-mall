"""Loopback release rehearsal fixture. These routes are never installed by app.main."""
from secrets import token_urlsafe
from typing import Literal
from uuid import UUID, uuid4

from fastapi import Depends, Header, HTTPException
from fastapi.testclient import TestClient
from pydantic import BaseModel, ConfigDict, Field

from app.admin_accounts import AccountInput, AdminAccountStore, LoginInput, PasswordUpdate
from app.checkout import payment_delivery_verifier
from app.inventory import CatalogStore
from app.main import create_app
from app.order_claims import ClaimStore
from app.order_reservations import add_event, release_expired
from app.return_settlement import RefundReceipt
from app.order_stock import approve_order, deduct_order_stock
from app.sales_orders import SalesOrderStore
from test_checkout import SHIP
from test_customer import login
from test_public_catalog import prepared, publish


class OrderResponse(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    action: Literal['approve', 'prepare', 'ship', 'deliver']
    amount: int | None = Field(default=None, ge=0)


class RefundResponse(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    amount: int = Field(ge=0)


FULFILLMENT = {
    'prepare': ('unprepared', 'preparing', '합성 출고 준비'),
    'ship': ('preparing', 'shipped', '합성 출고 확인'),
    'deliver': ('shipped', 'delivered', '합성 배송 완료'),
}


def fulfill(db, order, action, now):
    previous, current, label = FULFILLMENT[action]
    if not order['is_demo'] or order['payment_status'] != 'succeeded':
        raise HTTPException(409, 'Mock fulfillment requires an approved synthetic order.')
    if db.execute('SELECT 1 FROM sales_order_events WHERE order_id=? AND label=?', (order['id'], label)).fetchone():
        return
    if order['fulfillment_status'] != previous:
        raise HTTPException(409, 'Mock fulfillment is out of order.')
    if action == 'ship':
        deduct_order_stock(db,order,now)
        quantity = db.execute('SELECT SUM(quantity) FROM sales_order_lines WHERE order_id=?', (order['id'],)).fetchone()[0]
        db.execute('INSERT INTO sales_order_shipments VALUES(?,?,?,?,?,?)',
                   (str(uuid4()), order['id'], '합성 택배', 'QA-'+order['public_number'], current, quantity))
    if action == 'deliver':
        db.execute('UPDATE sales_order_shipments SET status=? WHERE order_id=?', (current, order['id']))
    db.execute('UPDATE sales_orders SET fulfillment_status=? WHERE id=?', (current, order['id']))
    add_event(db, order['id'], label, now)


def register_simulation(app, orders, claims, accounts):
    def require_staff(authorization: str = Header(default='')):
        scheme, _, token = authorization.partition(' ')
        account = accounts.session(token) if scheme.lower() == 'bearer' and token else None
        if not account:
            raise HTTPException(401, 'Synthetic staff session required.')
        if account['must_change_password'] or account['role'] not in ('owner', 'support'):
            raise HTTPException(403, 'Synthetic order staff role required.')

    @app.post('/_rehearsal/orders/{identifier}', dependencies=[Depends(require_staff)])
    def order_response(identifier: UUID, body: OrderResponse):
        with orders.transaction() as db:
            now = orders.clock()
            release_expired(db, now)
            key = str(identifier)
            order = db.execute('SELECT * FROM sales_orders WHERE id=?', (key,)).fetchone()
            if order is None:
                raise HTTPException(404, 'Synthetic order not found.')
            if body.action == 'approve':
                approve_order(db,key,approval_ref='rehearsal:'+key,amount=body.amount,now=now,synthetic=True)
            else:
                if body.amount is not None:
                    raise HTTPException(422, 'Fulfillment does not accept a payment amount.')
                fulfill(db, order, body.action, now)
            return orders.detail_in_transaction(db, key, None, now)

    @app.post('/_rehearsal/claims/{identifier}', dependencies=[Depends(require_staff)])
    def refund_response(identifier: UUID, body: RefundResponse):
        key = str(identifier)
        with claims.transaction() as db:
            claim = claims.read(db, key)
            line = db.execute('''SELECT l.unit_price,o.is_demo,o.payment_status
                FROM sales_order_lines l JOIN sales_orders o ON o.id=l.order_id
                WHERE l.id=? AND o.id=?''', (claim['line_id'], claim['order_id'])).fetchone()
            if not line or not line['is_demo'] or line['payment_status'] != 'succeeded' or claim['kind'] != 'return':
                raise HTTPException(409, 'Mock refund requires a paid synthetic return.')
            if body.amount != claim['quantity'] * line['unit_price']:
                raise HTTPException(409, 'Mock refund must match the returned item subtotal.')
        return claims.check_refund(key,lambda order,approval,amount,refund_key:
            RefundReceipt(order,approval,body.amount,'KRW',refund_key,'synthetic-return:'+key))


def issue_account(store, role):
    username = 'rehearsal.'+role
    initial = token_urlsafe(24)
    password = token_urlsafe(24)
    data = AccountInput(username=username, name='합성 '+role, role=role, password=initial)
    account = store.bootstrap(data) if role == 'owner' else store.create(data)
    temporary = store.login(LoginInput(username=username, password=initial))
    store.change_password(temporary['token'], account, PasswordUpdate(current_password=initial, new_password=password))
    login_body = {'username':username, 'password':password}
    return login_body, store.login(LoginInput(**login_body))['token']


def make_fixture(directory, web_origin, *, payment_provider=None, return_refund_provider=None,
                 exchange_fee_provider=None,exchange_standard_route=None,return_standard_route=None):
    if not directory.is_dir() or any(directory.iterdir()):
        raise ValueError('The rehearsal requires an empty, disposable directory.')
    env = directory / 'fixture.env'
    env.write_text('STORE_ADMIN_TOKEN=inventory-test-only\nGOOGLE_CLIENT_ID=rehearsal\n'
                   'GOOGLE_CLIENT_SECRET=rehearsal\nCUSTOMER_WEB_ORIGIN='+web_origin+'\n', encoding='utf-8')
    catalog_path = directory / 'catalog.sqlite3'
    customer_path = directory / 'customers.sqlite3'
    accounts_path = directory / 'admin-accounts.sqlite3'

    def mock_oauth(url, data=None, token=None):
        if url == 'https://oauth2.googleapis.com/token' and data is not None:
            return {'access_token':'local-rehearsal'}
        if url == 'https://openidconnect.googleapis.com/v1/userinfo' and token == 'local-rehearsal':
            return {'sub':'rehearsal-customer', 'name':'합성 주문 고객'}
        raise RuntimeError('Unexpected mock OAuth request.')

    app = create_app(env_file=env, catalog_path=catalog_path, customer_path=customer_path,
                     storefront_path=directory/'storefront.json', design_path=directory/'designs.sqlite3',
                     admin_accounts_path=accounts_path, customer_transport=mock_oauth, payment_provider=payment_provider,
                     return_refund_provider=return_refund_provider,exchange_fee_provider=exchange_fee_provider,
                     exchange_standard_route=exchange_standard_route,return_standard_route=return_standard_route)
    with TestClient(app) as client:
        product, sku, _ = prepared(client)
        assert publish(client, product).status_code == 200
        customer_token = login(client)['Authorization'].removeprefix('Bearer ')
    accounts = AdminAccountStore(accounts_path)
    owner_login, _ = issue_account(accounts, 'owner')
    admin_login, admin_token = issue_account(accounts, 'support')
    catalog_login, catalog_token = issue_account(accounts, 'catalog')
    catalog = CatalogStore(catalog_path)
    app.dependency_overrides[payment_delivery_verifier] = lambda: lambda address: address == SHIP
    register_simulation(app, SalesOrderStore(catalog), ClaimStore(catalog), accounts)
    return app, {'admin_login':admin_login, 'admin_token':admin_token, 'catalog_token':catalog_token, 'catalog_login':catalog_login,
                 'owner_login':owner_login,
                 'customer_token':customer_token, 'product_id':product, 'sku_id':sku['id'], 'shipping':SHIP}
