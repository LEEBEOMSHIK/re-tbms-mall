from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi import HTTPException

from test_customer import customer  # noqa: F401
from test_order_reservations import engine  # noqa: F401


class Provider:
    def __init__(self):
        self.results = {}
        self.cancellations = {}
        self.lose_cancel_response = False

    def lookup(self, order_id):
        return self.results[order_id]

    def cancel(self, order_id, reference, amount, key):
        self.cancellations.setdefault(key, (order_id, reference, amount))
        if self.lose_cancel_response:
            self.lose_cancel_response = False
            return False
        return True


def test_submitted_payment_stays_held_and_timely_approval_survives_delayed_lookup(engine):
    from app.order_payment_recovery import PaymentResult, mark_payment_submitted, read_recovery, reconcile

    orders, now, _, start, draft = engine
    first = start(draft(), str(uuid4()))
    order_id = first['id']
    provider = Provider()
    assert mark_payment_submitted(orders, order_id)['state'] == 'checking'
    assert read_recovery(orders, order_id, False)['can_check'] is False
    with pytest.raises(HTTPException, match='503'):
        reconcile(orders, order_id, None, 'staff')
    approved_at = now[0] + 599
    now[0] += 610
    provider.results[order_id] = PaymentResult('unknown')
    assert reconcile(orders, order_id, provider, 'staff')['state'] == 'checking'
    with pytest.raises(HTTPException, match='409'):
        start(draft(), str(uuid4()))
    assert not orders.detail(order_id)['can_cancel']
    provider.results[order_id] = PaymentResult('approved', order_id, 51000, 'KRW', 'mock:timely', approved_at)
    with ThreadPoolExecutor(2) as pool:
        outcomes = list(pool.map(lambda _: reconcile(orders, order_id, provider, 'staff'), range(2)))
    assert all(row['state'] == 'approved' for row in outcomes)
    assert not provider.cancellations
    assert orders.detail(order_id)['stock_allocation'] == {'status': 'allocated', 'quantity': 4}
    assert orders.catalog.get()['skus'][0]['on_hand'] == 4


def test_late_approval_retries_same_cancellation_without_taking_a_new_orders_stock(engine):
    from app.order_payment_recovery import PaymentResult, reconcile

    orders, now, _, start, draft = engine
    first = start(draft(), str(uuid4()))
    now[0] += 600
    winner = start(draft(), str(uuid4()))
    order_id = first['id']
    provider = Provider()
    provider.results[order_id] = PaymentResult('approved', order_id, 51000, 'KRW', 'mock:late', now[0])
    provider.lose_cancel_response = True
    assert reconcile(orders, order_id, provider, 'staff')['state'] == 'cancel_pending'
    assert reconcile(orders, order_id, provider, 'staff')['state'] == 'cancelled'
    assert reconcile(orders, order_id, provider, 'staff')['state'] == 'cancelled'
    assert list(provider.cancellations.values()) == [(order_id, 'mock:late', 51000)]
    assert 'stock_allocation' not in orders.detail(order_id)
    assert orders.detail(winner['id'])['reservation']['status'] == 'held'
    assert orders.catalog.get()['skus'][0]['on_hand'] == 4


def test_mismatched_approval_and_unknown_lookup_preserve_hold_until_definite_failure(engine):
    from app.order_payment_recovery import PaymentResult, mark_payment_submitted, reconcile

    orders, now, _, start, draft = engine
    order_id = start(draft(), str(uuid4()))['id']
    provider = Provider()
    mark_payment_submitted(orders, order_id)
    now[0] += 601
    provider.results[order_id] = PaymentResult('approved', order_id, 1, 'KRW', 'mock:wrong', now[0])
    with pytest.raises(HTTPException, match='409'):
        reconcile(orders, order_id, provider, 'staff')
    assert orders.detail(order_id)['reservation']['status'] == 'held'
    provider.results[order_id] = PaymentResult('failed', order_id)
    assert reconcile(orders, order_id, provider, 'staff')['state'] == 'failed'
    provider.results[order_id] = PaymentResult('unknown')
    assert reconcile(orders, order_id, provider, 'staff')['state'] == 'failed'
    assert start(draft(), str(uuid4()))['reservation']['status'] == 'held'


