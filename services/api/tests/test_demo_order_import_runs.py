from io import BytesIO
from uuid import uuid4

import pytest
from openpyxl import load_workbook

from app import demo_order_import_runs
from app.admin_accounts import AccountInput, AdminAccountStore
from app.demo_order_sources import COUPANG_COLUMNS
from app.inventory import CatalogStore
from test_admin_accounts import ROOT, TEMP, auth, change, login, setup
from test_demo_order_sources import ITEM, ORDER, SMARTSTORE, SMARTSTORE_COLUMNS, smart, xlsx


RUNS = ROOT + '/demo-order-imports'
FILE_HEADERS = {'Content-Type': 'application/octet-stream'}


@pytest.fixture
def import_session(setup):
    client, db = setup
    store = AdminAccountStore(db)
    store.bootstrap(AccountInput(username='owner', name='합성 총괄', role='owner', password=TEMP))
    owner = auth(login(client, 'owner', TEMP).json()['token'])
    return client, db, owner


def upload(client, headers, data, request_id, *, preview_token=None):
    return client.post(RUNS, headers=headers | FILE_HEADERS, content=data, params={
        'channel': SMARTSTORE[0], 'seller_account_id': SMARTSTORE[1], 'request_id': request_id,
        **({'preview_token': preview_token} if preview_token is not None else {}),
    })


def preview(client, headers, data):
    return client.post(RUNS + '/preview', headers=headers | FILE_HEADERS, content=data,
                       params={'channel': SMARTSTORE[0], 'seller_account_id': SMARTSTORE[1]})


def test_file_reports_missing_and_duplicate_headers_without_echoing_cells(import_session):
    client, db, owner = import_session
    catalog = db.with_name('catalog.sqlite3')
    before = catalog.read_bytes() if catalog.exists() else None
    for channel, columns, prefix in (
        ('smartstore', SMARTSTORE_COLUMNS, (('합성 제목',),)),
        ('coupang', COUPANG_COLUMNS, ()),
    ):
        sample = client.get(RUNS + '/sample', headers=owner, params={'channel':channel}).content
        workbook = load_workbook(BytesIO(sample), read_only=True)
        try:
            data_rows = tuple(workbook.active.values)[1:]
        finally:
            workbook.close()
        malformed = prefix + (('합성_미사용_셀', columns[0], *columns[1:-1], columns[0]),) + data_rows
        params = {'channel':channel,'seller_account_id':'qa-header'}
        rejected = client.post(RUNS + '/preview', headers=owner | FILE_HEADERS, content=xlsx(*malformed), params=params)
        assert rejected.status_code == 422
        assert rejected.json() == {'detail':'invalid_headers','header_issues':{
            'row':len(prefix)+1,'missing':[columns[-1]],'duplicate':[columns[0]],
        }}
        assert rejected.headers['cache-control'] == 'no-store'
        restored = client.post(RUNS + '/preview', headers=owner | FILE_HEADERS,
                               content=xlsx(*prefix,columns,*data_rows), params=params)
        assert restored.status_code == 200, restored.text
        assert restored.json()['summary']['inserted'] == 2 and restored.json()['summary']['invalid'] == 0
        entirely_missing = client.post(RUNS + '/preview', headers=owner | FILE_HEADERS,
                                       content=xlsx(('합성_미사용_셀',)), params=params)
        assert entirely_missing.json()['header_issues'] == {'row':None,'missing':list(columns),'duplicate':[]}
    assert (catalog.read_bytes() if catalog.exists() else None) == before


