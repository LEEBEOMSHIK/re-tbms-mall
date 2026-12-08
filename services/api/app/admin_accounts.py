"""Named internal administrator accounts and server-side access policy."""

import argparse
from contextlib import closing, contextmanager
from getpass import getpass
import hashlib
from pathlib import Path
import secrets
import sqlite3
import time
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.factory import password_hash, password_matches, PASSWORD_ITERATIONS


ROOT = '/api/v1/admin'
SESSION_SECONDS = 8 * 60 * 60
DEFAULT_PATH = Path(__file__).resolve().parents[3] / '.local' / 'admin-accounts.sqlite3'
Role = Literal['owner', 'catalog', 'support']
Username = Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True, pattern=r'^[a-z][a-z0-9._-]{2,63}$')]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Password = Annotated[str, StringConstraints(min_length=12, max_length=128)]
ACCOUNT = 'id, username, name, role, active, version, must_change_password'
MISSING_HASH = f'{PASSWORD_ITERATIONS}:' + '00' * 16 + ':' + '00' * 32

CATALOG_ACCESS = {
    'GET': {'/catalog', '/sales-categories', '/inventory/overview', '/products/{product_id}/images',
            '/products/{product_id}/publication'},
    'POST': {'/categories', '/products', '/products/{product_id}/images', '/skus', '/skus/batch',
             '/skus/selected-batch', '/option-values', '/inventory/movements', '/sales-categories'},
    'PUT': {'/products/{product_id}', '/products/{product_id}/publication', '/categories/{category_id}',
            '/skus/{sku_id}/reorder-point', '/skus/{sku_id}/settings', '/option-values/{value_id}',
            '/sales-categories/{identifier}'},
    'DELETE': {'/products/{product_id}', '/products/{product_id}/images/{image_id}'},
}
SUPPORT_ACCESS = {
    'GET': {'/sales-orders', '/sales-orders/{order_id}', '/sales-orders/{order_id}/fulfillment',
            '/sales-orders/{order_id}/payment-recovery', '/sales-orders/{order_id}/cancellation', '/claims', '/claims/{identifier}',
            '/claims/{identifier}/review', '/reviews', '/reviews/{review_id}', '/faq', '/faq/{uid}', '/inquiries', '/inquiries/{uid}'},
    'PUT': {'/reviews/{review_id}', '/faq/{uid}', '/inquiries/{uid}'},
    'POST': {'/claims/{identifier}', '/claims/{identifier}/review', '/sales-orders/{order_id}/fulfillment', '/sales-orders/{order_id}/payment-recovery',
             '/sales-orders/{order_id}/cancellation'},
}


class Input(BaseModel):
    model_config = ConfigDict(extra='forbid', hide_input_in_errors=True)


class AccountInput(Input):
    username: Username
    name: Name
    role: Role
    password: Password


class AccountUpdate(Input):
    name: Name
    role: Role
    active: bool
    password: Password | None = None
    version: int = Field(ge=0)


class LoginInput(Input):
    username: Username
    password: Annotated[str, StringConstraints(min_length=1, max_length=128)]


class PasswordUpdate(Input):
    current_password: Password
    new_password: Password


def public_account(row):
    return {**dict(row), 'active': bool(row['active']), 'must_change_password': bool(row['must_change_password'])}


def unauthorized():
    return HTTPException(401, 'Administrator authentication required.', headers={'WWW-Authenticate': 'Bearer'})


def require_named_owner(account):
    if account['role'] != 'owner' or not account['id']:
        raise HTTPException(403, '개인 총괄 계정으로 로그인해 주세요.')
    return account


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


