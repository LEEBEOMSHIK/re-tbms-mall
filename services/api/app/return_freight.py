"""Apply one standard-region freight deduction per return pickup."""
import json

from fastapi import HTTPException

from .checkout import restricted_region
from .order_reservations import installed
from .return_refund_review import FreightHold
from .return_settlement import FREIGHT_ITEMS, REFUNDS, reserve_refund, sold_item


GROUPS = 'sales_order_return_freight'
CUSTOMER_REASONS = frozenset(('change_mind','size_color'))
PICKUP_FEE = 3000
FREE_SHIPPING_MINIMUM = 50000
MAX_PICKUP_CLAIMS = 50


def initial_deduction(shipping, remaining, already_deducted):
    return PICKUP_FEE if shipping==0 and remaining<FREE_SHIPPING_MINIMUM and not already_deducted else 0


def eligible(claim):
    return (claim['kind']=='return' and claim['reason'] in CUSTOMER_REASONS
            and (claim['status']=='inspected' or claim['status']=='refund_pending' and 'refund_expected_amount' not in claim))


def scope(shipping):
    return tuple(shipping[key] for key in ('postal_code','address','address_detail'))


def ordinary_route(db, claim, verifier):
    if verifier is None:
        return False
    destination = db.execute('SELECT address,postal_code FROM sales_order_shipping WHERE order_id=?', (claim['order_id'],)).fetchone()
    pickup = {key:claim['shipping'][key] for key in ('address','postal_code')}
    return bool(destination and not restricted_region(destination) and not restricted_region(pickup)
                and verifier(dict(destination),pickup))


def candidates(db, claim):
    result = []
    rows = db.execute('''SELECT document FROM order_claims WHERE order_id=? AND id<>?
        AND status IN ('inspected','refund_pending') ORDER BY created_at,id''',(claim['order_id'],claim['id']))
    for (document,) in rows:
        peer = json.loads(document)
        if eligible(peer) and scope(peer['shipping'])==scope(claim['shipping']):
            result.append({key:peer[key] for key in ('id','product_name','color','size','quantity','created_at')})
            if len(result)==MAX_PICKUP_CLAIMS-1:
                break
    return result


def pending_members(db, claim, related_ids):
    members = [claim]
    for identifier in related_ids:
        row = db.execute('SELECT document FROM order_claims WHERE order_id=? AND id=?', (claim['order_id'],identifier)).fetchone()
        peer = json.loads(row['document']) if row else None
        if not peer or not eligible(peer) or scope(peer['shipping'])!=scope(claim['shipping']):
            raise FreightHold('pickup_scope','Combined pickup requires inspected customer-fault returns from the same order and address.')
        members.append(peer)
    return members


def prior_deductions(db, order_id):
    gross, initial = db.execute(f'''SELECT COALESCE(SUM(i.goods_amount),0), COALESCE(MAX(g.initial_shipping_fee),0)
        FROM {GROUPS} g JOIN {FREIGHT_ITEMS} i ON g.anchor_id=i.anchor_id WHERE g.order_id=?''',(order_id,)).fetchone()
    # A historic customer-fault refund without a freight record cannot prove what was already deducted.
    rows = db.execute(f'''SELECT c.document FROM order_claims c WHERE c.order_id=? AND c.status IN ('refunded','refund_pending')
        AND NOT EXISTS(SELECT 1 FROM {FREIGHT_ITEMS} i WHERE i.claim_id=c.id)''',(order_id,))
    for (document,) in rows:
        previous = json.loads(document)
        if previous['reason'] in CUSTOMER_REASONS and (previous['status']=='refunded' or 'refund_expected_amount' in previous):
            raise FreightHold('previous_deduction','Prior return shipping deductions must be reconciled first.')
    return gross,initial


