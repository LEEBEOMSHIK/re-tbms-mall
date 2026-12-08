from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import json
from uuid import uuid4

import pytest

from app.external_order_import import DemoExternalOrderLine, ExternalOrderLine, ExternalOrderStore
from app.inventory import CatalogStore
from app.order_claims import ClaimStore
from test_inventory import AUTH, BASE, setup, sku, snapshot


ANALYSIS = BASE + '/sales-analysis'
MAPPINGS = BASE + '/channel-mappings'
PERIOD = {'date_from': '2026-11-02', 'date_to': '2026-11-03'}


def record_order(db, lines, *, at='2026-11-01T15:00:00Z', demo=False, status='confirmed', payment='succeeded'):
    order_id = str(uuid4())
    goods = sum(units * price for _, units, price in lines)
    db.execute('''INSERT INTO sales_orders VALUES
        (?,?,?,?,?,?,'unprepared',?,3000,?,?)''',
        (order_id, 'TEST-' + order_id, 'synthetic', at, status, payment, goods, goods + 3000, int(demo)))
    identifiers = []
    for position, (sku_id, units, price) in enumerate(lines):
        line_id = str(uuid4())
        db.execute('INSERT INTO sales_order_lines VALUES(?,?,?,?,?,?,?,?,?,?)',
                   (line_id, order_id, position, sku_id, '주문 당시 이름', '검정', 'M', units, price, units * price))
        identifiers.append(line_id)
    return order_id, identifiers


def record_claim(db, order_id, line_id, *, kind='return', status='requested'):
    db.execute('INSERT INTO order_claims VALUES(?,?,?,?,?,1,?,?)',
               (str(uuid4()), 'synthetic', order_id, line_id, status, '2026-11-05', json.dumps({'kind': kind})))


def get_analysis(client, **params):
    response = client.get(ANALYSIS, headers=AUTH, params=PERIOD | params)
    assert response.status_code == 200, response.text
    return response.json()


def test_analysis_covers_korean_days_scopes_and_settled_orders(setup):
    client, path, _ = setup
    option = sku(client)
    group_response = client.post(BASE + '/sales-categories', headers=AUTH, json={
        'name': '의류 보관 분류', 'sort_order': 0, 'is_active': False, 'root_category_ids': ['tops'],
    })
    assert group_response.status_code == 201
    group = group_response.json()['id']
    with ClaimStore(CatalogStore(path)).transaction() as db:
        order, (line, _, _) = record_order(db, [
            (option['id'], 4, 700), (option['id'], 1, 800), ('deleted-id', 3, 200),
        ])
        record_claim(db, order, line)
        record_claim(db, order, line, kind='exchange')
        record_claim(db, order, line, status='rejected')
        record_claim(db, order, line, status='withdrawn')
        record_order(db, [(option['id'], 2, 500)], at='2026-11-03T14:59:59.999999Z', status='closed')
        record_order(db, [(option['id'], 5, 100)], demo=True)
        for at in ('2026-11-01T14:59:59.999999Z', '2026-11-04T00:00:00+09:00'):
            record_order(db, [(option['id'], 50, 100)], at=at)
        for status, payment in (('awaiting_payment', 'pending'), ('confirmed', 'failed'),
                                ('cancelled', 'succeeded'), ('expired', 'succeeded')):
            record_order(db, [(option['id'], 50, 100)], status=status, payment=payment)
    before = snapshot(client)

    result = get_analysis(client)
    assert result['summary'] == {
        'order_count': 2, 'sold_units': 10, 'goods_total': 5200,
        'shipping_total': 6000, 'return_requested_units': 1,
    }
    assert result['days'] == [
        {'date': '2026-11-02', 'sold_units': 8, 'goods_total': 4200},
        {'date': '2026-11-03', 'sold_units': 2, 'goods_total': 1000},
    ]
    assert {'id': group, 'name': '의류 보관 분류'} in result['categories']
    by_id = {row['id']: row for row in result['rows']}
    assert by_id[group]['sold_units'] == 7
    assert by_id[group]['order_count'] == 2
    assert by_id[group]['on_hand'] is None
    assert by_id['unassigned']['sold_units'] == 3

    result = get_analysis(client, category_id='unassigned', dimension='product', channel='storefront')
    assert result['rows'][0]['label'] == '주문 당시 이름'
    assert result['rows'][0]['on_hand'] is None
    assert result['summary'] == {
        'order_count': 1, 'sold_units': 3, 'goods_total': 600, 'shipping_total': None, 'return_requested_units': 0,
    }

    result = get_analysis(client, category_id=group, dimension='sku')
    assert len(result['rows']) == 1
    assert result['rows'][0]['id'] == option['id']
    assert result['rows'][0]['on_hand'] == option['on_hand']
    assert result['rows'][0]['return_requested_units'] == 1
    assert get_analysis(client, scope='demo')['summary']['goods_total'] == 500
    assert snapshot(client) == before


