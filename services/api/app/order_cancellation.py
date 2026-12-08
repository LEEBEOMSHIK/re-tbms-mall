"""Cancel a whole allocated order before its handoff to the carrier."""
from typing import Literal
from uuid import UUID

from fastapi import Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

from .customer import Mutation
from .order_cancel_reviews import REVIEWS, initialize_reviews, latest_review, pending_review
from .order_payment_recovery import ProviderUnavailable
from .order_reservations import add_event, installed
from .order_stock import ALLOCATIONS, CANCELLATIONS
from .sales_fulfillment import get_order, snapshot as fulfillment_snapshot


class CancelCommand(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    request_id: str
    version: int = Field(ge=0)
    reason: Literal['customer_request', 'inventory', 'other']
    review_id: str | None = None
    _uuid = field_validator('request_id')(Mutation.valid_uuid.__func__)
    _review_uuid = field_validator('review_id')(lambda v: Mutation.valid_uuid(v) if v is not None else None)


class RefundCheck(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    action: Literal['check']


class ReviewDismissal(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    action: Literal['dismiss']
    review_id: str
    _uuid = field_validator('review_id')(Mutation.valid_uuid.__func__)


def cancellation_record(db, order_id):
    if installed(db,CANCELLATIONS):
        return db.execute(f'SELECT * FROM {CANCELLATIONS} WHERE order_id=?', (order_id,)).fetchone()
    return None


def refund_state(row):
    return {'state':'refund_pending' if row['refunded_amount'] is None else 'refunded',
            'amount':row['amount'], 'refunded_amount':row['refunded_amount']}


def cancellation_notice(db, order_id):
    row = cancellation_record(db, order_id)
    return {'cancellation':refund_state(row)} if row else {}


def eligible(db, order):
    if (order['status'], order['payment_status']) != ('confirmed', 'succeeded') or order['fulfillment_status'] not in ('unprepared','preparing'):
        return None
    if not installed(db, ALLOCATIONS):
        return None
    allocation = db.execute(f'SELECT approval_ref,amount FROM {ALLOCATIONS} WHERE order_id=? AND dispatched_at IS NULL',
                            (order['id'],)).fetchone()
    if not allocation or allocation['amount'] != order['grand_total']:
        return None
    shipment = fulfillment_snapshot(db, order, ignore_cancel_review=True)
    if not shipment['actions'] or db.execute("""SELECT 1 FROM sales_order_shipments
        WHERE order_id=? AND status<>'preparing'""", (order['id'],)).fetchone():
        return None
    return allocation, shipment['version']


def result(order, row, enabled, version=None, review=None):
    state = refund_state(row) if row else {'state':'eligible','amount':order['grand_total'],'refunded_amount':None}
    return {'order_id':order['id'], 'number':order['public_number'], 'is_demo':bool(order['is_demo']),
            **state, 'version':version, 'reason':row['reason'] if row else None,
            'can_act':enabled and state['state']!='refunded',
            **({'review':{'id':review['request_id'], 'state':review['state']}} if review else {})}


def read_cancellation(orders, order_id, enabled):
    with orders.transaction() as db:
        order = get_order(db, order_id)
        row = cancellation_record(db, order_id)
        if row:
            return result(order,row,enabled)
        available = eligible(db, order)
        if not available:
            raise HTTPException(409, 'This order cannot be cancelled before dispatch.')
        return result(order,None,enabled,available[1],latest_review(db,order_id))


def initialize_cancellations(db):
    db.execute(f'''CREATE TABLE IF NOT EXISTS {CANCELLATIONS}(
        order_id TEXT PRIMARY KEY REFERENCES sales_orders(id), approval_ref TEXT NOT NULL UNIQUE,
        request_id TEXT NOT NULL UNIQUE, actor_id TEXT NOT NULL, version INTEGER NOT NULL, reason TEXT NOT NULL,
        amount INTEGER NOT NULL CHECK(amount>=0), requested_at REAL NOT NULL,
        refunded_amount INTEGER CHECK(refunded_amount=amount), confirmed_at REAL, confirmed_by TEXT)''')


def record_cancellation(orders, db, order, actor, request_id, reason, available, review=None):
    allocation, version = available
    order_id = order['id']
    now = orders.clock()
    db.execute(f'''INSERT INTO {CANCELLATIONS}
        (order_id,approval_ref,request_id,actor_id,version,reason,amount,requested_at)
        VALUES(?,?,?,?,?,?,?,?)''', (order_id,allocation['approval_ref'],request_id,actor,version,reason,order['grand_total'],now))
    if review:
        db.execute(f"UPDATE {REVIEWS} SET state='accepted',decided_at=?,actor_id=? WHERE request_id=?",
                   (now,actor,review['request_id']))
    db.execute("UPDATE sales_orders SET status='cancelled',payment_status='unknown' WHERE id=?", (order_id,))
    add_event(db,order_id,'출고 전 주문 취소 및 재고 배정 해제',now)


def paid_cancel_action(db, order, enabled):
    cancellation = cancellation_record(db,order['id'])
    if enabled and cancellation and cancellation['refunded_amount'] is None and cancellation['actor_id']=='customer:'+order['customer_id']:
        return {'paid_refund_retry':True}
    if not eligible(db,order) or pending_review(db,order['id']):
        return {}
    if order['fulfillment_status']=='preparing':
        return {'paid_cancel_action':'review'}
    return {'paid_cancel_action':'direct'} if enabled else {}


def request_paid_cancellation(orders, order_id, customer_id, request_id, provider):
    actor = 'customer:'+customer_id
    with orders.transaction() as db:
        order = get_order(db,order_id)
        if order['customer_id'] != customer_id:
            raise HTTPException(404, 'Order not found.')
        initialize_reviews(db)
        initialize_cancellations(db)
        previous = db.execute(f'SELECT order_id FROM {REVIEWS} WHERE request_id=?', (request_id,)).fetchone()
        if previous:
            if previous['order_id'] != order_id:
                raise HTTPException(409, 'Cancellation request identifier reused.')
            return orders.detail_in_transaction(db,order_id,customer_id,orders.clock())
        previous = db.execute(f'SELECT * FROM {CANCELLATIONS} WHERE request_id=?', (request_id,)).fetchone()
        if previous:
            if (previous['order_id'],previous['actor_id']) != (order_id,actor):
                raise HTTPException(409, 'Cancellation request identifier reused.')
        else:
            available = eligible(db,order)
            if not available or pending_review(db,order_id):
                raise HTTPException(409, 'The order or shipment has changed.')
            if order['fulfillment_status']=='preparing':
                now = orders.clock()
                db.execute(f"INSERT INTO {REVIEWS}(request_id,order_id,state,requested_at) VALUES(?,?,'pending',?)",
                           (request_id,order_id,now))
                add_event(db,order_id,'고객의 주문 취소 확인 요청',now)
                return orders.detail_in_transaction(db,order_id,customer_id,now)
            if provider is None:
                raise HTTPException(503, 'Payment provider is not connected.')
            record_cancellation(orders,db,order,actor,request_id,'customer_request',available)
    if provider is not None:
        confirm_refund(orders,order_id,actor,provider)
    return orders.detail(order_id,customer_id)


def dismiss_review(orders, order_id, review_id, actor, enabled):
    with orders.transaction() as db:
        order = get_order(db,order_id)
        review = latest_review(db,order_id)
        if not review or review['request_id']!=review_id or review['state']=='accepted':
            raise HTTPException(409, 'Cancellation review has changed.')
        available = eligible(db,order)
        if not available:
            if review['state']=='dismissed':
                return result(order,None,False,fulfillment_snapshot(db,order)['version'],review)
            raise HTTPException(409, 'The order or shipment has changed.')
        if review['state']=='pending':
            now = orders.clock()
            db.execute(f"UPDATE {REVIEWS} SET state='dismissed',decided_at=?,actor_id=? WHERE request_id=?",
                       (now,actor,review_id))
            add_event(db,order_id,'관리자 취소 확인 완료 및 출고 계속',now)
        return result(order,None,enabled,available[1],latest_review(db,order_id))


def recheck_customer_refund(orders, order_id, customer_id, provider):
    actor = 'customer:'+customer_id
    with orders.transaction() as db:
        order = get_order(db,order_id)
        if order['customer_id']!=customer_id:
            raise HTTPException(404, 'Order not found.')
        row = cancellation_record(db,order_id)
        if not row or row['actor_id']!=actor:
            raise HTTPException(409, 'This cancellation is handled by staff.')
    confirm_refund(orders,order_id,actor,provider)
    return orders.detail(order_id,customer_id)


def cancel_before_dispatch(orders, order_id, actor, command, provider):
    if provider is None:
        raise HTTPException(503, 'Payment provider is not connected.')
    with orders.transaction() as db:
        order = get_order(db, order_id)
        initialize_cancellations(db)
        previous = db.execute(f'SELECT * FROM {CANCELLATIONS} WHERE request_id=?', (command.request_id,)).fetchone()
        if previous:
            review = latest_review(db,order_id)
            accepted_id = review['request_id'] if review and review['state']=='accepted' else None
            if (previous['order_id'],previous['actor_id'],previous['version'],previous['reason'],accepted_id) != (
                order_id,actor,command.version,command.reason,command.review_id):
                raise HTTPException(409, 'Cancellation request identifier reused.')
        else:
            available = eligible(db, order)
            review = pending_review(db,order_id)
            review_id = review['request_id'] if review else None
            if not available or available[1] != command.version or command.review_id!=review_id or (review and command.reason!='customer_request'):
                raise HTTPException(409, 'The order or shipment has changed.')
            record_cancellation(orders,db,order,actor,command.request_id,command.reason,available,review)
    return confirm_refund(orders,order_id,actor,provider)


def confirm_refund(orders, order_id, actor, provider):
    if provider is None:
        raise HTTPException(503, 'Payment provider is not connected.')
    with orders.transaction() as db:
        order = get_order(db, order_id)
        row = cancellation_record(db, order_id)
        if not row:
            raise HTTPException(409, 'Refund has not been requested.')
        if row['refunded_amount'] is not None:
            return result(order,row,True)
    try:
        confirmed = provider.cancel(order_id,row['approval_ref'],row['amount'],f'pre-dispatch:{order_id}')
    except ProviderUnavailable:
        confirmed = False
    with orders.transaction() as db:
        order = get_order(db, order_id)
        row = cancellation_record(db,order_id)
        if confirmed is True and row['refunded_amount'] is None:
            now = orders.clock()
            db.execute(f'UPDATE {CANCELLATIONS} SET refunded_amount=amount,confirmed_at=?,confirmed_by=? WHERE order_id=?',
                       (now,actor,order_id))
            db.execute("UPDATE sales_orders SET payment_status='cancelled' WHERE id=?", (order_id,))
            add_event(db,order_id,'출고 전 전액 환불 확인',now)
            row = cancellation_record(db,order_id)
        return result(order,row,True)


def register_order_cancellation(app, orders, require_admin, provider):
    path = '/api/v1/admin/sales-orders/{order_id}/cancellation'

    def staff(response: Response, identity=Depends(require_admin)):
        if not identity['id'] or identity['role'] not in ('owner','support'):
            raise HTTPException(403, 'A named order management account is required.')
        response.headers['Cache-Control'] = 'no-store'
        return identity['id']

    @app.get(path, dependencies=[Depends(staff)])
    def get_cancellation(order_id: UUID):
        return read_cancellation(orders,str(order_id),provider is not None)

    @app.post(path)
    def save_cancellation(order_id: UUID, body: CancelCommand | RefundCheck | ReviewDismissal, actor=Depends(staff)):
        if isinstance(body,ReviewDismissal):
            return dismiss_review(orders,str(order_id),body.review_id,actor,provider is not None)
        if isinstance(body,RefundCheck):
            return confirm_refund(orders,str(order_id),actor,provider)
        return cancel_before_dispatch(orders,str(order_id),actor,body,provider)
