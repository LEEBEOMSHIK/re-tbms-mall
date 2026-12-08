from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from app import main
from app.admin_accounts import AccountInput, AdminAccountStore


PUBLIC = '/api/v1/shop-information'
ADMIN = '/api/v1/admin/shop-information'
PASSWORD = 'synthetic-publication-password'
KEYS = ['company', 'terms', 'privacy', 'shipping', 'returns']


@pytest.fixture
def source(tmp_path, monkeypatch):
    monkeypatch.setattr(main, 'load_admin_token', lambda _: 'test-only-legacy-key')
    path = tmp_path / 'source'
    path.mkdir()
    with new_client(path) as client:
        yield client, path


def new_client(path):
    return TestClient(main.create_app(catalog_path=path / 'catalog.sqlite3'))


def bearer(token):
    return {'Authorization': f'Bearer {token}'}


def sign_in(client, username):
    response = client.post('/api/v1/admin/session/login', json={'username': username, 'password': PASSWORD})
    assert response.status_code == 200
    return bearer(response.json()['token'])


def create_owner(client, path):
    store = AdminAccountStore(path / 'admin-accounts.sqlite3')
    store.bootstrap(AccountInput(username='owner', name='합성 총괄', role='owner', password=PASSWORD))
    return sign_in(client, 'owner')


def test_published_company_and_policy_leave_new_drafts_private(source):
    client, path = source
    owner = create_owner(client, path)
    index = client.get(ADMIN, headers=owner)
    assert index.status_code == 200 and index.headers['Cache-Control'] == 'no-store'
    assert [item['key'] for item in index.json()['items']] == KEYS
    for key in KEYS:
        assert client.get(f'{PUBLIC}/{key}').json() == {'content': None, 'published_at': None}

    company = client.put(f'{ADMIN}/company', headers=owner, json={
        'revision': 0, 'content': {'business_name': '  합성 상호  ', 'phone': '010-0000-0000'},
    }).json()
    assert company['draft']['business_name'] == '합성 상호'
    assert company['draft']['commerce_number'] == '' and company['revision'] == 1
    assert company['published'] is None and company['published_revision'] is None
    assert client.get(f'{PUBLIC}/company').json() == {'content': None, 'published_at': None}
    published_company = client.post(f'{ADMIN}/company/publish', headers=owner, json={'revision': 1}).json()
    assert (published_company['revision'], published_company['published_revision']) == (2, 2)
    assert published_company['published'] == company['draft']

    content = {'body': '첫 문단\n\n둘째 문단 <script>plain text</script>'}
    assert client.put(f'{ADMIN}/terms', headers=owner, json={'revision': 0, 'content': content}).status_code == 200
    published = client.post(f'{ADMIN}/terms/publish', headers=owner, json={'revision': 1})
    assert published.status_code == 200
    timestamp = published.json()['published_at']
    assert datetime.fromisoformat(timestamp).utcoffset().total_seconds() == 0
    assert client.put(f'{ADMIN}/terms', headers=owner, json={
        'revision': 2, 'content': {'body': '공개되지 않은 변경'},
    }).status_code == 200
    public = client.get(f'{PUBLIC}/terms')
    assert public.status_code == 200 and public.headers['Cache-Control'] == 'no-store'
    assert public.json() == {'content': content, 'published_at': timestamp}
    assert client.get(f'{ADMIN}/terms', headers=owner).json()['published_revision'] == 2
    assert client.get(f'{PUBLIC}/company').json()['content'] == published_company['published']
    assert client.get(f'{PUBLIC}/returns').json()['content'] is None


def test_only_named_owner_can_view_edit_or_publish(source):
    client, path = source
    methods = (('GET', ADMIN, None), ('GET', f'{ADMIN}/terms', None),
               ('PUT', f'{ADMIN}/terms', {'revision': 0, 'content': {'body': '합성 초안'}}),
               ('POST', f'{ADMIN}/terms/publish', {'revision': 0}))

    def assert_denied(headers, status):
        for method, url, payload in methods:
            response = client.request(method, url, headers=headers, json=payload)
            assert response.status_code == status

    assert_denied({}, 401)
    assert_denied(bearer('test-only-legacy-key'), 403)
    owner = create_owner(client, path)
    assert client.get(ADMIN, headers=owner).status_code == 200
    assert_denied(bearer('test-only-legacy-key'), 401)
    store = AdminAccountStore(path / 'admin-accounts.sqlite3')
    for role in ('support', 'catalog'):
        store.create(AccountInput(username=role, name='합성 직원', role=role, password=PASSWORD))
        temporary = sign_in(client, role)
        rotated = client.post('/api/v1/admin/session/password', headers=temporary, json={
            'current_password': PASSWORD, 'new_password': PASSWORD + '-rotated',
        })
        assert rotated.status_code == 200
        assert_denied(bearer(rotated.json()['token']), 403)
    assert client.get(f'{PUBLIC}/terms').json() == {'content': None, 'published_at': None}