def test_analysis_has_no_order_pagination_cap(setup):
    client, path, _ = setup
    with ClaimStore(CatalogStore(path)).transaction() as db:
        for _ in range(125):
            record_order(db, [('historical', 2, 300)])
    result = get_analysis(client, dimension='sku')
    assert result['summary']['order_count'] == 125
    assert result['rows'][0]['sold_units'] == 250
    assert result['rows'][0]['on_hand'] is None


@pytest.mark.parametrize('channel', ['smartstore', 'coupang'])
def test_external_channel_is_unavailable(setup, channel):
    result = get_analysis(setup[0], channel=channel)
    assert result['available'] is False
    assert result['summary'] is None
    assert result['rows'] == result['days'] == []


def test_external_demo_orders_join_shared_analysis_without_losing_unmapped_items(setup):
    client, path, _ = setup
    option = sku(client)
    catalog = CatalogStore(path)
    at = datetime(2026, 11, 1, 15, tzinfo=timezone.utc)

    def demo(**changes):
        return DemoExternalOrderLine(**({'channel': 'smartstore', 'seller_account_id': 'qa-1', 'order_id': '0001',
                                         'item_key': '01', 'ordered_at': at, 'source_updated_at': at,
                                         'quantity': 1, 'goods_amount': 15_000, 'sku_id': option['id']} | changes))

    smartstore = demo(quantity=3, goods_amount=31_000, canceled_quantity=1, canceled_amount=9_000)
    orders = [smartstore, demo(channel='coupang'),
              demo(channel='coupang', item_key='02', sku_id=None, goods_amount=6000),
              demo(channel='coupang', seller_account_id='qa-2', sku_id='deleted-sku', quantity=2,
                   canceled_quantity=1, goods_amount=11_000),
              demo(order_id='fully-canceled', canceled_quantity=1),
              demo(order_id='before-period', ordered_at=at - timedelta(microseconds=1))]
    with ClaimStore(catalog).transaction() as db:
        record_order(db, [(option['id'], 1, 1000)], demo=True)
        record_order(db, [(option['id'], 1, 2000)])
    ExternalOrderStore(catalog).apply([ExternalOrderLine(**smartstore.model_dump(exclude={'ordered_at', 'sku_id'}))])
    importer = ExternalOrderStore(catalog, demo=True)
    assert importer.apply(orders) == ('inserted',) * len(orders)
    assert importer.apply(orders) == ('duplicate',) * len(orders)
    before = snapshot(client)

    report = get_analysis(client, scope='demo', dimension='channel')
    assert report['summary'] == {'order_count': 4, 'sold_units': 6, 'goods_total': 44_000,
                                 'return_requested_units': 0, 'shipping_total': None,
                                 'includes_external': True, 'missing_goods_count': 1}
    assert report['days'] == [{'date': '2026-11-02', 'sold_units': 6, 'goods_total': 44_000, 'missing_goods_count': 1}]
    assert {row['id']: (row['order_count'], row['sold_units'], row['goods_total']) for row in report['rows']} == {
        'storefront': (1, 1, 1000), 'smartstore': (1, 2, 22_000), 'coupang': (2, 3, 21_000),
    }

    products = get_analysis(client, scope='demo', dimension='product')
    mapped, unlinked = products['rows']
    assert (mapped['sold_units'], mapped['goods_total'], mapped['order_count']) == (4, 38_000, 3)
    assert (unlinked['id'], unlinked['label'], unlinked['sold_units'], unlinked['goods_total'],
            unlinked['missing_goods_count'], unlinked['return_requested_units']) == ('external-unmapped', 'SKU 미연결', 2, 6000, 1, None)
    by_sku = get_analysis(client, scope='demo', dimension='sku')['rows']
    assert by_sku[0]['id'] == option['id'] and by_sku[0]['on_hand'] == option['on_hand']
    assert by_sku[1]['label'] == 'SKU 미연결' and by_sku[1]['on_hand'] is None
    external = get_analysis(client, scope='demo', channel='coupang', dimension='product')['summary']
    assert external['goods_total'] == 21_000 and external['return_requested_units'] is None
    empty = get_analysis(client, scope='demo', channel='coupang', date_from='2026-11-03', date_to='2026-11-03')
    assert empty['available'] and empty['summary']['order_count'] == 0
    assert get_analysis(client, scope='demo', channel='storefront')['summary']['goods_total'] == 1000
    assert get_analysis(client, scope='live')['summary']['goods_total'] == 2000
    assert get_analysis(client, scope='live', channel='coupang')['available'] is False
    assert snapshot(client) == before

    known_unlinked, unknown_unlinked = orders[2:4]
    assert importer.assign_demo_sku(known_unlinked.key, 'missing-sku') == 'missing_sku'
    assert importer.assign_demo_sku(('coupang', 'wrong-seller', '0001', '02'), option['id']) == 'missing_order'
    with pytest.raises(ValueError, match='demo'):
        ExternalOrderStore(catalog).assign_demo_sku(smartstore.key, option['id'])
    assert get_analysis(client, scope='demo', dimension='product') == products

    size = client.post(BASE + '/option-values', headers=AUTH, json={
        'kind': 'size', 'name': 'Large', 'code': 'L', 'is_active': True, 'sort_order': 0,
    })
    assert size.status_code == 201, size.text
    other_sku = client.post(BASE + '/skus', headers=AUTH, json={
        'product_id': option['product_id'], 'color_id': option['color_id'],
        'size_id': size.json()['id'], 'reorder_point': 0,
    })
    assert other_sku.status_code == 201, other_sku.text
    other_id = other_sku.json()['id']
    before = snapshot(client)

    assert importer.assign_demo_sku(known_unlinked.key, option['id']) == 'assigned'
    assert importer.assign_demo_sku(known_unlinked.key, option['id']) == 'unchanged'
    assert importer.assign_demo_sku(known_unlinked.key, other_id) == 'conflict'
    assert importer.get(*known_unlinked.key) == known_unlinked.model_copy(update={'sku_id': option['id']})
    assert importer.get(*unknown_unlinked.key) == unknown_unlinked
    assert importer.apply([known_unlinked]) == ('duplicate',)
    assert get_analysis(client, scope='demo', dimension='channel') == report

    products = get_analysis(client, scope='demo', dimension='product')
    mapped, unlinked = products['rows']
    assert (mapped['sold_units'], mapped['goods_total'], mapped['order_count']) == (5, 44_000, 3)
    assert (unlinked['sold_units'], unlinked['goods_total'], unlinked['missing_goods_count']) == (1, None, 1)

    assert importer.assign_demo_sku(unknown_unlinked.key, option['id']) == 'assigned'
    assert importer.apply([unknown_unlinked]) == ('duplicate',)
    next_snapshot = unknown_unlinked.model_copy(update={'sku_id': None, 'source_updated_at': at + timedelta(hours=1)})
    old_hint = next_snapshot.model_copy(update={'sku_id': other_id})
    assert importer.apply([next_snapshot, old_hint]) == ('updated', 'duplicate')
    assert importer.get(*unknown_unlinked.key) == next_snapshot.model_copy(update={'sku_id': option['id']})
    new_item = old_hint.model_copy(update={'item_key': 'unimported-with-conflicting-sku-hints'})
    assert importer.apply([new_item, new_item.model_copy(update={'sku_id': option['id']})]) == ('conflict', 'conflict')
    assert importer.get(*new_item.key) is None
    assert get_analysis(client, scope='demo', dimension='channel') == report
    for dimension, target_id in (('product', option['product_id']), ('sku', option['id'])):
        [mapped] = get_analysis(client, scope='demo', dimension=dimension)['rows']
        assert mapped['id'] == target_id
        assert (mapped['order_count'], mapped['sold_units'], mapped['goods_total'], mapped['missing_goods_count']) == (
            4, 6, 44_000, 1,
        )
    assert get_analysis(client, scope='live')['summary']['goods_total'] == 2000
    assert snapshot(client) == before


