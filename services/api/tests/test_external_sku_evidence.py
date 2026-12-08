from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app import main
from app.admin_accounts import AccountInput, AdminAccountStore
from app.demo_order_import import DemoOrderImportBatch, DemoOrderImportItem, import_demo_orders
from app.external_order_import import DemoExternalOrderLine, ExternalOrderStore
from app.external_sku_evidence import DemoSkuEvidenceInput, DemoSkuOrderKey, record_demo_sku_evidence, review_stored_item
from app.inventory import CatalogStore
from test_admin_accounts import ROOT, TEMP, auth, change, login, setup
from test_inventory import BASE, product, sku


SELLER = ('smartstore', 'qa-seller-one')
OTHER_SELLER = ('smartstore', 'qa-seller-two')
ITEM = {'order_id': '001000', 'item_key': '01'}
OTHER_ITEM = {'order_id': '001000', 'item_key': '02'}


def review_url(seller=SELLER):
    return f'{ROOT}/external-sku-review/demo/{seller[0]}/{seller[1]}'


def preview(client, owner, seller=SELLER, items=(ITEM, OTHER_ITEM)):
    response = client.post(review_url(seller) + '/preview', headers=owner, json={'items': items})
    assert response.status_code == 200, response.text
    return response.json()['items']


def evidence(catalog, seller, sku_id, *, expected_version=0, source_ref='qa-file-001'):
    return record_demo_sku_evidence(catalog, seller, DemoSkuEvidenceInput(
        external_product_id='0001', external_option_id='0007', candidate_ids=(sku_id,),
        source='synthetic_file', source_ref=source_ref, expected_version=expected_version,
    ), [DemoSkuOrderKey(**item) for item in ((ITEM, OTHER_ITEM) if seller == SELLER else (ITEM,))])


@pytest.fixture
def case(setup):
    client, admin_db = setup
    store = AdminAccountStore(admin_db)
    admin = store.bootstrap(AccountInput(username='owner', name='합성 총괄', role='owner', password=TEMP))
    owner = auth(login(client, 'owner', TEMP).json()['token'])
    auth_roles = {}
    for role in ('catalog', 'support'):
        store.create(AccountInput(username=f'qa-{role}', name=f'합성 {role}', role=role, password=TEMP))
        temporary = login(client, f'qa-{role}', TEMP).json()['token']
        auth_roles[role] = auth(change(client, temporary).json()['token'])
    # Reuse inventory fixture helpers with this test's named owner.
    class OwnerClient:
        def post(self, url, *, headers, json):
            return client.post(url, headers=owner, json=json)

    first = sku(OwnerClient())
    another_product = product(OwnerClient())
    second = client.post(BASE + '/skus', headers=owner, json={
        'product_id': another_product['id'], 'color_id': first['color_id'],
        'size_id': first['size_id'], 'reorder_point': 0,
    })
    assert second.status_code == 201, second.text
    sku_a, sku_b = first['id'], second.json()['id']
    catalog = CatalogStore(admin_db.with_name('catalog.sqlite3'))
    importer = ExternalOrderStore(catalog, demo=True)
    at = datetime(2026, 11, 1, 15, tzinfo=timezone.utc)
    order = DemoExternalOrderLine(channel=SELLER[0], seller_account_id=SELLER[1], **ITEM,
                                  ordered_at=at, quantity=1, goods_amount=10_000)
    assert importer.apply([order, order.model_copy(update={'item_key': OTHER_ITEM['item_key'], 'goods_amount': 20_000}),
                           order.model_copy(update={'seller_account_id': OTHER_SELLER[1], 'goods_amount': 30_000})]) == (
        'inserted', 'inserted', 'inserted',
    )
    return client, admin_db, catalog, importer, admin, owner, auth_roles, sku_a, sku_b