def test_report_period_and_review_keep_the_complete_seller_identifier(import_session):
    client, db, owner = import_session
    seller = 'qa/team?1'
    raw = xlsx(SMARTSTORE_COLUMNS, smart(at='2025-11-25T17:00:00+00:00'))
    uploaded = client.post(RUNS, headers=owner | FILE_HEADERS, content=raw, params={
        'channel':'smartstore','seller_account_id':seller,'request_id':str(uuid4()),
    })
    assert uploaded.status_code == 201, uploaded.text
    run = uploaded.json()
    assert run['order_period'] == {'date_from':'2025-11-26','date_to':'2025-11-26'}
    prefix = ROOT + '/external-sku-review/demo/by-account/smartstore'
    params = {'seller_account_id':seller}
    items = client.get(prefix + '/items', headers=owner, params=params).json()
    assert items['total'] == 1 and items['items'][0]['status'] == 'no_candidate'
    item = {key:items['items'][0][key] for key in ('order_id','item_key')}
    assert client.post(prefix + '/preview',headers=owner,params=params,json={'items':[item]}).json() == {
        'items':items['items'],'sku_labels':{},
    }
    assert len(client.get(prefix + '/history',headers=owner,params=params).json()['candidate_changes']) == 1
    assert client.get(prefix + '/items',headers=owner,params={'seller_account_id':'qa'}).json()['total'] == 0
    with CatalogStore(db.with_name('catalog.sqlite3')).transaction() as connection:
        connection.execute("UPDATE demo_order_import_runs SET summary_json=json_remove(summary_json,'$.order_period') WHERE id=?", (run['id'],))
    assert client.get(RUNS + '/' + run['id'],headers=owner).json() == {
        key:value for key,value in run.items() if key != 'order_period'
    }


def test_unrepresentable_korean_order_day_leaves_other_sales_available(import_session):
    client, db, owner = import_session
    too_late = '9999-12-31T23:30:00+00:00'
    raw = xlsx(SMARTSTORE_COLUMNS, smart(), smart(item='0001234567890102',at=too_late))
    check = preview(client,owner,raw)
    assert check.status_code == 200
    assert check.json()['rows'][1] == {'row':3,'status':'invalid','reason':'invalid_order_time'}
    assert upload(client,owner,raw,str(uuid4())).status_code == 201
    with CatalogStore(db.with_name('catalog.sqlite3')).transaction() as connection:
        connection.execute("""INSERT INTO demo_external_order_lines
            (channel,seller_account_id,order_id,item_key,quantity,goods_amount,canceled_quantity,
             canceled_amount,source_updated_at,confirmed_amount_floor,ordered_at,sku_id)
            VALUES ('smartstore','legacy','order','line',1,100,0,NULL,NULL,0,?,NULL)""",(too_late,))
    assert report(client,owner)['summary']['goods_total'] == 20_000


def test_sample_workbooks_match_the_advertised_format_and_preview(import_session):
    client, db, owner = import_session
    catalog = db.with_name('catalog.sqlite3')
    before = catalog.read_bytes() if catalog.exists() else None
    formats = client.get(RUNS + '/formats', headers=owner)
    assert formats.status_code == 200, formats.text
    assert formats.headers['cache-control'] == 'no-store'
    for channel, columns, alternate in (
        ('smartstore', SMARTSTORE_COLUMNS, 'coupang'),
        ('coupang', COUPANG_COLUMNS, 'smartstore'),
    ):
        form = formats.json()[channel]
        assert form['columns'] == list(columns)
        assert form['text_columns'] == list(columns[:4 if channel == 'smartstore' else 5])
        assert form['optional_values'] == (['옵션관리코드'] if channel == 'smartstore' else [])
        assert form['header_rows'] == (2 if channel == 'smartstore' else 1)
        template = client.get(RUNS + '/sample', headers=owner, params={'channel':channel})
        assert template.status_code == 200, template.text
        assert template.headers['content-type'] == 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        assert template.headers['content-disposition'] == f'attachment; filename="synthetic-{channel}-orders.xlsx"'
        assert template.headers['cache-control'] == 'no-store'
        workbook = load_workbook(BytesIO(template.content))
        try:
            assert tuple(cell.value for cell in workbook.active[1]) == columns
            assert workbook.active['A2'].value.startswith('000')
            assert workbook.active['A2'].data_type == 's'
            assert workbook.active['A2'].number_format == '@'
            assert all(row[-2].value in form['statuses'] for row in workbook.active.iter_rows(min_row=2))
        finally:
            workbook.close()
        for selected in (channel, alternate):
            result = client.post(RUNS + '/preview', headers=owner | FILE_HEADERS, content=template.content,
                                 params={'channel':selected,'seller_account_id':'qa-sample'})
            if selected == channel:
                assert result.status_code == 200, result.text
                assert [row['status'] for row in result.json()['rows']] == ['inserted','inserted']
            else:
                assert result.status_code == 422 and result.json()['detail'] == 'invalid_headers'
    assert (catalog.read_bytes() if catalog.exists() else None) == before
    assert client.get(RUNS + '/sample', headers=owner, params={'channel':'unknown'}).status_code == 422


