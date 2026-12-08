"""Private return and exchange intake and settlement."""
import base64
import binascii
import hashlib
import json
from contextlib import contextmanager
from datetime import date, datetime, timezone, timedelta
from io import BytesIO
from typing import Literal
from uuid import uuid4

from fastapi import Depends, Header, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from PIL import Image, UnidentifiedImageError
from starlette.responses import JSONResponse

from .checkout import Shipping
from . import exchange_fulfillment as exchange
from . import return_freight as freight
from . import return_refund_review as review
from . import return_review_work as work
from .customer import Mutation
from .sales_orders import SalesOrderStore, encode_cursor, decode_cursor
from .order_stock import committed_quantities
from .order_payment_recovery import ProviderUnavailable
from .sales_fulfillment import FulfillmentCommand
from .return_settlement import confirm_receipt, prepare_refund, record_inspection, refund_record, restockable, sold_item

Status = Literal['requested','reviewing','collection_pending','received','inspected','refund_pending','refunded','exchange_pending','exchange_shipped','conversion_requested','rejected','withdrawn']
Action = Literal['review','approve_collection','receive','inspect','queue_refund','settle_return_freight','check_refund','queue_exchange','check_exchange_fee','register_exchange_shipment','dispatch_exchange','release_exchange','reject','request_conversion','withdraw','convert_return']
MAX_BODY = 9 * 1024 * 1024
SUMMARY = ('id','order_id','order_number','line_id','kind','status','quantity','reason','product_name','color','size','version','created_at','updated_at')

