"""Reconcile authoritative payment results using the order and stock transaction."""
from dataclasses import dataclass
from datetime import datetime
from typing import Literal, Protocol
from uuid import UUID

from fastapi import Depends, HTTPException, Response

from .order_reservations import add_event, installed, release_expired, timestamp
from .order_stock import ALLOCATIONS, allocation_cancelled, approve_order


TABLE = 'sales_order_payment_recovery'
ACTIONS = ('checking', 'expired', 'failed', 'cancel_pending')


@dataclass(frozen=True)
class PaymentResult:
    state: Literal['unknown', 'failed', 'approved']
    order_id: str | None = None
    amount: int | None = None
    currency: str | None = None
    reference: str | None = None
    approved_at: float | None = None


class ProviderUnavailable(Exception):
    """The provider result is unknown after a transport failure."""


class PaymentProvider(Protocol):
    def lookup(self, order_id: str) -> PaymentResult:
        """Return an authoritative, verified provider observation."""
        ...

    def cancel(self, order_id: str, reference: str, amount: int, key: str) -> bool:
        """Reuse key and return true only for confirmed full cancellation."""
        ...


def record(db, order_id):
    if installed(db, TABLE):
        return db.execute(f'SELECT * FROM {TABLE} WHERE order_id=?', (order_id,)).fetchone()
    return None


def payment_recovery_notice(db, order_id):
    current = record(db, order_id)
    return {'payment_recovery': current['state']} if current else {}


def save(db, order_id, state, now, actor=None, reference=None):
    db.execute(f'''CREATE TABLE IF NOT EXISTS {TABLE}(
        order_id TEXT PRIMARY KEY REFERENCES sales_orders(id),
        state TEXT NOT NULL CHECK(state IN ('checking','approved','failed','cancel_pending','cancelled')),
        reference TEXT UNIQUE, updated_at REAL NOT NULL, actor TEXT)''')
    db.execute(f'''INSERT INTO {TABLE}(order_id,state,reference,updated_at,actor) VALUES(?,?,?,?,?)
        ON CONFLICT(order_id) DO UPDATE SET state=excluded.state,reference=excluded.reference,
        updated_at=excluded.updated_at,actor=excluded.actor''', (order_id, state, reference, now, actor))


def order_and_hold(db, order_id):
    order = db.execute('SELECT * FROM sales_orders WHERE id=?', (order_id,)).fetchone()
    if order is None:
        raise HTTPException(404, 'Order not found.')
    hold = db.execute('SELECT status,expires_at FROM order_reservations WHERE order_id=?', (order_id,)).fetchone() if installed(db) else None
    return order, hold


def snapshot(db, order, hold, enabled):
    if allocation_cancelled(db,order['id']):
        raise HTTPException(409, 'Use the pre-dispatch cancellation to check this order.')
    current = record(db, order['id'])
    if current:
        state = current['state']
    elif hold and order['payment_status'] == 'unknown' and hold['status'] == 'held':
        state = 'checking'
    elif hold and hold['status'] == 'released' and order['status'] in ('expired','cancelled'):
        state = 'expired'
    else:
        raise HTTPException(409, 'This order has no payment recovery to review.')
    return {
        'order_id':order['id'], 'number':order['public_number'], 'amount':order['grand_total'],
        'state':state, 'updated_at':timestamp(current['updated_at']) if current else None, 'is_demo':bool(order['is_demo']),
        'can_check':enabled and state in ACTIONS,
    }


def mark_payment_submitted(orders, order_id, *, synthetic=False):
    """Persist uncertainty before requesting payment from the provider."""
    with orders.transaction() as db:
        now = orders.clock()
        order, hold = order_and_hold(db, order_id)
        current = record(db, order_id)
        if current and current['state'] == 'checking':
            return snapshot(db, order, hold, True)
        if not hold or hold['status'] != 'held' or hold['expires_at'] <= now or (
            order['status'], order['payment_status'], order['fulfillment_status']) != ('awaiting_payment', 'pending', 'unprepared'):
            raise HTTPException(409, 'A live unpaid reservation is required for submission.')
        save(db, order_id, 'checking', now)
        db.execute("UPDATE sales_orders SET payment_status='unknown',is_demo=? WHERE id=?", (int(synthetic or order['is_demo']),order_id))
        add_event(db, order_id, '결제 결과 확인 시작', now)
        return snapshot(db, *order_and_hold(db, order_id), True)