def test_external_demo_dates_do_not_hide_storefront_shipping_or_show_unknown_as_zero(setup):
    client, path, _ = setup
    catalog = CatalogStore(path)
    option = sku(client)
    with ClaimStore(catalog).transaction() as db:
        record_order(db, [(option['id'], 1, 1000)], demo=True)
    at = datetime(2026, 11, 3, 15, tzinfo=timezone.utc)
    demo = DemoExternalOrderLine(channel='coupang', seller_account_id='qa', order_id='01', item_key='a',
                                 ordered_at=at, source_updated_at=at, quantity=2, goods_amount=4000, canceled_quantity=1)
    ExternalOrderStore(catalog, demo=True).apply([demo])
    in_period = get_analysis(client, scope='demo')['summary']
    assert in_period['shipping_total'] == 3000 and 'includes_external' not in in_period
    report = get_analysis(client, scope='demo', channel='coupang', dimension='product',
                          date_from='2026-11-04', date_to='2026-11-04')
    assert report['summary']['order_count'] == report['summary']['sold_units'] == 1
    for row in (report['summary'], report['rows'][0], report['days'][0]):
        assert row['goods_total'] is None and row['missing_goods_count'] == 1


@pytest.mark.parametrize('params', [
    {'date_from': '2026-11-2'}, {'date_from': '2026-02-29'}, {'date_to': '2026-11-01'},
    {'date_to': '2027-02-03'}, {'channel': 'other'}, {'scope': 'other'}, {'dimension': 'other'},
    {'category_id': 'unknown'},
])
def test_analysis_rejects_invalid_filters(setup, params):
    response = setup[0].get(ANALYSIS, headers=AUTH, params=PERIOD | params)
    assert response.status_code == 422


