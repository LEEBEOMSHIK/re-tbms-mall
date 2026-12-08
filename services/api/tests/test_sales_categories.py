import sqlite3
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest

from test_inventory import setup, sku, snapshot, AUTH, BASE


URL = BASE + '/sales-categories'


def payload(**changes):
    return {'name': '선물 모음', 'sort_order': 0, 'is_active': True, 'root_category_ids': [], **changes}


def create(client, **changes):
    result = client.post(URL, headers=AUTH, json=payload(**changes))
    assert result.status_code == 201, result.text
    return result.json()


def test_empty_auth_and_persistent_public_settings(setup):
    client, path, restart = setup
    for method, suffix, body in [('GET', '', None), ('POST', '', payload()), ('PUT', '/missing', payload(version=0))]:
        for headers in [{}, {'Authorization': 'Bearer wrong'}]:
            assert client.request(method, URL + suffix, headers=headers, json=body).status_code == 401
    assert not path.exists()
    assert client.get('/api/v1/sales-categories').json() == {'items': []}
    first = create(client, sort_order=10, root_category_ids=['tops', 'accessory'])
    second = create(client, name='직접 정한 이름', sort_order=0)
    hidden = create(client, name='준비 중', is_active=False)
    assert first['version'] == 0 and first['root_category_ids'] == ['tops', 'accessory']
    assert restart().get('/api/v1/sales-categories').json()['items'] == [second, first]
    assert len(client.get(URL, headers=AUTH).json()['items']) == 3
    changed = client.put(URL + '/' + first['id'], headers=AUTH, json=payload(name='변경', version=0, is_active=False)).json()
    assert changed['version'] == 1 and changed['root_category_ids'] == []
    assert client.get('/api/v1/sales-categories').json()['items'] == [second]
    assert hidden['is_active'] is False


@pytest.mark.parametrize('changes', [
    {'name': ''}, {'name': '  '}, {'name': 'x' * 81}, {'sort_order': -1}, {'sort_order': 10001},
    {'sort_order': True}, {'is_active': 'true'}, {'root_category_ids': ['tops', 'tops']},
    {'root_category_ids': ['missing']}, {'root_category_ids': ['tops-tee']}, {'unexpected': 1},
])
def test_validation(setup, changes):
    client, _, _ = setup
    assert client.post(URL, headers=AUTH, json=payload(**changes)).status_code == 422


@pytest.mark.parametrize(('roots', 'resolved_icon'), [
    ([], 'grid'),
    (['tops', 'bottoms'], 'apparel'),
    (['accessory'], 'accessory'),
    (['diy-kit'], 'diy_kit'),
    (['tops', 'accessory'], 'grid'),
])
def test_auto_icon_resolves_from_distinct_linked_root_types(setup, roots, resolved_icon):
    client, _, _ = setup
    category = create(client, root_category_ids=roots)
    assert category['icon'] == 'auto'
    assert category['resolved_icon'] == resolved_icon


def test_explicit_icon_survives_restart_and_omitted_update(setup):
    client, _, restart = setup
    category = create(client, root_category_ids=['tops'], icon='gift')
    assert category['icon'] == category['resolved_icon'] == 'gift'
    client = restart()
    result = client.put(URL + '/' + category['id'], headers=AUTH, json=payload(
        name='새 이름', root_category_ids=['accessory'], version=0,
    ))
    assert result.status_code == 200
    saved = result.json()
    assert saved['icon'] == saved['resolved_icon'] == 'gift'
    assert client.get(URL, headers=AUTH).json() == {'items': [saved]}
    assert client.get('/api/v1/sales-categories').json() == {'items': [saved]}

    result = client.put(URL + '/' + category['id'], headers=AUTH, json=payload(
        name='새 이름', root_category_ids=['accessory'], version=1, icon='auto',
    ))
    assert result.status_code == 200
    assert result.json()['icon'] == 'auto'
    assert result.json()['resolved_icon'] == 'accessory'


