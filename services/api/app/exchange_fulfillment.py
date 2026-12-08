"""Reserve replacement stock and record verified exchange freight and handoff."""
from dataclasses import dataclass
from typing import Protocol
from uuid import NAMESPACE_OID, uuid5

from fastapi import HTTPException

from .checkout import restricted_region
from .inventory import CatalogStore, MovementCreate
from .order_reservations import installed
from .order_stock import EXCHANGE_ALLOCATIONS, committed_quantity


EXCHANGE_ACTIONS = frozenset(('queue_exchange','check_exchange_fee','register_exchange_shipment','dispatch_exchange','release_exchange'))
NO_NOTE_ACTIONS = frozenset(('check_exchange_fee','register_exchange_shipment','dispatch_exchange'))
SELLER_REASONS = frozenset(('defective','wrong_item'))


@dataclass(frozen=True)
class ExchangeFeeReceipt:
    claim_id: str
    order_id: str
    amount: int
    currency: str
    key: str
    payment_ref: str


class ExchangeFeeProvider(Protocol):
    def __call__(self, claim_id: str, order_id: str, amount: int, key: str) -> ExchangeFeeReceipt | None:
        """Look up an already approved fee for this key, or return None while unconfirmed."""
        ...


def allocation(db, claim_id):
    if installed(db, EXCHANGE_ALLOCATIONS):
        return db.execute(f'SELECT * FROM {EXCHANGE_ALLOCATIONS} WHERE claim_id=?', (claim_id,)).fetchone()
    return None


def target_sku(db, claim):
    return db.execute('''SELECT t.id,t.on_hand,t.version FROM sales_order_lines l
        JOIN skus original ON original.id=l.sku_id JOIN skus t ON t.product_id=original.product_id
        WHERE l.id=? AND l.order_id=? AND t.id=? AND t.is_active=1 AND t.color=? AND t.size=?''',
        (claim['line_id'],claim['order_id'],claim['target_sku_id'],claim['target_color'],claim['target_size'])).fetchone()


def stock_available(db, claim, now):
    sku = target_sku(db,claim)
    return bool(sku and sku['on_hand']-committed_quantity(db,sku['id'],now)>=claim['quantity'])


def fee_for(db, claim, standard_route):
    if claim['reason'] in SELLER_REASONS:
        return 0
    destination = db.execute('SELECT address,postal_code FROM sales_order_shipping WHERE order_id=?',
                             (claim['order_id'],)).fetchone()
    pickup = {key:claim['shipping'][key] for key in ('address','postal_code')}
    if (not destination or restricted_region(destination) or restricted_region(pickup)
        or standard_route is None or not standard_route(dict(destination),pickup)):
        return None
    # Multiple claims may share pickup. Resolve the fee outside this single-claim quote.
    other = db.execute(f'''SELECT 1 FROM order_claims
        WHERE order_id=? AND id<>? AND status NOT IN ('rejected','withdrawn','refunded','exchange_shipped')
        UNION ALL SELECT 1 FROM {EXCHANGE_ALLOCATIONS} WHERE order_id=? AND fee_amount>0 LIMIT 1''',
        (claim['order_id'],claim['id'],claim['order_id'])).fetchone()
    return None if other else 6000


def reserve(db, claim, now, standard_route):
    if not stock_available(db,claim,now):
        raise HTTPException(409,'Replacement SKU is unavailable for the requested quantity.')
    db.execute(f'''CREATE TABLE IF NOT EXISTS {EXCHANGE_ALLOCATIONS}(
        claim_id TEXT PRIMARY KEY REFERENCES order_claims(id),order_id TEXT NOT NULL REFERENCES sales_orders(id),
        sku_id TEXT NOT NULL REFERENCES skus(id),quantity INTEGER NOT NULL CHECK(quantity>0),
        fee_amount INTEGER CHECK(fee_amount>=0), fee_ref TEXT UNIQUE, carrier TEXT,tracking_number TEXT,shipped_at TEXT)''')
    db.execute(f'''CREATE INDEX IF NOT EXISTS sales_exchange_active_sku ON {EXCHANGE_ALLOCATIONS}(sku_id)
        WHERE shipped_at IS NULL''')
    db.execute(f'''INSERT INTO {EXCHANGE_ALLOCATIONS}(claim_id,order_id,sku_id,quantity,fee_amount)
        VALUES(?,?,?,?,?)''', (claim['id'],claim['order_id'],claim['target_sku_id'],claim['quantity'],fee_for(db,claim,standard_route)))


def snapshot(row, admin):
    fee = row['fee_amount']
    status = 'review' if fee is None else 'not_required' if fee==0 else 'confirmed' if row['fee_ref'] else 'awaiting'
    visible_tracking = admin or row['shipped_at'] is not None
    return {'fee_amount':fee,'fee_status':status,'carrier':row['carrier'] if visible_tracking else None,
            'tracking_number':row['tracking_number'] if visible_tracking else None,'shipped_at':row['shipped_at']}


def confirm_fee(db, row, receipt):
    expected = (row['claim_id'],row['order_id'],row['fee_amount'],'KRW','exchange-fee:'+row['claim_id'])
    if (not isinstance(receipt,ExchangeFeeReceipt) or type(receipt.amount) is not int
        or (receipt.claim_id,receipt.order_id,receipt.amount,receipt.currency,receipt.key)!=expected
        or not isinstance(receipt.payment_ref,str) or not receipt.payment_ref.strip() or len(receipt.payment_ref)>160):
        raise HTTPException(409,'Exchange fee receipt does not match the expected payment.')
    if row['fee_ref'] is not None:
        if row['fee_ref']!=receipt.payment_ref:
            raise HTTPException(409,'A different fee receipt was already confirmed for this exchange.')
        return False
    owner = db.execute(f'SELECT claim_id FROM {EXCHANGE_ALLOCATIONS} WHERE fee_ref=?',(receipt.payment_ref,)).fetchone()
    if owner:
        raise HTTPException(409,'Fee receipt belongs to a different exchange.')
    db.execute(f'UPDATE {EXCHANGE_ALLOCATIONS} SET fee_ref=? WHERE claim_id=?', (receipt.payment_ref,row['claim_id']))
    return True


def register_shipment(db, claim, carrier, tracking_number):
    db.execute(f'UPDATE {EXCHANGE_ALLOCATIONS} SET carrier=?,tracking_number=? WHERE claim_id=?',
               (carrier,tracking_number,claim['id']))


def release(db, claim):
    db.execute(f'DELETE FROM {EXCHANGE_ALLOCATIONS} WHERE claim_id=?', (claim['id'],))


def dispatch(db, claim, now, timestamp):
    sku = target_sku(db,claim)
    if not sku:
        raise HTTPException(409,'Replacement option changed after stock was reserved.')
    # Release this allocation inside the same transaction before applying the stock deduction.
    db.execute(f'UPDATE {EXCHANGE_ALLOCATIONS} SET shipped_at=? WHERE claim_id=?', (timestamp,claim['id']))
    CatalogStore.apply_movement(db, MovementCreate(sku_id=sku['id'],version=sku['version'],delta=-claim['quantity'],
        reason_code='other_out',reason='교환 출고 '+claim['id'],
        request_id=str(uuid5(NAMESPACE_OID,'exchange-dispatch:'+claim['id']))),stock_at=now)
