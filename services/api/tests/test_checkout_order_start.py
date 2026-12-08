import sqlite3
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from test_checkout import SHIP, setup_checkout
from test_customer import P, customer, login
from test_inventory import AUTH, BASE, movement, post_move
from test_public_catalog import publish


def start_case(customer):
    client, auth, product, sku, selection = setup_checkout(customer)
    selection['quantity'] = 4
    draft = client.post(P + '/checkouts', headers=auth, json=selection).json()
    body = {'request_id': str(uuid4()), 'version': 0, 'shipping': SHIP,
            'expected_lines': {sku['id']: 12000}, 'expected_goods_total': 48000, 'expected_shipping_total': 3000}
    return client, auth, product, sku['id'], P + '/checkouts/' + draft['id'] + '/payment', body


def test_readiness_ownership_and_unverified_shipping_never_create_orders(customer):
    from app.checkout import payment_delivery_verifier

    client, auth, _, _, url, body = start_case(customer)
    assert client.post(url, json=body).status_code == 401
    assert client.post(url, headers=login(client, 'kakao'), json=body).status_code == 404
    assert client.post(url, headers=auth, json=body).status_code == 503
    client.app.dependency_overrides[payment_delivery_verifier] = lambda: lambda address: False
    assert client.post(url, headers=auth, json=body).status_code == 409
    client.app.dependency_overrides[payment_delivery_verifier] = lambda: lambda address: True
    restricted = SHIP | {'postal_code': '63000'}
    assert client.post(url, headers=auth, json=body | {'shipping': restricted}).status_code == 409
    assert client.post(url, headers=auth, json=body | {'payment_status': 'succeeded'}).status_code == 422
    with sqlite3.connect(customer[1].with_name('catalog.sqlite3')) as db:
        assert not db.execute("SELECT 1 FROM sqlite_master WHERE name IN ('order_reservations', 'sales_orders')").fetchone()
    assert not list(customer[1].parent.glob('catalog.sqlite3.pre-sales-orders-*.bak'))


def test_verified_start_reprice_retry_and_consumer_availability(customer):
    from app.checkout import payment_delivery_verifier

    client, auth, product, sku, url, body = start_case(customer)
    client.app.dependency_overrides[payment_delivery_verifier] = lambda: lambda address: address == SHIP
    assert publish(client, product, 1, price=13000).status_code == 200
    assert client.post(url, headers=auth, json=body).status_code == 409
    body.update(expected_lines={sku: 13000}, expected_goods_total=52000, expected_shipping_total=0)
    started = client.post(url, headers=auth, json=body)
    assert started.status_code == 200, started.text
    order = started.json()
    assert order['status'] == 'awaiting_payment' and order['grand_total'] == 52000
    replay = client.post(url, headers=auth, json=body).json()
    saved = client.get(P + '/sales-orders/' + order['id'], headers=auth).json()
    for record in (order, replay, saved):
        assert record['reservation'].pop('server_now')
    assert order == replay == saved
    assert client.get('/api/v1/products/' + product).json()['sold_out']
    draft = client.get(url.removesuffix('/payment'), headers=auth).json()
    assert draft['has_unavailable'] and draft['items'][0]['available_quantity'] == 0
    physical = client.get(BASE + '/catalog', headers=AUTH).json()['skus'][0]
    assert physical['on_hand'] == 4
    assert post_move(client, movement(sku, -1, physical['version'])).status_code == 409


