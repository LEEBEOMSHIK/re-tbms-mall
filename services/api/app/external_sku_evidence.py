"""Persist synthetic order codes, candidate provenance and named approvals."""

from collections.abc import Iterable
from datetime import datetime, timezone
import json
from sqlite3 import Connection, Row
from typing import Annotated, Literal

from fastapi import Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, TypeAdapter

from .admin_accounts import require_named_owner
from .external_order_import import DEMO_ORDER_LINES, Identifier, KEY_MATCH, assign_demo_order_sku, order_table_exists, read_demo_sku_assignment
from .external_sku_review import DemoOrderSkuCodes, SellerAccount, review_demo_sku_item
from .inventory import CatalogStore


DemoChannel = Literal['smartstore', 'coupang']
DemoSeller = TypeAdapter(tuple[DemoChannel, Identifier])
ExternalOptionId = Annotated[str, StringConstraints(max_length=160, pattern=r'^\S*$')]
DemoEvidenceSource = Literal['synthetic_file', 'synthetic_api']
DemoEvidenceRef = Annotated[str, StringConstraints(min_length=1, max_length=96, pattern=r'^[a-zA-Z0-9._:-]+$')]
EvidenceId = Annotated[int, Field(strict=True, ge=1, le=2**63 - 1)]
HistoryCursor = Annotated[int, Query(ge=1, le=2**63 - 1)]
CODE_KEY = 'WHERE (channel, seller_account_id, external_product_id, external_option_id) = (?, ?, ?, ?)'
SELLER_KEY = 'WHERE (channel, seller_account_id) = (?, ?)'

SCHEMA = (
    '''CREATE TABLE IF NOT EXISTS demo_sku_order_codes (
        channel TEXT NOT NULL, seller_account_id TEXT NOT NULL, order_id TEXT NOT NULL, item_key TEXT NOT NULL,
        external_product_id TEXT NOT NULL, external_option_id TEXT NOT NULL,
        PRIMARY KEY(channel, seller_account_id, order_id, item_key)
    )''',
    '''CREATE TABLE IF NOT EXISTS demo_sku_evidence (
        id INTEGER PRIMARY KEY AUTOINCREMENT, channel TEXT NOT NULL, seller_account_id TEXT NOT NULL,
        external_product_id TEXT NOT NULL, external_option_id TEXT NOT NULL, version INTEGER NOT NULL,
        candidate_ids TEXT NOT NULL, source TEXT NOT NULL, source_ref TEXT NOT NULL, recorded_at TEXT NOT NULL,
        UNIQUE(channel, seller_account_id, external_product_id, external_option_id, version)
    )''',
    '''CREATE TABLE IF NOT EXISTS demo_sku_approvals (
        id INTEGER PRIMARY KEY AUTOINCREMENT, channel TEXT NOT NULL, seller_account_id TEXT NOT NULL,
        order_id TEXT NOT NULL, item_key TEXT NOT NULL, evidence_id INTEGER NOT NULL REFERENCES demo_sku_evidence(id),
        manager_id TEXT NOT NULL, before_sku_id TEXT, after_sku_id TEXT NOT NULL, approved_at TEXT NOT NULL,
        UNIQUE(channel, seller_account_id, order_id, item_key, evidence_id)
    )''',
    'CREATE INDEX IF NOT EXISTS demo_sku_evidence_history ON demo_sku_evidence(channel, seller_account_id, id)',
    'CREATE INDEX IF NOT EXISTS demo_sku_approval_history ON demo_sku_approvals(channel, seller_account_id, id)',
)


class Input(BaseModel):
    model_config = ConfigDict(extra='forbid')


class DemoSkuEvidenceInput(Input):
    external_product_id: Identifier
    external_option_id: ExternalOptionId = ''
    candidate_ids: tuple[Identifier, ...] = Field(max_length=25)
    source: DemoEvidenceSource
    source_ref: DemoEvidenceRef
    expected_version: int = Field(strict=True, ge=0, lt=2**63 - 1)


