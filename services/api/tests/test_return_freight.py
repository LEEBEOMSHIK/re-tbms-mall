from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.order_claims import ClaimAction, ClaimCreate, ClaimStore
from app.return_settlement import RefundReceipt
from app.sales_fulfillment import apply_command
from test_checkout import SHIP
from test_customer import customer  # noqa: F401
from test_order_reservations import engine  # noqa: F401
from test_order_stock import approve, prepare
from test_return_settlement import act


def claims(engine, reasons, *, free=False, free_price=15000):
    orders, clock, sku, start, draft = engine
    owner = draft()
    order = start(owner, str(uuid4()))
    approve(orders, order, clock[0])
    apply_command(orders, order['id'], 'staff', prepare(orders, order))
    if free:
        # Synthesize a paid free-shipping order with four discounted units.
        with orders.transaction() as db:
            goods=free_price*4
            db.execute('UPDATE sales_order_lines SET unit_price=?,line_total=? WHERE order_id=?',(free_price,goods,order['id']))
            db.execute('UPDATE sales_orders SET goods_total=?,shipping_total=0,grand_total=? WHERE id=?',(goods,goods,order['id']))
            db.execute('UPDATE sales_order_stock_allocations SET amount=? WHERE order_id=?',(goods,order['id']))
    store = ClaimStore(orders.catalog,return_standard_route=lambda first, second: first==second)
    today=datetime.now(timezone(timedelta(hours=9))).date().isoformat()
    result=[]
    for reason in reasons:
        claim=store.create(ClaimCreate(request_id=str(uuid4()),order_id=order['id'],line_id=order['lines'][0]['id'],
            kind='return',quantity=1,reason=reason,description='합성 반품 정산용 회수 상품입니다.',
            received_date=today,shipping=SHIP),owner['customer_id'])
        for action in ('review','approve_collection','receive','inspect'):
            claim=act(store,claim,action,**({'saleable_quantity':0} if action=='inspect' else {}))
        result.append(claim)
    return orders,store,order,result,owner['customer_id']


@pytest.mark.parametrize('subtotal,initial,expected',[(49999,False,3000),(50000,False,0),(50001,False,0),(0,False,3000),(49000,True,0)])
def test_free_shipping_threshold_uses_discounted_remaining_amount(subtotal,initial,expected):
    from app.return_freight import initial_deduction
    assert initial_deduction(0,subtotal,initial)==expected
    assert initial_deduction(3000,subtotal,initial)==0


@pytest.mark.parametrize('free, gross, initial, net',[(False,24000,0,21000),(True,30000,3000,24000)])
def test_combined_pickup_creates_one_quote_and_refund(engine,free,gross,initial,net):
    orders,store,order,(first,second),customer_id=claims(engine,['change_mind','size_color'],free=free)
    command=ClaimAction(request_id=str(uuid4()),version=first['version'],action='settle_return_freight',note='합성 회수 확인',
        pickup_code='000304',related_claim_ids=[second['id']])
    with ThreadPoolExecutor(2) as pool:
        pending,duplicate=pool.map(lambda _:store.act(first['id'],command),range(2))
    assert pending==duplicate and pending['refund_expected_amount']==net
    assert pending['return_freight']=={'pickup_code':'000304','goods_amount':gross,'pickup_fee':3000,'initial_shipping_fee':initial,
                                      'net_amount':net,'claim_count':2,'claim_goods_amount':gross//2}
    assert '000304' not in str(store.detail(first['id'],customer_id))
    linked=store.detail(second['id'],customer_id)
    assert linked['status']=='refund_pending' and linked['refund_expected_amount']==net
    with pytest.raises(HTTPException,match='409'):
        store.check_refund(second['id'],lambda order, approval, amount, key: RefundReceipt(order,approval,amount+1,'KRW',key,'wrong'))
    calls=set()
    def receipt(order_id,approval,amount,key):
        calls.add(key)
        return RefundReceipt(order_id,approval,amount,'KRW',key,'combined-pickup-verified')
    assert store.check_refund(second['id'],receipt)['refund_amount']==net
    assert store.check_refund(first['id'],receipt)['refund_amount']==net
    assert len(calls)==1
    assert orders.detail(order['id'])['return_refunded_amount']==net


def test_distinct_pickups_never_repeat_initial_fee_and_same_pickup_rejected(engine):
    orders,store,order,(first,second),_=claims(engine,['change_mind','size_color'],free=True)
    first=act(store,first,'settle_return_freight',pickup_code='ABC-000304')
    with pytest.raises(HTTPException,match='409'):
        act(store,second,'settle_return_freight',pickup_code='abc-000304')
    second=act(store,second,'settle_return_freight',pickup_code='ABC-000305')
    assert [first['refund_expected_amount'],second['refund_expected_amount']]==[9000,12000]
    assert sum(c['return_freight']['initial_shipping_fee'] for c in (first,second))==3000


def test_mixed_fault_or_unverified_region_has_no_automatic_quote(engine):
    _,store,_,(first,second),_=claims(engine,['change_mind','defective'])
    with pytest.raises(HTTPException,match='409'):
        act(store,first,'settle_return_freight',pickup_code='000304',related_claim_ids=[second['id']])
    assert store.detail(first['id'])['status']=='inspected'
    store.return_standard_route=None
    with pytest.raises(HTTPException,match='409'):
        act(store,first,'settle_return_freight',pickup_code='000305')


def test_seller_fault_does_not_trigger_loss_of_customer_free_freight(engine):
    _,store,_,(seller,first,second),_=claims(engine,['defective','change_mind','size_color'],free=True,free_price=18000)
    seller=act(store,seller,'queue_refund')
    assert seller['refund_expected_amount']==18000 and 'return_freight' not in seller
    first=act(store,first,'settle_return_freight',pickup_code='000304')
    second=act(store,second,'settle_return_freight',pickup_code='000305')
    assert first['return_freight']['initial_shipping_fee']==0  # 72,000 - 18,000 customer-fault remains above 50,000.
    assert second['return_freight']['initial_shipping_fee']==3000


def test_group_member_write_failure_rolls_back_receipt_and_all_members(engine):
    orders,store,order,(first,second),_=claims(engine,['change_mind','size_color'])
    act(store,first,'settle_return_freight',pickup_code='000304',related_claim_ids=[second['id']])
    with orders.transaction() as db:
        db.execute(f"""CREATE TRIGGER blocked_return BEFORE UPDATE OF status ON order_claims
            WHEN NEW.id='{second['id']}' AND NEW.status='refunded'
            BEGIN SELECT RAISE(ABORT,'synthetic rollback'); END""")
    def receipt(order_id,approval,amount,key):
        return RefundReceipt(order_id,approval,amount,'KRW',key,'rollback-verification')
    with pytest.raises(HTTPException,match='503'):
        store.check_refund(first['id'],receipt)
    assert [store.detail(claim['id'])['status'] for claim in (first,second)]==['refund_pending']*2
    assert 'return_refunded_amount' not in orders.detail(order['id'])
    with orders.transaction() as db:
        db.execute('DROP TRIGGER blocked_return')
    assert store.check_refund(second['id'],receipt)['refund_amount']==21000
    assert orders.detail(order['id'])['return_refunded_amount']==21000