class ClaimCreate(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    request_id: str
    order_id: str
    line_id: str
    kind: Literal['return','exchange']
    quantity: int = Field(ge=1,le=1000000)
    reason: Literal['change_mind','size_color','defective','wrong_item']
    description: str = Field(min_length=10,max_length=2000)
    received_date: str = Field(pattern=r'^\d{4}-\d{2}-\d{2}$')
    shipping: Shipping
    target_sku_id: str | None = Field(default=None,max_length=128)
    photos: list[str] = Field(default_factory=list,max_length=3)
    _uuid = field_validator('request_id','order_id','line_id')(Mutation.valid_uuid.__func__)

    @field_validator('description')
    @classmethod
    def description_clean(cls,value):
        if len(value.strip()) < 10:
            raise ValueError('Please describe the reason in at least 10 characters.')
        return value.strip()

    @model_validator(mode='after')
    def kind_fields(self):
        if (self.kind == 'exchange') != bool(self.target_sku_id):
            raise ValueError('Only an exchange requires a target SKU.')
        try:
            date.fromisoformat(self.received_date)
        except ValueError:
            raise ValueError('Invalid received date.') from None
        return self

class ClaimAction(BaseModel):
    model_config = ConfigDict(extra='forbid',strict=True)
    request_id: str
    version: int = Field(ge=1)
    action: Action
    note: str = Field(default='',max_length=2000)
    saleable_quantity: int | None = Field(default=None,ge=0)
    carrier: str | None = None
    tracking_number: str | None = None
    pickup_code: str | None = Field(default=None,max_length=80,pattern=r'^[A-Z0-9][A-Z0-9-]{2,79}$')
    related_claim_ids: list[str] = Field(default_factory=list,max_length=freight.MAX_PICKUP_CLAIMS-1)
    _uuid = field_validator('request_id')(Mutation.valid_uuid.__func__)

    @field_validator('pickup_code',mode='before')
    @classmethod
    def clean_pickup(cls,value):
        return value.strip().upper() if isinstance(value,str) and value.isascii() else value

    @model_validator(mode='after')
    def shipment_fields(self):
        if self.action=='register_exchange_shipment':
            validated=FulfillmentCommand(request_id=self.request_id,version=self.version,action='register',
                                         carrier=self.carrier,tracking_number=self.tracking_number)
            self.carrier,self.tracking_number=validated.carrier,validated.tracking_number
        elif self.model_fields_set & {'carrier','tracking_number'}:
            raise ValueError('Tracking details require shipment registration.')
        if self.action=='settle_return_freight':
            if self.pickup_code is None:
                raise ValueError('A verified pickup identifier is required.')
            identifiers = [Mutation.valid_uuid(value) for value in self.related_claim_ids]
            if len(set(identifiers))!=len(identifiers):
                raise ValueError('A return can only appear once in the same pickup.')
            self.related_claim_ids=sorted(identifiers)
        elif self.model_fields_set & {'pickup_code','related_claim_ids'}:
            raise ValueError('Pickup details require return freight settlement.')
        return self

def clean_photo(value):
    try:
        prefix, encoded = value.split(',',1)
        if prefix not in ('data:image/png;base64','data:image/jpeg;base64') or len(encoded)>2800000:
            raise ValueError()
        raw=base64.b64decode(encoded,validate=True)
        if len(raw)>2*1024*1024:
            raise ValueError()
        with Image.open(BytesIO(raw)) as photo:
            if photo.format not in ('PNG','JPEG') or photo.width>4096 or photo.height>4096 or photo.width*photo.height>16000000 or getattr(photo,'n_frames',1)!=1:
                raise ValueError()
            photo.load()
            # A newly constructed pixel image carries no EXIF, text or ICC metadata.
            pixels=photo.convert('RGBA')
            sanitized=Image.frombytes('RGBA',pixels.size,pixels.tobytes())
            out=BytesIO(); sanitized.save(out,format='PNG')
            if out.tell()>2*1024*1024:
                raise ValueError()
            return 'data:image/png;base64,'+base64.b64encode(out.getvalue()).decode()
    except (ValueError,binascii.Error,OSError,UnidentifiedImageError,Image.DecompressionBombError):
        raise HTTPException(422,'Photos must be single PNG/JPEG images, at most 2 MiB and 4096 px.') from None

def actions(claim, can_check_refund=False, can_check_fee=False):
    status,kind=claim['status'],claim['kind']
    customer=[]; admin=[]
    if status in ('requested','reviewing') or (status=='conversion_requested' and claim.get('conversion_from')=='reviewing'): customer.append('withdraw')
    if status=='conversion_requested': customer.append('convert_return')
    if status=='requested': admin=['review']
    if status=='reviewing': admin=['approve_collection','reject']
    if status=='collection_pending': admin=['receive']
    if status=='received': admin=['inspect']
    if status=='inspected': admin=['queue_refund' if kind=='return' else 'queue_exchange']
    if status=='exchange_pending':
        fulfillment=claim.get('exchange')
        if fulfillment is None:
            admin=['queue_exchange','request_conversion']
        elif fulfillment['fee_status'] in ('not_required','confirmed'):
            admin=['dispatch_exchange','register_exchange_shipment'] if fulfillment['tracking_number'] else ['register_exchange_shipment']
        elif fulfillment['fee_status']=='awaiting' and can_check_fee:
            admin=['check_exchange_fee']
        if fulfillment and fulfillment['fee_status'] in ('review','not_required') and not fulfillment['tracking_number']:
            admin.append('release_exchange')
    if status=='refund_pending' and can_check_refund and 'refund_expected_amount' in claim: admin=['check_refund']
    if status in ('reviewing','received','inspected') and kind=='exchange': admin.append('request_conversion')
    return {'customer_actions':customer,'admin_actions':admin}

class ClaimStore:
    def __init__(self,catalog,refund_provider=None,exchange_fee_provider=None,exchange_standard_route=None,return_standard_route=None):
        self.orders=SalesOrderStore(catalog)
        self.refund_provider=refund_provider
        self.exchange_fee_provider=exchange_fee_provider
        self.exchange_standard_route=exchange_standard_route
        self.return_standard_route=return_standard_route

    @contextmanager
    def transaction(self):
        with self.orders.transaction() as db:
            db.execute('''CREATE TABLE IF NOT EXISTS order_claims(id TEXT PRIMARY KEY,customer_id TEXT NOT NULL,
                order_id TEXT NOT NULL REFERENCES sales_orders(id),line_id TEXT NOT NULL REFERENCES sales_order_lines(id),
                status TEXT NOT NULL,quantity INTEGER NOT NULL CHECK(quantity>0),created_at TEXT NOT NULL,document TEXT NOT NULL)''')
            db.execute('CREATE INDEX IF NOT EXISTS order_claims_owner ON order_claims(customer_id,created_at,id)')
            db.execute('CREATE INDEX IF NOT EXISTS order_claims_line ON order_claims(line_id,status)')
            db.execute('''CREATE TABLE IF NOT EXISTS order_claim_requests(actor TEXT NOT NULL,request_id TEXT NOT NULL,
                payload_hash TEXT NOT NULL,response TEXT NOT NULL,PRIMARY KEY(actor,request_id))''')
            yield db

    def read(self,db,identifier,customer_id=None):
        row=db.execute('SELECT * FROM order_claims WHERE id=?',(identifier,)).fetchone()
        if row is None or (customer_id is not None and row['customer_id']!=customer_id):
            raise HTTPException(404,'Claim not found.')
        result={'product_type':'apparel', **json.loads(row['document'])}
        if customer_id is None and result['kind']=='return' and result['status']=='received':
            result['restock_allowed']=restockable(db,result)
        if result['kind']=='exchange' and result['status'] in ('inspected','exchange_pending','exchange_shipped'):
            allocation=exchange.allocation(db,identifier)
            if allocation:
                result['exchange']=exchange.snapshot(allocation,customer_id is None)
            elif customer_id is None:
                result['exchange_stock_available']=exchange.stock_available(db,result,self.orders.clock())
        available_actions=actions(result,customer_id is None and self.refund_provider is not None,
                                  customer_id is None and self.exchange_fee_provider is not None)
        if result['kind']=='return':
            settlement=freight.details(db,identifier,customer_id is None)
            if settlement:
                result['return_freight']=settlement
            hold,can_quote=self.freight_review(db,result)
            if can_quote and customer_id is None:
                result['return_freight_candidates']=freight.candidates(db,result)
                available_actions['admin_actions']=['settle_return_freight']
            if hold:
                result['return_freight_hold' if customer_id is None else 'refund_review_pending']=hold if customer_id is None else True
            if customer_id is None and result['status'] in ('refund_pending','refunded'):
                pending=refund_record(db,identifier)
                if pending:
                    result['refund_checks']=review.recent_checks(db,pending['claim_id'])
        if customer_id is not None:
            available_actions['admin_actions']=[action for action in available_actions['admin_actions'] if action not in exchange.EXCHANGE_ACTIONS]
        return result | available_actions

    def freight_review(self,db,claim):
        if freight.eligible(claim):
            if not freight.ordinary_route(db,claim,self.return_standard_route):
                return 'region_unverified',False
            if not sold_item(db,claim):
                return 'shipment_unverified',False
            return review.saved_hold(db,claim['id']),True
        if claim['kind']=='return' and claim['status']=='refund_pending' and 'refund_expected_amount' not in claim:
            item=sold_item(db,claim)
            return ('shipment_unverified' if not item else 'cost_exceeds_goods' if not item['unit_price'] else 'original_shipping_review'),False
        return None,False

    def review_detail(self,identifier,reviewers):
        staff=work.reviewers_by_id(reviewers)
        with self.transaction() as db:
            claim=self.read(db,identifier)
            data=work.case(db,claim,claim.get('return_freight_hold'),staff)
            return work.detail(db,identifier,data,staff)|{'order_number':claim['order_number'],'product_name':claim['product_name']}

    def change_review(self,identifier,command,actor_id,reviewers):
        staff=work.reviewers_by_id(reviewers)
        with self.transaction() as db:
            claim=self.read(db,identifier)
            data=work.case(db,claim,claim.get('return_freight_hold'),staff)
            return work.change(db,identifier,command,actor_id,data,staff)|{'order_number':claim['order_number'],'product_name':claim['product_name']}

    def staff_detail(self,identifier,reviewers):
        staff=work.reviewers_by_id(reviewers)
        with self.transaction() as db:
            claim=self.read(db,identifier)
            if claim['kind']=='return':
                data=work.case(db,claim,claim.get('return_freight_hold'),staff)
                if data['kind'] or work.has_history(db,data['case_id']):
                    claim['review_work']={k:data[k] for k in work.SUMMARY}
                    claim['review_work_events']=work.detail(db,identifier,data,{})['events']
            return claim

    def detail(self,identifier,customer_id=None):
        with self.transaction() as db: return self.read(db,identifier,customer_id)

    @staticmethod
    def remaining(db,line):
        used=db.execute("SELECT COALESCE(SUM(quantity),0) FROM order_claims WHERE line_id=? AND status NOT IN ('rejected','withdrawn')",(line['id'],)).fetchone()[0]
        return max(0,line['quantity']-used)

    @staticmethod
    def options(db,line):
        skus = db.execute('''SELECT id AS sku_id,color,size,on_hand FROM skus
            WHERE is_active=1 AND product_id=(SELECT product_id FROM skus WHERE id=?) ORDER BY color,size,id''',(line['sku_id'],)).fetchall()
        committed = committed_quantities(db, (sku['sku_id'] for sku in skus))
        return [dict(sku) | {'available_quantity':max(0,sku['on_hand']-committed.get(sku['sku_id'],0))} for sku in skus]

    @staticmethod
    def eligible(order):
        return order['status'] in ('confirmed','closed') and order['payment_status']=='succeeded' and order['fulfillment_status'] in ('partially_shipped','shipped','delivered')

    def context(self,identifier,customer_id):
        with self.transaction() as db:
            order=self.orders.detail_in_transaction(db,identifier,customer_id,self.orders.clock())
            lines=db.execute('SELECT * FROM sales_order_lines WHERE order_id=? ORDER BY position',(identifier,)).fetchall()
            eligible=self.eligible(order)
            return {'order':order,'eligible':eligible,'ineligibility_reason':None if eligible else '결제 및 배송 상태를 확인한 뒤 접수할 수 있습니다.',
                'lines':[{'line_id':line['id'],'remaining_quantity':self.remaining(db,line),'exchange_options':[{k:v for k,v in option.items() if k!='on_hand'} for option in self.options(db,line)]} for line in lines]}

    def list(self,customer_id=None,*,order_id=None,status=None,limit=20,cursor=None,review_filter=None,reviewer_id=None,reviewers=()):
        scope=json.dumps([order_id,status,review_filter,reviewer_id] if review_filter else [order_id,status])
        point=decode_cursor(cursor,scope)
        clauses=[]; params=[]
        for key,value in [('customer_id',customer_id),('order_id',order_id),('status',status)]:
            if value is not None: clauses.append(key+'=?'); params.append(value)
        if point: clauses.append('(created_at,id)<(?,?)'); params.extend(point)
        if review_filter:
            clauses.append("status IN ('inspected','refund_pending')")
        where=' WHERE '+' AND '.join(clauses) if clauses else ''
        with self.transaction() as db:
            rows=db.execute('SELECT * FROM order_claims'+where+' ORDER BY created_at DESC,id DESC'+('' if review_filter else ' LIMIT ?'),
                            tuple(params) if review_filter else (*params,limit+1))
            staff=work.reviewers_by_id(reviewers)
            results=[]
            for row in rows:
                claim=json.loads(row['document'])
                summary={k:claim[k] for k in SUMMARY}|{'product_type':claim.get('product_type','apparel')}
                if review_filter:
                    if claim['kind']!='return':
                        continue
                    data=work.case(db,claim,self.freight_review(db,claim)[0],staff)
                    assignee=(data['assignee'] or {}).get('id')
                    if (not data['kind'] or data['case_id']!=claim['id'] or review_filter=='mine' and assignee!=reviewer_id
                        or review_filter=='unassigned' and assignee):
                        continue
                    summary['review_work']={k:data[k] for k in work.SUMMARY}
                results.append(summary)
                if len(results)>limit:
                    break
            return {'claims':results[:limit],'next_cursor':encode_cursor(results[limit-1],scope) if len(results)>limit else None}

    @staticmethod
    def replay(db,actor,request_id,payload):
        digest=hashlib.sha256(json.dumps(payload,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
        row=db.execute('SELECT * FROM order_claim_requests WHERE actor=? AND request_id=?',(actor,request_id)).fetchone()
        if row and row['payload_hash']!=digest: raise HTTPException(409,'Request ID was already used with different content.')
        return digest,json.loads(row['response']) if row else None

    @staticmethod
    def receipt(db,actor,request_id,digest,result):
        db.execute('INSERT INTO order_claim_requests VALUES(?,?,?,?)',(actor,request_id,digest,json.dumps(result,ensure_ascii=False)))

    def create(self,body,customer_id):
        with self.transaction() as db:
            order=self.orders.detail_in_transaction(db,body.order_id,customer_id,self.orders.clock())
            digest,previous=self.replay(db,customer_id,body.request_id,{'create':body.model_dump()})
            if previous: return previous
            if not self.eligible(order): raise HTTPException(409,'Only paid and shipped orders can be submitted.')
            line=db.execute('SELECT * FROM sales_order_lines WHERE id=? AND order_id=?',(body.line_id,body.order_id)).fetchone()
            if line is None: raise HTTPException(404,'Order line not found.')
            if body.quantity>self.remaining(db,line): raise HTTPException(409,'Claim quantity exceeds the remaining order quantity.')
            today=datetime.now(timezone(timedelta(hours=9))).date()
            ordered=datetime.fromisoformat(order['created_at'].replace('Z','+00:00')).astimezone(timezone(timedelta(hours=9))).date()
            if not ordered<=date.fromisoformat(body.received_date)<=today: raise HTTPException(422,'Received date must be between the order date and today.')
            target=next((o for o in self.options(db,line) if o['sku_id']==body.target_sku_id),None) if body.kind=='exchange' else None
            if body.kind=='exchange' and target is None: raise HTTPException(422,'Select an existing SKU from the same product.')
            now=datetime.now(timezone.utc).isoformat(); identifier=str(uuid4())
            claim={k:v for k,v in body.model_dump().items() if k!='request_id'} | {'id':identifier,'order_number':order['number'],'status':'requested','version':1,'created_at':now,'updated_at':now,'product_type':next(item['product_type'] for item in order['lines'] if item['id']==line['id']),'product_name':line['product_name'],'color':line['color'],'size':line['size'],'target_color':target['color'] if target else None,'target_size':target['size'] if target else None,'photos':[clean_photo(p) for p in body.photos],
                'conversion_from':None,'events':[{'id':str(uuid4()),'action':'submit','status':'requested','note':'접수되었습니다. 수령일은 고객 진술이며 기간·비용은 관리자 확인 대상입니다.','actor':'customer','at':now}]}
            db.execute('INSERT INTO order_claims VALUES(?,?,?,?,?,?,?,?)',(identifier,customer_id,body.order_id,body.line_id,'requested',body.quantity,now,json.dumps(claim,ensure_ascii=False)))
            result=claim | actions(claim); self.receipt(db,customer_id,body.request_id,digest,result)
            return result

    def act(self,identifier,body,customer_id=None,*,actor_id=None):
        actor=customer_id if customer_id is not None else 'admin'
        if customer_id is not None and (body.action in exchange.EXCHANGE_ACTIONS or body.action=='settle_return_freight'):
            raise HTTPException(409,'Only administrators can process this claim action.')
        if body.action=='check_exchange_fee':
            if body.saleable_quantity is not None:
                raise HTTPException(422,'Unexpected inspection quantity.')
            return self.check_exchange_fee(identifier,body.version)
        if body.action=='check_refund':
            if customer_id is not None:
                raise HTTPException(409,'Only administrators can verify refunds.')
            if body.saleable_quantity is not None:
                raise HTTPException(422,'Unexpected inspection quantity.')
            return self.check_refund(identifier,self.refund_provider,body.version,request_id=body.request_id,actor_id=actor_id)
        if body.action=='settle_return_freight':
            return self.settle_return_freight(identifier,body)
        with self.transaction() as db:
            claim=self.read(db,identifier,customer_id)
            # Keep the legacy request digest for pre-WB302 receipts.
            payload=body.model_dump()
            payload.pop('pickup_code')
            payload.pop('related_claim_ids')
            if body.action!='register_exchange_shipment':
                payload.pop('carrier')
                payload.pop('tracking_number')
            if body.saleable_quantity is None:
                payload.pop('saleable_quantity')
            digest,previous=self.replay(db,actor,body.request_id,{'id':identifier,'action':payload})
            if previous: return previous
            if body.version!=claim['version']: raise HTTPException(409,'Claim changed; reload before retrying.')
            if customer_id is None and not body.note.strip() and body.action not in exchange.NO_NOTE_ACTIONS:
                raise HTTPException(422,'An administrator note is required.')
            if body.action not in claim['customer_actions' if customer_id is not None else 'admin_actions']: raise HTTPException(409,'This action is not available in the current state.')
            return_inspection = body.action=='inspect' and claim['kind']=='return'
            if body.saleable_quantity is not None and not return_inspection:
                raise HTTPException(422,'Only a return inspection accepts this quantity.')
            if return_inspection:
                if claim.get('restock_allowed') and body.saleable_quantity is None:
                    raise HTTPException(422,'Enter the saleable return quantity.')
                claim['inspection']=record_inspection(db,claim,body.saleable_quantity or 0)
            if body.action=='queue_refund':
                amount=prepare_refund(db,claim)
                if amount is not None:
                    claim['refund_expected_amount']=amount
            now=self.orders.clock()
            timestamp=datetime.now(timezone.utc).isoformat()
            if body.action=='queue_exchange':
                route_verifier=self.exchange_standard_route if self.exchange_fee_provider is not None else None
                exchange.reserve(db,claim,now,route_verifier)
            elif body.action=='register_exchange_shipment':
                exchange.register_shipment(db,claim,body.carrier,body.tracking_number)
            elif body.action=='dispatch_exchange':
                exchange.dispatch(db,claim,now,timestamp)
            elif body.action=='release_exchange':
                exchange.release(db,claim)
            claim.pop('restock_allowed',None)
            claim.pop('exchange',None)
            claim.pop('exchange_stock_available',None)
            claim.pop('return_freight_hold',None)
            next_status={'review':'reviewing','approve_collection':'collection_pending','receive':'received','inspect':'inspected','queue_refund':'refund_pending','queue_exchange':'exchange_pending','register_exchange_shipment':'exchange_pending','dispatch_exchange':'exchange_shipped','release_exchange':'inspected','reject':'rejected','request_conversion':'conversion_requested','withdraw':'withdrawn','convert_return':'reviewing'}[body.action]
            if body.action=='request_conversion':
                claim['conversion_from']='inspected' if claim['status']=='exchange_pending' else claim['status']
            if body.action=='convert_return':
                next_status=claim.get('conversion_from') or 'reviewing'
                claim.update(kind='return',target_sku_id=None,target_color=None,target_size=None,conversion_from=None)
            claim['status']=next_status; claim['version']+=1; claim['updated_at']=timestamp
            note={'register_exchange_shipment':'교환 운송장을 등록했습니다.','dispatch_exchange':'교환 상품을 택배사에 인계했습니다.'}.get(body.action,body.note.strip())
            claim['events'].append({'id':str(uuid4()),'action':body.action,'status':next_status,'note':note,'actor':'customer' if customer_id else 'admin','at':timestamp})
            claim.update(actions(claim,customer_id is None and self.refund_provider is not None))
            db.execute('UPDATE order_claims SET status=?,document=? WHERE id=?',(next_status,json.dumps(claim,ensure_ascii=False),identifier))
            result=self.read(db,identifier,customer_id)
            self.receipt(db,actor,body.request_id,digest,result)
            return result

    def settle_return_freight(self,identifier,body):
        hold=None
        with self.transaction() as db:
            claim=self.read(db,identifier)
            # Restore the WB304 serialized shape for existing successful requests.
            payload=body.model_dump(exclude={'carrier','tracking_number','saleable_quantity'})
            digest,previous=self.replay(db,'admin',body.request_id,{'id':identifier,'action':payload})
            if previous:
                return previous
            if body.version!=claim['version'] or not freight.eligible(claim):
                raise HTTPException(409,'Claim changed; reload before retrying.')
            if not body.note.strip() or body.saleable_quantity is not None:
                raise HTTPException(422,'A settlement note and valid freight details are required.')
            db.execute('SAVEPOINT freight_quote')
            try:
                members,amount=freight.prepare(db,claim,body.pickup_code,body.related_claim_ids,self.return_standard_route)
            except review.FreightHold as issue:
                db.execute('ROLLBACK TO freight_quote')
                hold=issue
            db.execute('RELEASE freight_quote')
            if hold:
                review.record_hold(db,identifier,hold.reason)
            else:
                for member in members:
                    review.clear_hold(db,member['id'])
                    self.write_refund_state(db,member,'refund_pending','settle_return_freight',body.note.strip(),amount)
                result=self.read(db,identifier)
                self.receipt(db,'admin',body.request_id,digest,result)
                return result
        raise hold

    def check_exchange_fee(self,identifier,version):
        provider=self.exchange_fee_provider
        if provider is None:
            raise HTTPException(503,'Exchange fee provider is not connected.')
        with self.transaction() as db:
            claim=self.read(db,identifier)
            pending=exchange.allocation(db,identifier)
            if pending and pending['fee_ref']:
                return claim
            if version!=claim['version'] or 'check_exchange_fee' not in claim['admin_actions']:
                raise HTTPException(409,'No current exchange fee to verify.')
        try:
            receipt=provider(identifier,pending['order_id'],pending['fee_amount'],'exchange-fee:'+identifier)
        except ProviderUnavailable:
            receipt=None
        with self.transaction() as db:
            claim=self.read(db,identifier)
            if receipt is None or not exchange.confirm_fee(db,exchange.allocation(db,identifier),receipt):
                return claim
            now=datetime.now(timezone.utc).isoformat()
            claim['version']+=1
            claim['updated_at']=now
            claim.pop('exchange',None)
            claim['events'].append({'id':str(uuid4()),'action':'check_exchange_fee','status':'exchange_pending',
                'note':'교환 배송비 결제 결과를 확인했습니다.','actor':'admin','at':now})
            db.execute('UPDATE order_claims SET document=? WHERE id=?',(json.dumps(claim,ensure_ascii=False),identifier))
            return self.read(db,identifier)

    def check_refund(self,identifier,provider,version=None,*,request_id=None,actor_id=None):
        if provider is None:
            raise HTTPException(503,'Refund provider is not connected.')
        request_id=request_id or str(uuid4())
        with self.transaction() as db:
            claim=self.read(db,identifier)
            prior=review.check_replay(db,request_id,identifier,actor_id,version)
            if prior:
                return self.replay_refund_check(prior,claim)
            if claim['status']=='refunded':
                return claim
            pending=refund_record(db,identifier)
            if claim['status']!='refund_pending' or not pending or (version is not None and version!=claim['version']):
                raise HTTPException(409,'No current return refund to verify.')
        try:
            receipt=provider(pending['order_id'],pending['approval_ref'],pending['amount'],pending['refund_key'])
        except ProviderUnavailable:
            receipt=None
        mismatch=None
        with self.transaction() as db:
            claim=self.read(db,identifier)
            prior=review.check_replay(db,request_id,identifier,actor_id,version)
            if prior:
                return self.replay_refund_check(prior,claim)
            now=datetime.now(timezone.utc).isoformat()
            outcome='waiting'
            reported=None
            if receipt is not None:
                try:
                    confirm_receipt(db,refund_record(db,identifier),receipt,now)
                except review.RefundMismatch as issue:
                    mismatch=issue
                    outcome,reported=issue.outcome,issue.reported_amount
                else:
                    outcome,reported='confirmed',pending['amount']
                    if claim['status']!='refunded':
                        for member_id in freight.member_ids(db,pending['claim_id']):
                            member=self.read(db,member_id)
                            if member['status']!='refund_pending' or member.get('refund_expected_amount')!=pending['amount']:
                                raise HTTPException(409,'A linked return has changed before refund confirmation.')
                            self.write_refund_state(db,member,'refunded','refund_confirmed','확정 환불 금액을 대조했습니다.',pending['amount'])
            review.record_check(db,pending['claim_id'],identifier,actor_id,request_id,version,outcome,pending['amount'],reported,now)
            result=self.read(db,identifier)
        if mismatch:
            raise mismatch
        return result

    @staticmethod
    def replay_refund_check(prior,claim):
        if prior['outcome'] in ('amount_mismatch','receipt_mismatch'):
            raise review.RefundMismatch('The previous refund check did not match the prepared transaction.',prior['reported_amount'])
        return claim

    @staticmethod
    def write_refund_state(db,claim,status,action,note,amount):
        timestamp=datetime.now(timezone.utc).isoformat()
        claim.update(status=status,version=claim['version']+1,updated_at=timestamp)
        claim['refund_amount' if status=='refunded' else 'refund_expected_amount']=amount
        for key in ('return_freight','return_freight_candidates','return_freight_hold','refund_checks'):
            claim.pop(key,None)
        claim['events'].append({'id':str(uuid4()),'action':action,'status':status,'note':note,'actor':'admin','at':timestamp})
        claim.update(actions(claim))
        db.execute('UPDATE order_claims SET status=?,document=? WHERE id=?',(status,json.dumps(claim,ensure_ascii=False),claim['id']))

def register_order_claim_routes(app,catalog,customers,require_admin,refund_provider=None,exchange_fee_provider=None,exchange_standard_route=None,return_standard_route=None,*,accounts):
    store=ClaimStore(catalog,refund_provider,exchange_fee_provider,exchange_standard_route,return_standard_route)

    @app.middleware('http')
    async def claim_body_limit(request:Request,call_next):
        if request.method=='POST' and request.url.path.startswith(('/api/v1/customer/claims','/api/v1/admin/claims')):
            size=0; chunks=[]
            async for chunk in request.stream():
                size+=len(chunk)
                if size>MAX_BODY: return JSONResponse({'detail':'Claim body is too large.'},status_code=413,headers={'Cache-Control':'no-store'})
                chunks.append(chunk)
            request._body=b''.join(chunks)
        response=await call_next(request)
        if '/claims' in request.url.path or '/claim-context' in request.url.path: response.headers['Cache-Control']='no-store'
        return response

    def customer(authorization:str|None=Header(default=None)): return customers.authenticate(authorization)

    @app.get('/api/v1/customer/claim-context/{order_id}')
    def context(order_id:str,who=Depends(customer)): return store.context(order_id,who['id'])

    @app.get('/api/v1/customer/claims')
    def customer_list(who=Depends(customer),order_id:str|None=None,status:Status|None=None,limit:int=Query(20,ge=1,le=50),cursor:str|None=Query(None,max_length=1024)):
        return store.list(who['id'],order_id=order_id,status=status,limit=limit,cursor=cursor)

    @app.post('/api/v1/customer/claims',status_code=201)
    def create(body:ClaimCreate,who=Depends(customer)): return store.create(body,who['id'])

    @app.get('/api/v1/customer/claims/{identifier}')
    def detail(identifier:str,who=Depends(customer)): return store.detail(identifier,who['id'])

    @app.post('/api/v1/customer/claims/{identifier}')
    def customer_action(identifier:str,body:ClaimAction,who=Depends(customer)): return store.act(identifier,body,who['id'])

    def named(identity):
        return bool(identity['id'] and identity['role'] in ('owner','support'))

    @app.get('/api/v1/admin/claims')
    def admin_list(order_id:str|None=None,status:Status|None=None,limit:int=Query(20,ge=1,le=50),cursor:str|None=Query(None,max_length=1024),review:work.Filter|None=None,identity=Depends(require_admin)):
        if review and not named(identity):
            raise HTTPException(403,'A named order management account is required.')
        result=store.list(order_id=order_id,status=status,limit=limit,cursor=cursor,review_filter=review,
                          reviewer_id=identity['id'],reviewers=accounts.review_staff() if review else ())
        return result|{'review_enabled':named(identity)}

    def admin_view(result,identity):
        if not identity['id']:
            result.pop('return_freight_candidates',None)
            result.pop('return_freight_hold',None)
            result.pop('refund_checks',None)
            if 'return_freight' in result:
                result['return_freight'].pop('pickup_code',None)
            result['admin_actions']=[action for action in result['admin_actions']
                                     if action not in ('check_refund','settle_return_freight') and action not in exchange.EXCHANGE_ACTIONS]
        return result

    @app.get('/api/v1/admin/claims/{identifier}')
    def admin_detail(identifier:str,identity=Depends(require_admin)):
        result=store.staff_detail(identifier,accounts.review_staff()) if named(identity) else store.detail(identifier)
        return admin_view(result,identity)

    @app.post('/api/v1/admin/claims/{identifier}')
    def admin_action(identifier:str,body:ClaimAction,identity=Depends(require_admin)):
        if (body.action in ('check_refund','settle_return_freight') or body.action in exchange.EXCHANGE_ACTIONS) and (not identity['id'] or identity['role'] not in ('owner','support')):
            raise HTTPException(403,'A named order management account is required.')
        return admin_view(store.act(identifier,body,actor_id=identity['id']),identity)

    @app.get('/api/v1/admin/claims/{identifier}/review')
    def get_review(identifier:str,identity=Depends(require_admin)):
        if not named(identity):
            raise HTTPException(403,'A named order management account is required.')
        return store.review_detail(identifier,accounts.review_staff())

    @app.post('/api/v1/admin/claims/{identifier}/review')
    def save_review(identifier:str,body:work.ReviewCommand,identity=Depends(require_admin)):
        if not named(identity):
            raise HTTPException(403,'A named order management account is required.')
        return store.change_review(identifier,body,identity['id'],accounts.review_staff())