class DemoSkuOrderKey(Input):
    order_id: Identifier
    item_key: Identifier


class DemoSkuApprovalKey(DemoSkuOrderKey):
    evidence_id: EvidenceId


class PreviewInput(Input):
    items: list[DemoSkuOrderKey] = Field(min_length=1, max_length=100)


class ApprovalInput(Input):
    items: list[DemoSkuApprovalKey] = Field(min_length=1, max_length=100)


def latest_evidence(db: Connection, code_key: tuple) -> Row | None:
    return db.execute(f'SELECT * FROM demo_sku_evidence {CODE_KEY} ORDER BY version DESC LIMIT 1',
                      code_key).fetchone()


def evidence_response(row: Row) -> dict:
    return dict(row) | {'candidate_ids': json.loads(row['candidate_ids'])}


def record_demo_sku_evidence(catalog: CatalogStore, seller: SellerAccount, body: DemoSkuEvidenceInput,
                             items: Iterable[DemoSkuOrderKey]) -> dict:
    """Record codes and evidence from the trusted synthetic importer."""
    seller = DemoSeller.validate_python(seller)
    with catalog.transaction() as db:
        initialize_demo_sku_evidence(db)
        return record_demo_sku_evidence_in_transaction(db, seller, body, items)


def initialize_demo_sku_evidence(db: Connection):
    for statement in SCHEMA:
        db.execute(statement)


def require_compatible_demo_order_codes(db: Connection, key, codes: tuple[str, str]):
    stored_codes = db.execute(f'''SELECT external_product_id, external_option_id FROM demo_sku_order_codes
        {KEY_MATCH}''', key).fetchone()
    if stored_codes is not None and tuple(stored_codes) != codes:
        raise HTTPException(409, 'The recorded external codes for this order item differ.')


def bind_demo_order_codes(db: Connection, seller: SellerAccount, codes: tuple[str, str],
                          items: Iterable[DemoSkuOrderKey]):
    for item in items:
        key = (*seller, item.order_id, item.item_key)
        if read_demo_sku_assignment(db, key) is None:
            raise HTTPException(404, 'Synthetic order item was not found for this seller.')
        require_compatible_demo_order_codes(db, key, codes)
        db.execute('INSERT INTO demo_sku_order_codes VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', (*key, *codes))


def record_demo_sku_evidence_in_transaction(db: Connection, seller: SellerAccount, body: DemoSkuEvidenceInput,
                                            items: Iterable[DemoSkuOrderKey]) -> dict:
    codes = (body.external_product_id, body.external_option_id)
    candidate_ids = json.dumps(sorted(set(body.candidate_ids)))
    evidence_data = candidate_ids, body.source, body.source_ref
    code_key = (*seller, *codes)
    current = latest_evidence(db, code_key)
    version = current['version'] if current is not None else 0
    unchanged = current is not None and tuple(current[field] for field in ('candidate_ids', 'source', 'source_ref')) == evidence_data
    if body.expected_version != version and not (unchanged and body.expected_version == version - 1):
        raise HTTPException(409, 'SKU candidate evidence changed. Reload before recording it.')
    bind_demo_order_codes(db, seller, codes, items)
    if unchanged:
        return evidence_response(current)
    row = db.execute('''INSERT INTO demo_sku_evidence (channel, seller_account_id, external_product_id,
        external_option_id, version, candidate_ids, source, source_ref, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        RETURNING *''', (*code_key, version + 1, *evidence_data, datetime.now(timezone.utc).isoformat())).fetchone()
    return evidence_response(row)


