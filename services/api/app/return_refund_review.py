"""Administrator-only freight holds and refund reconciliation attempts."""
from fastapi import HTTPException

from .order_reservations import installed

HOLDS = 'sales_return_freight_holds'
CHECKS = 'sales_return_refund_checks'


class FreightHold(HTTPException):
    def __init__(self, reason, detail):
        super().__init__(409,detail)
        self.reason = reason


class RefundMismatch(HTTPException):
    def __init__(self, detail, reported_amount=None):
        super().__init__(409,detail)
        self.reported_amount = reported_amount
        self.outcome = 'amount_mismatch' if reported_amount is not None else 'receipt_mismatch'


def record_hold(db, claim_id, reason):
    db.execute(f'''CREATE TABLE IF NOT EXISTS {HOLDS}(
        claim_id TEXT PRIMARY KEY REFERENCES order_claims(id),reason TEXT NOT NULL)''')
    db.execute(f'INSERT INTO {HOLDS} VALUES(?,?) ON CONFLICT(claim_id) DO UPDATE SET reason=excluded.reason',
               (claim_id,reason))


def saved_hold(db, claim_id):
    if installed(db,HOLDS):
        row=db.execute(f'SELECT reason FROM {HOLDS} WHERE claim_id=?',(claim_id,)).fetchone()
        if row:
            return row['reason']
    return None


def clear_hold(db, claim_id):
    if installed(db,HOLDS):
        db.execute(f'DELETE FROM {HOLDS} WHERE claim_id=?',(claim_id,))


def check_replay(db, request_id, claim_id, actor_id, version):
    if not installed(db,CHECKS):
        return None
    row=db.execute(f'SELECT * FROM {CHECKS} WHERE request_id=?',(request_id,)).fetchone()
    if row is not None and (row['claim_id'],row['actor_id'],row['version'])!=(claim_id,actor_id,version):
        raise HTTPException(409,'Refund check request is already in use.')
    return row


def record_check(db, anchor_id, claim_id, actor_id, request_id, version, outcome, expected, reported, at):
    db.execute(f'''CREATE TABLE IF NOT EXISTS {CHECKS}(
        request_id TEXT PRIMARY KEY,anchor_id TEXT NOT NULL REFERENCES sales_order_return_refunds(claim_id),
        claim_id TEXT NOT NULL REFERENCES order_claims(id),actor_id TEXT,version INTEGER,outcome TEXT NOT NULL,
        expected_amount INTEGER NOT NULL,reported_amount INTEGER,checked_at TEXT NOT NULL)''')
    db.execute(f'CREATE INDEX IF NOT EXISTS sales_return_checks_anchor ON {CHECKS}(anchor_id,checked_at)')
    db.execute(f'INSERT INTO {CHECKS} VALUES(?,?,?,?,?,?,?,?,?)',
               (request_id,anchor_id,claim_id,actor_id,version,outcome,expected,reported,at))


def recent_checks(db, anchor_id):
    if not installed(db,CHECKS):
        return []
    return [dict(row) for row in db.execute(f'''SELECT request_id AS id,outcome,expected_amount,reported_amount,checked_at
        FROM {CHECKS} WHERE anchor_id=? ORDER BY checked_at DESC,rowid DESC LIMIT 20''',(anchor_id,))]