def verify_approval(db, order, result, now):
    approved_at = result.approved_at
    if (type(result.amount) is not int or result.amount != order['grand_total'] or result.currency != 'KRW'
        or not isinstance(result.reference, str) or not result.reference.strip() or len(result.reference) > 160
        or type(approved_at) not in (int, float)
        or not datetime.fromisoformat(order['created_at']).timestamp() <= approved_at <= now):
        raise HTTPException(409, 'Payment observation does not match the order.')
    for table, column in ((TABLE,'reference'), (ALLOCATIONS,'approval_ref')):
        if installed(db, table) and db.execute(f'SELECT 1 FROM {table} WHERE {column}=? AND order_id<>?',
                (result.reference,order['id'])).fetchone():
            raise HTTPException(409, 'Payment reference already belongs to a different order.')


def apply_observation(db, order, hold, state, result, now, actor):
    if result.state == 'unknown':
        return
    order_id = order['id']
    if result.order_id != order_id or result.state not in ('failed','approved'):
        raise HTTPException(409, 'Payment observation does not match the order.')
    if result.state == 'failed':
        if state == 'checking':
            save(db, order_id, 'failed', now, actor)
            db.execute("UPDATE order_reservations SET status='released' WHERE order_id=?", (order_id,))
            db.execute("UPDATE sales_orders SET status='cancelled',payment_status='failed' WHERE id=?", (order_id,))
            add_event(db, order_id, '결제 실패 확인 및 재고 확보 해제', now)
        return
    verify_approval(db, order, result, now)
    if state not in ('checking','expired','failed'):
        if record(db, order_id)['reference'] != result.reference:
            raise HTTPException(409, 'A different approval was already verified for this order.')
        return
    if state == 'checking' and hold['status'] == 'held' and result.approved_at < hold['expires_at']:
        approve_order(db, order_id, approval_ref=result.reference, amount=result.amount,
                      now=now, verified_approved_at=result.approved_at)
        save(db, order_id, 'approved', now, actor, result.reference)
        return
    save(db, order_id, 'cancel_pending', now, actor, result.reference)
    db.execute("UPDATE order_reservations SET status='released' WHERE order_id=?", (order_id,))
    db.execute("""UPDATE sales_orders SET status=CASE WHEN status='awaiting_payment' THEN 'expired' ELSE status END,
                payment_status='unknown' WHERE id=?""", (order_id,))
    add_event(db, order_id, '기한이 지난 결제 승인 확인 및 취소 요청 준비', now)


def read_recovery(orders, order_id, enabled):
    with orders.transaction() as db:
        release_expired(db, orders.clock())
        return snapshot(db, *order_and_hold(db, order_id), enabled)


def reconcile(orders, order_id, provider, actor):
    state = read_recovery(orders, order_id, provider is not None)
    if provider is None:
        raise HTTPException(503, 'Payment provider is not connected.')
    if not state['can_check']:
        return state
    if state['state'] != 'cancel_pending':
        try:
            observation = provider.lookup(order_id)
        except ProviderUnavailable:
            current = read_recovery(orders, order_id, True)
            return current | {'retry': 'lookup'} if current['state'] in ('checking','expired','failed') else current
        with orders.transaction() as db:
            now = orders.clock()
            order, hold = order_and_hold(db, order_id)
            current = snapshot(db, order, hold, True)
            apply_observation(db, order, hold, current['state'], observation, now, actor)
    with orders.transaction() as db:
        current = snapshot(db, *order_and_hold(db, order_id), True)
        if current['state'] != 'cancel_pending':
            return current
        reference = record(db, order_id)['reference']
    # The durable pending state is committed before sending a cancellation.
    # A retry uses the same provider key after a lost response or a restart.
    try:
        confirmed = provider.cancel(order_id, reference, current['amount'], f'payment-recovery:{order_id}')
    except ProviderUnavailable:
        confirmed = False
    with orders.transaction() as db:
        order, hold = order_and_hold(db, order_id)
        current = snapshot(db, order, hold, True)
        if current['state'] != 'cancel_pending':
            return current
        if confirmed is not True:
            return current | {'retry': 'cancel'}
        now = orders.clock()
        save(db, order_id, 'cancelled', now, actor, reference)
        db.execute("UPDATE sales_orders SET payment_status='cancelled' WHERE id=?", (order_id,))
        add_event(db, order_id, '늦은 결제 승인 취소 확인', now)
        return snapshot(db, *order_and_hold(db, order_id), True)


def register_payment_recovery(app, orders, require_admin, provider):
    path = '/api/v1/admin/sales-orders/{order_id}/payment-recovery'

    def staff(response: Response, identity=Depends(require_admin)):
        if not identity['id'] or identity['role'] not in ('owner','support'):
            raise HTTPException(403, 'A named order management account is required.')
        response.headers['Cache-Control'] = 'no-store'
        return identity['id']

    @app.get(path, dependencies=[Depends(staff)])
    def get_payment_recovery(order_id: UUID):
        return read_recovery(orders, str(order_id), provider is not None)

    @app.post(path)
    def check_payment(order_id: UUID, actor=Depends(staff)):
        return reconcile(orders, str(order_id), provider, actor)
