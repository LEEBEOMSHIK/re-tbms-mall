"""Return SKU receipts and confirmed partial refund amounts."""
from dataclasses import dataclass
import json
from typing import Protocol
from uuid import NAMESPACE_OID, uuid5

from fastapi import HTTPException

from .inventory import CatalogStore, MovementCreate
from .order_reservations import installed
from .order_stock import ALLOCATIONS
from .return_refund_review import RefundMismatch

REFUNDS = 'sales_order_return_refunds'
FREIGHT_ITEMS = 'sales_order_return_freight_items'


@dataclass(frozen=True)
class RefundReceipt:
    order_id: str
    approval_ref: str
    amount: int
    currency: str
    key: str
    refund_ref: str


class ReturnRefundProvider(Protocol):
    def __call__(self, order_id: str, approval_ref: str, amount: int, key: str) -> RefundReceipt | None:
        """Return the provider-verified receipt for this key, or None while uncertain.

        An adapter that submits a refund must use the key with the payment provider
        so concurrent checks and retries refer to the same transaction.
        """
        ...


def sold_item(db, claim):
    if not installed(db, ALLOCATIONS):
        return None
    item = db.execute(f"""SELECT l.sku_id,l.unit_price,s.version,s.is_active,o.goods_total,o.shipping_total,o.grand_total,
        a.amount AS paid_amount,a.approval_ref
        FROM sales_order_lines l JOIN sales_orders o ON o.id=l.order_id
        JOIN {ALLOCATIONS} a ON a.order_id=o.id LEFT JOIN skus s ON s.id=l.sku_id
        WHERE l.id=? AND o.id=? AND a.dispatched_at IS NOT NULL AND o.payment_status='succeeded'""",
        (claim['line_id'],claim['order_id'])).fetchone()
    if not item or item['paid_amount']!=item['grand_total']:
        return None
    key = str(uuid5(NAMESPACE_OID,f"sales-dispatch:{claim['order_id']}:{item['sku_id']}"))
    shipped = db.execute("""SELECT 1 FROM movements WHERE request_id=? AND sku_id=? AND reason_code='sale' AND delta<0""",
                         (key,item['sku_id'])).fetchone()
    return item if shipped else None


def restockable(db, claim):
    item = sold_item(db,claim)
    return bool(item and item['is_active'])


def record_inspection(db, claim, quantity):
    if quantity > claim['quantity']:
        raise HTTPException(422,'Saleable quantity exceeds the returned quantity.')
    if quantity:
        item = sold_item(db,claim)
        if not item or not item['is_active']:
            raise HTTPException(409,'Active original SKU and verified shipment deduction are required.')
        CatalogStore.apply_movement(db,MovementCreate(sku_id=item['sku_id'],version=item['version'],delta=quantity,
            reason_code='adjust_in',reason=f"반품 검수 재입고 {claim['id']}",
            request_id=str(uuid5(NAMESPACE_OID,f"return-restock:{claim['id']}"))))
    return {'saleable_quantity':quantity,'restocked_quantity':quantity}


def refund_total(db, order_id, include_pending=False):
    if not installed(db,'order_claims'):
        return 0
    total = 0
    legacy = ''
    if installed(db,REFUNDS):
        states = '' if include_pending else ' AND refund_ref IS NOT NULL'
        total = db.execute(f'SELECT COALESCE(SUM(amount),0) FROM {REFUNDS} WHERE order_id=?'+states,(order_id,)).fetchone()[0]
        legacy = f' AND NOT EXISTS(SELECT 1 FROM {REFUNDS} r WHERE r.claim_id=order_claims.id)'
    if installed(db,FREIGHT_ITEMS):
        legacy += f' AND NOT EXISTS(SELECT 1 FROM {FREIGHT_ITEMS} i WHERE i.claim_id=order_claims.id)'
    for row in db.execute("SELECT document FROM order_claims WHERE order_id=? AND status='refunded'"+legacy,(order_id,)):
        amount = json.loads(row['document']).get('refund_amount')
        if type(amount) is not int or amount < 0:
            raise HTTPException(503,'Legacy confirmed refund amount is missing.')
        total += amount
    return total


