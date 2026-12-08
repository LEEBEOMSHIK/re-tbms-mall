"""Customer reviews use server-owned order lines, not a browser purchase claim."""
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest

from test_customer import customer
from test_sales_orders import orders, add_order
from test_public_catalog import prepared, publish
from test_inventory import AUTH


@pytest.fixture
def purchased(orders):
    c, store, auth, other, owner, _ = orders
    product_id, sku, _ = prepared(c)
    assert publish(c, product_id).status_code == 200
    order_id = add_order(store, owner)
    with store.transaction() as db:
        db.execute("UPDATE sales_orders SET fulfillment_status='delivered' WHERE id=?", (order_id,))
        db.execute('UPDATE sales_order_lines SET sku_id=? WHERE order_id=?', (sku['id'], order_id))
        line_id = db.execute('SELECT id FROM sales_order_lines WHERE order_id=?', (order_id,)).fetchone()[0]
    base = f'/api/v1/customer/sales-orders/{order_id}/reviews'
    return c, store, auth, other, owner, product_id, sku, order_id, line_id, base


def payload(**changes):
    return {'id': str(uuid4()), 'version': None, 'rating': 5, 'body': '합성 구매 리뷰입니다.', **changes}


def test_authenticated_owner_and_order_line_binding(purchased):
    c, store, auth, other, owner, pid, sku, oid, lid, base = purchased
    for url in (base, base + '/' + lid):
        assert c.get(url).status_code in (401, 405)
    assert c.get(base, headers=other).status_code == 404
    assert c.put(base + '/' + lid, headers=other, json=payload()).status_code == 404
    assert c.get(base, headers=AUTH).status_code == 401
    r = c.get(base, headers=auth)
    assert r.status_code == 200, r.text
    assert r.headers['cache-control'] == 'no-store'
    assert r.json()['order_id'] == oid
    line = r.json()['lines'][0]
    assert line['line_id'] == lid and line['product_id'] == pid
    assert line['eligible'] and line['reason'] is None and line['review'] is None
    assert 'customer_id' not in r.text and 'shipping' not in r.text
    other_order = add_order(store, owner)
    with store.transaction() as db:
        wrong_line = db.execute('SELECT id FROM sales_order_lines WHERE order_id=?', (other_order,)).fetchone()[0]
    assert c.put(base + '/' + wrong_line, headers=auth, json=payload()).status_code == 404
    assert c.put(base + '/' + lid, headers=auth, json=payload(product_id=pid)).status_code == 422


@pytest.mark.parametrize('field,value', [
    ('status', 'awaiting_payment'), ('status', 'cancelled'), ('status', 'expired'),
    ('payment_status', 'pending'), ('payment_status', 'failed'), ('payment_status', 'unknown'),
    ('fulfillment_status', 'unprepared'), ('fulfillment_status', 'preparing'),
    ('fulfillment_status', 'partially_shipped'), ('fulfillment_status', 'shipped'),
])
def test_requires_successful_delivered_purchase(purchased, field, value):
    c, store, auth, _, _, _, _, oid, lid, base = purchased
    with store.transaction() as db:
        db.execute(f'UPDATE sales_orders SET {field}=? WHERE id=?', (value, oid))
    line = c.get(base, headers=auth).json()['lines'][0]
    assert line['eligible'] is False and line['reason'] == 'delivery_required'
    assert c.put(base + '/' + lid, headers=auth, json=payload()).status_code == 403


def test_missing_sku_mapping_fails_closed(purchased):
    c, store, auth, _, _, _, _, oid, lid, base = purchased
    with store.transaction() as db:
        db.execute('UPDATE sales_order_lines SET sku_id=? WHERE id=?', ('missing-sku', lid))
    line = c.get(base, headers=auth).json()['lines'][0]
    assert line['eligible'] is False and line['product_id'] is None
    assert line['reason'] == 'product_unavailable'
    assert c.put(base + '/' + lid, headers=auth, json=payload()).status_code == 403