class AdminAccountStore:
    def __init__(self, path):
        self.path = path

    @contextmanager
    def connect(self, *, write=False):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute('PRAGMA foreign_keys=ON')
            db.executescript('''
                CREATE TABLE IF NOT EXISTS internal_admin_accounts (
                    id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
                    role TEXT NOT NULL CHECK(role IN ('owner','catalog','support')),
                    active INTEGER NOT NULL, version INTEGER NOT NULL,
                    must_change_password INTEGER NOT NULL, password_hash TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS internal_admin_sessions (
                    token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES internal_admin_accounts(id),
                    expires_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS internal_admin_session_account ON internal_admin_sessions(account_id);
                CREATE TABLE IF NOT EXISTS internal_admin_attempts (
                    bucket TEXT NOT NULL, attempted_at INTEGER NOT NULL
                );
            ''')
            if write:
                db.execute('BEGIN IMMEDIATE')
            yield db

    def legacy_allowed(self):
        if not self.path.exists():
            return True
        with self.connect() as db:
            return not db.execute('SELECT 1 FROM internal_admin_accounts LIMIT 1').fetchone()

    @staticmethod
    def insert(db, body, password_digest, *, temporary=True):
        identifier = str(uuid4())
        try:
            db.execute('INSERT INTO internal_admin_accounts VALUES (?,?,?,?,1,0,?,?)',
                       (identifier, body.username, body.name, body.role, int(temporary), password_digest))
        except sqlite3.IntegrityError as exc:
            raise HTTPException(409, '이미 사용 중인 아이디입니다.') from exc
        return AdminAccountStore.get_account(db, identifier)

    def bootstrap(self, body):
        if body.role != 'owner':
            raise ValueError('첫 계정은 총괄이어야 합니다.')
        digest = password_hash(body.password)
        with self.connect(write=True) as db:
            if db.execute('SELECT 1 FROM internal_admin_accounts LIMIT 1').fetchone():
                raise HTTPException(409, '이미 운영 계정이 있습니다.')
            return self.insert(db, body, digest, temporary=False)

    def recover_owner(self, username, password):
        digest = password_hash(password)
        with self.connect(write=True) as db:
            account = db.execute('SELECT id FROM internal_admin_accounts WHERE username=? AND role=\'owner\' AND active=1',
                                 (username,)).fetchone()
            if not account:
                raise HTTPException(404, '활성 총괄 계정을 찾을 수 없습니다.')
            db.execute('UPDATE internal_admin_accounts SET password_hash=?, must_change_password=1, version=version+1 WHERE id=?',
                       (digest, account['id']))
            db.execute('DELETE FROM internal_admin_sessions WHERE account_id=?', (account['id'],))
            db.execute('DELETE FROM internal_admin_attempts WHERE bucket IN (?,?)', (username, '*'))

    @staticmethod
    def get_account(db, identifier):
        row = db.execute(f'SELECT {ACCOUNT} FROM internal_admin_accounts WHERE id=?', (identifier,)).fetchone()
        if not row:
            raise HTTPException(404, '관리자 계정을 찾을 수 없습니다.')
        return public_account(row)

    def list(self):
        with self.connect() as db:
            return [public_account(row) for row in db.execute(f'SELECT {ACCOUNT} FROM internal_admin_accounts ORDER BY username')]

    def review_staff(self):
        with self.connect() as db:
            return [dict(row) for row in db.execute("""SELECT id,name,role FROM internal_admin_accounts
                WHERE active=1 AND must_change_password=0 AND role IN ('owner','support') ORDER BY name,id""")]

    def get(self, identifier):
        with self.connect() as db:
            return self.get_account(db, identifier)

    def create(self, body):
        digest = password_hash(body.password)
        with self.connect(write=True) as db:
            return self.insert(db, body, digest)

    def update(self, identifier, body):
        digest = password_hash(body.password) if body.password else None
        with self.connect(write=True) as db:
            current = self.get_account(db, identifier)
            if current['version'] != body.version:
                raise HTTPException(409, '다른 관리자가 먼저 저장했습니다. 최신 내용을 확인해 주세요.')
            if current['active'] and current['role'] == 'owner' and (not body.active or body.role != 'owner'):
                other_owner = db.execute('SELECT 1 FROM internal_admin_accounts WHERE role=\'owner\' AND active=1 AND id<>? LIMIT 1',
                                         (identifier,)).fetchone()
                if not other_owner:
                    raise HTTPException(409, '활성 총괄 계정은 하나 이상 필요합니다.')
            db.execute('''UPDATE internal_admin_accounts SET name=?,role=?,active=?,version=version+1,
                          password_hash=COALESCE(?,password_hash),must_change_password=? WHERE id=?''',
                       (body.name, body.role, body.active, digest, bool(digest) or current['must_change_password'], identifier))
            if digest or body.role != current['role'] or body.active != current['active']:
                db.execute('DELETE FROM internal_admin_sessions WHERE account_id=?', (identifier,))
            return self.get_account(db, identifier)

    @staticmethod
    def issue(db, identifier, now):
        token = 'adm_' + secrets.token_urlsafe(32)
        db.execute('DELETE FROM internal_admin_sessions WHERE expires_at<=?', (now,))
        db.execute('INSERT INTO internal_admin_sessions VALUES (?,?,?)', (token_hash(token), identifier, now + SESSION_SECONDS))
        return {'token': token, 'account': AdminAccountStore.get_account(db, identifier)}

    def login(self, body):
        now = int(time.time())
        with self.connect(write=True) as db:
            db.execute('DELETE FROM internal_admin_attempts WHERE attempted_at<=?', (now - 900,))
            counts = dict(db.execute('SELECT bucket,COUNT(*) FROM internal_admin_attempts WHERE bucket IN (?,?) GROUP BY bucket',
                                     (body.username, '*')))
            if counts.get(body.username, 0) >= 5 or counts.get('*', 0) >= 90:
                raise HTTPException(429, '로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.', headers={'Retry-After': '900'})
            db.executemany('INSERT INTO internal_admin_attempts VALUES (?,?)', [(body.username, now), ('*', now)])
            row = db.execute('SELECT id,active,password_hash FROM internal_admin_accounts WHERE username=?', (body.username,)).fetchone()
        matches = password_matches(body.password, row['password_hash'] if row else MISSING_HASH)
        if not matches or not row or not row['active']:
            raise unauthorized()
        with self.connect(write=True) as db:
            current = db.execute('SELECT active,password_hash FROM internal_admin_accounts WHERE id=?', (row['id'],)).fetchone()
            if not current or not current['active'] or current['password_hash'] != row['password_hash']:
                raise unauthorized()
            db.execute('DELETE FROM internal_admin_attempts WHERE bucket=?', (body.username,))
            return self.issue(db, row['id'], now)

    def session(self, token):
        if not token.startswith('adm_') or len(token) != 47 or not self.path.exists():
            return None
        with self.connect() as db:
            row = db.execute('''SELECT a.id, a.username, a.name, a.role, a.active, a.version, a.must_change_password
                                FROM internal_admin_sessions s JOIN internal_admin_accounts a ON a.id=s.account_id
                                WHERE s.token_hash=? AND s.expires_at>? AND a.active=1''', (token_hash(token), int(time.time()))).fetchone()
            return public_account(row) if row else None

    def logout(self, token):
        with self.connect(write=True) as db:
            db.execute('DELETE FROM internal_admin_sessions WHERE token_hash=?', (token_hash(token),))

    def change_password(self, token, account, body):
        if body.current_password == body.new_password:
            raise HTTPException(422, '새 비밀번호는 현재 비밀번호와 다르게 입력해 주세요.')
        with self.connect() as db:
            current = db.execute('SELECT password_hash FROM internal_admin_accounts WHERE id=?', (account['id'],)).fetchone()
        if not current or not password_matches(body.current_password, current['password_hash']):
            raise HTTPException(422, '현재 비밀번호를 확인해 주세요.')
        digest = password_hash(body.new_password)
        with self.connect(write=True) as db:
            now = int(time.time())
            valid = db.execute('SELECT 1 FROM internal_admin_sessions WHERE token_hash=? AND account_id=? AND expires_at>?',
                               (token_hash(token), account['id'], now)).fetchone()
            if not valid:
                raise unauthorized()
            updated = db.execute('''UPDATE internal_admin_accounts SET password_hash=?, must_change_password=0, version=version+1
                                    WHERE id=? AND active=1 AND password_hash=?''', (digest, account['id'], current['password_hash']))
            if not updated.rowcount:
                raise unauthorized()
            db.execute('DELETE FROM internal_admin_sessions WHERE account_id=?', (account['id'],))
            return self.issue(db, account['id'], now)


