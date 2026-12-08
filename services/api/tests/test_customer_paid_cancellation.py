from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.sales_fulfillment import FulfillmentCommand, apply_command
from test_customer import customer  # noqa: F401
from test_order_reservations import engine  # noqa: F401
from test_order_stock import approve, prepare
from test_pre_dispatch_cancellation import Provider


def test_paid_customer_and_prepare_serialize_into_direct_cancellation_or_review(engine):
    from app.order_cancellation import request_paid_cancellation

    orders, now, _, start, draft = engine
    owner = draft()
    order_id = start(owner,str(uuid4()))['id']
    approve(orders,{'id':order_id},now[0])
    provider = Provider()
    key = str(uuid4())
    command = FulfillmentCommand(action='prepare',version=0,request_id=str(uuid4()))
    with ThreadPoolExecutor(2) as pool:
        customer_action = pool.submit(request_paid_cancellation,orders,order_id,owner['customer_id'],key,provider)
        shipping = pool.submit(apply_command,orders,order_id,'staff',command)
        outcome = customer_action.result()
        if 'cancellation' in outcome:
            with pytest.raises(HTTPException,match='409'):
                shipping.result()
            assert outcome['cancellation']['state']=='refund_pending' and len(provider.keys)==1
        else:
            assert shipping.result()['fulfillment_status']=='preparing'
            assert outcome['cancel_review']=='pending' and not provider.keys
    repeat = request_paid_cancellation(orders,order_id,owner['customer_id'],key,provider)
    assert [event['label'] for event in outcome['events']]==[event['label'] for event in repeat['events']]
    with pytest.raises(HTTPException,match='404'):
        request_paid_cancellation(orders,order_id,str(uuid4()),key,provider)


def test_preparation_review_blocks_dispatch_until_staff_decision(engine):
    from app.order_cancellation import CancelCommand, cancel_before_dispatch, dismiss_review, request_paid_cancellation

    orders, now, _, start, draft = engine
    owner = draft()
    order = start(owner,str(uuid4()))
    order_id = order['id']
    approve(orders,order,now[0])
    dispatch = prepare(orders,order)
    provider = Provider()
    key = str(uuid4())
    detail = request_paid_cancellation(orders,order_id,owner['customer_id'],key,provider)
    assert detail['cancel_review']=='pending' and not detail.get('paid_cancel_action')
    assert [row['id'] for row in orders.list(review_only=True)['orders']]==[order_id]
    assert orders.catalog.get()['skus'][0]['available_quantity']==0 and not provider.keys
    with pytest.raises(HTTPException,match='409'):
        apply_command(orders,order_id,'staff',dispatch)
    assert dismiss_review(orders,order_id,key,'staff',True)['review']['state']=='dismissed'
    assert orders.list(review_only=True)['orders']==[]
    assert dismiss_review(orders,order_id,key,'staff',True)['review']['state']=='dismissed'
    assert request_paid_cancellation(orders,order_id,owner['customer_id'],key,provider)['cancel_review']=='dismissed'
    new_key = str(uuid4())
    assert request_paid_cancellation(orders,order_id,owner['customer_id'],new_key,provider)['cancel_review']=='pending'
    with pytest.raises(HTTPException,match='409'):
        dismiss_review(orders,order_id,key,'staff',True)
    command = CancelCommand(request_id=str(uuid4()),version=2,reason='customer_request',review_id=new_key)
    assert cancel_before_dispatch(orders,order_id,'staff',command,provider)['state']=='refund_pending'
    assert orders.catalog.get()['skus'][0]['available_quantity']==4


def test_after_dispatch_customer_cannot_use_paid_cancellation(engine):
    from app.order_cancellation import request_paid_cancellation

    orders, now, _, start, draft = engine
    owner = draft()
    order = start(owner,str(uuid4()))
    approve(orders,order,now[0])
    apply_command(orders,order['id'],'staff',prepare(orders,order))
    with pytest.raises(HTTPException,match='409'):
        request_paid_cancellation(orders,order['id'],owner['customer_id'],str(uuid4()),Provider())


def test_customer_can_recheck_own_refund_after_a_new_page_load(engine):
    from app.order_cancellation import recheck_customer_refund, request_paid_cancellation

    orders, now, _, start, draft = engine
    orders.paid_cancel_enabled = True
    owner = draft()
    order = start(owner,str(uuid4()))
    approve(orders,order,now[0])
    provider = Provider()
    key = str(uuid4())
    request_paid_cancellation(orders,order['id'],owner['customer_id'],key,provider)
    fresh = orders.detail(order['id'],owner['customer_id'])
    assert fresh['paid_refund_retry'] is True
    with pytest.raises(HTTPException,match='404'):
        recheck_customer_refund(orders,order['id'],str(uuid4()),provider)
    provider.confirmed = True
    result = recheck_customer_refund(orders,order['id'],owner['customer_id'],provider)
    assert result['cancellation']['refunded_amount']==51000
    assert 'paid_refund_retry' not in result and len(provider.keys)==1


def test_dismissal_retry_recovers_after_shipping_was_resumed(engine):
    from app.order_cancellation import dismiss_review, request_paid_cancellation

    orders, now, _, start, draft = engine
    owner = draft()
    order = start(owner,str(uuid4()))
    approve(orders,order,now[0])
    dispatch = prepare(orders,order)
    key = str(uuid4())
    request_paid_cancellation(orders,order['id'],owner['customer_id'],key,Provider())
    dismiss_review(orders,order['id'],key,'staff',True)
    apply_command(orders,order['id'],'staff',dispatch)
    recovered = dismiss_review(orders,order['id'],key,'staff',True)
    assert recovered['review']['state']=='dismissed' and recovered['can_act'] is False
    assert len([row for row in orders.detail(order['id'])['events'] if row['label']=='관리자 취소 확인 완료 및 출고 계속'])==1