def test_persisted_evidence_only_named_owner_approval_and_audit(case):
    client, admin_db, catalog, importer, admin, owner, auth_roles, sku_a, sku_b = case
    unaudited = client.post(review_url() + '/approvals', headers=auth('synthetic-admin-key'), json={'items': []})
    assert unaudited.status_code == 401
    assert [item['status'] for item in preview(client, owner)] == ['no_evidence', 'no_evidence']
    first = evidence(catalog, SELLER, sku_a)
    other = evidence(catalog, OTHER_SELLER, sku_b)
    assert evidence(catalog, SELLER, sku_a) == first
    latest = evidence(catalog, SELLER, sku_b, expected_version=1, source_ref='qa-file-002')
    assert latest['version'] == 2 and latest['id'] != other['id']
    with pytest.raises(HTTPException) as stale_source:
        evidence(catalog, SELLER, sku_a, expected_version=1)
    assert stale_source.value.status_code == 409
    with pytest.raises(HTTPException) as changed_code:
        record_demo_sku_evidence(catalog, SELLER, DemoSkuEvidenceInput(
            external_product_id='0002', candidate_ids=(sku_a,), source='synthetic_api',
            source_ref='qa-api-001', expected_version=0,
        ), [DemoSkuOrderKey(**ITEM)])
    assert changed_code.value.status_code == 409
    assert preview(client, owner, OTHER_SELLER, (ITEM,))[0]['evidence'] == other
    assert [item['evidence'] for item in preview(client, owner)] == [latest, latest]

    selection = {'items': [ITEM | {'evidence_id': latest['id']}]}
    assert client.post(review_url() + '/approvals', json=selection).status_code == 401
    for headers in auth_roles.values():
        assert client.post(review_url() + '/approvals', headers=headers, json=selection).status_code == 403
        assert client.post(review_url() + '/preview', headers=headers, json={'items': [ITEM]}).status_code == 403
        assert client.get(review_url() + '/history', headers=headers).status_code == 403
    assert client.post(review_url() + '/approvals', headers=owner, json={
        'items': [selection['items'][0] | {'sku_id': sku_a, 'approved_by': 'spoofed'}],
    }).status_code == 422
    assert client.post(review_url(OTHER_SELLER) + '/approvals', headers=owner, json=selection).status_code == 409
    assert client.post(review_url() + '/approvals', headers=owner, json={
        'items': [ITEM | {'evidence_id': first['id']}],
    }).status_code == 409
    assert importer.get(*SELLER, *ITEM.values()).sku_id is None
    assert client.get(review_url() + '/history', headers=owner).json()['approvals'] == []

    before = client.get(ROOT + '/sales-analysis', headers=owner, params={
        'date_from': '2026-11-02', 'date_to': '2026-11-02', 'scope': 'demo', 'dimension': 'channel',
    }).json()
    assert before['summary']['order_count'] == 2 and before['summary']['goods_total'] == 60_000
    before_live = client.get(ROOT + '/sales-analysis', headers=owner, params={
        'date_from': '2026-11-02', 'date_to': '2026-11-02', 'scope': 'live',
    }).json()
    stock = client.get(ROOT + '/catalog', headers=owner).json()
    approved = client.post(review_url() + '/approvals', headers=owner, json=selection)
    assert approved.status_code == 200, approved.text
    [event] = approved.json()['approvals']
    assert event['manager_id'] == admin['id'] and event['before_sku_id'] is None and event['after_sku_id'] == sku_b
    assert event['evidence_id'] == latest['id'] and event['approved_at']
    assert client.post(review_url() + '/approvals', headers=owner, json=selection).json() == approved.json()
    assert importer.get(*SELLER, *OTHER_ITEM.values()).sku_id is None
    assert importer.get(*OTHER_SELLER, *ITEM.values()).sku_id is None
    assert client.get(ROOT + '/catalog', headers=owner).json() == stock
    assert client.get(ROOT + '/sales-analysis', headers=owner, params={
        'date_from': '2026-11-02', 'date_to': '2026-11-02', 'scope': 'demo', 'dimension': 'channel',
    }).json() == before
    assert client.get(ROOT + '/sales-analysis', headers=owner, params={
        'date_from': '2026-11-02', 'date_to': '2026-11-02', 'scope': 'live',
    }).json() == before_live

    restarted = TestClient(main.create_app(catalog_path=catalog.path, admin_accounts_path=admin_db))
    history = restarted.get(review_url() + '/history', headers=owner)
    assert history.status_code == 200 and history.headers['Cache-Control'] == 'no-store'
    assert history.json()['candidate_changes'] == [latest, first]
    assert history.json()['approvals'] == [event]
    assert set(history.json()['sku_labels']) == {sku_a, sku_b}
    previous_page = restarted.get(review_url() + '/history', headers=owner, params={
        'evidence_before': latest['id'], 'approval_before': event['id'], 'limit': 1,
    }).json()
    assert (previous_page['candidate_changes'], previous_page['approvals']) == ([first], [])
    other_history = restarted.get(review_url(OTHER_SELLER) + '/history', headers=owner).json()
    assert (other_history['candidate_changes'], other_history['approvals']) == ([other], [])


