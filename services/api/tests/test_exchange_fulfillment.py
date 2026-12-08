from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.inventory import CatalogStore, MovementCreate, SkuSettingsUpdate
from app.order_claims import ClaimAction, ClaimCreate, ClaimStore
from app.sales_fulfillment import apply_command
from test_checkout import SHIP
from test_customer import customer  # noqa: F401
from test_order_reservations import engine  # noqa: F401
from test_order_stock import approve, prepare
from test_return_settlement import act


def inspected(engine, *, fee_required=False, stock=1, pickup=SHIP):
    orders, clock, sku, start, draft = engine
    owner = draft()
    order = start(owner, str(uuid4()))
    approve(orders, order, clock[0])
    apply_command(orders, order['id'], 'staff', prepare(orders, order))
    target = 'synthetic-exchange-sku'
    with orders.transaction() as db:
        db.execute('''INSERT INTO skus(id,product_id,code,code_key,color,color_key,size,size_key,on_hand,version,reorder_point)
            VALUES(?,?,?,?,'Blue','blue','M','m',?,0,0)''', (target, sku['product_id'], target, target, stock))
    store = ClaimStore(orders.catalog,exchange_standard_route=lambda *_: True,exchange_fee_provider=lambda *_: None)
    today = datetime.now(timezone(timedelta(hours=9))).date().isoformat()
    claim = store.create(ClaimCreate(request_id=str(uuid4()), order_id=order['id'], line_id=order['lines'][0]['id'],
        kind='exchange', quantity=1, reason='size_color' if fee_required else 'defective',
        description='합성 교환으로 요청 옵션을 검증합니다.', received_date=today,
        shipping=pickup, target_sku_id=target), owner['customer_id'])
    for action in ('review','approve_collection','receive','inspect'):
        claim = act(store, claim, action)
    return orders, store, order, claim, target, owner['customer_id']


def target_stock(orders, target):
    return next(sku for sku in orders.catalog.get()['skus'] if sku['id']==target)


def test_reservation_blocks_other_movements_and_concurrent_handoff_deducts_once(engine):
    orders, store, order, claim, target, customer = inspected(engine)
    claim = act(store, claim, 'queue_exchange')
    assert claim['exchange']=={'fee_amount':0,'fee_status':'not_required','carrier':None,'tracking_number':None,'shipped_at':None}
    reserved = target_stock(orders, target)
    assert (reserved['on_hand'],reserved['available_quantity'])==(1,0)
    with pytest.raises(HTTPException,match='409'):
        orders.catalog.update_sku_settings(target,SkuSettingsUpdate(version=reserved['version'],is_active=False,reorder_point=0))
    with pytest.raises(HTTPException,match='409'):
        with orders.transaction() as db:
            orders.catalog.apply_movement(db,MovementCreate(sku_id=target,version=reserved['version'],delta=-1,
                reason='합성 수동 차감',reason_code='adjust_out',request_id=str(uuid4())))
    with pytest.raises(HTTPException,match='409'):
        act(store,claim,'dispatch_exchange')
    claim=act(store,claim,'register_exchange_shipment',carrier='합성 택배',tracking_number='000303')
    command=ClaimAction(request_id=str(uuid4()),version=claim['version'],action='dispatch_exchange')
    with ThreadPoolExecutor(2) as pool:
        one,two=pool.map(lambda _:store.act(claim['id'],command),range(2))
    assert one==two and one['status']=='exchange_shipped'
    assert one['exchange']['tracking_number']=='000303'
    with pytest.raises(HTTPException,match='409'):
        act(store,one,'dispatch_exchange')
    assert target_stock(orders,target)['on_hand']==0
    assert len([m for m in orders.catalog.get()['movements'] if m['sku_id']==target and m['delta']==-1])==1
    assert store.detail(claim['id'],customer)['status']=='exchange_shipped'
    assert orders.detail(order['id'])['grand_total']==51000


def test_sold_out_exchange_can_convert_with_customer_consent(engine):
    orders,store,_,claim,target,customer=inspected(engine,stock=0)
    assert store.detail(claim['id'])['exchange_stock_available'] is False
    with pytest.raises(HTTPException,match='409'):
        act(store,claim,'queue_exchange')
    assert target_stock(orders,target)['on_hand']==0
    conversion=act(store,claim,'request_conversion')
    result=store.act(claim['id'],ClaimAction(request_id=str(uuid4()),version=conversion['version'],action='convert_return'),customer)
    assert (result['kind'],result['status'])==('return','inspected')


