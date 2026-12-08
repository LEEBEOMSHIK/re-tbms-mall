from datetime import datetime, timezone

import pytest
from fastapi import HTTPException

from app.external_order_import import DemoExternalOrderLine, ExternalOrderStore
from app.external_sku_review import DemoOrderSkuCodes, apply_demo_sku_approvals, preview_demo_skus
from app.inventory import CatalogStore
from test_inventory import AUTH, BASE, product, setup, sku, snapshot
from test_sales_operations import get_analysis


SELLER = ('smartstore', 'seller-one')
OTHER_SELLER = ('smartstore', 'seller-two')


@pytest.fixture
def review_case(setup):
    client, path, _ = setup
    first = sku(client)
    second = client.post(BASE + '/skus', headers=AUTH, json={
        'product_id': product(client)['id'], 'color_id': first['color_id'],
        'size_id': first['size_id'], 'reorder_point': 0,
    })
    assert second.status_code == 201, second.text
    sku_a, sku_b = first['id'], second.json()['id']
    catalog = CatalogStore(path)
    importer = ExternalOrderStore(catalog, demo=True)
    at = datetime(2026, 11, 1, 15, tzinfo=timezone.utc)
    lines = [
        ('approved', '0001', '0007', 10_000, None),
        ('unticked', '0001', '0007', 20_000, None),
        ('multiple', '0002', '', 30_000, None),
        ('no-candidate', '0003', '', 40_000, None),
        ('linked-conflict', '0001', '0007', 50_000, sku_b),
        ('missing-sku', '0004', '', 60_000, None),
        ('already', '0005', '', 70_000, sku_b),
    ]
    items = [DemoOrderSkuCodes((*SELLER, order_id, '01'), code, option) for order_id, code, option, _, _ in lines]
    other = DemoOrderSkuCodes((*OTHER_SELLER, 'approved', '01'), '0001', '0007')
    orders = [DemoExternalOrderLine(channel=item.key[0], seller_account_id=item.key[1], order_id=item.key[2],
                                   item_key=item.key[3], quantity=1, goods_amount=amount, sku_id=sku_id,
                                   ordered_at=at, source_updated_at=at)
              for item, (_, _, _, amount, sku_id) in zip(items, lines, strict=True)]
    orders.append(orders[0].model_copy(update={'seller_account_id': OTHER_SELLER[1], 'goods_amount': 80_000}))
    assert importer.apply(orders) == ('inserted',) * 8
    mappings = {
        (*SELLER, '0001', '0007'): (sku_a, sku_a),
        (*OTHER_SELLER, '0001', '0007'): (sku_b,),
        (*SELLER, '0002', ''): (sku_a, sku_b),
        (*SELLER, '0004', ''): ('deleted-sku',),
        (*SELLER, '0005', ''): (sku_b,),
        ('coupang', SELLER[1], '0003', ''): (sku_b,),
    }
    return client, catalog, importer, items, other, mappings, sku_a, sku_b


def test_preview_and_approval_keep_sales_and_unchecked_orders_intact(review_case):
    client, catalog, importer, items, other, mappings, sku_a, sku_b = review_case
    absent = DemoOrderSkuCodes((*SELLER, 'missing-order', '01'), '0001', '0007')
    baseline = get_analysis(client, scope='demo', dimension='channel')
    assert (baseline['summary']['order_count'], baseline['summary']['goods_total']) == (8, 360_000)
    live = get_analysis(client, scope='live')
    inventory = snapshot(client)
    original = [importer.get(*item.key) for item in [*items, other]]

    preview = preview_demo_skus(catalog, SELLER, [*items, absent], mappings)
    assert [row.status for row in preview.rows] == [
        'ready', 'ready', 'multiple_candidates', 'no_candidate', 'conflict', 'missing_sku',
        'already_linked', 'missing_order',
    ]
    assert preview.rows[0].candidate_ids == (sku_a,)
    assert preview.rows[4].linked_sku_id == sku_b
    assert preview_demo_skus(catalog, OTHER_SELLER, [other], mappings).rows[0].candidate_ids == (sku_b,)
    with pytest.raises(ValueError, match='account'):
        preview_demo_skus(catalog, SELLER, [other], mappings)
    with pytest.raises(ValueError, match='unique'):
        preview_demo_skus(catalog, SELLER, [items[0], items[0]], mappings)
    assert apply_demo_sku_approvals(catalog, preview, [], mappings) == ()
    assert [importer.get(*item.key) for item in [*items, other]] == original

    for rejected in (items[2], items[4], absent, other):
        with pytest.raises(ValueError, match='ready in the preview'):
            apply_demo_sku_approvals(catalog, preview, [items[0].key, rejected.key], mappings)
    assert [importer.get(*item.key) for item in [*items, other]] == original

    assert apply_demo_sku_approvals(catalog, preview, [items[0].key], mappings) == ('assigned',)
    assert apply_demo_sku_approvals(catalog, preview, [items[0].key], mappings) == ('unchanged',)
    assert importer.get(*items[0].key) == original[0].model_copy(update={'sku_id': sku_a})
    assert [importer.get(*item.key) for item in [*items[1:], other]] == original[1:]
    assert get_analysis(client, scope='demo', dimension='channel') == baseline
    rows = {row['id']: row for row in get_analysis(client, scope='demo', dimension='sku')['rows']}
    assert (rows[sku_a]['sold_units'], rows[sku_a]['goods_total']) == (1, 10_000)
    assert (rows['external-unmapped']['sold_units'], rows['external-unmapped']['goods_total']) == (5, 230_000)
    product_rows = get_analysis(client, scope='demo', dimension='product')['rows']
    assert {(row['sold_units'], row['goods_total']) for row in product_rows} == {
        (1, 10_000), (2, 120_000), (5, 230_000),
    }
    assert get_analysis(client, scope='live') == live
    assert snapshot(client) == inventory


@pytest.mark.parametrize('change', ['new-candidate', 'competing-sku'])
def test_approval_rechecks_candidates_and_rolls_back_stale_selection(review_case, change):
    _, catalog, importer, items, _, mappings, sku_a, sku_b = review_case
    first = items[0]
    second = DemoOrderSkuCodes(items[1].key, '0006')
    mappings[(*SELLER, '0006', '')] = (sku_a,)
    preview = preview_demo_skus(catalog, SELLER, [first, second], mappings)
    if change == 'new-candidate':
        mappings[(*SELLER, '0006', '')] = (sku_b,)
    else:
        assert importer.assign_demo_sku(second.key, sku_b) == 'assigned'
    with pytest.raises(ValueError, match='changed after preview'):
        apply_demo_sku_approvals(catalog, preview, [first.key, second.key], mappings)
    assert importer.get(*first.key).sku_id is None
    assert importer.get(*second.key).sku_id == (None if change == 'new-candidate' else sku_b)


def test_approval_storage_failure_rolls_back_prior_assignment(review_case):
    _, catalog, importer, items, _, mappings, _, _ = review_case
    first, second = items[:2]
    preview = preview_demo_skus(catalog, SELLER, [first, second], mappings)
    with catalog.transaction() as db:
        db.execute('''CREATE TRIGGER reject_qa_assignment BEFORE UPDATE OF sku_id ON demo_external_order_lines
            WHEN NEW.order_id = 'unticked' BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END''')
    with pytest.raises(HTTPException) as error:
        apply_demo_sku_approvals(catalog, preview, [first.key, second.key], mappings)
    assert error.value.status_code == 503
    assert importer.get(*first.key).sku_id is None
    assert importer.get(*second.key).sku_id is None