def review_stored_item(db: Connection, seller: SellerAccount, item: DemoSkuOrderKey) -> dict:
    key = (*seller, item.order_id, item.item_key)
    codes = db.execute(f'''SELECT external_product_id, external_option_id FROM demo_sku_order_codes
        {KEY_MATCH}''', key).fetchone() if order_table_exists(db, 'demo_sku_order_codes') else None
    if codes is None:
        assignment = read_demo_sku_assignment(db, key)
        status = 'no_evidence' if assignment is not None else 'missing_order'
        return {'order_id': item.order_id, 'item_key': item.item_key, 'status': status, 'evidence': None,
                'linked_sku_id': assignment['sku_id'] if assignment is not None and assignment['is_linked'] else None,
                'external_product_id': None, 'external_option_id': None}

    code_key = (*seller, *codes)
    evidence = latest_evidence(db, code_key)
    evidence_data = evidence_response(evidence) if evidence is not None else None
    candidates = {code_key: tuple(evidence_data['candidate_ids'])} if evidence_data is not None else {}
    reviewed = review_demo_sku_item(db, DemoOrderSkuCodes(key, *codes), candidates)
    return {'order_id': item.order_id, 'item_key': item.item_key, 'status': reviewed.status,
            'evidence': evidence_data, 'linked_sku_id': reviewed.linked_sku_id, **dict(codes)}


def record_approved_item(db: Connection, seller: SellerAccount, item: DemoSkuApprovalKey, manager_id: str) -> dict:
    reviewed = review_stored_item(db, seller, item)
    evidence = reviewed['evidence']
    if evidence is None or evidence['id'] != item.evidence_id:
        raise HTTPException(409, 'The reviewed SKU evidence is no longer current for this item.')
    key = (*seller, item.order_id, item.item_key)
    if reviewed['status'] == 'already_linked':
        previous = db.execute(f'SELECT * FROM demo_sku_approvals {KEY_MATCH} AND evidence_id=?',
                              (*key, item.evidence_id)).fetchone()
        if previous is not None:
            return dict(previous)
    if reviewed['status'] != 'ready':
        raise HTTPException(409, 'The selected item is not eligible for one SKU approval.')
    sku_id = evidence['candidate_ids'][0]
    previous_sku_id = read_demo_sku_assignment(db, key)['sku_id']
    if assign_demo_order_sku(db, key, sku_id) != 'assigned':
        raise HTTPException(409, 'The existing SKU assignment changed.')
    event = db.execute('''INSERT INTO demo_sku_approvals (channel, seller_account_id, order_id, item_key,
        evidence_id, manager_id, before_sku_id, after_sku_id, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        RETURNING *''', (*key, item.evidence_id, manager_id, previous_sku_id, sku_id,
                         datetime.now(timezone.utc).isoformat())).fetchone()
    return dict(event)


def history_rows(db: Connection, table: Literal['demo_sku_evidence', 'demo_sku_approvals'], seller: SellerAccount,
                 before: int | None, limit: int) -> list[Row]:
    if not order_table_exists(db, table):
        return []
    return db.execute(f'SELECT * FROM {table} {SELLER_KEY} AND (? IS NULL OR id < ?) ORDER BY id DESC LIMIT ?',
                      (*seller, before, before, limit)).fetchall()


def observed_skus(items: Iterable[dict]) -> set[str]:
    sku_ids = set()
    for item in items:
        if item['evidence'] is not None:
            sku_ids.update(item['evidence']['candidate_ids'])
        if item['linked_sku_id']:
            sku_ids.add(item['linked_sku_id'])
    return sku_ids


def sku_labels(db: Connection, sku_ids: set[str]) -> dict:
    rows = db.execute('''SELECT sku.id, sku.code AS sku_code, product.name AS product_name
        FROM skus AS sku JOIN products AS product ON product.id=sku.product_id
        WHERE sku.id IN (SELECT value FROM json_each(?))''', (json.dumps(sorted(sku_ids)),))
    return {row['id']: {'sku_code': row['sku_code'], 'product_name': row['product_name']} for row in rows}