def report(client, headers):
    response = client.get(ROOT + '/sales-analysis', headers=headers, params={
        'date_from': '2026-11-02', 'date_to': '2026-11-02', 'scope': 'demo', 'dimension': 'channel',
    })
    assert response.status_code == 200
    return response.json()


def test_upload_result_history_error_correction_and_exact_retry(import_session, monkeypatch):
    client, _, owner = import_session
    invalid_item = '0001234567890102'
    original = xlsx(SMARTSTORE_COLUMNS, smart(), smart(), smart(item=invalid_item, units=1, goods='10,00'))
    corrected = xlsx(SMARTSTORE_COLUMNS, smart(), smart(), smart(item=invalid_item, units=1, goods='12,000'))
    first_id, second_id = str(uuid4()), str(uuid4())
    assert client.get(RUNS, headers=owner).json()['items'] == []
    created = upload(client, owner, original, first_id)
    assert created.status_code == 201, created.text
    first = created.json()
    assert first['id'] == first_id and first['summary']['inserted'] == first['summary']['invalid'] == first['summary']['duplicate'] == 1
    assert first['order_period'] == {'date_from':'2026-11-02','date_to':'2026-11-02'}
    assert first['rows'][-1] == {'row':4, 'status':'invalid', 'reason':'invalid_amount'}
    assert report(client,owner)['summary']['goods_total'] == 20_000
    assert upload(client, owner, original, first_id).json() == first
    assert upload(client, owner, corrected, first_id).status_code == 409
    assert upload(client, owner, b'bad xlsx', first_id).status_code == 409
    def changed_parser(*_):
        raise demo_order_import_runs.DemoOrderSourceError('invalid_headers')
    with monkeypatch.context() as patch:
        patch.setattr(demo_order_import_runs, 'read_demo_xlsx', changed_parser)
        assert upload(client, owner, original, first_id).json() == first
    assert upload(client, owner, b'bad xlsx', str(uuid4())).status_code == 422
    assert client.get(RUNS, headers=owner).json()['total'] == 1

    result = upload(client, owner, corrected, second_id)
    assert result.status_code == 201, result.text
    second = result.json()
    assert (second['summary']['inserted'],second['summary']['duplicate'],second['summary']['invalid']) == (1,2,0)
    assert [row['status'] for row in second['rows']] == ['duplicate','duplicate','inserted']
    final = report(client,owner)
    assert (final['summary']['order_count'],final['summary']['sold_units'],final['summary']['goods_total']) == (1,3,32_000)
    latest = client.get(RUNS, headers=owner,params={'limit':1}).json()
    assert latest['total'] == 2 and latest['items'][0]['id'] == second_id and 'rows' not in latest['items'][0]
    assert client.get(RUNS + '/' + first_id, headers=owner).json() == first
    assert client.get(RUNS + '/' + second_id, headers=owner).json() == second
    account = ROOT + '/external-sku-review/demo/' + '/'.join(SMARTSTORE)
    items = client.get(account + '/items', headers=owner).json()['items']
    assert [(item['order_id'],item['item_key']) for item in items] == [(ORDER,ITEM),(ORDER,invalid_item)]


