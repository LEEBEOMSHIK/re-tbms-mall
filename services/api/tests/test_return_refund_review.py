from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.order_claims import ClaimAction
from app.return_settlement import RefundReceipt
from test_customer import customer  # noqa: F401
from test_order_reservations import engine  # noqa: F401
from test_return_freight import claims
from test_return_settlement import act


def test_hold_reason_is_admin_only_and_updates_when_route_is_verified(engine):
    orders,store,order,(claim,),owner=claims(engine,['change_mind'])
    route=store.return_standard_route
    store.return_standard_route=None
    assert store.detail(claim['id'])['return_freight_hold']=='region_unverified'
    assert store.detail(claim['id'],owner)['refund_review_pending'] is True
    assert 'return_freight_hold' not in store.detail(claim['id'],owner)
    claim=act(store,claim,'queue_refund')
    assert claim['status']=='refund_pending' and 'refund_expected_amount' not in claim
    assert 'return_refunded_amount' not in orders.detail(order['id'])
    store.return_standard_route=route
    assert 'settle_return_freight' in store.detail(claim['id'])['admin_actions']


def test_invalid_group_records_hold_without_changing_refund_state(engine):
    orders,store,order,(first,second),owner=claims(engine,['change_mind','defective'])
    with pytest.raises(HTTPException,match='409'):
        act(store,first,'settle_return_freight',pickup_code='QA-000305',related_claim_ids=[second['id']])
    admin=store.detail(first['id'])
    assert admin['return_freight_hold']=='pickup_scope'
    assert (admin['status'],admin['version'])==(first['status'],first['version'])
    assert 'return_freight_hold' not in store.detail(first['id'],owner)
    assert 'return_refunded_amount' not in orders.detail(order['id'])
    pending=act(store,first,'settle_return_freight',pickup_code='QA-000305')
    assert 'return_freight_hold' not in pending


def test_refund_check_history_shared_by_members_and_same_request_replays(engine):
    orders,store,order,(first,second),owner=claims(engine,['change_mind','size_color'])
    act(store,first,'settle_return_freight',pickup_code='QA-000305',related_claim_ids=[second['id']])
    first,second=[store.detail(c['id']) for c in (first,second)]
    store.refund_provider=lambda *_:None
    def command(claim):
        return ClaimAction(request_id=str(uuid4()),version=claim['version'],action='check_refund')
    store.act(first['id'],command(first),actor_id='staff-1')
    mismatch=command(second)
    calls=[]
    def wrong(order_id,approval,amount,key):
        calls.append(key)
        return RefundReceipt(order_id,approval,amount+1,'KRW',key,'synthetic-mismatch')
    store.refund_provider=wrong
    for _ in range(2):
        with pytest.raises(HTTPException,match='409'):
            store.act(second['id'],mismatch,actor_id='staff-2')
    assert len(calls)==1
    assert 'return_refunded_amount' not in orders.detail(order['id'])
    checks=store.detail(first['id'])['refund_checks']
    assert [row['outcome'] for row in checks]==['amount_mismatch','waiting']
    assert (checks[0]['expected_amount'],checks[0]['reported_amount'])==(21000,21001)
    assert 'refund_checks' not in store.detail(second['id'],owner)
    store.refund_provider=lambda order_id,approval,amount,key:RefundReceipt(order_id,approval,amount,'KRW',key,'synthetic-confirmed')
    assert store.act(first['id'],command(first),actor_id='staff-1')['status']=='refunded'
    assert [row['outcome'] for row in store.detail(second['id'])['refund_checks']]==['confirmed','amount_mismatch','waiting']
    assert orders.detail(order['id'])['return_refunded_amount']==21000