def test_replay_reuses_the_order_when_delivery_can_no_longer_be_validated(customer):
    from app.checkout import payment_delivery_verifier

    client, auth, _, sku, url, body = start_case(customer)
    another_draft = client.post(P + '/checkouts', headers=auth, json={
        'source': 'direct', 'sku_id': sku, 'quantity': 4, 'request_id': str(uuid4()),
    })
    assert another_draft.status_code == 200, another_draft.text
    client.app.dependency_overrides[payment_delivery_verifier] = lambda: lambda address: True
    first = client.post(url, headers=auth, json=body)
    assert first.status_code == 200, first.text
    order = first.json()
    other_auth = login(client, 'kakao')
    real_check_calls = []

    def unavailable(address):
        real_check_calls.append(address)
        return False

    client.app.dependency_overrides[payment_delivery_verifier] = lambda: unavailable
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: client.post(url, headers=auth, json=body), range(2)))
    for replay in responses:
        assert replay.status_code == 200, replay.text
        assert (replay.json()['id'], replay.json()['reservation']['expires_at']) == (
            order['id'], order['reservation']['expires_at'],
        )
    assert len(real_check_calls) == 0
    assert client.post(url, headers=other_auth, json=body).status_code == 404
    assert client.post(url, headers=auth, json=body | {'request_id': str(uuid4())}).status_code == 409

    del client.app.dependency_overrides[payment_delivery_verifier]
    changed_address = SHIP | {'memo': '다른 배송 요청'}
    assert client.post(url, headers=auth, json=body | {'shipping': changed_address}).status_code == 409
    different_url = P + '/checkouts/' + another_draft.json()['id'] + '/payment'
    assert client.post(different_url, headers=auth, json=body).status_code == 409
    assert client.post(url, headers=auth, json=body | {'request_id': str(uuid4())}).status_code == 503
    with sqlite3.connect(customer[1].with_name('catalog.sqlite3')) as db:
        assert db.execute('SELECT COUNT(*) FROM sales_orders').fetchone() == (1,)
        assert db.execute('SELECT COUNT(*) FROM order_reservations').fetchone() == (1,)
        db.execute('UPDATE order_reservations SET expires_at=0')
    for _ in range(2):
        replay = client.post(url, headers=auth, json=body)
        assert replay.status_code == 200, replay.text
        assert replay.headers['cache-control'] == 'no-store'
        assert (replay.json()['id'], replay.json()['reservation']['release_reason']) == (order['id'], 'expired')
        assert [event['label'] for event in replay.json()['events']].count('재고 확보 기간 만료') == 1


def test_published_checkout_notice_is_required_and_order_copy_survives_revision(customer):
    from app.checkout import payment_delivery_verifier
    from app.shop_information import FILENAME, ShopInformationStore

    client, auth, _, _, url, body = start_case(customer)
    client.app.dependency_overrides[payment_delivery_verifier] = lambda: lambda address: True
    notice_url = url.removesuffix('/payment') + '/policy-notice'
    store = ShopInformationStore(customer[1].with_name(FILENAME))
    assert client.get(notice_url).status_code == 401
    assert client.get(notice_url, headers=login(client, 'kakao')).status_code == 404
    assert client.get(notice_url, headers=auth).json() == {'items': []}
    assert not store.path.exists()

    store.update('shipping', 0, {'body': '첫 배송 안내'})
    assert client.get(notice_url, headers=auth).json() == {'items': []}
    published = store.update('shipping', 1)
    notice = client.get(notice_url, headers=auth)
    assert notice.headers['Cache-Control'] == 'no-store'
    assert notice.json() == {'items': [{
        'key': 'shipping', 'revision': 2, 'published_at': published['published_at'], 'body': '첫 배송 안내',
    }]}
    for request in (body, body | {'policy_revisions': {'shipping': 1}}):
        blocked = client.post(url, headers=auth, json=request)
        assert blocked.status_code == 409, blocked.text
        assert blocked.json()['detail']['code'] == 'checkout_policy_changed'
    assert client.post(url, headers=auth, json=body | {'policy_revisions': {'company': 1}}).status_code == 422
    assert client.post(url, headers=auth, json=body | {'policy_revisions': {'shipping': '2'}}).status_code == 422
    with sqlite3.connect(customer[1].with_name('catalog.sqlite3')) as db:
        assert not db.execute("SELECT 1 FROM sqlite_master WHERE name='order_reservations'").fetchone()

    confirmed = body | {'policy_revisions': {'shipping': 2}}
    start = client.post(url, headers=auth, json=confirmed)
    assert start.status_code == 200, start.text
    order_id = start.json()['id']
    store.update('shipping', 2, {'body': '새 배송 안내'})
    assert client.get(notice_url, headers=auth).json() == notice.json()
    store.update('shipping', 3)
    assert client.get(notice_url, headers=auth).json()['items'][0]['revision'] == 4
    assert client.post(url, headers=auth, json=confirmed).json()['id'] == order_id
    assert client.post(url, headers=auth, json=body | {'policy_revisions': {'shipping': 4}}).status_code == 409
    with sqlite3.connect(customer[1].with_name('catalog.sqlite3')) as db:
        assert db.execute('SELECT * FROM sales_order_policy_notices').fetchall() == [
            (order_id, 'shipping', 2, published['published_at'], '첫 배송 안내'),
        ]
    store.path.write_bytes(b'not a database')
    assert client.get(notice_url, headers=auth).status_code == 503
    assert client.post(url, headers=auth, json=confirmed).json()['id'] == order_id
