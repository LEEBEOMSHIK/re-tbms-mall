import pytest
from fastapi.testclient import TestClient

from app import main


@pytest.fixture
def setup(tmp_path, monkeypatch):
    monkeypatch.setattr(main, 'load_admin_token', lambda _: 'synthetic-admin-key')
    db = tmp_path / 'admin.sqlite3'
    client = TestClient(main.create_app(catalog_path=tmp_path / 'catalog.sqlite3',
                                      storefront_path=tmp_path / 'store.json', admin_accounts_path=db))
    return client, db


ROOT = '/api/v1/admin'
TEMP = 'synthetic temporary passphrase'
FINAL = 'synthetic replacement passphrase'


def auth(token):
    return {'Authorization': f'Bearer {token}'}


def login(client, name, password):
    return client.post(ROOT + '/session/login', json={'username': name, 'password': password})


def change(client, token):
    return client.post(ROOT + '/session/password', headers=auth(token),
                       json={'current_password': TEMP, 'new_password': FINAL})


def test_bootstrap_and_scoped_access(setup):
    from app.admin_accounts import AccountInput, AdminAccountStore

    client, db = setup
    assert client.get(ROOT + '/storefront', headers=auth('synthetic-admin-key')).status_code == 200
    AdminAccountStore(db).bootstrap(AccountInput(username='owner', name='합성 총괄', role='owner', password=TEMP))
    assert client.get(ROOT + '/storefront', headers=auth('synthetic-admin-key')).status_code == 401
    owner = login(client, 'owner', TEMP).json()['token']
    for role, allowed, denied in [('catalog', '/catalog', '/sales-orders'), ('support', '/sales-orders', '/catalog')]:
        created = client.post(ROOT + '/accounts', headers=auth(owner),
                              json={'username': role, 'name': '합성 직원', 'role': role, 'password': TEMP})
        assert created.status_code == 201
        assert 'password' not in created.json()
        token = login(client, role, TEMP).json()['token']
        assert client.get(ROOT + allowed, headers=auth(token)).status_code == 403
        rotated = change(client, token)
        assert rotated.status_code == 200
        assert client.get(ROOT + allowed, headers=auth(token)).status_code == 401
        token = rotated.json()['token']
        assert client.get(ROOT + allowed, headers=auth(token)).status_code == 200
        assert client.get(ROOT + denied, headers=auth(token)).status_code == 403
        assert client.get(ROOT + '/accounts', headers=auth(token)).status_code == 403
        assert client.put(ROOT + '/navigation', headers=auth(token), json={}).status_code == 403


def test_account_update_revokes_sessions_and_protects_last_owner(setup):
    from app.admin_accounts import AccountInput, AdminAccountStore

    client, db = setup
    primary = AdminAccountStore(db).bootstrap(AccountInput(username='owner', name='합성 총괄', role='owner', password=TEMP))
    owner = auth(login(client, 'owner', TEMP).json()['token'])
    revise = {'name': '합성 총괄', 'role': 'owner', 'active': False, 'version': primary['version']}
    assert client.put(ROOT + '/accounts/' + primary['id'], headers=owner, json=revise).status_code == 409
    row = client.post(ROOT + '/accounts', headers=owner, json={
        'username': 'worker', 'name': '합성 직원', 'role': 'catalog', 'password': TEMP,
    }).json()
    old = login(client, 'worker', TEMP).json()['token']
    revise = {'name': row['name'], 'role': 'support', 'active': False, 'version': row['version']}
    url = ROOT + '/accounts/' + row['id']
    assert client.put(url, headers=owner, json=revise).status_code == 200
    assert client.put(url, headers=owner, json=revise).status_code == 409
    assert client.get(ROOT + '/session', headers=auth(old)).status_code == 401
    assert login(client, 'worker', TEMP).status_code == 401


def test_password_validation_recovery_and_throttling(setup):
    from app.admin_accounts import AccountInput, AdminAccountStore

    client, db = setup
    store = AdminAccountStore(db)
    store.bootstrap(AccountInput(username='owner', name='합성 총괄', role='owner', password=TEMP))
    token = login(client, 'owner', TEMP).json()['token']
    invalid = login(client, 'owner', 'test-only' * 16)
    assert invalid.status_code == 422
    assert 'test-only' not in invalid.text
    for _ in range(5):
        assert login(client, 'owner', FINAL).status_code == 401
    assert login(client, 'owner', TEMP).status_code == 429
    store.recover_owner('owner', FINAL)
    assert client.get(ROOT + '/session', headers=auth(token)).status_code == 401
    recovered = login(client, 'owner', FINAL).json()
    assert recovered['account']['must_change_password'] is True
    assert client.get(ROOT + '/accounts', headers=auth(recovered['token'])).status_code == 403


def test_role_change_and_password_reset_invalidate_all_previous_sessions(setup):
    from app.admin_accounts import AccountInput, AdminAccountStore

    client, db = setup
    store = AdminAccountStore(db)
    store.bootstrap(AccountInput(username='owner', name='합성 총괄', role='owner', password=TEMP))
    owner = auth(login(client, 'owner', TEMP).json()['token'])
    row = store.create(AccountInput(username='worker', name='합성 직원', role='catalog', password=TEMP))
    temporary = login(client, 'worker', TEMP).json()['token']
    first = change(client, temporary).json()['token']
    second = login(client, 'worker', FINAL).json()['token']
    assert client.get(ROOT + '/catalog', headers=auth(first)).status_code == 200
    url = ROOT + '/accounts/' + row['id']
    role_update = {'name':row['name'], 'role':'support', 'active':True, 'version':row['version'] + 1}
    assert client.put(url, headers=owner, json=role_update).status_code == 200
    for token in (first, second):
        assert client.get(ROOT + '/session', headers=auth(token)).status_code == 401
    first = login(client, 'worker', FINAL).json()['token']
    second = login(client, 'worker', FINAL).json()['token']
    assert client.get(ROOT + '/sales-orders', headers=auth(first)).status_code == 200
    assert client.get(ROOT + '/catalog', headers=auth(first)).status_code == 403
    reset = {**role_update, 'version':role_update['version'] + 1, 'password':TEMP}
    assert client.put(url, headers=owner, json=reset).status_code == 200
    for token in (first, second):
        assert client.get(ROOT + '/session', headers=auth(token)).status_code == 401
    assert login(client, 'worker', FINAL).status_code == 401
    assert login(client, 'worker', TEMP).json()['account']['must_change_password'] is True