def test_paid_exchange_requires_verified_matching_fee(engine):
    from app.exchange_fulfillment import ExchangeFeeReceipt

    _,store,order,claim,_,_=inspected(engine,fee_required=True)
    claim=act(store,claim,'queue_exchange')
    assert claim['exchange']['fee_amount']==6000 and claim['exchange']['fee_status']=='awaiting'
    with pytest.raises(HTTPException,match='409'):
        act(store,claim,'register_exchange_shipment',carrier='합성 택배',tracking_number='000303')
    def receipt(claim_id, order_id, amount, key):
        assert (claim_id,order_id,amount)==(claim['id'],order['id'],6000)
        return ExchangeFeeReceipt(claim_id,order_id,amount,'KRW',key,'synthetic-fee-ref')
    store.exchange_fee_provider=lambda *_: None
    assert act(store,claim,'check_exchange_fee')['exchange']['fee_status']=='awaiting'
    store.exchange_fee_provider=lambda claim_id,order_id,amount,key: ExchangeFeeReceipt(claim_id,order_id,amount+1,'KRW',key,'wrong-fee')
    with pytest.raises(HTTPException,match='409'):
        act(store,claim,'check_exchange_fee')
    store.exchange_fee_provider=receipt
    confirmed=act(store,claim,'check_exchange_fee')
    assert confirmed['exchange']['fee_status']=='confirmed' and 'synthetic-fee-ref' not in str(confirmed)
    assert act(store,confirmed,'check_exchange_fee')==confirmed
    assert 'register_exchange_shipment' in confirmed['admin_actions']


def test_restricted_pickup_keeps_fee_unresolved(engine):
    _,store,_,claim,_,_=inspected(engine,fee_required=True,pickup=SHIP|{'postal_code':'63001','address':'제주특별자치도 합성로'})
    claim=act(store,claim,'queue_exchange')
    assert claim['exchange']['fee_status']=='review' and claim['exchange']['fee_amount'] is None
    with pytest.raises(HTTPException,match='409'):
        act(store,claim,'register_exchange_shipment',carrier='합성 택배',tracking_number='000303')
    released=act(store,claim,'release_exchange')
    assert released['status']=='inspected' and released['exchange_stock_available'] is True


def test_unconnected_fee_or_another_claim_keeps_quote_in_review(engine):
    _,store,_,claim,_,customer=inspected(engine,fee_required=True)
    store.exchange_fee_provider=None
    pending=act(store,claim,'queue_exchange')
    assert pending['exchange']['fee_status']=='review'
    claim=act(store,pending,'release_exchange')
    fields={field:claim[field] for field in ClaimCreate.model_fields if field!='request_id'}
    store.create(ClaimCreate(request_id=str(uuid4()),**fields),customer)
    store.exchange_fee_provider=lambda *_: None
    assert act(store,claim,'queue_exchange')['exchange']['fee_status']=='review'


def test_last_unit_contended_by_two_exchanges_and_dispatch_failure_rolls_back(engine,monkeypatch):
    orders,store,_,first,target,customer_id=inspected(engine)
    fields={field:first[field] for field in ClaimCreate.model_fields if field!='request_id'}
    second=store.create(ClaimCreate(request_id=str(uuid4()),**fields),customer_id)
    for action in ('review','approve_collection','receive'):
        second=act(store,second,action)
    with pytest.raises(HTTPException,match='409'):
        act(store,second,'queue_exchange')
    second=act(store,second,'inspect')

    def competing(claim):
        try:
            return act(store,claim,'queue_exchange')
        except HTTPException as error:
            assert error.status_code==409

    with ThreadPoolExecutor(2) as pool:
        results=list(pool.map(competing,(first,second)))
    winner,=filter(None,results)
    winner=act(store,winner,'register_exchange_shipment',carrier='합성 택배',tracking_number='000303')
    with monkeypatch.context() as patch:
        def failed(*args,**kwargs):
            raise HTTPException(503,'Synthetic ledger failure.')
        patch.setattr(CatalogStore,'apply_movement',staticmethod(failed))
        with pytest.raises(HTTPException,match='503'):
            act(store,winner,'dispatch_exchange')
    still_held=target_stock(orders,target)
    assert (still_held['on_hand'],still_held['available_quantity'])==(1,0)
    assert store.detail(winner['id'])['status']=='exchange_pending'
    assert act(store,winner,'dispatch_exchange')['status']=='exchange_shipped'
