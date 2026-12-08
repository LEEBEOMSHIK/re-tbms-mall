"""Named administrator upload and durable results for synthetic XLSX imports."""

from collections import Counter
from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
import json
from sqlite3 import Connection, Row, connect
from typing import Annotated
from uuid import UUID

from fastapi import Depends, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from .admin_accounts import require_named_owner
from .coupang_orders import KOREA_TIME
from .demo_order_samples import XLSX_MEDIA_TYPE, demo_order_sample
from .demo_order_sources import (
    DemoOrderHeadersError, DemoOrderSourceError, ImportRowResult, MAX_XLSX_BYTES, SourceRow, SPREADSHEET_FORMATS,
    apply_source_rows_in_transaction, preview_source_rows, read_demo_xlsx,
)
from .external_order_import import Identifier, order_table_exists
from .external_sku_evidence import DemoChannel
from .external_sku_review import SellerAccount
from .inventory import CatalogStore


RUNS = 'demo_order_import_runs'
FIELDS = 'id, channel, seller_account_id, created_at, summary_json'
SCHEMA = '''CREATE TABLE IF NOT EXISTS demo_order_import_runs (
    id TEXT PRIMARY KEY, channel TEXT NOT NULL, seller_account_id TEXT NOT NULL,
    manager_id TEXT NOT NULL, file_digest TEXT NOT NULL, created_at TEXT NOT NULL,
    summary_json TEXT NOT NULL, rows_json TEXT NOT NULL
)'''
STATUSES = ('inserted', 'updated', 'duplicate', 'invalid', 'conflict', 'stale')


def response_for(row: Row, *, detail: bool = False) -> dict:
    result = {field: row[field] for field in ('id', 'channel', 'seller_account_id', 'created_at')}
    summary = json.loads(row['summary_json'])
    order_period = summary.pop('order_period', None)
    result['summary'] = summary
    if detail:
        result['rows'] = json.loads(row['rows_json'])
        if order_period is not None:
            result['order_period'] = order_period
    return result


def replay_import(db: Connection, request_id: str, identity: tuple[str, ...]) -> dict | None:
    if not order_table_exists(db, RUNS):
        return None
    existing = db.execute(f'SELECT * FROM {RUNS} WHERE id=?', (request_id,)).fetchone()
    if existing is None:
        return None
    previous = tuple(existing[field] for field in ('channel', 'seller_account_id', 'manager_id', 'file_digest'))
    if previous != identity:
        raise HTTPException(409, 'import_request_conflict')
    return response_for(existing, detail=True)


def parse_xlsx(seller: SellerAccount, raw: bytes):
    try:
        return read_demo_xlsx(seller, raw)
    except DemoOrderHeadersError:
        raise
    except DemoOrderSourceError as error:
        raise HTTPException(413 if error.code == 'xlsx_too_large' else 422, error.code) from None


def summarize(results: tuple[ImportRowResult, ...]) -> dict:
    counts = Counter(row.status for row in results)
    return {
        'summary': {'total': len(results), **{status: counts[status] for status in STATUSES}},
        'rows': [{'row': row.row, 'status': row.status, 'reason': row.reason} for row in results],
    }


def preview_fingerprint(seller: SellerAccount, digest: str, details: dict) -> str:
    return sha256(json.dumps([seller, digest, details], sort_keys=True).encode()).hexdigest()


def import_order_period(rows: list[SourceRow], results: tuple[ImportRowResult, ...]) -> dict[str, str] | None:
    try:
        dates = [row.normalized.line.ordered_at.astimezone(KOREA_TIME).date()
                 for row, result in zip(rows, results, strict=True)
                 if row.normalized is not None and result.status in ('inserted', 'updated', 'duplicate')]
    except OverflowError:
        return None
    if not dates:
        return None
    return {'date_from': min(dates).isoformat(), 'date_to': max(dates).isoformat()}


def preview_demo_order_import(catalog: CatalogStore, seller: SellerAccount, raw: bytes) -> dict:
    rows = parse_xlsx(seller, raw)
    location = catalog.path.resolve().as_uri() + '?mode=ro' if catalog.path.exists() else ':memory:'
    with closing(connect(location, uri=True, timeout=5)) as db:
        db.row_factory = Row
        db.execute('PRAGMA query_only=ON')
        db.execute('BEGIN')
        details = summarize(preview_source_rows(catalog, db, rows))
    return {'channel': seller[0], 'seller_account_id': seller[1],
            'preview_token': preview_fingerprint(seller, sha256(raw).hexdigest(), details), **details}


