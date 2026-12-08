"""Confirmed SKU allocations and one-time deductions inside the order transaction."""
from uuid import NAMESPACE_OID, uuid5

from fastapi import HTTPException

from .order_reservations import add_event, held_quantities, installed
from .order_cancel_reviews import pending_review


ALLOCATIONS = 'sales_order_stock_allocations'
CANCELLATIONS = 'sales_order_cancellations'
EXCHANGE_ALLOCATIONS = 'sales_order_exchange_allocations'


def stock_commitments(db, sku_ids, now=None):
    sku_ids = tuple(sku_ids)
    held = held_quantities(db, sku_ids, now)
    if not sku_ids:
        return held, {}
    placeholders = ','.join('?' for _ in sku_ids)
    allocated = {}
    if installed(db, ALLOCATIONS):
        active = f'AND NOT EXISTS(SELECT 1 FROM {CANCELLATIONS} c WHERE c.order_id=a.order_id)' if installed(db, CANCELLATIONS) else ''
        allocated.update(db.execute(f'''SELECT l.sku_id,SUM(l.quantity) FROM sales_order_lines l
            JOIN {ALLOCATIONS} a ON a.order_id=l.order_id WHERE a.dispatched_at IS NULL
            AND l.sku_id IN ({placeholders}) {active} GROUP BY l.sku_id''', sku_ids))
    if installed(db, EXCHANGE_ALLOCATIONS):
        for sku, quantity in db.execute(f'''SELECT sku_id,SUM(quantity) FROM {EXCHANGE_ALLOCATIONS}
            WHERE shipped_at IS NULL AND sku_id IN ({placeholders}) GROUP BY sku_id''', sku_ids):
            allocated[sku] = allocated.get(sku, 0) + quantity
    return held, allocated


def committed_quantities(db, sku_ids, now=None):
    held, allocated = stock_commitments(db, sku_ids, now)
    return {sku: held.get(sku, 0) + allocated.get(sku, 0) for sku in held.keys() | allocated.keys()}


def committed_quantity(db, sku_id, now=None):
    return committed_quantities(db, (sku_id,), now).get(sku_id, 0)


def stock_allocation(db, order_id, quantity):
    if installed(db, ALLOCATIONS):
        row = db.execute('SELECT dispatched_at FROM sales_order_stock_allocations WHERE order_id=?', (order_id,)).fetchone()
        if row is not None:
            status = 'deducted' if row['dispatched_at'] is not None else 'released' if allocation_cancelled(db, order_id) else 'allocated'
            return {'stock_allocation': {'status':status, 'quantity':quantity}}
    return {}


def allocation_cancelled(db, order_id):
    return installed(db, CANCELLATIONS) and db.execute(
        f'SELECT 1 FROM {CANCELLATIONS} WHERE order_id=?', (order_id,)).fetchone() is not None


def order_skus(db, order_id):
    rows = db.execute('''SELECT l.sku_id,SUM(l.quantity) AS quantity,s.on_hand,s.version
        FROM sales_order_lines l LEFT JOIN skus s ON s.id=l.sku_id
        WHERE l.order_id=? GROUP BY l.sku_id ORDER BY l.sku_id''', (order_id,)).fetchall()
    if not rows or any(row['version'] is None for row in rows):
        raise HTTPException(409, 'Inventory for the order is incomplete.')
    return rows