def test_approval_rolls_back_if_audit_write_fails(case):
    client, _, catalog, importer, _, owner, _, sku_a, _ = case
    first = evidence(catalog, SELLER, sku_a)
    batch = {'items': [item | {'evidence_id': first['id']} for item in (ITEM, OTHER_ITEM)]}
    with catalog.transaction() as db:
        db.execute('''CREATE TRIGGER reject_qa_approval BEFORE INSERT ON demo_sku_approvals WHEN NEW.item_key='02'
            BEGIN SELECT RAISE(ABORT, 'synthetic audit write failure'); END''')
    assert client.post(review_url() + '/approvals', headers=owner, json=batch).status_code == 503
    assert client.get(review_url() + '/history', headers=owner).json()['approvals'] == []
    assert importer.get(*SELLER, *ITEM.values()).sku_id is None
    assert importer.get(*SELLER, *OTHER_ITEM.values()).sku_id is None


def test_legacy_owner_role_without_named_account_cannot_use_demo_review(setup):
    client, _ = setup
    legacy = auth('synthetic-admin-key')
    assert client.get(ROOT + '/catalog', headers=legacy).status_code == 200
    assert client.get(review_url() + '/history', headers=legacy).status_code == 403
    assert client.post(review_url() + '/approvals', headers=legacy, json={
        'items': [ITEM | {'evidence_id': 1}],
    }).status_code == 403


def test_review_listing_is_protected_paginated_and_account_scoped(case):
    client, _, catalog, _, _, owner, roles, sku_a, sku_b = case
    first = evidence(catalog, SELLER, sku_a)
    evidence(catalog, OTHER_SELLER, sku_b)
    sellers = ROOT + '/external-sku-review/demo/sellers'
    assert client.get(sellers).status_code == 401
    assert client.get(sellers, headers=roles['catalog']).status_code == 403
    response = client.get(sellers, headers=owner)
    assert response.status_code == 200
    assert [(item['seller_account_id'], item['item_count']) for item in response.json()['items']] == [
        (SELLER[1], 2), (OTHER_SELLER[1], 1),
    ]
    response = client.get(review_url() + '/items', headers=owner, params={'offset': 1, 'limit': 1})
    assert response.status_code == 200
    result = response.json()
    assert result['total'] == 2 and result['items'][0]['item_key'] == '02'
    assert result['items'][0]['evidence']['id'] == first['id']
    assert result['sku_labels'][sku_a]['sku_code'] and sku_b not in result['sku_labels']
    assert client.get(review_url() + '/items', headers=roles['support']).status_code == 403


IMPORT_SELLERS = (('smartstore', 'batch-one'), ('smartstore', 'batch-two'), ('coupang', 'batch-one'))
IMPORT_TIME = datetime(2026, 11, 25, 15, tzinfo=timezone.utc)


def incoming(seller, code='0001', *, order_id='001000', item_key='01', amount=10_000, **changes):
    return DemoOrderImportItem(line=DemoExternalOrderLine(
        channel=seller[0], seller_account_id=seller[1], order_id=order_id, item_key=item_key,
        ordered_at=IMPORT_TIME, source_updated_at=IMPORT_TIME, quantity=1, goods_amount=amount, **changes),
        external_product_id=code, external_option_id='0007')