def register_demo_sku_review_routes(app, catalog: CatalogStore, require_admin):
    demo = '/api/v1/admin/external-sku-review/demo'
    root = demo + '/{channel}/{seller_account_id}'
    by_account = demo + '/by-account/{channel}'

    def owner(account=Depends(require_admin)):
        return require_named_owner(account)

    @app.get(demo + '/sellers', dependencies=[Depends(owner)])
    def sellers(response: Response):
        response.headers['Cache-Control'] = 'no-store'
        with catalog.transaction() as db:
            if not order_table_exists(db, DEMO_ORDER_LINES):
                return {'items': []}
            rows = db.execute(f'''SELECT channel, seller_account_id, COUNT(*) AS item_count
                FROM {DEMO_ORDER_LINES} GROUP BY channel, seller_account_id ORDER BY channel DESC, seller_account_id''')
            return {'items': [dict(row) for row in rows]}

    @app.get(root + '/items', dependencies=[Depends(owner)])
    @app.get(by_account + '/items', dependencies=[Depends(owner)])
    def items(channel: DemoChannel, seller_account_id: Identifier, response: Response,
              offset: Annotated[int, Query(ge=0, le=2**31 - 1)] = 0, limit: Annotated[int, Query(ge=1, le=100)] = 20):
        response.headers['Cache-Control'] = 'no-store'
        seller = channel, seller_account_id
        with catalog.transaction() as db:
            if not order_table_exists(db, DEMO_ORDER_LINES):
                return {'items': [], 'total': 0, 'sku_labels': {}}
            total = db.execute(f'SELECT COUNT(*) FROM {DEMO_ORDER_LINES} {SELLER_KEY}', seller).fetchone()[0]
            keys = db.execute(f'''SELECT order_id,item_key FROM {DEMO_ORDER_LINES} {SELLER_KEY}
                ORDER BY ordered_at DESC, order_id, item_key LIMIT ? OFFSET ?''', (*seller, limit, offset)).fetchall()
            results = [review_stored_item(db, seller, DemoSkuOrderKey(**dict(key))) for key in keys]
            return {'items': results, 'total': total, 'sku_labels': sku_labels(db, observed_skus(results))}

    @app.post(root + '/preview', dependencies=[Depends(owner)])
    @app.post(by_account + '/preview', dependencies=[Depends(owner)])
    def preview(channel: DemoChannel, seller_account_id: Identifier, body: PreviewInput, response: Response):
        response.headers['Cache-Control'] = 'no-store'
        with catalog.transaction() as db:
            results = [review_stored_item(db, (channel, seller_account_id), item) for item in body.items]
            return {'items': results, 'sku_labels': sku_labels(db, observed_skus(results))}

    @app.post(root + '/approvals')
    @app.post(by_account + '/approvals')
    def approve(channel: DemoChannel, seller_account_id: Identifier, body: ApprovalInput, response: Response,
                account=Depends(owner)):
        response.headers['Cache-Control'] = 'no-store'
        if len({(item.order_id, item.item_key) for item in body.items}) != len(body.items):
            raise HTTPException(422, 'Approved order-line keys must be unique.')
        with catalog.transaction() as db:
            return {'approvals': [record_approved_item(db, (channel, seller_account_id), item, account['id'])
                                  for item in body.items]}

    @app.get(root + '/history', dependencies=[Depends(owner)])
    @app.get(by_account + '/history', dependencies=[Depends(owner)])
    def history(channel: DemoChannel, seller_account_id: Identifier, response: Response,
                evidence_before: HistoryCursor | None = None, approval_before: HistoryCursor | None = None,
                limit: Annotated[int, Query(ge=1, le=100)] = 50):
        response.headers['Cache-Control'] = 'no-store'
        seller = channel, seller_account_id
        with catalog.transaction() as db:
            changes = [evidence_response(row) for row in history_rows(db, 'demo_sku_evidence', seller, evidence_before, limit)]
            approvals = [dict(row) for row in history_rows(db, 'demo_sku_approvals', seller, approval_before, limit)]
            sku_ids = {sku for row in changes for sku in row['candidate_ids']}
            sku_ids.update(sku for row in approvals for sku in (row['before_sku_id'], row['after_sku_id']) if sku)
            return {'candidate_changes': changes, 'approvals': approvals, 'sku_labels': sku_labels(db, sku_ids)}