def save_demo_order_import(catalog: CatalogStore, seller: SellerAccount, request_id: str, manager_id: str,
                           raw: bytes, preview_token: str | None = None) -> dict:
    digest = sha256(raw).hexdigest()
    identity = (*seller, manager_id, digest)
    with catalog.transaction() as db:
        existing = replay_import(db, request_id, identity)
        if existing is not None:
            return existing
    rows = parse_xlsx(seller, raw)

    with catalog.transaction() as db:
        db.execute(SCHEMA)
        existing = replay_import(db, request_id, identity)
        if existing is not None:
            return existing

        results = apply_source_rows_in_transaction(catalog, db, seller, 'synthetic_file', request_id, rows, {})
        details = summarize(results)
        if preview_token is not None and preview_fingerprint(seller, digest, details) != preview_token:
            raise HTTPException(409, 'import_preview_changed')
        summary = details['summary'] | {'order_period': import_order_period(rows, results)}
        stored = db.execute(f'''INSERT INTO {RUNS} (id, channel, seller_account_id, manager_id, file_digest,
            created_at, summary_json, rows_json) VALUES (?,?,?,?,?,?,?,?) RETURNING {FIELDS}, rows_json''',
            (request_id, *seller, manager_id, digest, datetime.now(timezone.utc).isoformat(),
             json.dumps(summary), json.dumps(details['rows']))).fetchone()
        return response_for(stored, detail=True)


async def upload_bytes(request: Request) -> bytes:
    if request.headers.get('content-type') != 'application/octet-stream':
        raise HTTPException(415, 'invalid_xlsx')
    data = bytearray()
    async for part in request.stream():
        if len(data) + len(part) > MAX_XLSX_BYTES:
            raise HTTPException(413, 'xlsx_too_large')
        data.extend(part)
    return bytes(data)


def register_demo_order_import_routes(app, catalog: CatalogStore, require_admin):
    root = '/api/v1/admin/demo-order-imports'

    def owner(account=Depends(require_admin)):
        return require_named_owner(account)

    @app.exception_handler(DemoOrderHeadersError)
    async def invalid_headers(_request: Request, error: DemoOrderHeadersError):
        return JSONResponse(status_code=422, headers={'Cache-Control': 'no-store'}, content={
            'detail': error.code,
            'header_issues': {'row': error.row, 'missing': error.missing, 'duplicate': error.duplicate},
        })

    @app.get(root + '/formats', dependencies=[Depends(owner)])
    def import_formats(response: Response):
        response.headers['Cache-Control'] = 'no-store'
        return SPREADSHEET_FORMATS

    @app.get(root + '/sample', dependencies=[Depends(owner)], response_class=Response)
    def import_sample(channel: DemoChannel):
        return Response(demo_order_sample(channel), media_type=XLSX_MEDIA_TYPE, headers={
            'Cache-Control': 'no-store',
            'Content-Disposition': f'attachment; filename="synthetic-{channel}-orders.xlsx"',
            'X-Content-Type-Options': 'nosniff',
        })

    @app.get(root, dependencies=[Depends(owner)])
    def list_imports(response: Response, offset: Annotated[int, Query(ge=0, le=2**31 - 1)] = 0,
                     limit: Annotated[int, Query(ge=1, le=100)] = 20):
        response.headers['Cache-Control'] = 'no-store'
        with catalog.transaction() as db:
            if not order_table_exists(db, RUNS):
                return {'items': [], 'total': 0}
            total = db.execute(f'SELECT COUNT(*) FROM {RUNS}').fetchone()[0]
            rows = db.execute(f'SELECT {FIELDS} FROM {RUNS} ORDER BY rowid DESC LIMIT ? OFFSET ?', (limit, offset))
            return {'items': [response_for(row) for row in rows], 'total': total}

    @app.get(root + '/{identifier}', dependencies=[Depends(owner)])
    def import_detail(identifier: UUID, response: Response):
        response.headers['Cache-Control'] = 'no-store'
        with catalog.transaction() as db:
            row = db.execute(f'SELECT {FIELDS}, rows_json FROM {RUNS} WHERE id=?', (str(identifier),)).fetchone() \
                if order_table_exists(db, RUNS) else None
            if row is None:
                raise HTTPException(404, 'import_not_found')
            return response_for(row, detail=True)

    @app.post(root, status_code=201)
    async def upload(request: Request, response: Response, channel: DemoChannel, seller_account_id: Identifier,
                     request_id: UUID, preview_token: Annotated[str | None, Query(pattern=r'^[a-f0-9]{64}$')] = None,
                     account=Depends(owner)):
        response.headers['Cache-Control'] = 'no-store'
        return await run_in_threadpool(save_demo_order_import, catalog, (channel, seller_account_id),
                                       str(request_id), account['id'], await upload_bytes(request), preview_token)

    @app.post(root + '/preview', dependencies=[Depends(owner)])
    async def preview(request: Request, response: Response, channel: DemoChannel, seller_account_id: Identifier):
        response.headers['Cache-Control'] = 'no-store'
        return await run_in_threadpool(preview_demo_order_import, catalog, (channel, seller_account_id),
                                       await upload_bytes(request))