def test_only_named_owner_can_upload_and_reporting_failure_rolls_back(import_session):
    client, db, owner = import_session
    raw = xlsx(SMARTSTORE_COLUMNS, smart())
    store = AdminAccountStore(db)
    store.create(AccountInput(username='staff', name='합성 담당', role='support', password=TEMP))
    temporary = login(client,'staff',TEMP).json()['token']
    staff = auth(change(client,temporary).json()['token'])
    for credentials,expected in (({},401),(staff,403)):
        assert client.get(RUNS,headers=credentials).status_code == expected
        assert upload(client,credentials,raw,str(uuid4())).status_code == expected
        assert preview(client,credentials,raw).status_code == expected
        assert client.get(RUNS + '/formats',headers=credentials).status_code == expected
        assert client.get(RUNS + '/sample',headers=credentials,params={'channel':'smartstore'}).status_code == expected
    assert upload(client,owner,xlsx(SMARTSTORE_COLUMNS),str(uuid4())).status_code == 201
    catalog = CatalogStore(db.with_name('catalog.sqlite3'))
    with catalog.transaction() as db_connection:
        db_connection.execute('''CREATE TRIGGER reject_qa_report BEFORE INSERT ON demo_order_import_runs
            BEGIN SELECT RAISE(ABORT, 'synthetic report failure'); END''')
    assert upload(client,owner,raw,str(uuid4())).status_code == 503
    assert report(client,owner)['summary']['goods_total'] == 0
    assert client.get(RUNS,headers=owner).json()['total'] == 1


def test_preview_does_not_write_and_requires_review_of_changed_results(import_session):
    client, db, owner = import_session
    new_item = '0001234567890102'
    original = xlsx(SMARTSTORE_COLUMNS, smart(), smart(), smart(item=new_item, units=1, goods='10,00'))
    corrected = xlsx(SMARTSTORE_COLUMNS, smart(), smart(), smart(item=new_item, units=1, goods='12,000'))
    baseline = report(client, owner)
    catalog_bytes = db.with_name('catalog.sqlite3').read_bytes()
    first = preview(client, owner, original)
    assert first.status_code == 200, first.text
    estimate = first.json()
    assert [row['status'] for row in estimate['rows']] == ['inserted','duplicate','invalid']
    assert estimate['rows'][-1] == {'row':4, 'status':'invalid', 'reason':'invalid_amount'}
    assert preview(client, owner, original).json() == estimate
    assert preview(client, owner, b'bad xlsx').status_code == 422
    assert db.with_name('catalog.sqlite3').read_bytes() == catalog_bytes
    assert report(client, owner) == baseline and client.get(RUNS, headers=owner).json()['total'] == 0

    stale = preview(client, owner, corrected).json()
    stored = upload(client, owner, original, str(uuid4()), preview_token=estimate['preview_token'])
    assert stored.status_code == 201 and stored.json()['rows'] == estimate['rows']
    current = report(client, owner)
    assert current['summary']['goods_total'] == 20_000
    corrected_preview = preview(client, owner, corrected).json()
    assert [row['status'] for row in corrected_preview['rows']] == ['duplicate','duplicate','inserted']
    assert report(client, owner) == current
    assert client.get(RUNS, headers=owner).json()['total'] == 1

    retry = str(uuid4())
    invalid = upload(client, owner, corrected, retry, preview_token=stale['preview_token'])
    assert invalid.status_code == 409 and invalid.json()['detail'] == 'import_preview_changed'
    incompatible_file = upload(client, owner, original, retry, preview_token=corrected_preview['preview_token'])
    assert incompatible_file.status_code == 409
    assert report(client, owner) == current and client.get(RUNS, headers=owner).json()['total'] == 1
    confirmation = upload(client, owner, corrected, retry, preview_token=corrected_preview['preview_token'])
    assert confirmation.status_code == 201 and confirmation.json()['rows'] == corrected_preview['rows']
    assert upload(client, owner, corrected, retry, preview_token=corrected_preview['preview_token']).json() == confirmation.json()
    assert report(client, owner)['summary']['goods_total'] == 32_000