class AccountRoute(APIRoute):
    def get_route_handler(self):
        handle = super().get_route_handler()

        async def handle_without_password_echo(request):
            try:
                return await handle(request)
            except RequestValidationError as exc:
                raise HTTPException(422, '아이디·이름·권한과 비밀번호 길이를 확인해 주세요.') from exc

        return handle_without_password_echo


def register_admin_access(app, store, legacy_key, *, enable_legacy=True):
    router = APIRouter(route_class=AccountRoute)
    def credential(authorization: Annotated[str | None, Header()] = None):
        scheme, _, token = (authorization or '').partition(' ')
        return token if scheme.lower() == 'bearer' else ''

    def principal(token, *, allow_legacy=True):
        account = store.session(token)
        if account:
            return account
        if enable_legacy and allow_legacy and store.legacy_allowed():
            if not legacy_key.strip():
                raise HTTPException(503, 'Local merchandising administration is disabled. Configure STORE_ADMIN_TOKEN.')
            if secrets.compare_digest(token.encode(), legacy_key.encode()):
                return {'id': None, 'name': '관리자', 'role': 'owner', 'must_change_password': False}
        raise unauthorized()

    def require_admin(request: Request, token: str = Depends(credential)):
        account = principal(token)
        path = request.scope['route'].path.removeprefix(ROOT)
        if account['must_change_password']:
            raise HTTPException(403, '먼저 비밀번호를 변경해 주세요.')
        access = CATALOG_ACCESS if account['role'] == 'catalog' else SUPPORT_ACCESS
        shared_read = request.method == 'GET' and path == '/navigation'
        if account['role'] != 'owner' and not shared_read and path not in access.get(request.method, set()):
            raise HTTPException(403, '이 관리자 업무에 접근할 권한이 없습니다.')
        return account

    def require_owner(account=Depends(require_admin)):
        return require_named_owner(account)

    @router.get(ROOT + '/session/mode')
    def mode(response: Response):
        response.headers['Cache-Control'] = 'no-store'
        return {'named_accounts': not enable_legacy or not store.legacy_allowed()}

    @router.get(ROOT + '/session')
    def session(response: Response, token: str = Depends(credential)):
        response.headers['Cache-Control'] = 'no-store'
        return principal(token)

    @router.post(ROOT + '/session/login')
    def login(body: LoginInput, response: Response):
        response.headers['Cache-Control'] = 'no-store'
        return store.login(body)

    @router.delete(ROOT + '/session', status_code=204)
    def logout(token: str = Depends(credential)):
        if store.session(token):
            store.logout(token)
        return Response(status_code=204, headers={'Cache-Control': 'no-store'})

    @router.post(ROOT + '/session/password')
    def update_password(body: PasswordUpdate, response: Response, token: str = Depends(credential)):
        response.headers['Cache-Control'] = 'no-store'
        return store.change_password(token, principal(token, allow_legacy=False), body)

    @router.get(ROOT + '/accounts', dependencies=[Depends(require_owner)])
    def accounts(response: Response):
        response.headers['Cache-Control'] = 'no-store'
        return store.list()

    @router.post(ROOT + '/accounts', dependencies=[Depends(require_owner)], status_code=201)
    def create(body: AccountInput):
        return store.create(body)

    @router.get(ROOT + '/accounts/{identifier}', dependencies=[Depends(require_owner)])
    def detail(identifier: str, response: Response):
        response.headers['Cache-Control'] = 'no-store'
        return store.get(identifier)

    @router.put(ROOT + '/accounts/{identifier}', dependencies=[Depends(require_owner)])
    def update(identifier: str, body: AccountUpdate):
        return store.update(identifier, body)

    app.include_router(router)
    return require_admin


def main():
    parser = argparse.ArgumentParser(description='서버 콘솔에서 관리자 계정을 초기화 또는 복구합니다.')
    parser.add_argument('action', choices=['bootstrap', 'recover'])
    parser.add_argument('username')
    parser.add_argument('--name', default='총괄 관리자')
    parser.add_argument('--database', type=Path, default=DEFAULT_PATH)
    args = parser.parse_args()
    password = getpass('비밀번호: ')
    if password != getpass('비밀번호 확인: '):
        parser.exit(1, '비밀번호가 일치하지 않습니다.\n')
    try:
        body = AccountInput(username=args.username, name=args.name, role='owner', password=password)
        store = AdminAccountStore(args.database)
        if args.action == 'bootstrap':
            store.bootstrap(body)
        else:
            store.recover_owner(body.username, body.password)
    except HTTPException as exc:
        parser.exit(1, f'{exc.detail}\n')
    except ValueError:
        parser.exit(1, '아이디·이름과 비밀번호 길이(12~128자)를 확인해 주세요.\n')
    print('총괄 관리자 계정이 준비되었습니다.')


if __name__ == '__main__':
    main()
