from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def rehearsal(tmp_path, monkeypatch):
    from support_launch_rehearsal import make_fixture

    for name in ('STORE_ADMIN_TOKEN', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'CUSTOMER_WEB_ORIGIN'):
        monkeypatch.delenv(name, raising=False)
    app, data = make_fixture(tmp_path, 'http://127.0.0.1:3100')
    return TestClient(app), data


def test_normal_application_does_not_register_rehearsal_routes(tmp_path):
    from app.main import create_app

    client = TestClient(create_app(env_file=tmp_path/'missing.env', catalog_path=tmp_path/'catalog.sqlite3'))
    identifier = str(uuid4())
    assert client.post('/_rehearsal/orders/'+identifier,json={'action':'approve','amount':27000}).status_code == 404
    assert client.post('/_rehearsal/claims/'+identifier,json={'amount':12000}).status_code == 404


def test_approval_shipment_and_refund_are_ordered_and_idempotent(rehearsal):
    client, data = rehearsal
    customer = {'Authorization': 'Bearer '+data['customer_token']}
    admin = {'Authorization': 'Bearer '+data['admin_token']}
    catalog = {'Authorization': 'Bearer '+data['catalog_token']}
    base = '/api/v1/customer'
    drafts = base+'/checkouts'
    draft = client.post(drafts, headers=customer, json={'source':'direct','sku_id':data['sku_id'],
                        'quantity':2,'request_id':str(uuid4())}).json()
    path = drafts+'/'+draft['id']+'/payment'
    body = {'version':0,'request_id':str(uuid4()),'shipping':data['shipping'],
            'expected_lines':{data['sku_id']:12000},'expected_goods_total':24000,'expected_shipping_total':3000}
    started = client.post(path, headers=customer, json=body)
    assert started.status_code == 200
    order = started.json()
    assert (order['status'],order['grand_total'],order['reservation']['status']) == ('awaiting_payment',27000,'held')
    order_id = order['id']
    mock = '/_rehearsal/orders/'+order_id
    assert client.post(mock, json={'action':'approve','amount':27000}).status_code == 401
    assert client.post(mock, headers=catalog, json={'action':'approve','amount':27000}).status_code == 403
    assert client.post(mock, headers=admin, json={'action':'ship'}).status_code == 409
    assert client.post(mock, headers=admin, json={'action':'approve','amount':27001}).status_code == 409
    for _ in range(2):
        approved = client.post(mock, headers=admin, json={'action':'approve','amount':27000})
        assert approved.status_code == 200
        assert approved.json()['status'] == 'confirmed'
    shipping = data['shipping']
    claim_body = {'request_id':str(uuid4()),'order_id':order_id,'line_id':order['lines'][0]['id'],
                  'kind':'return','quantity':1,'reason':'defective','description':'합성 검증용 반품 요청입니다.',
                  'received_date':datetime.now(timezone(timedelta(hours=9))).date().isoformat(),'shipping':shipping}
    assert client.post(base+'/claims', headers=customer, json=claim_body).status_code == 409
    for action, status in [('prepare','preparing'),('ship','shipped'),('ship','shipped'),('deliver','delivered')]:
        res = client.post(mock, headers=admin, json={'action':action})
        assert res.status_code == 200
        assert res.json()['fulfillment_status'] == status
    assert len(res.json()['shipments']) == 1
    claim = client.post(base+'/claims', headers=customer, json=claim_body).json()
    refund = '/_rehearsal/claims/'+claim['id']
    assert client.post(refund, headers=admin, json={'amount':12000}).status_code == 409
    for action in ('review','approve_collection','receive','inspect','queue_refund'):
        res = client.post('/api/v1/admin/claims/'+claim['id'], headers=admin, json={
            'version':claim['version'],'action':action,'note':'합성 검증 단계','request_id':str(uuid4()),
            **({'saleable_quantity':0} if action=='inspect' else {})})
        assert res.status_code == 200
        claim = res.json()
    assert client.post(refund, headers=admin, json={'amount':27000}).status_code == 409
    for _ in range(2):
        res = client.post(refund, headers=admin, json={'amount':12000})
        assert res.status_code == 200
        assert res.json()['refund_amount'] == 12000
    saved = client.get(base+'/claims/'+claim['id'], headers=customer).json()
    assert saved['status'] == 'refunded' and saved['version'] == claim['version']+1
    assert sum(event['status'] == 'refunded' for event in saved['events']) == 1
    assert client.get(base+'/sales-orders/'+order_id, headers=customer).json()['grand_total'] == 27000
    inventory = client.get('/api/v1/admin/catalog',headers=catalog).json()
    assert inventory['skus'][0]['on_hand'] == 2
    assert [movement['delta'] for movement in inventory['movements'] if movement['reason_code']=='sale'] == [-2]
