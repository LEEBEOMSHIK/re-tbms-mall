from dataclasses import asdict
from io import BytesIO

import pytest
from openpyxl import Workbook

from app.demo_order_sources import DemoOrderSourceError, import_coupang_demo_response, import_demo_xlsx
from app.external_order_import import ExternalOrderStore
from app.inventory import CatalogStore
from test_inventory import setup, sku, snapshot
from test_sales_operations import get_analysis


ORDER = '0001234567890123'
ITEM = '0001234567890101'
AT = '2026-11-02 11:30:00'
SMARTSTORE = ('smartstore', 'qa-smartstore')
COUPANG = ('coupang', 'qa-coupang')
SMARTSTORE_COLUMNS = ('주문번호', '상품주문번호', '상품번호', '옵션관리코드', '수량', '최종 상품별 총 주문금액', '주문상태', '주문일시')
COUPANG_COLUMNS = ('orderId', 'shipmentBoxId', 'sequenceNo', 'sellerProductId', 'vendorItemId', 'shippingCount',
                   'orderPriceKRW', 'status', 'orderedAt')


def xlsx(*rows):
    book = Workbook()
    for row in rows:
        book.active.append(row)
    with BytesIO() as buffer:
        book.save(buffer)
        return buffer.getvalue()


def smart(*, order=ORDER, item=ITEM, product='00101', option='0007', units='2', goods='20,000', status='신규주문', at=AT):
    return order, item, product, option, units, goods, status, at


def sheet(shipment, goods, *, currency='KRW', status='ACCEPT'):
    return {'orderId': ORDER, 'shipmentBoxId': shipment, 'orderedAt': AT.replace(' ', 'T') + '+09:00',
            'status': status, 'recipient': {'name': 'SYNTHETIC_RECIPIENT'},
            'orderItems': [{'sequenceNo': '001', 'sellerProductId': '00201', 'vendorItemId': '00009',
                            'shippingCount': 1, 'orderPrice': {'currencyCode': currency, 'nanos': 0, 'units': goods}}]}


def status(results):
    return [(row.row, row.item, row.status, row.reason) for row in results]