def prepare_refund(db, claim):
    if claim['reason'] not in ('defective','wrong_item'):
        return None
    item = sold_item(db,claim)
    if not item:
        return None
    amount = item['unit_price']*claim['quantity']
    if amount <= 0:
        return None
    allocated = refund_total(db,claim['order_id'],include_pending=True)+amount
    if allocated > item['paid_amount']:
        raise HTTPException(409,'Refund exceeds the approved order amount.')
    # Seller-fault merchandise settlement can run without deciding original freight.
    if item['shipping_total'] and allocated >= item['goods_total']:
        return None
    reserve_refund(db,claim,item,amount)
    return amount


def reserve_refund(db, claim, item, amount):
    if refund_total(db,claim['order_id'],include_pending=True)+amount > item['paid_amount']:
        raise HTTPException(409,'Refund exceeds the approved order amount.')
    db.execute(f'''CREATE TABLE IF NOT EXISTS {REFUNDS}(
        claim_id TEXT PRIMARY KEY REFERENCES order_claims(id), order_id TEXT NOT NULL REFERENCES sales_orders(id),
        approval_ref TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), refund_key TEXT NOT NULL UNIQUE,
        refund_ref TEXT UNIQUE, confirmed_at TEXT)''')
    db.execute(f'CREATE INDEX IF NOT EXISTS sales_return_refund_order ON {REFUNDS}(order_id)')
    db.execute(f'''INSERT INTO {REFUNDS}(claim_id,order_id,approval_ref,amount,refund_key)
        VALUES(?,?,?,?,?)''',(claim['id'],claim['order_id'],item['approval_ref'],amount,'return-refund:'+claim['id']))


def refund_record(db, claim_id):
    if installed(db,REFUNDS):
        if installed(db,FREIGHT_ITEMS):
            member = db.execute(f'SELECT anchor_id FROM {FREIGHT_ITEMS} WHERE claim_id=?',(claim_id,)).fetchone()
            if member:
                claim_id = member['anchor_id']
        return db.execute(f'SELECT * FROM {REFUNDS} WHERE claim_id=?',(claim_id,)).fetchone()
    return None


def confirm_receipt(db, pending, receipt, timestamp):
    expected = (pending['order_id'],pending['approval_ref'],'KRW',pending['refund_key'])
    if (not isinstance(receipt,RefundReceipt) or type(receipt.amount) is not int or not 0<=receipt.amount<=9007199254740991
        or (receipt.order_id,receipt.approval_ref,receipt.currency,receipt.key)!=expected
        or not isinstance(receipt.refund_ref,str) or not receipt.refund_ref.strip() or len(receipt.refund_ref)>160):
        raise RefundMismatch('Refund receipt does not match the prepared transaction.')
    if pending['refund_ref'] is not None:
        if pending['refund_ref']!=receipt.refund_ref:
            raise RefundMismatch('A different receipt was already confirmed for this return.')
    owner = db.execute(f'SELECT claim_id FROM {REFUNDS} WHERE refund_ref=?',(receipt.refund_ref,)).fetchone()
    if owner and owner['claim_id']!=pending['claim_id']:
        raise RefundMismatch('Refund receipt belongs to a different return.')
    if receipt.amount!=pending['amount']:
        raise RefundMismatch('Refund amount does not match the prepared transaction.',receipt.amount)
    if pending['refund_ref'] is not None:
        return
    paid = db.execute('SELECT amount FROM sales_order_stock_allocations WHERE order_id=? AND approval_ref=?',
                      (pending['order_id'],pending['approval_ref'])).fetchone()
    if not paid or refund_total(db,pending['order_id'],include_pending=True)>paid['amount']:
        raise HTTPException(409,'Refund exceeds the approved order amount.')
    db.execute(f'UPDATE {REFUNDS} SET refund_ref=?,confirmed_at=? WHERE claim_id=?',
               (receipt.refund_ref,timestamp,pending['claim_id']))
