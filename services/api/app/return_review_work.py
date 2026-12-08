"""Internal ownership and evidence notes for return reconciliation."""
import hashlib
import json
from datetime import datetime, timezone
from typing import Literal
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .customer import Mutation
from .order_reservations import installed
from .return_freight import member_ids
from .return_refund_review import recent_checks
from .return_settlement import refund_record

TABLE = 'sales_return_review_work'
EVENTS = 'sales_return_review_work_events'
Filter = Literal['open','mine','unassigned']
SUMMARY=('kind','reason','assignee','group_size')


class ReviewCommand(BaseModel):
    model_config=ConfigDict(extra='forbid',strict=True)
    request_id:str
    case_id:str
    version:int=Field(ge=0)
    claim_version:int=Field(ge=1)
    action:Literal['assign','evidence']
    assignee_id:str|None=None
    note:str=Field(min_length=2,max_length=500)
    _uuid=field_validator('request_id','case_id')(Mutation.valid_uuid.__func__)

    @field_validator('note',mode='before')
    @classmethod
    def trim(cls,value):
        return value.strip() if isinstance(value,str) else value

    @model_validator(mode='after')
    def fields_for_action(self):
        if ('assignee_id' in self.model_fields_set)!=(self.action=='assign'):
            raise ValueError('Only an assignment specifies the reviewer.')
        if self.assignee_id is not None:
            self.assignee_id=Mutation.valid_uuid(self.assignee_id)
        return self


def reviewers_by_id(reviewers):
    return {staff['id']:staff for staff in reviewers}


def record(db, case_id):
    if installed(db,TABLE):
        return db.execute(f'SELECT * FROM {TABLE} WHERE claim_id=?',(case_id,)).fetchone()
    return None


def case(db, claim, hold, staff):
    identifier=claim['id']
    refund=refund_record(db,identifier) if claim['status'] in ('refund_pending','refunded') else None
    case_id=refund['claim_id'] if refund else identifier
    row=record(db,case_id)
    kind=None
    reason=None
    if claim['status']=='refund_pending' and refund and refund['refund_ref'] is None:
        kind='refund'
        checks=recent_checks(db,case_id)
        reason=checks[0]['outcome'] if checks and checks[0]['outcome'] in ('amount_mismatch','receipt_mismatch','waiting') else 'refund_unchecked'
    elif hold or (row and not refund and claim['status'] in ('inspected','refund_pending')):
        kind='freight'
        reason=hold or 'freight_recheck'
    assignee=staff.get(row['assignee_id']) if row else None
    group_size=len(member_ids(db,case_id)) if refund else 1
    return {'case_id':case_id,'version':row['version'] if row else 0,'claim_version':claim['version'],
            'kind':kind,'reason':reason,'assignee':assignee,'group_size':group_size}


def case_members(db,case_id):
    identifiers=member_ids(db,case_id)
    return ','.join('?' for _ in identifiers),identifiers


def has_history(db,case_id):
    if not installed(db,EVENTS):
        return False
    placeholders,identifiers=case_members(db,case_id)
    return db.execute(f'SELECT 1 FROM {EVENTS} WHERE case_id IN ({placeholders}) LIMIT 1',identifiers).fetchone() is not None


def detail(db, claim_id, data, staff):
    history=[]
    if installed(db,EVENTS):
        placeholders,identifiers=case_members(db,data['case_id'])
        rows=db.execute(f'''SELECT id,action,note,actor_name,assignee_name,recorded_at FROM {EVENTS}
            WHERE case_id IN ({placeholders}) ORDER BY recorded_at DESC,rowid DESC LIMIT 20''',identifiers)
        history=[dict(row) for row in rows]
    return {'claim_id':claim_id,**data,'reviewers':list(staff.values()) if data['kind'] else [],'events':history}


def change(db, claim_id, command, actor_id, data, staff):
    if actor_id not in staff:
        raise HTTPException(403,'Active order staff are required.')
    payload=json.dumps([claim_id,command.model_dump()],sort_keys=True,ensure_ascii=False)
    digest=hashlib.sha256(payload.encode()).hexdigest()
    if installed(db,EVENTS):
        previous=db.execute(f'SELECT request_hash FROM {EVENTS} WHERE actor_id=? AND request_id=?',
                            (actor_id,command.request_id)).fetchone()
        if previous:
            if previous['request_hash']!=digest:
                raise HTTPException(409,'Review request identifier is already in use.')
            return detail(db,claim_id,data,staff)
    if (not data['kind'] or command.case_id!=data['case_id'] or command.version!=data['version']
        or command.claim_version!=data['claim_version']):
        raise HTTPException(409,'Review has changed or closed.')
    case_id=data['case_id']
    if command.assignee_id and command.assignee_id not in staff:
        raise HTTPException(422,'Select an active reviewer.')
    if command.action=='assign' and (data['assignee'] or {}).get('id')==command.assignee_id:
        raise HTTPException(409,'This reviewer is already assigned.')
    assignee=staff.get(command.assignee_id) if command.action=='assign' else data['assignee']
    version=data['version']+1
    db.execute(f'''CREATE TABLE IF NOT EXISTS {TABLE}(
        claim_id TEXT PRIMARY KEY REFERENCES order_claims(id),version INTEGER NOT NULL,assignee_id TEXT)''')
    db.execute(f'''CREATE TABLE IF NOT EXISTS {EVENTS}(
        id TEXT PRIMARY KEY,case_id TEXT NOT NULL REFERENCES {TABLE}(claim_id),action TEXT NOT NULL,note TEXT NOT NULL,
        actor_id TEXT NOT NULL,actor_name TEXT NOT NULL,assignee_name TEXT,recorded_at TEXT NOT NULL,
        request_id TEXT NOT NULL,request_hash TEXT NOT NULL, UNIQUE(actor_id,request_id))''')
    db.execute(f'CREATE INDEX IF NOT EXISTS return_review_events_case ON {EVENTS}(case_id,recorded_at)')
    db.execute(f'''INSERT INTO {TABLE} VALUES(?,?,?) ON CONFLICT(claim_id)
        DO UPDATE SET version=excluded.version,assignee_id=CASE WHEN ?='assign' THEN excluded.assignee_id ELSE assignee_id END''',
        (case_id,version,(assignee or {}).get('id'),command.action))
    db.execute(f'INSERT INTO {EVENTS} VALUES(?,?,?,?,?,?,?,?,?,?)',
               (str(uuid4()),case_id,command.action,command.note,actor_id,staff[actor_id]['name'],
                (assignee or {}).get('name') if command.action=='assign' else None,
                datetime.now(timezone.utc).isoformat(),command.request_id,digest))
    return detail(db,claim_id,data|{'version':version,'assignee':assignee},staff)
