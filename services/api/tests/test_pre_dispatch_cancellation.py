from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.sales_fulfillment import FulfillmentCommand, apply_command
from test_customer import customer  # noqa: F401
from test_order_reservations import engine  # noqa: F401
from test_order_stock import approve, prepare


class Provider:
    def __init__(self):
        self.keys = {}
        self.confirmed = False

    def cancel(self, order_id, reference, amount, key):
        assert self.keys.setdefault(key, (order_id, reference, amount)) == (order_id, reference, amount)
        return self.confirmed


def test_cancellation_releases_allocation_and_confirms_refund_only_after_provider(engine):
    from app.order_cancellation import CancelCommand, cancel_before_dispatch, confirm_refund
    from app.order_payment_recovery import read_recovery

    orders, now, _, start, draft = engine
    order = start(draft(), str(uuid4()))
    approve(orders, order, now[0])
    dispatch = prepare(orders, order)
    provider = Provider()
    command = CancelCommand(request_id=str(uuid4()), version=2, reason='customer_request')
    first = cancel_before_dispatch(orders, order['id'], 'staff', command, provider)
    assert (first['state'], first['amount'], first['refunded_amount']) == ('refund_pending', 51000, None)
    with pytest.raises(HTTPException, match='409'):
        read_recovery(orders,order['id'],True)
    assert orders.detail(order['id'])['stock_allocation'] == {'status':'released', 'quantity':4}
    balance = orders.catalog.get()['skus'][0]
    assert (balance['on_hand'], balance['available_quantity']) == (4, 4)
    with pytest.raises(HTTPException, match='409'):
        apply_command(orders, order['id'], 'staff', dispatch)
    with pytest.raises(HTTPException, match='409'):
        cancel_before_dispatch(orders,order['id'],'staff',command.model_copy(update={'reason':'inventory'}),provider)
    other = start(draft(),str(uuid4()))
    assert other['reservation']['status'] == 'held'
    provider.confirmed = True
    with ThreadPoolExecutor(3) as pool:
        assert all(item['refunded_amount'] == 51000 for item in pool.map(
            lambda _: confirm_refund(orders,order['id'],'staff',provider),range(3)))
    assert len(provider.keys) == 1
    detail = orders.detail(order['id'])
    assert (detail['grand_total'], detail['payment_status']) == (51000, 'cancelled')
    assert detail['cancellation'] == {'state':'refunded','amount':51000,'refunded_amount':51000}
    assert len([event for event in detail['events'] if event['label']=='출고 전 전액 환불 확인']) == 1
    assert not [movement for movement in orders.catalog.get()['movements'] if movement['reason_code']=='sale']


def test_dispatch_and_cancellation_have_only_one_winner(engine):
    from app.order_cancellation import CancelCommand, cancel_before_dispatch

    orders, now, _, start, draft = engine
    order = start(draft(),str(uuid4()))
    approve(orders,order,now[0])
    dispatch = prepare(orders, order)
    provider = Provider()
    command = CancelCommand(request_id=str(uuid4()),version=2,reason='inventory')

    def attempt(action):
        try:
            action()
            return True
        except HTTPException as error:
            assert error.status_code == 409
            return False

    with ThreadPoolExecutor(2) as pool:
        shipping = pool.submit(attempt,lambda:apply_command(orders,order['id'],'staff',dispatch))
        cancelling = pool.submit(attempt,lambda:cancel_before_dispatch(orders,order['id'],'staff',command,provider))
        assert shipping.result() != cancelling.result()
    sku = orders.catalog.get()['skus'][0]
    if shipping.result():
        assert sku['on_hand'] == 0 and not provider.keys
    else:
        assert (sku['on_hand'],sku['available_quantity']) == (4,4) and len(provider.keys) == 1


def test_stale_version_and_missing_gateway_leave_stock_and_payment_unchanged(engine):
    from app.order_cancellation import CancelCommand, cancel_before_dispatch

    orders, now, _, start, draft = engine
    order = start(draft(), str(uuid4()))
    approve(orders, order, now[0])
    apply_command(orders,order['id'],'staff',FulfillmentCommand(request_id=str(uuid4()),action='prepare',version=0))
    command = CancelCommand(request_id=str(uuid4()),version=0,reason='other')
    with pytest.raises(HTTPException,match='409'):
        cancel_before_dispatch(orders,order['id'],'staff',command,Provider())
    with pytest.raises(HTTPException,match='503'):
        cancel_before_dispatch(orders,order['id'],'staff',command,None)
    assert orders.detail(order['id'])['payment_status']=='succeeded'
    assert orders.catalog.get()['skus'][0]['available_quantity']==0


def test_database_failure_rolls_back_stock_release_or_refund_confirmation(engine):
    from app.order_cancellation import CancelCommand, cancel_before_dispatch, confirm_refund

    orders, now, _, start, draft = engine
    order_id = start(draft(),str(uuid4()))['id']
    approve(orders, {'id':order_id}, now[0])
    provider = Provider()
    command = CancelCommand(request_id=str(uuid4()),version=0,reason='other')
    with orders.transaction() as db:
        db.execute("""CREATE TRIGGER cancel_failure BEFORE UPDATE OF status ON sales_orders
            WHEN NEW.status='cancelled' BEGIN SELECT RAISE(ABORT,'synthetic stop'); END""")
    with pytest.raises(HTTPException,match='503'):
        cancel_before_dispatch(orders,order_id,'staff',command,provider)
    detail = orders.detail(order_id)
    assert detail['stock_allocation']['status']=='allocated' and 'cancellation' not in detail and not provider.keys
    with orders.transaction() as db:
        db.execute('DROP TRIGGER cancel_failure')
        db.execute("""CREATE TRIGGER refund_failure BEFORE UPDATE OF payment_status ON sales_orders
            WHEN NEW.payment_status='cancelled' BEGIN SELECT RAISE(ABORT,'synthetic stop'); END""")
    provider.confirmed = True
    with pytest.raises(HTTPException,match='503'):
        cancel_before_dispatch(orders,order_id,'staff',command,provider)
    detail = orders.detail(order_id)
    assert detail['stock_allocation']['status']=='released' and detail['cancellation']['state']=='refund_pending'
    assert len(provider.keys)==1
    with orders.transaction() as db:
        db.execute('DROP TRIGGER refund_failure')
    assert confirm_refund(orders,order_id,'staff',provider)['refunded_amount']==51000
    assert len(provider.keys)==1
