from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from fastapi import HTTPException
import pytest

from app.inventory import MovementCreate
from app.sales_fulfillment import FulfillmentCommand, apply_command
from test_customer import customer  # noqa: F401
from test_order_reservations import engine  # noqa: F401


def approve(orders, order, now, reference='mock:approved', amount=51000):
    from app.order_stock import approve_order

    with orders.transaction() as db:
        approve_order(db, order['id'], approval_ref=reference, amount=amount, now=now, synthetic=True)


def command(orders, order, action, version, **fields):
    body = FulfillmentCommand(request_id=str(uuid4()),action=action,version=version,**fields)
    apply_command(orders, order['id'], 'order-staff', body)


def prepare(orders, order):
    command(orders,order,'prepare',0)
    command(orders,order,'register',1,carrier='합성택배',tracking_number='001234')
    return FulfillmentCommand(request_id=str(uuid4()),action='dispatch',version=2)


def test_duplicate_approval_preserves_stock_until_one_dispatch(engine):
    orders, now, sku, start, draft = engine
    original = draft()
    order = start(original,str(uuid4()))
    now[0] += 599
    with ThreadPoolExecutor(2) as pool:
        list(pool.map(lambda _: approve(orders,order,now[0]),range(2)))
    now[0] += 10
    paid = orders.detail(order['id'])
    assert paid['payment_status'] == 'succeeded' and paid['stock_allocation'] == {'status':'allocated','quantity':4}
    assert len([event for event in paid['events'] if '배정' in event['label']]) == 1
    balance = orders.catalog.get()['skus'][0]
    assert [balance[k] for k in ('on_hand','reserved_quantity','allocated_quantity','available_quantity')] == [4,4,4,0]
    for candidate in (original,draft()):
        with pytest.raises(HTTPException,match='409'):
            start(candidate,str(uuid4()))
    with pytest.raises(HTTPException,match='409'):
        orders.catalog.move(MovementCreate(sku_id=sku['id'],version=balance['version'],delta=-1,
            reason_code='sale',request_id=str(uuid4())))
    with pytest.raises(HTTPException,match='409'):
        approve(orders,order,now[0],amount=51001)
    dispatch = prepare(orders,order)
    with ThreadPoolExecutor(2) as pool:
        result = list(pool.map(lambda _: apply_command(orders,order['id'],'order-staff',dispatch),range(2)))
    assert result[0] == result[1]
    assert result[0]['stock_allocation'] == {'status':'deducted','quantity':4}
    approve(orders,order,now[0])
    catalog = orders.catalog.get()
    assert [catalog['skus'][0].get(k,0) for k in ('on_hand','allocated_quantity','available_quantity')] == [0,0,0]
    assert [row['delta'] for row in catalog['movements'] if row['reason_code']=='sale'] == [-4]


def test_expiry_and_late_approval_do_not_take_the_next_customers_hold(engine):
    orders, now, _, start, draft = engine
    expired = start(draft(),str(uuid4()))
    now[0] += 600

    def late():
        with pytest.raises(HTTPException,match='409'):
            approve(orders,expired,now[0])

    with ThreadPoolExecutor(2) as pool:
        failed = pool.submit(late)
        winner = pool.submit(start,draft(),str(uuid4())).result()
        failed.result()
    assert orders.detail(expired['id'])['status'] == 'expired'
    assert 'stock_allocation' not in orders.detail(expired['id'])
    assert winner['reservation']['status'] == 'held'
    assert orders.catalog.get()['skus'][0]['on_hand'] == 4
    approve(orders,winner,now[0],reference='mock:next')
    assert orders.detail(winner['id'])['stock_allocation']['quantity'] == 4


def test_dispatch_rollback_restores_allocation_and_existing_paid_rows_do_not_rededuct(engine):
    orders, now, _, start, draft = engine
    order = start(draft(),str(uuid4()))
    approve(orders,order,now[0])
    dispatch = prepare(orders,order)
    with orders.transaction() as db:
        db.execute("""CREATE TRIGGER fail_dispatch BEFORE UPDATE OF status ON sales_order_shipments
            BEGIN SELECT RAISE(ABORT,'synthetic after stock write'); END""")
    with pytest.raises(HTTPException,match='503'):
        apply_command(orders,order['id'],'order-staff',dispatch)
    assert orders.catalog.get()['skus'][0]['on_hand'] == 4
    assert orders.detail(order['id'])['stock_allocation']['status'] == 'allocated'
    assert orders.detail(order['id'])['fulfillment_status'] == 'preparing'
    with orders.transaction() as db:
        db.execute('DROP TRIGGER fail_dispatch')
        # Retire this synthetic order as a pre-WB298 paid snapshot, then repeat the shipment.
        db.execute('DELETE FROM sales_order_stock_allocations WHERE order_id=?',(order['id'],))
    result = apply_command(orders,order['id'],'order-staff',dispatch)
    assert result['fulfillment_status'] == 'shipped' and 'stock_allocation' not in result
    assert orders.catalog.get()['skus'][0]['on_hand'] == 4
