"""Record administrator-confirmed delivery for one consolidated sales shipment."""
import hashlib
import json
from typing import Literal
from uuid import UUID, uuid4

from fastapi import Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .customer import Mutation
from .order_reservations import add_event, installed, timestamp
from .order_stock import deduct_order_stock, stock_allocation
from .order_cancel_reviews import pending_review


class FulfillmentCommand(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    request_id: str
    version: int = Field(ge=0)
    action: Literal['prepare', 'register', 'dispatch', 'deliver']
    carrier: str | None = Field(default=None, max_length=80)
    tracking_number: str | None = Field(default=None, max_length=60, pattern=r'^[A-Za-z0-9][A-Za-z0-9-]*$')
    evidence: str | None = Field(default=None, max_length=240)
    _uuid = field_validator('request_id')(Mutation.valid_uuid.__func__)

    @field_validator('carrier', 'tracking_number', 'evidence', mode='before')
    @classmethod
    def clean_text(cls, value):
        if isinstance(value, str):
            if any(ord(char) < 32 or ord(char) == 127 for char in value) or not value.strip():
                raise ValueError('Enter nonempty delivery information on a single line.')
            return value.strip()
        return value

    @model_validator(mode='after')
    def validate_action(self):
        fields = set(self.model_fields_set) - {'request_id', 'version', 'action'}
        if self.action == 'register':
            if fields != {'carrier', 'tracking_number'} or self.carrier is None or self.tracking_number is None:
                raise ValueError('Carrier and tracking number are required.')
        elif self.action == 'deliver':
            if fields != {'evidence'} or self.evidence is None or len(self.evidence) < 2:
                raise ValueError('Delivery confirmation evidence is required.')
        elif fields:
            raise ValueError('Unexpected fields for this shipment action.')
        return self


RECEIPTS = 'sales_order_fulfillment_receipts'
LABELS = {'prepare':'출고 준비 시작', 'register':'운송장 등록', 'dispatch':'택배사 인계 확인', 'deliver':'배송 완료 확인'}
NEXT_STATE = {'prepare':'preparing', 'register':'preparing', 'dispatch':'shipped', 'deliver':'delivered'}


def snapshot(db, order, *, ignore_cancel_review=False):
    items = db.execute('SELECT SUM(quantity) FROM sales_order_lines WHERE order_id=?', (order['id'],)).fetchone()[0]
    if not items:
        raise HTTPException(503, 'Order items are missing.')
    shipments = db.execute('SELECT id,carrier,tracking_number,status,quantity FROM sales_order_shipments WHERE order_id=?',
                           (order['id'],)).fetchall()
    status = order['fulfillment_status']
    shipment = dict(shipments[0]) if len(shipments) == 1 else None
    compatible = shipment and shipment['status'] == status and shipment['quantity'] == items
    registered = compatible and shipment['carrier'].strip() and shipment['tracking_number'].strip()
    actions = []
    if order['status'] == 'confirmed' and order['payment_status'] == 'succeeded':
        if status == 'unprepared' and not shipments:
            actions = ['prepare']
        if status == 'preparing' and (not shipments or compatible):
            actions = ['register', 'dispatch'] if registered else ['register']
        if status == 'shipped' and registered:
            actions = ['deliver']
    if 'dispatch' in actions and not ignore_cancel_review and pending_review(db,order['id']):
        actions.remove('dispatch')
    version = 0
    if installed(db, RECEIPTS):
        version = db.execute('SELECT COALESCE(MAX(version),0) FROM sales_order_fulfillment_receipts WHERE order_id=?',
                             (order['id'],)).fetchone()[0]
    return {'order_id':order['id'], 'number':order['public_number'], 'item_count':items, 'version':version,
            'fulfillment_status':status, 'shipment':shipment, 'actions':actions, 'is_demo':bool(order['is_demo']),
            **stock_allocation(db,order['id'],items)}


def get_order(db, identifier):
    order = db.execute('SELECT * FROM sales_orders WHERE id=?', (str(identifier),)).fetchone()
    if not order:
        raise HTTPException(404, 'Order not found.')
    return order


def apply_command(orders, identifier, actor, command):
    key = str(identifier)
    payload = json.dumps(command.model_dump(exclude={'request_id'}), sort_keys=True, ensure_ascii=False)
    digest = hashlib.sha256(payload.encode()).hexdigest()
    with orders.transaction() as db:
        order = get_order(db, identifier)
        db.execute('''CREATE TABLE IF NOT EXISTS sales_order_fulfillment_receipts(
            request_id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES sales_orders(id),
            actor_id TEXT NOT NULL, request_hash TEXT NOT NULL, action TEXT NOT NULL, evidence TEXT,
            version INTEGER NOT NULL, recorded_at TEXT NOT NULL, result TEXT NOT NULL,
            UNIQUE(order_id,version))''')
        replay = db.execute('SELECT * FROM sales_order_fulfillment_receipts WHERE request_id=?', (command.request_id,)).fetchone()
        if replay:
            if (replay['order_id'], replay['actor_id'], replay['request_hash']) != (key, actor, digest):
                raise HTTPException(409, 'Shipment request identifier reused.')
            return json.loads(replay['result'])
        before = snapshot(db, order)
        action = command.action
        if before['version'] != command.version or action not in before['actions']:
            raise HTTPException(409, 'Shipment has changed or this action is unavailable.')
        shipment = before['shipment']
        label = LABELS[action]
        now = orders.clock()
        if action == 'register':
            if shipment:
                if (shipment['carrier'], shipment['tracking_number']) == (command.carrier, command.tracking_number):
                    raise HTTPException(409, 'Tracking details are already registered.')
                db.execute('UPDATE sales_order_shipments SET carrier=?,tracking_number=? WHERE id=?',
                           (command.carrier, command.tracking_number, shipment['id']))
                label = '운송장 정정'
            else:
                db.execute('INSERT INTO sales_order_shipments VALUES(?,?,?,?,?,?)',
                           (str(uuid4()), key, command.carrier, command.tracking_number, 'preparing', before['item_count']))
        elif action in ('dispatch', 'deliver'):
            if action == 'dispatch':
                deduct_order_stock(db,order,now)
            db.execute('UPDATE sales_order_shipments SET status=? WHERE id=?', (NEXT_STATE[action], shipment['id']))
        db.execute('UPDATE sales_orders SET fulfillment_status=? WHERE id=?', (NEXT_STATE[action], key))
        add_event(db, key, label, now)
        result = snapshot(db, get_order(db, key)) | {'version':before['version']+1}
        db.execute('INSERT INTO sales_order_fulfillment_receipts VALUES(?,?,?,?,?,?,?,?,?)',
                   (command.request_id, key, actor, digest, action, command.evidence, result['version'],
                    timestamp(now), json.dumps(result, ensure_ascii=False)))
        return result


def register_sales_fulfillment(app, orders, require_admin):
    path = '/api/v1/admin/sales-orders/{order_id}/fulfillment'

    def named_staff(response: Response, identity=Depends(require_admin)):
        if not identity['id'] or identity['role'] not in ('owner', 'support'):
            raise HTTPException(403, 'A named order management account is required.')
        response.headers['Cache-Control'] = 'no-store'
        return identity['id']

    @app.get(path, dependencies=[Depends(named_staff)])
    def get_fulfillment(order_id: UUID):
        with orders.transaction() as db:
            return snapshot(db, get_order(db, order_id))

    @app.post(path)
    def save_fulfillment(order_id: UUID, command: FulfillmentCommand, actor=Depends(named_staff)):
        return apply_command(orders, order_id, actor, command)
