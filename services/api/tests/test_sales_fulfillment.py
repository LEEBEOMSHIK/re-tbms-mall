from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from test_launch_rehearsal import rehearsal  # noqa: F401


def test_staff_fulfillment_and_customer_order(rehearsal):
    client, fixture = rehearsal
    customer = {'Authorization':'Bearer '+fixture['customer_token']}
    staff = {'Authorization':'Bearer '+fixture['admin_token']}
    catalog = {'Authorization':'Bearer '+fixture['catalog_token']}
    sku = fixture['sku_id']
    draft = client.post('/api/v1/customer/checkouts', headers=customer, json={
        'source':'direct', 'quantity':2, 'sku_id':sku, 'request_id':str(uuid4())}).json()
    order = client.post('/api/v1/customer/checkouts/'+draft['id']+'/payment', headers=customer, json={
        'version':0, 'request_id':str(uuid4()), 'shipping':fixture['shipping'],
        'expected_lines':{sku:12000}, 'expected_goods_total':24000, 'expected_shipping_total':3000}).json()
    key = order['id']
    path = '/api/v1/admin/sales-orders/'+key+'/fulfillment'
    public = '/api/v1/customer/sales-orders/'+key
    prepare = {'version':0, 'request_id':str(uuid4()), 'action':'prepare'}
    assert client.get(path).status_code == 401
    assert client.get(path,headers=catalog).status_code == 403
    assert client.post(path,headers=customer,json=prepare).status_code == 401
    assert client.post(path,headers=catalog,json=prepare).status_code == 403
    assert client.post(path,headers=staff,json=prepare).status_code == 409
    assert client.post('/_rehearsal/orders/'+key,headers=staff,json={'action':'approve','amount':27000}).status_code == 200
    stock_before = client.get('/api/v1/admin/catalog',headers=catalog).json()
    assert client.get(path,headers=staff).json()['actions'] == ['prepare']
    with ThreadPoolExecutor(2) as executor:
        results = list(executor.map(lambda _: client.post(path,headers=staff,json=prepare),range(2)))
    assert [result.status_code for result in results] == [200,200]
    assert results[0].json() == results[1].json()
    assert results[0].json()['version'] == 1
    assert client.post(path,headers=staff,json=prepare|{'request_id':str(uuid4())}).status_code == 409

    def move(version, action, **fields):
        return client.post(path,headers=staff,json={'version':version, 'action':action, 'request_id':str(uuid4()), **fields})

    assert move(1,'dispatch').status_code == 409
    assert move(1,'register',carrier=' ',tracking_number='123').status_code == 422
    assert move(1,'register',carrier='합성택배',tracking_number='https://example.test').status_code == 422
    saved = move(1,'register',carrier='합성택배',tracking_number='001234').json()
    assert (saved['fulfillment_status'],saved['shipment']['tracking_number'],saved['version']) == ('preparing','001234',2)
    customer_preparing = client.get(public,headers=customer).json()
    assert customer_preparing['fulfillment_status'] == 'preparing'
    assert customer_preparing['shipments'] == []
    assert client.get('/api/v1/customer/claim-context/'+key,headers=customer).json()['order']['shipments'] == []
    assert client.get(path.removesuffix('/fulfillment'),headers=staff).json()['shipments'] == [saved['shipment']]
    assert move(1,'register',carrier='합성택배',tracking_number='00000').status_code == 409
    changed = move(2,'register',carrier='합성택배',tracking_number='001235').json()
    assert changed['shipment']['id'] == saved['shipment']['id']
    assert move(3,'deliver',evidence='수령 기록 확인').status_code == 409
    assert move(3,'dispatch').json()['fulfillment_status'] == 'shipped'
    assert client.get(public,headers=customer).json()['shipments'][0]['tracking_number'] == '001235'
    assert move(4,'register',carrier='합성택배',tracking_number='005555').status_code == 409
    assert move(4,'deliver').status_code == 422
    finished = move(4,'deliver',evidence='수령 기록 확인').json()
    assert (finished['version'],finished['actions'],finished['fulfillment_status']) == (5,[],'delivered')
    assert client.post(path,headers=staff,json=prepare).json() == results[0].json()
    final = client.get(public,headers=customer).json()
    assert final['grand_total'] == 27000 and final['shipping'] == order['shipping']
    assert final['shipments'] == [finished['shipment']]
    assert len(final['events']) == len(order['events'])+6
    assert '수령 기록 확인' not in str(final)
    stock_after = client.get('/api/v1/admin/catalog',headers=catalog).json()
    assert (stock_before['skus'][0]['on_hand'],stock_before['skus'][0]['allocated_quantity']) == (4,2)
    assert (stock_after['skus'][0]['on_hand'],stock_after['skus'][0].get('allocated_quantity',0)) == (2,0)
    assert [movement['delta'] for movement in stock_after['movements'] if movement['reason_code']=='sale'] == [-2]
