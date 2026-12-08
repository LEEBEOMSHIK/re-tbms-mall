import json
import sqlite3
from contextlib import closing
import subprocess
import sys

import pytest


def volume_check(path):
    return subprocess.run(
        [sys.executable, '-m', 'app.production_storage', 'check', str(path)],
        capture_output=True, text=True, timeout=15,
    )


@pytest.mark.parametrize(('name', 'content'), [
    ('customers.sqlite3', b'SYNTHETIC-CORRUPT-PAYLOAD'),
    ('admin-accounts.sqlite3', b'SYNTHETIC-CORRUPT-PAYLOAD'),
    ('shop-information.sqlite3', b'SYNTHETIC-CORRUPT-PAYLOAD'),
    ('customers.sqlite3', b''),
])
def test_offline_check_reports_a_damaged_non_catalog_database(tmp_path, name, content):
    from app.production_storage import initialize

    initialize(tmp_path)
    with closing(sqlite3.connect(tmp_path / 'catalog.sqlite3')) as db:
        db.execute('CREATE TABLE fixture(id TEXT)')
    path = tmp_path / name
    path.write_bytes(content)
    check = volume_check(tmp_path)
    assert check.returncode == 1
    assert f'Database integrity check failed: {name}' in check.stderr
    assert 'SYNTHETIC-CORRUPT-PAYLOAD' not in check.stderr
    assert path.read_bytes() == content


def test_offline_check_preserves_empty_legacy_and_restored_volumes(tmp_path):
    from app.production_storage import MARKER, backup, initialize, restore

    source = tmp_path / 'source'
    source.mkdir()
    initialize(source)
    assert volume_check(source).returncode == 0
    assert {path.name for path in source.iterdir()} == {MARKER}
    db_path = source / 'customers.sqlite3'
    with closing(sqlite3.connect(db_path)) as db, db:
        db.execute('CREATE TABLE customers(value TEXT)')
        db.execute('CREATE TABLE sessions(token TEXT)')
        db.execute("INSERT INTO customers VALUES('fixture')")
        db.execute("INSERT INTO sessions VALUES('synthetic-token')")
    before = db_path.read_bytes()
    assert volume_check(source).returncode == 0
    assert db_path.read_bytes() == before
    assert not (source / 'shop-information.sqlite3').exists()
    snapshot, recovered = tmp_path / 'snapshot', tmp_path / 'recovered'
    backup(source, snapshot)
    restore(snapshot, recovered)
    assert volume_check(recovered).returncode == 0
    with closing(sqlite3.connect(recovered / db_path.name)) as db:
        assert db.execute('SELECT value FROM customers').fetchone() == ('fixture',)
        assert db.execute('SELECT token FROM sessions').fetchall() == []


def test_restore_preserves_blob_and_revokes_sessions(tmp_path):
    from app.production_storage import backup, checksum, restore

    source = tmp_path / 'source'
    source.mkdir()
    asset = b'\x89PNG\x00synthetic-upload'
    with closing(sqlite3.connect(source / 'designs.sqlite3')) as db, db:
        db.execute('CREATE TABLE assets(content BLOB)')
        db.execute('INSERT INTO assets VALUES (?)', (asset,))
    with closing(sqlite3.connect(source / 'customers.sqlite3')) as db, db:
        for table in ('customers', 'sessions', 'flows'):
            db.execute(f'CREATE TABLE {table}(id TEXT)')
            db.execute(f"INSERT INTO {table} VALUES ('fixture')")
    (source / 'storefront.json').write_text('{"revision":0,"sections":[]}')
    (source / '.env').write_text('fixture only')
    snapshot, target = tmp_path / 'snapshot', tmp_path / 'restored'
    backup(source, snapshot)
    assert not (snapshot / '.env').exists()
    restore(snapshot, target)
    assert (target / 'storefront.json').read_bytes() == (source / 'storefront.json').read_bytes()
    with closing(sqlite3.connect(target / 'designs.sqlite3')) as db:
        assert db.execute('SELECT content FROM assets').fetchone() == (asset,)
    with closing(sqlite3.connect(target / 'customers.sqlite3')) as db:
        assert db.execute('SELECT count(*) FROM customers').fetchone() == (1,)
        assert db.execute('SELECT count(*) FROM sessions').fetchone() == (0,)
        assert db.execute('SELECT count(*) FROM flows').fetchone() == (0,)
    with closing(sqlite3.connect(source / 'customers.sqlite3')) as db:
        assert db.execute('SELECT count(*) FROM sessions').fetchone() == (1,)
    with pytest.raises(FileExistsError):
        restore(snapshot, target)
    (snapshot / 'storefront.json').write_text('{}')
    with pytest.raises(ValueError, match='integrity'):
        restore(snapshot, tmp_path / 'damaged')
    assert not (tmp_path / 'damaged').exists()
    manifest = snapshot / 'manifest.json'
    metadata = json.loads(manifest.read_text())
    metadata['sha256']['storefront.json'] = checksum(snapshot / 'storefront.json')
    manifest.write_text(json.dumps(metadata))
    with pytest.raises(ValueError, match='storefront.json'):
        restore(snapshot, tmp_path / 'bad-settings')
    assert not (tmp_path / 'bad-settings').exists()


def test_production_volume_requires_explicit_initialization_and_refuses_demo_orders(tmp_path):
    from app.production_storage import initialize, production_directory

    data = tmp_path / 'volume'
    data.mkdir()
    with pytest.raises(ValueError, match='initialized'):
        production_directory(data)
    initialize(data)
    assert production_directory(data) == data
    with closing(sqlite3.connect(data / 'catalog.sqlite3')) as db, db:
        db.execute('CREATE TABLE sales_orders(is_demo INTEGER, public_number TEXT)')
        db.execute("INSERT INTO sales_orders VALUES (1, 'fixture')")
    with pytest.raises(ValueError, match='synthetic'):
        production_directory(data)


def test_production_factory_uses_volume_and_disables_example_endpoints(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from app.production import application
    from app.production_storage import initialize

    initialize(tmp_path)
    monkeypatch.setenv('MALL_DATA_DIR', str(tmp_path))
    monkeypatch.setenv('STORE_ADMIN_TOKEN', 'ignored-fixture-only')
    with TestClient(application()) as client:
        assert client.get('/api/v1/health').status_code == 200
        assert client.get('/api/v1/storefront').json()['products'] == []
        assert client.get('/api/v1/admin/session/mode').json() == {'named_accounts': True}
        for endpoint in ('/docs', '/openapi.json', '/api/v1/admin/dashboard',
                         '/api/v1/admin/demo-order-imports/sample', '/api/v1/admin/external-sku-review'):
            assert client.get(endpoint).status_code == 404
        assert client.get('/api/v1/admin/catalog', headers={'Authorization': 'Bearer ignored-fixture-only'}).status_code == 401
    assert (tmp_path / 'catalog.sqlite3').is_file()