def import_batch(seller, *items, source_ref='qa-orders-01'):
    return DemoOrderImportBatch(channel=seller[0], seller_account_id=seller[1],
                                source='synthetic_file', source_ref=source_ref, items=items)


def test_demo_import_creates_account_evidence_and_only_approved_items_change_sales(case):
    client, _, catalog, importer, _, owner, _, sku_a, sku_b = case
    first, other, coupang = IMPORT_SELLERS
    selected = incoming(first)
    unchecked = incoming(first, item_key='02', amount=20_000)
    unmapped = incoming(first, '0002', order_id='002000', amount=4000)
    same_code = incoming(other, amount=8000)
    multiple = incoming(coupang, amount=12_000)
    verified = {(*first, '0001', '0007'): (sku_a,), (*other, '0001', '0007'): (sku_b,),
                (*coupang, '0001', '0007'): (sku_a, sku_b), (*other, '0002', '0007'): (sku_b,),
                (*first, '0002', ''): (sku_b,)}
    first_batch = import_batch(first, selected, unchecked, unmapped)
    assert import_demo_orders(catalog, first_batch, verified) == ('inserted',) * 3
    assert import_demo_orders(catalog, import_batch(other, same_code), verified) == ('inserted',)
    api_batch = import_batch(coupang, multiple).model_copy(update={'source': 'synthetic_api'})
    assert import_demo_orders(catalog, api_batch, verified) == ('inserted',)

    # The regular review endpoints read the automatically created evidence.
    [pick, leave, absent] = client.get(review_url(first) + '/items', headers=owner).json()['items']
    assert pick['evidence'] == leave['evidence']
    assert pick['evidence']['candidate_ids'] == [sku_a] and pick['evidence']['source_ref'] == 'qa-orders-01'
    assert absent['status'] == 'no_candidate' and absent['evidence']['candidate_ids'] == []
    assert preview(client, owner, other, (ITEM,))[0]['evidence']['candidate_ids'] == [sku_b]
    api_review = preview(client, owner, coupang, (ITEM,))[0]
    assert api_review['status'] == 'multiple_candidates' and api_review['evidence']['source'] == 'synthetic_api'
    assert importer.get(*selected.line.key).sku_id is None

    params = {'scope': 'demo', 'date_from': '2026-11-26', 'date_to': '2026-11-26'}

    def analysis(dimension, **changes):
        response = client.get(ROOT + '/sales-analysis', headers=owner, params=params | {'dimension': dimension} | changes)
        assert response.status_code == 200, response.text
        return response.json()

    baseline = analysis('channel')
    assert (baseline['summary']['order_count'], baseline['summary']['sold_units'], baseline['summary']['goods_total']) == (4, 5, 54_000)
    assert [(row['id'],row['goods_total']) for row in baseline['rows']] == [('smartstore',42_000), ('coupang',12_000)]
    assert [row['id'] for row in analysis('product')['rows']] == ['external-unmapped']
    live, inventory = analysis('sku', scope='live'), client.get(BASE + '/catalog', headers=owner).json()
    approved = client.post(review_url(first) + '/approvals', headers=owner, json={
        'items': [ITEM | {'evidence_id': pick['evidence']['id']}],
    })
    assert approved.status_code == 200, approved.text
    assert analysis('channel') == baseline
    for dimension in ('product', 'sku'):
        rows = analysis(dimension)['rows']
        assert len(rows) == 2
        assert {row['id'] == 'external-unmapped': (row['sold_units'],row['goods_total']) for row in rows} == {
            False: (1,10_000), True: (4,44_000),
        }
    assert importer.get(*selected.line.key).sku_id == sku_a
    for unapproved in (unchecked,unmapped,same_code,multiple):
        assert importer.get(*unapproved.line.key).sku_id is None
    history = client.get(review_url(first) + '/history', headers=owner).json()
    assert len(history['candidate_changes']) == 2 and len(history['approvals']) == 1
    assert import_demo_orders(catalog, first_batch.model_copy(update={'source_ref': 'qa-orders-retry'}), verified) == ('duplicate',) * 3
    assert client.get(review_url(first) + '/history', headers=owner).json() == history
    assert analysis('sku', scope='live') == live
    assert client.get(BASE + '/catalog', headers=owner).json() == inventory