def test_payment_recovery_route_permissions_and_private_references(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from app.inventory import CatalogStore
    from app.order_payment_recovery import PaymentResult, ProviderUnavailable, mark_payment_submitted
    from app.sales_orders import SalesOrderStore
    from support_launch_rehearsal import make_fixture

    for name in ('STORE_ADMIN_TOKEN', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'CUSTOMER_WEB_ORIGIN'):
        monkeypatch.delenv(name, raising=False)
    provider = Provider()
    app, data = make_fixture(tmp_path, 'http://127.0.0.1:3100', payment_provider=provider)
    client = TestClient(app)
    staff = {'Authorization': 'Bearer ' + data['admin_token']}
    catalog = {'Authorization': 'Bearer ' + data['catalog_token']}
    customer = {'Authorization': 'Bearer ' + data['customer_token']}
    draft = client.post('/api/v1/customer/checkouts', headers=customer, json={
        'source':'direct', 'sku_id':data['sku_id'], 'quantity':2, 'request_id':str(uuid4())}).json()
    order = client.post(f"/api/v1/customer/checkouts/{draft['id']}/payment", headers=customer, json={
        'version':0, 'request_id':str(uuid4()), 'shipping':data['shipping'],
        'expected_lines':{data['sku_id']:12000}, 'expected_goods_total':24000, 'expected_shipping_total':3000}).json()
    order_id = order['id']
    endpoint = f'/api/v1/admin/sales-orders/{order_id}/payment-recovery'
    assert client.post(endpoint, headers=staff).status_code == 409
    orders = SalesOrderStore(CatalogStore(tmp_path / 'catalog.sqlite3'))
    mark_payment_submitted(orders, order_id, synthetic=True)
    with orders.transaction() as db:
        db.execute("UPDATE order_reservations SET expires_at=? WHERE order_id=?", (orders.clock(), order_id))
    assert client.get(endpoint).status_code == 401
    assert client.post(endpoint, headers=catalog).status_code == 403
    assert client.get(endpoint, headers=catalog).status_code == 403
    with monkeypatch.context() as fault:
        def unavailable(_):
            # Acquiring an order transaction here proves provider I/O holds no writer lock.
            assert orders.detail(order_id)['payment_status'] == 'unknown'
            raise ProviderUnavailable()
        fault.setattr(provider, 'lookup', unavailable)
        assert client.post(endpoint, headers=staff).json()['retry'] == 'lookup'
    provider.results[order_id] = PaymentResult('approved', order_id, 27000, 'KRW', 'synthetic:private-reference', orders.clock())
    provider.lose_cancel_response = True
    pending = client.post(endpoint, headers=staff)
    assert pending.headers['Cache-Control'] == 'no-store'
    assert (pending.json()['state'], pending.json()['retry']) == ('cancel_pending', 'cancel')
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda _: client.post(endpoint, headers=staff).json(), range(2)))
    assert all(result['state'] == 'cancelled' and not result['can_check'] for result in results)
    customer_detail = client.get(f'/api/v1/customer/sales-orders/{order_id}', headers=customer).json()
    assert customer_detail['payment_recovery'] == 'cancelled'
    assert customer_detail['fulfillment_status'] == 'unprepared'
    assert len([event for event in customer_detail['events'] if event['label']=='늦은 결제 승인 취소 확인']) == 1
    assert 'synthetic:private-reference' not in str((results, customer_detail))


def test_concurrent_different_approval_references_are_not_reported_as_the_same_approval(engine):
    from app.order_payment_recovery import PaymentResult, mark_payment_submitted, reconcile

    orders, now, _, start, draft = engine
    order_id = start(draft(), str(uuid4()))['id']
    mark_payment_submitted(orders, order_id)
    lookup_barrier = Barrier(2, timeout=8)

    class ConflictingProvider(Provider):
        def lookup(self, identifier):
            lookup_barrier.wait()
            return super().lookup(identifier)

    def check(reference):
        provider = ConflictingProvider()
        provider.results[order_id] = PaymentResult('approved', order_id, 51000, 'KRW', reference, now[0])
        try:
            return reconcile(orders,order_id,provider,'staff')['state']
        except HTTPException as error:
            return error.status_code

    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(check, ('mock:one','mock:two')), key=str) == [409, 'approved']
    assert orders.detail(order_id)['stock_allocation']['quantity'] == 4