@pytest.mark.parametrize('invalid_icon', [None, '', 'star', 1])
def test_invalid_icon_is_rejected(setup, invalid_icon):
    client, _, _ = setup
    category = create(client)
    assert client.post(URL, headers=AUTH, json=payload(name='다른 이름', icon=invalid_icon)).status_code == 422
    assert client.put(URL + '/' + category['id'], headers=AUTH,
                      json=payload(version=0, icon=invalid_icon)).status_code == 422
    assert client.get(URL, headers=AUTH).json() == {'items': [category]}


def test_conflicts_are_atomic_and_mapping_can_be_reassigned(setup):
    client, _, _ = setup
    first = create(client, root_category_ids=['tops'])
    second = create(client, name='둘째', root_category_ids=['accessory'])
    assert client.post(URL, headers=AUTH, json=payload(name='셋째', root_category_ids=['tops'])).status_code == 409
    assert client.post(URL, headers=AUTH, json=payload(name=' 선물 모음 ')).status_code == 409
    before = client.get(URL, headers=AUTH).json()
    for changes, status in [({'version': 7}, 409), ({'root_category_ids': ['tops']}, 409), ({'root_category_ids': ['missing']}, 422)]:
        result = client.put(URL + '/' + second['id'], headers=AUTH,
                            json=payload(name='둘째', version=0) | changes)
        assert result.status_code == status
        assert client.get(URL, headers=AUTH).json() == before
    assert client.put(URL + '/missing', headers=AUTH, json=payload(version=0)).status_code == 404
    assert client.put(URL + '/' + first['id'], headers=AUTH, json=payload(version=0)).status_code == 200
    assert client.put(URL + '/' + second['id'], headers=AUTH, json=payload(name='둘째', version=0, root_category_ids=['tops'])).status_code == 200


def test_inventory_filter_and_existing_data_preserved(setup):
    client, _, _ = setup
    item = sku(client)
    assert client.post(BASE + '/inventory/movements', headers=AUTH, json={
        'sku_id': item['id'], 'version': 0, 'delta': 7, 'reason_code': 'adjust_in',
        'request_id': str(uuid4()),
    }).status_code == 200
    before = snapshot(client)
    selected = create(client, root_category_ids=['tops', 'accessory'])
    empty = create(client, name='빈 분류')
    for category, count in [('', 1), ('tops', 1), ('tops-tee', 1), ('diy-kit', 0)]:
        result = client.get(BASE + '/inventory/overview', headers=AUTH, params={'sales_category': selected['id'], 'category': category})
        assert result.status_code == 200
        assert result.json()['option_count'] == count
        assert result.json()['total_on_hand'] == count * 7
        assert result.json()['low_stock_count'] == 0
        assert result.json()['low_stock_preview'] == []
    assert client.get(BASE + '/inventory/overview', headers=AUTH, params={'sales_category': empty['id']}).json()['option_count'] == 0
    assert client.get(BASE + '/inventory/overview?sales_category=missing', headers=AUTH).status_code == 422
    assert snapshot(client) == before


def test_v20_migration_preserves_rows_and_backs_up(setup):
    client, path, _ = setup
    sku(client)
    with sqlite3.connect(path) as db:
        db.execute('DROP TABLE IF EXISTS sales_category_roots')
        db.execute('DROP TABLE IF EXISTS sales_categories')
        db.execute('PRAGMA user_version=20')
        before = {table: db.execute('SELECT * FROM ' + table).fetchall() for table in ['categories', 'products', 'skus', 'movements']}
    assert client.get(URL, headers=AUTH).json() == {'items': []}
    backups = list(path.parent.glob(path.name + '.pre-v21-*.bak'))
    assert len(backups) == 1
    for source in [path, backups[0]]:
        with sqlite3.connect(source) as db:
            for table, rows in before.items():
                assert db.execute('SELECT * FROM ' + table).fetchall() == rows
    assert client.get(URL, headers=AUTH).status_code == 200
    assert len(list(path.parent.glob(path.name + '.pre-v21-*.bak'))) == 1