def test_xlsx_and_mock_api_preserve_ids_and_do_not_duplicate_sales(setup):
    client, db, _ = setup
    option = sku(client)
    catalog = CatalogStore(db)
    saved = ExternalOrderStore(catalog, demo=True)
    candidates = {(*SMARTSTORE, '00101', '0007'): (option['id'],)}
    stock = snapshot(client)
    live = get_analysis(client, scope='live')
    smart_bytes = xlsx(('합성 주문 제목',), SMARTSTORE_COLUMNS + ('구매자명',),
        smart() + ('SYNTHETIC_BUYER',), smart(), smart(item='0001234567890102', units=1, goods=12000),
        smart(order='0001234567890124', item='0001234567890103', status='취소완료'),
        smart(item=1234567890104), smart(item='0001234567890105', goods='10,00'),
        smart(item='0001234567890106', status='알수없음'), smart(item='0001234567890107', goods='=1+1'))
    wing_bytes = xlsx(COUPANG_COLUMNS,
        (ORDER, '00031', '001', '00201', '00009', '1', '15,000', 'ACCEPT', AT),
        (ORDER, '00032', '001', '00201', '00009', 1, 15000, 'ACCEPT', AT))
    mock = {'code': 200, 'data': [sheet('00031',15000), sheet('00032',15000), sheet('00033',18000),
                                 sheet('00034',5000,currency='USD'), sheet('00035',5000,status='UNKNOWN')]}

    smart_result = import_demo_xlsx(catalog, SMARTSTORE, 'qa-smart-file', smart_bytes, candidates)
    assert status(smart_result) == [
        (3,None,'inserted',None), (4,None,'duplicate',None), (5,None,'inserted',None), (6,None,'inserted',None),
        (7,None,'invalid','invalid_identifier'), (8,None,'invalid','invalid_amount'),
        (9,None,'invalid','unsupported_status'), (10,None,'invalid','formula_cell'),
    ]
    wing_result = import_demo_xlsx(catalog, COUPANG, 'qa-wing-file', wing_bytes, candidates)
    assert [row.status for row in wing_result] == ['inserted','inserted']
    mock_result = import_coupang_demo_response(catalog, COUPANG[1], 'qa-mock-page', mock, candidates)
    assert status(mock_result) == [(1,1,'duplicate',None), (2,1,'duplicate',None), (3,1,'inserted',None),
                                  (4,1,'invalid','invalid_api_item'), (5,1,'invalid','unsupported_status')]
    assert 'SYNTHETIC_' not in repr([asdict(row) for row in (*smart_result,*mock_result)])
    assert saved.get(*SMARTSTORE,ORDER,ITEM).order_id == ORDER
    assert saved.get(*SMARTSTORE,ORDER,ITEM).goods_amount == 20_000
    for shipment in ('00031','00032','00033'):
        assert saved.get(*COUPANG,ORDER,f'{shipment}:001').item_key == f'{shipment}:001'
    assert saved.get(*SMARTSTORE,ORDER,'1234567890104') is None
    assert saved.get(*COUPANG,ORDER,'00034:001') is None

    first = get_analysis(client, scope='demo', dimension='channel')
    assert (first['summary']['order_count'],first['summary']['sold_units'],first['summary']['goods_total']) == (2,6,80_000)
    assert {row['id']:row['goods_total'] for row in first['rows']} == {'smartstore':32_000,'coupang':48_000}
    assert [row.status for row in import_demo_xlsx(catalog, SMARTSTORE,'qa-smart-retry',smart_bytes,candidates)][:4] == ['duplicate']*4
    assert [row.status for row in import_demo_xlsx(catalog, COUPANG,'qa-wing-retry',wing_bytes,candidates)] == ['duplicate']*2
    assert [row.status for row in import_coupang_demo_response(catalog,COUPANG[1],'qa-api-retry',mock,candidates)][:3] == ['duplicate']*3
    reprice = {'code': 200, 'data': [sheet('00031',14000), sheet('00033',18000)]}
    assert status(import_coupang_demo_response(catalog,COUPANG[1],'qa-changed-price',reprice,candidates)) == [
        (1,1,'conflict','conflicting_snapshot'),(2,1,'duplicate',None),
    ]
    assert get_analysis(client, scope='demo', dimension='channel') == first
    assert get_analysis(client, scope='live') == live
    assert snapshot(client) == stock
    with catalog.transaction() as connection:
        origins = connection.execute('SELECT source, source_ref FROM demo_sku_evidence ORDER BY id').fetchall()
        assert [tuple(row) for row in origins] == [('synthetic_file','qa-smart-file'),('synthetic_file','qa-wing-file')]


def test_invalid_sources_and_in_batch_conflicts_hold_only_expected_items(setup):
    client, db, _ = setup
    catalog = CatalogStore(db)
    for raw,code in ((b'bad file','invalid_xlsx'),(xlsx(SMARTSTORE_COLUMNS[:-1]),'invalid_headers')):
        with pytest.raises(DemoOrderSourceError) as rejected:
            import_demo_xlsx(catalog,SMARTSTORE,'qa-bad',raw,{})
        assert rejected.value.code == code
    with pytest.raises(DemoOrderSourceError,match='invalid_api_response'):
        import_coupang_demo_response(catalog,COUPANG[1],'qa-bad',{'code':500,'data':[]},{})
    assert get_analysis(client, scope='demo')['summary']['goods_total'] == 0
    data = xlsx(SMARTSTORE_COLUMNS, smart(), smart(product='00102'),
                smart(item='0002'), smart(item='0002',goods='30,000'), smart(item='0003',goods='15,000'))
    report = import_demo_xlsx(catalog,SMARTSTORE,'qa-conflict',data,{})
    assert status(report) == [(2,None,'conflict','conflicting_codes'),(3,None,'conflict','conflicting_codes'),
                              (4,None,'conflict','conflicting_snapshot'),(5,None,'conflict','conflicting_snapshot'),
                              (6,None,'inserted',None)]
    assert get_analysis(client, scope='demo')['summary']['goods_total'] == 15_000