def test_create_edit_retries_and_admin_public_connection(purchased):
    c, store, auth, _, _, pid, _, oid, lid, base = purchased
    write = payload(); url = base + '/' + lid
    result = c.put(url, headers=auth, json=write)
    assert result.status_code == 200, result.text
    first = result.json()['lines'][0]['review']
    assert first['rating'] == 5 and first['version'] == 0
    assert c.put(url, headers=auth, json=write).json() == result.json()
    assert c.put(url, headers=auth, json=payload()).status_code == 409
    admin = '/api/v1/admin/reviews/' + first['id']
    detail = c.get(admin, headers=AUTH).json()
    assert detail['product_id'] == pid and detail['body'] == write['body']
    assert len(detail['history']) == 1
    public = '/api/v1/products/' + pid + '/reviews'
    assert c.get(public).json()['summary'] == {'review_count': 1, 'average_rating': 5.0}
    edited = write | {'version': 0, 'rating': 3, 'body': '착용 후 수정한 합성 리뷰'}
    response = c.put(url, headers=auth, json=edited)
    assert response.status_code == 200, response.text
    assert c.put(url, headers=auth, json=edited).json() == response.json()
    assert c.get(public).json()['summary']['average_rating'] == 3.0
    assert c.put(url, headers=auth, json=edited | {'body': 'stale'}).status_code == 409
    assert len(c.get(admin, headers=AUTH).json()['history']) == 2
    moderated = c.put(admin, headers=AUTH, json={'version': 1, 'hidden': True, 'reply': '관리자 합성 답변', 'reason': '검증'}).json()
    assert moderated['version'] == 2
    assert c.get(public).json()['summary']['review_count'] == 0
    assert c.put(url, headers=auth, json=edited | {'body': 'stale after moderation'}).status_code == 409
    final = c.put(url, headers=auth, json=edited | {'version': 2, 'body': '숨김 상태에서 수정'}).json()['lines'][0]['review']
    assert final['hidden'] is True and final['reply'] == '관리자 합성 답변' and final['version'] == 3
    assert c.get(admin, headers=AUTH).json()['body'] == final['body']
    assert c.get(public).json()['summary']['review_count'] == 0


def test_customer_product_uniqueness_across_orders_and_concurrent_requests(purchased):
    c, store, auth, _, owner, _, sku, _, lid, base = purchased
    attempts = [payload(), payload()]
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda body: c.put(base + '/' + lid, headers=auth, json=body).status_code, attempts))
    assert sorted(results) == [200, 409]
    review = c.get(base, headers=auth).json()['lines'][0]['review']
    other_order = add_order(store, owner)
    with store.transaction() as db:
        db.execute("UPDATE sales_orders SET status='closed',fulfillment_status='delivered' WHERE id=?", (other_order,))
        db.execute('UPDATE sales_order_lines SET sku_id=? WHERE order_id=?', (sku['id'], other_order))
    second = c.get(f'/api/v1/customer/sales-orders/{other_order}/reviews', headers=auth).json()['lines'][0]
    assert second['eligible'] and second['review']['id'] == review['id']
    assert c.put(f'/api/v1/customer/sales-orders/{other_order}/reviews/{second["line_id"]}', headers=auth, json=payload()).status_code == 409


@pytest.mark.parametrize('changes', [
    {'rating': 0}, {'rating': 0.1}, {'rating': 4.7}, {'rating': 5.5}, {'rating': 6}, {'rating': True}, {'rating': '5'},
    {'body': ''}, {'body': '   '}, {'body': 'x' * 3001},
    {'version': -1}, {'version': True}, {'id': 'not-a-uuid'}, {'customer_id': 'forged'},
])
def test_input_boundaries(purchased, changes):
    c, _, auth, _, _, _, _, _, lid, base = purchased
    assert c.put(base + '/' + lid, headers=auth, json=payload(**changes)).status_code == 422


def test_valid_boundaries_and_hidden_catalog_product(purchased):
    c, _, auth, _, _, pid, _, _, lid, base = purchased
    # Past purchases remain reviewable when the catalogue stops selling the item.
    assert publish(c, pid, 1, 'paused').status_code == 200
    r = c.put(base + '/' + lid, headers=auth, json=payload(rating=1, body='x' * 3000))
    assert r.status_code == 200, r.text
    row = r.json()['lines'][0]['review']
    assert len(row['body']) == 3000
    assert c.get('/api/v1/admin/reviews/' + row['id'], headers=AUTH).status_code == 200