def test_invalid_content_and_stale_actions_preserve_state(source):
    client, path = source
    owner = create_owner(client, path)
    terms = f'{ADMIN}/terms'
    company = f'{ADMIN}/company'
    assert client.get(f'{PUBLIC}/other').status_code == 404
    assert client.get(f'{ADMIN}/other', headers=owner).status_code == 404
    for invalid in ({'revision': True, 'content': {'body': '합성'}},
                    {'revision': '0', 'content': {'body': '합성'}},
                    {'revision': 2**53, 'content': {'body': '합성'}},
                    {'revision': 0, 'content': {'body': 42}},
                    {'revision': 0, 'content': {'body': '합성' * 6001}},
                    {'revision': 0, 'content': {'body': '합성', 'revision': 0}},
                    {'revision': 0, 'content': {'business_name': '합성'}}):
        assert client.put(terms, headers=owner, json=invalid).status_code == 422
    for invalid in ({'email': True}, {'business_name': '가' * 121}, {'address': None}, {'body': '합성'}):
        assert client.put(company, headers=owner, json={'revision': 0, 'content': invalid}).status_code == 422
    assert client.put(terms, headers=owner, content=b'{bad').status_code == 422
    oversized = client.put(terms, headers=owner, content=b' ' * 131073)
    assert oversized.status_code == 413
    assert client.put(terms, headers=owner, json={'revision': 0, 'content': {'body': ' \n '}}).status_code == 200
    assert client.post(f'{terms}/publish', headers=owner, json={'revision': 1}).status_code == 422
    assert client.post(f'{company}/publish', headers=owner, json={'revision': 0}).status_code == 422
    assert client.put(terms, headers=owner, json={'revision': 1, 'content': {'body': '새 초안'}}).status_code == 200
    assert client.post(f'{terms}/publish', headers=owner, json={'revision': 1}).status_code == 409
    assert client.put(terms, headers=owner, json={'revision': 1, 'content': {'body': '오래된 변경'}}).status_code == 409
    assert client.get(f'{PUBLIC}/terms').json()['content'] is None
    action = client.post(f'{terms}/publish', headers=owner, json={'revision': 2})
    assert action.status_code == 200
    assert action.json()['published'] == {'body': '새 초안'}
    assert client.post(f'{terms}/publish', headers=owner, json={'revision': 2}).status_code == 409


def test_default_database_is_included_in_production_backup(source, tmp_path):
    from app.production_storage import backup, restore

    client, path = source
    owner = create_owner(client, path)
    shipping = f'{ADMIN}/shipping'
    content = {'body': '합성 배송 안내의 게시본'}
    assert client.put(shipping, headers=owner, json={'revision': 0, 'content': content}).status_code == 200
    assert client.post(f'{shipping}/publish', headers=owner, json={'revision': 1}).status_code == 200
    assert client.put(shipping, headers=owner, json={
        'revision': 2, 'content': {'body': '합성 배송 안내의 새 초안'},
    }).status_code == 200
    before = client.get(f'{PUBLIC}/shipping').json()
    assert before['content'] == content

    snapshot, recovered = tmp_path / 'backup', tmp_path / 'restore'
    backup(path, snapshot)
    assert (snapshot / 'shop-information.sqlite3').is_file()
    restore(snapshot, recovered)
    with new_client(recovered) as restored:
        assert restored.get(f'{PUBLIC}/shipping').json() == before
        assert restored.get(shipping, headers=owner).status_code == 401
        new_auth = sign_in(restored, 'owner')
        saved = restored.get(shipping, headers=new_auth).json()
        assert saved['draft'] == {'body': '합성 배송 안내의 새 초안'}
        assert (saved['revision'], saved['published_revision']) == (3, 2)