def test_demo_import_preserves_review_evidence_and_skips_stale_and_conflicting_rows(tmp_path):
    first, other, _ = IMPORT_SELLERS
    catalog = CatalogStore(tmp_path / 'orders.sqlite3')
    order = incoming(first)
    with pytest.raises(ValueError, match='verified seller'):
        import_demo_orders(catalog, import_batch(first, order, incoming(other)), {})
    with pytest.raises(ValueError, match='review before assignment'):
        import_demo_orders(catalog, import_batch(first, incoming(first, sku_id='source-sku')), {})
    with pytest.raises(ValueError, match='conflicting external codes'):
        import_demo_orders(catalog, import_batch(first, order, incoming(first,'divergent')), {})

    # Backfill older stored orders on an exact replay, with no approval side effect.
    importer = ExternalOrderStore(catalog, demo=True)
    assert importer.apply([order.line]) == ('inserted',)
    assert import_demo_orders(catalog, import_batch(first, order), {}) == ('duplicate',)
    assert importer.get(*order.line.key).sku_id is None
    record_demo_sku_evidence(catalog, first, DemoSkuEvidenceInput(
        external_product_id='0001', external_option_id='0007', candidate_ids=('verified-sku',),
        source='synthetic_api', source_ref='verified-source', expected_version=1,
    ), [DemoSkuOrderKey(**ITEM)])

    old = order.model_copy(update={'line': order.line.model_copy(update={
        'source_updated_at': IMPORT_TIME - timedelta(hours=1),
    }), 'external_product_id': 'old-code'})
    conflicting_snapshot = incoming(first,'conflicting-code', amount=2000)
    assert import_demo_orders(catalog, import_batch(first, old), {}) == ('stale',)
    assert import_demo_orders(catalog, import_batch(first, conflicting_snapshot), {}) == ('conflict',)
    changed_code = order.model_copy(update={'line': order.line.model_copy(update={
        'source_updated_at': IMPORT_TIME + timedelta(hours=1),
    }), 'external_product_id': 'changed-code'})
    with pytest.raises(HTTPException) as rebind:
        import_demo_orders(catalog, import_batch(first, changed_code), {})
    assert rebind.value.status_code == 409 and importer.get(*order.line.key) == order.line
    new_order = incoming(first, order_id='002000')
    outdated_candidates = {(*first,'0001','0007'):('different-sku',)}
    assert import_demo_orders(catalog, import_batch(first, order,new_order), outdated_candidates) == ('duplicate','inserted')
    with catalog.transaction() as db:
        for key in (ITEM, ITEM | {'order_id':'002000'}):
            entry = review_stored_item(db, first, DemoSkuOrderKey(**key))
            assert entry['evidence']['candidate_ids'] == ['verified-sku'] and entry['evidence']['version'] == 2
        [count] = db.execute('SELECT COUNT(*) FROM demo_sku_evidence').fetchone()
        assert count == 2


def test_demo_import_rolls_back_order_when_evidence_write_fails(case):
    client, _, catalog, importer, _, owner, _, sku_a, _ = case
    first = IMPORT_SELLERS[0]
    import_demo_orders(catalog, import_batch(first, incoming(first, order_id='before')),
                       {(*first,'0001','0007'):(sku_a,)})
    with catalog.transaction() as db:
        db.execute("""CREATE TRIGGER reject_qa_evidence BEFORE INSERT ON demo_sku_evidence
            WHEN NEW.external_product_id='failure' BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END""")
    expected = client.get(review_url(first) + '/history', headers=owner).json()
    candidate = incoming(first,'new',order_id='new-order')
    failing = incoming(first,'failure',order_id='rejected-order')
    with pytest.raises(HTTPException) as rejected:
        import_demo_orders(catalog, import_batch(first, candidate, failing), {})
    assert rejected.value.status_code == 503
    assert importer.get(*candidate.line.key) is None
    assert importer.get(*failing.line.key) is None
    assert client.get(review_url(first) + '/history', headers=owner).json() == expected
