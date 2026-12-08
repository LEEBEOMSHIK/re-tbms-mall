from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.return_settlement import RefundReceipt
from test_customer import customer  # noqa: F401
from test_order_reservations import engine  # noqa: F401
from test_return_freight import claims
from test_return_settlement import act


def test_review_queue_handoff_and_refund_completion(engine):
    from app.return_review_work import ReviewCommand

    orders,store,order,(first,second),buyer=claims(engine,['change_mind','size_color'])
    pending=act(store,first,'settle_return_freight',pickup_code='WB306-0001',related_claim_ids=[second['id']])
    staff=[{'id':str(uuid4()),'name':'합성 주문 CS','role':'support'}]
    actor=staff[0]['id']
    def queue(mode):
        return store.list(review_filter=mode,reviewer_id=actor,reviewers=staff)['claims']
    assert [r['id'] for r in queue('unassigned')]==[first['id']]
    assert queue('unassigned')[0]['review_work']['group_size']==2
    assert queue('mine')==[]
    assignment=ReviewCommand(request_id=str(uuid4()),case_id=first['id'],version=0,claim_version=pending['version'],action='assign',assignee_id=actor,note='합회수 원장 확인 인계')
    with ThreadPoolExecutor(2) as pool:
        saved,replayed=pool.map(lambda _:store.change_review(second['id'],assignment,actor,staff),range(2))
    assert saved==replayed and len(saved['events'])==1
    assert [r['id'] for r in queue('mine')]==[first['id']]
    assert queue('unassigned')==[]
    stale=ReviewCommand(request_id=str(uuid4()),case_id=first['id'],version=0,claim_version=pending['version'],action='evidence',note='회수 내역과 승인 금액 확인')
    with pytest.raises(HTTPException,match='409'):
        store.change_review(first['id'],stale,actor,staff)
    evidence=stale.model_copy(update={'version':1})
    result=store.change_review(first['id'],evidence,actor,staff)
    assert [e['action'] for e in result['events']]==['evidence','assign']
    assert 'review_work' not in store.detail(first['id'],buyer)
    assert 'return_refunded_amount' not in orders.detail(order['id'])
    confirmed=store.check_refund(first['id'],lambda order_id,approval,amount,key:RefundReceipt(order_id,approval,amount,'KRW',key,'wb306-confirmed'))
    assert confirmed['refund_amount']==pending['refund_expected_amount']
    assert queue('open')==[]
    assert store.review_detail(second['id'],staff)['kind'] is None


def test_only_active_order_staff_can_be_assigned_and_cursor_is_scoped(engine):
    from app.return_review_work import ReviewCommand

    _,store,_,(first,second),_=claims(engine,['change_mind','change_mind'])
    store.return_standard_route=None
    actor=str(uuid4())
    staff=[{'id':actor,'name':'합성 총괄','role':'owner'}]
    malformed=ReviewCommand(request_id=str(uuid4()),case_id=first['id'],version=0,claim_version=first['version'],action='assign',assignee_id=str(uuid4()),note='할당 가능 여부 검증')
    with pytest.raises(HTTPException,match='422'):
        store.change_review(first['id'],malformed,actor,staff)
    page=store.list(review_filter='open',reviewer_id=actor,reviewers=staff,limit=1)
    assert page['claims'][0]['review_work']['kind']=='freight' and page['next_cursor']
    with pytest.raises(HTTPException,match='422'):
        store.list(review_filter='mine',reviewer_id=actor,reviewers=staff,limit=1,cursor=page['next_cursor'])
    after=store.list(review_filter='open',reviewer_id=actor,reviewers=staff,limit=1,cursor=page['next_cursor'])
    assert {page['claims'][0]['id'],after['claims'][0]['id']}=={first['id'],second['id']}


def test_grouping_keeps_sibling_history_and_invalidates_open_editor(engine):
    from app.return_review_work import ReviewCommand

    _,store,_,(first,second),_=claims(engine,['change_mind','change_mind'])
    route=store.return_standard_route
    store.return_standard_route=None
    actor=str(uuid4())
    staff=[{'id':actor,'name':'합성 총괄','role':'owner'}]
    def evidence(claim):
        return ReviewCommand(request_id=str(uuid4()),case_id=claim['id'],version=0,claim_version=claim['version'],action='evidence',note='합회수 전 회수지 확인')
    store.change_review(second['id'],evidence(second),actor,staff)
    stale=evidence(first)
    store.return_standard_route=route
    act(store,first,'settle_return_freight',pickup_code='WB306-0002',related_claim_ids=[second['id']])
    one,two=[store.review_detail(claim['id'],staff) for claim in (first,second)]
    assert one['events']==two['events'] and len(one['events'])==1
    with pytest.raises(HTTPException,match='409'):
        store.change_review(first['id'],stale,actor,staff)