def test_v21_migration_preserves_category_and_root_links(setup):
    client, path, restart = setup
    category = create(client, root_category_ids=['diy-kit'], sort_order=8)
    with sqlite3.connect(path) as db:
        columns = [column[1] for column in db.execute('PRAGMA table_info(sales_categories)')]
        if 'icon' in columns:
            db.execute('ALTER TABLE sales_categories DROP COLUMN icon')
        db.execute('PRAGMA user_version=21')
        before = db.execute('SELECT * FROM sales_categories').fetchall()
        links = db.execute('SELECT * FROM sales_category_roots').fetchall()
    for _ in range(2):
        assert restart().get(URL, headers=AUTH).json() == {
            'items': [category | {'icon': 'auto', 'resolved_icon': 'diy_kit'}],
        }
    backups = list(path.parent.glob(path.name + '.pre-v22-*.bak'))
    assert len(backups) == 1
    with sqlite3.connect(backups[0]) as backup:
        assert backup.execute('PRAGMA user_version').fetchone()[0] == 21
        assert backup.execute('SELECT * FROM sales_categories').fetchall() == before
        assert backup.execute('SELECT * FROM sales_category_roots').fetchall() == links
    with sqlite3.connect(path) as db:
        assert db.execute('PRAGMA user_version').fetchone()[0] == 22
        assert db.execute('SELECT * FROM sales_category_roots').fetchall() == links


def test_migration_failure_rolls_back(setup, monkeypatch):
    import app.inventory as inventory
    client, path, _ = setup
    sku(client)
    with sqlite3.connect(path) as db:
        db.execute('DROP TABLE sales_category_roots')
        db.execute('DROP TABLE sales_categories')
        db.execute('PRAGMA user_version=20')
        before = db.execute('SELECT name,sql FROM sqlite_master ORDER BY name').fetchall()
    migrate = inventory.migrate_sales_categories
    def fail(db):
        migrate(db)
        raise RuntimeError('synthetic migration failure')
    monkeypatch.setattr(inventory, 'migrate_sales_categories', fail)
    with pytest.raises(RuntimeError):
        inventory.CatalogStore(path).get()
    with sqlite3.connect(path) as db:
        assert db.execute('PRAGMA user_version').fetchone()[0] == 20
        assert db.execute('SELECT name,sql FROM sqlite_master ORDER BY name').fetchall() == before


def test_concurrent_mapping_and_version_have_one_winner(setup):
    client, _, _ = setup
    first = create(client)
    second = create(client, name='다른 분류')
    def link(row):
        return client.put(URL + '/' + row['id'], headers=AUTH,
                          json=payload(name=row['name'], version=0, root_category_ids=['tops'])).status_code
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(link, [first, second])) == [200, 409]
    current = client.get(URL, headers=AUTH).json()['items'][0]
    def rename(name):
        return client.put(URL + '/' + first['id'], headers=AUTH,
                          json=payload(name=name, version=current['version'])).status_code
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(rename, ['동시 수정 A', '동시 수정 B'])) == [200, 409]


def test_public_products_unaffected_by_sales_category_status(setup):
    from test_public_catalog import prepared, publish
    client, _, _ = setup
    product_id, _, _ = prepared(client)
    assert publish(client, product_id).status_code == 200
    url = '/api/v1/products/' + product_id
    before = client.get(url)
    assert before.status_code == 200
    group = create(client, root_category_ids=['tops'])
    assert client.put(URL + '/' + group['id'], headers=AUTH,
                      json=payload(version=0, is_active=False, root_category_ids=['tops'])).status_code == 200
    assert client.get('/api/v1/sales-categories').json() == {'items': []}
    assert client.get(url).json() == before.json()
