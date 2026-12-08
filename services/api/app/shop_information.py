"""Draft and publication storage for customer-facing business and policy information."""

import json
import sqlite3
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from fastapi import Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from starlette.concurrency import run_in_threadpool

from app.admin_accounts import require_named_owner


FILENAME = 'shop-information.sqlite3'
MAX_BODY_BYTES = 131_072
MAX_REVISION = 2**53 - 1


class Input(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True, str_strip_whitespace=True)


class Company(Input):
    business_name: str = Field(default='', max_length=120)
    representative: str = Field(default='', max_length=80)
    registration_number: str = Field(default='', max_length=40)
    commerce_number: str = Field(default='', max_length=80)
    address: str = Field(default='', max_length=400)
    privacy_contact: str = Field(default='', max_length=120)
    phone: str = Field(default='', max_length=40)
    email: str = Field(default='', max_length=254)
    hours: str = Field(default='', max_length=160)


class Policy(Input):
    body: str = Field(default='', max_length=12_000)


class Revision(Input):
    revision: int = Field(ge=0, le=MAX_REVISION)


class DraftUpdate(Revision):
    content: dict[str, object]


RESOURCE_MODELS = {'company': Company, 'terms': Policy, 'privacy': Policy, 'shipping': Policy, 'returns': Policy}
PolicyKey = Literal['terms', 'privacy', 'shipping', 'returns']
SCHEMA = '''CREATE TABLE IF NOT EXISTS shop_information (
    key TEXT PRIMARY KEY, revision INTEGER NOT NULL, draft TEXT NOT NULL,
    published TEXT, published_at TEXT, published_revision INTEGER
)'''


def resource_model(key):
    model = RESOURCE_MODELS.get(key)
    if model is None:
        raise HTTPException(404, '고객 안내 항목을 찾을 수 없습니다.')
    return model


def initial(key):
    return {'key': key, 'revision': 0, 'draft': resource_model(key)().model_dump(),
            'published': None, 'published_at': None, 'published_revision': None}


def private_state(row):
    return {
        'key': row['key'], 'revision': row['revision'], 'draft': json.loads(row['draft']),
        'published': json.loads(row['published']) if row['published'] is not None else None,
        'published_at': row['published_at'], 'published_revision': row['published_revision'],
    }