def test_deleted_and_foreign_identifiers_cannot_be_reused(purchased):
    c, store, auth, other, owner, pid, _, oid, lid, base = purchased
    body = payload()
    row = c.put(base + '/' + lid, headers=auth, json=body).json()['lines'][0]['review']
    with store.transaction() as db:
        db.execute('UPDATE product_reviews SET deleted=1 WHERE id=?', (row['id'],))
    assert c.put(base + '/' + lid, headers=auth, json=body).status_code == 409
    assert c.put(base + '/' + lid, headers=auth, json=body | {'version': 0}).status_code == 409
    with store.transaction() as db:
        db.execute('UPDATE product_reviews SET deleted=0,customer_id=? WHERE id=?', ('another-customer', row['id']))
    assert c.put(base + '/' + lid, headers=auth, json=body | {'version': 0}).status_code == 409
    context = c.get(base, headers=auth).json()
    assert context['lines'][0]['review'] is None
    assert c.put(base + '/' + lid, headers=auth, json=payload(version=0)).status_code == 404


def test_failure_does_not_change_review_history_or_inventory(purchased):
    c, store, auth, _, _, _, _, oid, lid, base = purchased
    body = payload()
    row = c.put(base + '/' + lid, headers=auth, json=body).json()['lines'][0]['review']
    with store.transaction() as db:
        db.execute("UPDATE sales_orders SET status='cancelled' WHERE id=?", (oid,))
    inventory = store.catalog.get()
    before = c.get('/api/v1/admin/reviews/' + row['id'], headers=AUTH).json()
    assert c.put(base + '/' + lid, headers=auth, json=body | {'version': 0, 'body': 'blocked'}).status_code == 403
    assert c.get('/api/v1/admin/reviews/' + row['id'], headers=AUTH).json() == before
    assert store.catalog.get() == inventory

@pytest.mark.parametrize('rating', [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5])
def test_half_rating_admin_and_public(purchased, rating):
    c, store, auth, _, _, pid, _, _, lid, base = purchased
    result=c.put(base+'/'+lid, headers=auth, json=payload(rating=rating))
    assert result.status_code==200, result.text
    review=result.json()['lines'][0]['review']
    assert review['rating']==rating
    assert c.get('/api/v1/admin/reviews/'+review['id'], headers=AUTH).json()['rating']==rating
    assert c.get('/api/v1/products/'+pid+'/reviews').json()['summary']['average_rating']==rating

def test_my_reviews_ownership_dedup_and_tabs(purchased):
    c, store, auth, other, owner, pid, sku, oid, lid, base = purchased
    url='/api/v1/customer/reviews'
    assert c.get(url).status_code==401
    assert c.get(url,headers=other).json()['total']==0
    available=c.get(url+'?kind=available',headers=auth).json()
    assert available['total']==1 and available['items'][0]['product_id']==pid
    second=add_order(store,owner)
    with store.transaction() as db:
        db.execute("UPDATE sales_orders SET fulfillment_status='delivered' WHERE id=?",(second,))
        db.execute('UPDATE sales_order_lines SET sku_id=? WHERE order_id=?',(sku['id'],second))
    assert c.get(url+'?kind=available',headers=auth).json()['total']==1
    r=c.put(base+'/'+lid,headers=auth,json=payload(rating=3.5)).json()['lines'][0]['review']
    written=c.get(url,headers=auth).json()
    assert written['total']==1 and written['items'][0]['review']['rating']==3.5
    assert 'customer_id' not in str(written) and 'shipping' not in str(written)
    assert c.get(url+'?kind=available',headers=auth).json()['total']==0
    assert c.get(url+'?page=2',headers=auth).json()['items']==[]
    assert c.get(url+'?page=0',headers=auth).status_code==422
    assert c.get(url+'?kind=bad',headers=auth).status_code==422
    assert c.get(url,headers=other).json()['total']==0
    c.put('/api/v1/admin/reviews/'+r['id'],headers=AUTH,json={'version':0,'hidden':True,'reply':'합성 답변','reason':'검증'})
    assert c.get(url,headers=auth).json()['items'][0]['review']['hidden'] is True

def test_review_login_return_paths():
    from app.customer import safe_return
    for path in ['/account/reviews','/account/orders', '/account/orders/'+str(uuid4())+'/reviews/'+str(uuid4())+'?from=reviews']:
        assert safe_return(path)==path
    for path in ['//bad.test','https://bad.test','/account/reviews?from=https://bad.test']:
        with pytest.raises(ValueError):safe_return(path)