def prepare(db, claim, pickup_code, related_ids, verifier):
    if not eligible(claim) or claim['id'] in related_ids:
        raise HTTPException(409,'A current inspected return and verified standard shipping area are required.')
    if not ordinary_route(db,claim,verifier):
        raise FreightHold('region_unverified','The return needs a verified standard shipping area.')
    members = pending_members(db,claim,related_ids)
    amounts = []
    first_item = None
    for member in members:
        item = sold_item(db,member)
        if item is None:
            raise FreightHold('shipment_unverified','The original shipment and payment must be verified for every return.')
        first_item = first_item or item
        amounts.append(item['unit_price']*member['quantity'])
    db.execute(f'''CREATE TABLE IF NOT EXISTS {GROUPS}(
        anchor_id TEXT PRIMARY KEY REFERENCES {REFUNDS}(claim_id),order_id TEXT NOT NULL REFERENCES sales_orders(id),
        pickup_code TEXT NOT NULL,pickup_fee INTEGER NOT NULL CHECK(pickup_fee=3000),
        initial_shipping_fee INTEGER NOT NULL CHECK(initial_shipping_fee IN (0,3000)),UNIQUE(pickup_code))''')
    db.execute(f'''CREATE TABLE IF NOT EXISTS {FREIGHT_ITEMS}(
        claim_id TEXT PRIMARY KEY REFERENCES order_claims(id),anchor_id TEXT NOT NULL REFERENCES {GROUPS}(anchor_id),
        goods_amount INTEGER NOT NULL CHECK(goods_amount>=0))''')
    db.execute(f'CREATE INDEX IF NOT EXISTS sales_return_freight_members ON {FREIGHT_ITEMS}(anchor_id)')
    if db.execute(f'SELECT 1 FROM {GROUPS} WHERE pickup_code=?',(pickup_code,)).fetchone():
        raise FreightHold('pickup_already_used','This pickup is already settled or awaiting confirmation.')
    gross = sum(amounts)
    previous, already_deducted = prior_deductions(db,claim['order_id'])
    remaining = first_item['goods_total']-previous-gross
    if remaining<0:
        raise FreightHold('approval_limit','Gross returns exceed the original merchandise total.')
    first_fee = initial_deduction(first_item['shipping_total'],remaining,already_deducted)
    net = gross-PICKUP_FEE-first_fee
    if net<=0:
        raise FreightHold('cost_exceeds_goods','A return with shipping costs at or above the goods amount requires manual reconciliation.')
    try:
        reserve_refund(db,claim,first_item,net)
    except HTTPException as issue:
        if issue.status_code!=409:
            raise
        raise FreightHold('approval_limit',issue.detail) from issue
    db.execute(f'INSERT INTO {GROUPS} VALUES(?,?,?,?,?)',(claim['id'],claim['order_id'],pickup_code,PICKUP_FEE,first_fee))
    db.executemany(f'INSERT INTO {FREIGHT_ITEMS} VALUES(?,?,?)',
                   [(member['id'],claim['id'],amount) for member,amount in zip(members,amounts,strict=True)])
    return members,net


def details(db, identifier, admin=False):
    if not installed(db,FREIGHT_ITEMS):
        return None
    row = db.execute(f'''SELECT i.goods_amount AS claim_goods_amount,g.pickup_code,g.pickup_fee,g.initial_shipping_fee,r.amount AS net_amount,
        (SELECT COUNT(*) FROM {FREIGHT_ITEMS} m WHERE m.anchor_id=i.anchor_id) AS claim_count
        FROM {FREIGHT_ITEMS} i JOIN {GROUPS} g ON g.anchor_id=i.anchor_id JOIN {REFUNDS} r ON r.claim_id=i.anchor_id
        WHERE i.claim_id=?''',(identifier,)).fetchone()
    if row is None:
        return None
    result = dict(row)
    if not admin:
        result.pop('pickup_code')
    result['goods_amount'] = row['net_amount']+row['pickup_fee']+row['initial_shipping_fee']
    return result


def member_ids(db, anchor_id):
    if installed(db,FREIGHT_ITEMS):
        rows = db.execute(f'SELECT claim_id FROM {FREIGHT_ITEMS} WHERE anchor_id=?',(anchor_id,)).fetchall()
        if rows:
            return [row['claim_id'] for row in rows]
    return [anchor_id]