class ShopInformationStore:
    def __init__(self, path: Path):
        self.path = path

    @contextmanager
    def read(self):
        try:
            if not self.path.exists():
                yield None
                return
            with closing(sqlite3.connect(self.path.resolve().as_uri() + '?mode=ro', uri=True, timeout=5)) as db:
                db.row_factory = sqlite3.Row
                has_table = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='shop_information'").fetchone()
                yield db if has_table else None
        except (OSError, sqlite3.Error, json.JSONDecodeError):
            raise HTTPException(503, '고객 안내를 불러오지 못했습니다.') from None

    def list(self):
        with self.read() as db:
            rows = {row['key']: row for row in db.execute('SELECT * FROM shop_information')} if db is not None else {}
            return [private_state(rows[key]) if key in rows else initial(key) for key in RESOURCE_MODELS]

    def detail(self, key):
        resource_model(key)
        with self.read() as db:
            row = db.execute('SELECT * FROM shop_information WHERE key=?', (key,)).fetchone() if db is not None else None
            return private_state(row) if row else initial(key)

    def public(self, key):
        resource_model(key)
        with self.read() as db:
            row = db.execute('SELECT published, published_at FROM shop_information WHERE key=?', (key,)).fetchone() if db is not None else None
            return {'content': json.loads(row['published']), 'published_at': row['published_at']} if row and row['published'] is not None else {'content': None, 'published_at': None}

    @staticmethod
    def _policy_notices(db):
        if db is None:
            return []
        rows = {row['key']: row for row in db.execute(
            "SELECT key,published_revision,published_at,published FROM shop_information WHERE key<>'company' AND published IS NOT NULL"
        )}
        return [
            {'key': key, 'revision': rows[key]['published_revision'], 'published_at': rows[key]['published_at'],
             'body': json.loads(rows[key]['published'])['body']}
            for key in RESOURCE_MODELS if key in rows
        ]

    def policy_notices(self):
        with self.read() as db:
            return self._policy_notices(db)

    @contextmanager
    def _write(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path, timeout=5)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute('BEGIN IMMEDIATE')
            db.execute(SCHEMA)
            yield db

    @contextmanager
    def lock_policy_notices(self):
        """Keep publication stable until the caller commits or rolls back order creation."""
        try:
            with self._write() as db:
                yield self._policy_notices(db)
        except (OSError, sqlite3.Error, json.JSONDecodeError):
            raise HTTPException(503, '주문 전 안내를 확인하지 못했습니다.') from None

    def update(self, key, revision, content=None):
        """Save validated content, or publish the saved draft when content is omitted."""
        try:
            with self._write() as db:
                row = db.execute('SELECT * FROM shop_information WHERE key=?', (key,)).fetchone()
                state = private_state(row) if row else initial(key)
                if state['revision'] != revision or revision == MAX_REVISION:
                    raise HTTPException(409, '최신 고객 안내를 확인한 뒤 다시 요청해 주세요.')
                state['revision'] += 1
                if content is not None:
                    state['draft'] = content
                else:
                    if not any(state['draft'].values()):
                        raise HTTPException(422, '게시할 내용을 작성해 주세요.')
                    if state['published_revision'] == revision:
                        raise HTTPException(409, '이미 게시된 내용입니다.')
                    state.update(published=state['draft'], published_at=datetime.now(timezone.utc).isoformat(),
                                 published_revision=state['revision'])
                db.execute('''INSERT INTO shop_information (key, revision, draft, published, published_at, published_revision)
                    VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT(key) DO UPDATE SET revision=excluded.revision, draft=excluded.draft,
                    published=excluded.published, published_at=excluded.published_at, published_revision=excluded.published_revision''',
                    (key, state['revision'], json.dumps(state['draft'], ensure_ascii=False),
                     json.dumps(state['published'], ensure_ascii=False) if state['published'] is not None else None,
                     state['published_at'], state['published_revision']))
                return state
        except (OSError, sqlite3.Error, json.JSONDecodeError):
            raise HTTPException(503, '고객 안내를 저장하지 못했습니다.') from None


async def read_input(request, model):
    raw = bytearray()
    async for part in request.stream():
        if len(raw) + len(part) > MAX_BODY_BYTES:
            raise HTTPException(413, '고객 안내 입력이 너무 깁니다.')
        raw.extend(part)
    try:
        return model.model_validate_json(raw)
    except ValidationError:
        raise HTTPException(422, '고객 안내 입력 형식을 확인해 주세요.') from None


def register_shop_information_routes(application, require_admin, store: ShopInformationStore):
    admin = '/api/v1/admin/shop-information'

    def owner(account=Depends(require_admin)):
        return require_named_owner(account)

    @application.get('/api/v1/shop-information/{key}')
    def public(key: str, response: Response):
        response.headers['Cache-Control'] = 'no-store'
        return store.public(key)

    @application.get(admin, dependencies=[Depends(owner)])
    def listing(response: Response):
        response.headers['Cache-Control'] = 'no-store'
        return {'items': store.list()}

    @application.get(admin + '/{key}', dependencies=[Depends(owner)])
    def detail(key: str, response: Response):
        response.headers['Cache-Control'] = 'no-store'
        return store.detail(key)

    @application.put(admin + '/{key}', dependencies=[Depends(owner)])
    async def draft(key: str, request: Request, response: Response):
        response.headers['Cache-Control'] = 'no-store'
        model = resource_model(key)
        body = await read_input(request, DraftUpdate)
        try:
            content = model.model_validate(body.content).model_dump()
        except ValidationError:
            raise HTTPException(422, '고객 안내 입력 형식을 확인해 주세요.') from None
        return await run_in_threadpool(store.update, key, body.revision, content)

    @application.post(admin + '/{key}/publish', dependencies=[Depends(owner)])
    async def publish(key: str, request: Request, response: Response):
        response.headers['Cache-Control'] = 'no-store'
        resource_model(key)
        body = await read_input(request, Revision)
        return await run_in_threadpool(store.update, key, body.revision)