def approve_order(db, order_id, *, approval_ref, amount, now, synthetic=False, verified_approved_at=None):
    """Apply a verified, stable provider approval inside SalesOrderStore.transaction()."""
    if not db.in_transaction:
        raise ValueError('Approval requires the order transaction.')
    if not isinstance(approval_ref, str) or not 1 <= len(approval_ref) <= 160 or not approval_ref.strip():
        raise HTTPException(422, 'A stable approval reference is required.')
    order = db.execute('SELECT * FROM sales_orders WHERE id=?', (order_id,)).fetchone()
    if order is None:
        raise HTTPException(404, 'Order not found.')
    if type(amount) is not int or amount != order['grand_total']:
        raise HTTPException(409, 'Approval amount does not match the order total.')
    db.execute('''CREATE TABLE IF NOT EXISTS sales_order_stock_allocations(
        order_id TEXT PRIMARY KEY REFERENCES sales_orders(id), approval_ref TEXT NOT NULL UNIQUE,
        amount INTEGER NOT NULL CHECK(amount>=0), approved_at REAL NOT NULL, dispatched_at REAL)''')
    previous = db.execute('SELECT order_id,approval_ref,amount FROM sales_order_stock_allocations WHERE order_id=? OR approval_ref=?',
                          (order_id,approval_ref)).fetchall()
    if previous:
        if len(previous) == 1 and tuple(previous[0]) == (order_id,approval_ref,amount):
            return
        raise HTTPException(409, 'Approval was already applied or has a different reference.')
    hold = db.execute('SELECT status,expires_at FROM order_reservations WHERE order_id=?', (order_id,)).fetchone() if installed(db) else None
    payment_state = 'pending' if verified_approved_at is None else 'unknown'
    approved_at = now if verified_approved_at is None else verified_approved_at
    if (order['status'],order['payment_status'],order['fulfillment_status']) != ('awaiting_payment',payment_state,'unprepared') or (
        hold is None or hold['status'] != 'held' or hold['expires_at'] <= approved_at or approved_at > now):
        raise HTTPException(409, 'A live unpaid reservation is required for approval.')
    skus = order_skus(db, order_id)
    committed = committed_quantities(db, (sku['sku_id'] for sku in skus), now)
    if any(sku['on_hand'] < committed.get(sku['sku_id'], 0) for sku in skus):
        raise HTTPException(409, 'The reserved inventory is no longer consistent.')
    db.execute('INSERT INTO sales_order_stock_allocations VALUES(?,?,?,?,NULL)', (order_id,approval_ref,amount,approved_at))
    db.execute("UPDATE order_reservations SET status='released' WHERE order_id=?", (order_id,))
    db.execute("UPDATE sales_orders SET status='confirmed',payment_status='succeeded',is_demo=? WHERE id=?",
               (int(synthetic or order['is_demo']),order_id))
    add_event(db,order_id,'합성 결제 승인 및 출고 재고 배정' if synthetic else '결제 승인 및 출고 재고 배정',now)


def deduct_order_stock(db, order, now):
    if not db.in_transaction:
        raise ValueError('Stock deduction requires the order transaction.')
    if pending_review(db,order['id']):
        raise HTTPException(409, 'Carrier handoff is paused while cancellation is reviewed.')
    if not installed(db, ALLOCATIONS):
        return
    order_id = order['id']
    allocation = db.execute('SELECT dispatched_at FROM sales_order_stock_allocations WHERE order_id=?', (order_id,)).fetchone()
    if allocation is None:
        # Earlier paid orders have no reliable allocation record and may already have a sale movement.
        return
    if allocation['dispatched_at'] is not None:
        raise HTTPException(409, 'Stock was already deducted for this shipment.')
    if allocation_cancelled(db, order_id):
        raise HTTPException(409, 'Stock allocation was released for this order.')
    from app.inventory import CatalogStore, MovementCreate

    skus = order_skus(db, order_id)
    db.execute('UPDATE sales_order_stock_allocations SET dispatched_at=? WHERE order_id=?', (now,order_id))
    for sku in skus:
        CatalogStore.apply_movement(db, MovementCreate(sku_id=sku['sku_id'],version=sku['version'],
            delta=-sku['quantity'],reason_code='sale',reason=f"주문 {order['public_number']} 출고",
            request_id=str(uuid5(NAMESPACE_OID,f"sales-dispatch:{order_id}:{sku['sku_id']}"))), stock_at=now)