def mapping(sku_id, **changes):
    return {
        'channel': 'smartstore', 'external_product_id': 'ITEM-ONE', 'external_option_id': '',
        'sku_id': sku_id, 'request_id': str(uuid4()), **changes,
    }


def test_sales_operations_require_admin(setup):
    client, path, _ = setup
    assert client.get(ANALYSIS, params=PERIOD).status_code == 401
    assert client.get(MAPPINGS).status_code == 401
    assert client.get(MAPPINGS + '/missing').status_code == 401
    assert client.post(MAPPINGS, json=mapping('missing')).status_code == 401
    assert client.put(MAPPINGS + '/missing', json={}).status_code == 401
    assert not path.exists()


def test_mapping_persistence_replay_and_version_conflicts(setup):
    client, _, restart = setup
    option = sku(client)
    before = snapshot(client)
    body = mapping(option['id'])
    result = client.post(MAPPINGS, headers=AUTH, json=body)
    assert result.status_code == 201, result.text
    created = result.json()
    assert created['sku_code'] == option['code']
    assert created['sku_id'] == option['id']
    assert created['option_label'] == 'Black · M'
    assert created['external_option_id'] == ''
    assert created['version'] == 0
    url = MAPPINGS + '/' + created['id']
    client = restart()
    assert client.get(MAPPINGS, headers=AUTH).json() == {'items': [created]}
    assert client.get(url, headers=AUTH).json() == created
    assert client.post(MAPPINGS, headers=AUTH, json=body).json() == created
    assert client.post(MAPPINGS, headers=AUTH, json=body | {'external_option_id': 'OPT'}).status_code == 409
    assert client.post(MAPPINGS, headers=AUTH, json=body | {'request_id': str(uuid4())}).status_code == 409
    update = {key: value for key, value in body.items() if key != 'request_id'} | {
        'external_option_id': 'OPT', 'version': 0,
    }
    saved = client.put(url, headers=AUTH, json=update).json()
    assert saved['version'] == 1 and saved['external_option_id'] == 'OPT'
    assert client.put(url, headers=AUTH, json=update).status_code == 409
    assert client.post(MAPPINGS, headers=AUTH, json=body).json() == created
    assert client.get(url, headers=AUTH).json() == saved
    assert snapshot(client) == before


def test_mapping_same_code_can_be_used_in_distinct_channels(setup):
    client, _, _ = setup
    option = sku(client)
    first = client.post(MAPPINGS, headers=AUTH, json=mapping(option['id']))
    second = client.post(MAPPINGS, headers=AUTH, json=mapping(option['id'], channel='coupang'))
    assert first.status_code == second.status_code == 201
    update = {**mapping(option['id']), 'version': 0}
    update.pop('request_id')
    assert client.put(MAPPINGS + '/' + second.json()['id'], headers=AUTH, json=update).status_code == 409
    assert client.get(MAPPINGS + '/' + second.json()['id'], headers=AUTH).json() == second.json()


def test_concurrent_duplicate_mapping_has_one_winner(setup):
    client, _, _ = setup
    option = sku(client)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = pool.map(lambda body: client.post(MAPPINGS, headers=AUTH, json=body).status_code,
                           [mapping(option['id']), mapping(option['id'])])
        assert sorted(results) == [201, 409]


@pytest.mark.parametrize('changes', [
    {'channel': 'storefront'}, {'external_product_id': '  '}, {'external_product_id': 'x' * 121},
    {'external_option_id': None}, {'request_id': 'invalid'}, {'sku_id': 'missing'},
])
def test_mapping_rejects_invalid_input(setup, changes):
    client, _, _ = setup
    option = sku(client)
    assert client.post(MAPPINGS, headers=AUTH, json=mapping(option['id']) | changes).status_code == 422
