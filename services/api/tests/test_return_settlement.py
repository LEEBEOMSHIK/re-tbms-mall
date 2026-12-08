from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from threading import Barrier, Event
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.order_claims import ClaimAction, ClaimCreate, ClaimStore
from app.sales_fulfillment import apply_command
from test_checkout import SHIP
from test_customer import customer  # noqa: F401
from test_order_reservations import engine  # noqa: F401
from test_order_stock import approve, prepare


def returned(engine, quantity=2):
    orders, clock, sku, start, draft = engine
    owner = draft()
    order = start(owner,str(uuid4()))
    approve(orders,order,clock[0])
    apply_command(orders,order['id'],'staff',prepare(orders,order))
    store = ClaimStore(orders.catalog)
    today = max(date.today(),datetime.fromisoformat(order['created_at']).date())
    claim = store.create(ClaimCreate(request_id=str(uuid4()),order_id=order['id'],line_id=order['lines'][0]['id'],
        kind='return',quantity=quantity,reason='defective',description='합성 반품 검수용 상품에 흠집이 발견됐어요.',
        received_date=today.isoformat(),shipping=SHIP),owner['customer_id'])
    for action in ('review','approve_collection','receive'):
        claim = act(store,claim,action)
    return orders, store, order, claim


def act(store, claim, action, **fields):
    body = ClaimAction(request_id=str(uuid4()),version=claim['version'],action=action,note='합성 처리 확인',**fields)
    return store.act(claim['id'],body)


@pytest.mark.parametrize('saleable',[0,1,2])
def test_only_inspected_saleable_units_return_to_original_stock(engine,saleable):
    orders,store,_,claim=returned(engine)
    with pytest.raises(HTTPException,match='422'):
        act(store,claim,'inspect',saleable_quantity=3)
    command=ClaimAction(request_id=str(uuid4()),version=claim['version'],action='inspect',note='합성 검수',saleable_quantity=saleable)
    with ThreadPoolExecutor(2) as pool:
        results=list(pool.map(lambda _:store.act(claim['id'],command),range(2)))
    assert results[0]==results[1]
    assert results[0]['inspection']=={'saleable_quantity':saleable,'restocked_quantity':saleable}
    with pytest.raises(HTTPException,match='409'):
        act(store,claim,'inspect',saleable_quantity=saleable)
    catalog=orders.catalog.get()
    assert catalog['skus'][0]['on_hand']==saleable
    assert [row['delta'] for row in catalog['movements'] if row['reason'].startswith('반품 검수 재입고')]==([saleable] if saleable else [])


def test_refund_amount_matches_original_paid_amount_and_only_confirms_once(engine):
    from app.return_settlement import RefundReceipt

    orders,store,order,claim=returned(engine)
    claim=act(store,claim,'inspect',saleable_quantity=0)
    pending=act(store,claim,'queue_refund')
    assert pending['refund_expected_amount']==24000 and 'refund_amount' not in pending
    calls=set()

    def provider(order_id, approval_ref, amount, key):
        calls.add(key)
        return RefundReceipt(order_id,approval_ref,amount,'KRW',key,'mock-refund')

    def mismatch(order_id, approval_ref, amount, key):
        return RefundReceipt(order_id,approval_ref,amount+1,'KRW',key,'wrong-refund')

    with pytest.raises(HTTPException,match='409'):
        store.check_refund(claim['id'],mismatch)
    assert store.detail(claim['id'])['status']=='refund_pending'
    with ThreadPoolExecutor(2) as pool:
        assert all(c['refund_amount']==24000 for c in pool.map(lambda _:store.check_refund(claim['id'],provider),range(2)))
    assert len(calls)==1
    detail=orders.detail(order['id'])
    assert detail['grand_total']==51000 and detail['return_refunded_amount']==24000
    assert sum(e['action']=='refund_confirmed' for e in store.detail(claim['id'])['events'])==1
    assert orders.catalog.get()['skus'][0]['on_hand']==0


def test_failed_claim_write_rolls_back_restock_and_refund_receipt(engine):
    from app.return_settlement import RefundReceipt, refund_record

    orders,store,order,claim=returned(engine)
    with store.transaction() as db:
        db.execute("""CREATE TRIGGER stop_inspection BEFORE UPDATE OF status ON order_claims
            WHEN NEW.status='inspected' BEGIN SELECT RAISE(ABORT,'synthetic inspection write'); END""")
    with pytest.raises(HTTPException,match='503'):
        act(store,claim,'inspect',saleable_quantity=1)
    assert store.detail(claim['id'])['status']=='received'
    assert orders.catalog.get()['skus'][0]['on_hand']==0
    with store.transaction() as db:
        db.execute('DROP TRIGGER stop_inspection')
    claim=act(store,claim,'inspect',saleable_quantity=1)
    claim=act(store,claim,'queue_refund')
    with store.transaction() as db:
        db.execute("""CREATE TRIGGER stop_refund BEFORE UPDATE OF status ON order_claims
            WHEN NEW.status='refunded' BEGIN SELECT RAISE(ABORT,'synthetic refund write'); END""")
    keys=set()

    def provider(order_id,approval_ref,amount,key):
        keys.add(key)
        return RefundReceipt(order_id,approval_ref,amount,'KRW',key,'synthetic:one')

    with pytest.raises(HTTPException,match='503'):
        store.check_refund(claim['id'],provider)
    with store.transaction() as db:
        assert refund_record(db,claim['id'])['refund_ref'] is None
        db.execute('DROP TRIGGER stop_refund')
    assert store.check_refund(claim['id'],provider)['refund_amount']==24000
    assert len(keys)==1 and orders.catalog.get()['skus'][0]['on_hand']==1
    assert orders.detail(order['id'])['return_refunded_amount']==24000


def test_late_conflicting_concurrent_refund_receipt_is_rejected(engine):
    from app.return_settlement import RefundReceipt

    orders,store,order,claim=returned(engine)
    claim=act(store,act(store,claim,'inspect',saleable_quantity=0),'queue_refund')
    barrier=Barrier(2,timeout=8)
    committed=Event()

    def provider(late):
        def receive(order_id,approval_ref,amount,key):
            barrier.wait()
            if late:
                assert committed.wait(8)
            return RefundReceipt(order_id,approval_ref,amount,'KRW',key,'different' if late else 'confirmed')
        return receive

    with ThreadPoolExecutor(2) as pool:
        valid=pool.submit(store.check_refund,claim['id'],provider(False))
        conflict=pool.submit(store.check_refund,claim['id'],provider(True))
        try:
            assert valid.result()['refund_amount']==24000
        finally:
            committed.set()
        with pytest.raises(HTTPException,match='409'):
            conflict.result()
    assert orders.detail(order['id'])['return_refunded_amount']==24000
