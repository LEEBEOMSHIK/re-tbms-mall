from datetime import datetime, timedelta, timezone
import json
from urllib.parse import parse_qs, urlsplit

import pytest

from app.demo_order_import import DemoOrderImportBatch, import_demo_orders
from app.demo_order_sources import import_demo_xlsx
from app.external_order_import import ExternalOrderStore
from app.inventory import CatalogStore
from app.smartstore_orders import ApiFailure, Credentials, ReadCheckError, SmartstoreClient, main
from test_demo_order_sources import SMARTSTORE_COLUMNS, smart, xlsx


START = datetime(2026, 12, 2, tzinfo=timezone(timedelta(hours=9)))
END = START + timedelta(days=1)
CHANGE_TIME = START + timedelta(hours=1)
ORDER = '000100'
ITEM = '000200'
CHANNEL = '101'
ACCOUNT = 'qa-seller'
CREDENTIALS = Credentials('qa-client', '$2b$04$abcdefghijklmnopqrstuu', ACCOUNT, CHANNEL)


def change(item_id=ITEM, at=CHANGE_TIME, status='PAYED', **fields):
    return {'productOrderId': item_id, 'orderId': ORDER, 'lastChangedDate': at.isoformat(),
            'productOrderStatus': status, **fields}


def detail(item_id=ITEM, **fields):
    return {'order': {'orderId': ORDER, 'orderDate': START.isoformat(), 'ordererName': 'SYNTHETIC-PRIVATE'},
            'productOrder': {'productOrderId': item_id, 'merchantChannelId': CHANNEL,
                             'productOrderStatus': 'PAYED', 'productId': '00101', 'optionManageCode': '0007',
                             'initialQuantity': 2, 'initialPaymentAmount': 20_000,
                             'shippingAddress': {'name': 'SYNTHETIC-PRIVATE'}, **fields}}


def page(*changes, more=None):
    data = {'count': len(changes), 'lastChangeStatuses': list(changes)}
    if more is not None:
        data['more'] = more
    return {'data': data}


class Transport:
    def __init__(self, *responses):
        self.responses = iter(responses)
        self.calls = []
        self.tokens = 0

    def __call__(self, request):
        path = urlsplit(request.full_url).path
        self.calls.append(request)
        if path.endswith('/oauth2/token'):
            self.tokens += 1
            return {'access_token': f'mock-token-{self.tokens}', 'expires_in': 10_800, 'token_type': 'Bearer'}
        if path.endswith('/seller/account'):
            return {'accountUid': ACCOUNT, 'accountId': 'SYNTHETIC-PRIVATE'}
        if path.endswith('/seller/channels'):
            return [{'channelNo': int(CHANNEL), 'channelType': 'STOREFARM'}]
        result = next(self.responses)
        if isinstance(result, Exception):
            raise result
        return result


def client(transport):
    return SmartstoreClient(CREDENTIALS, transport=transport, clock=lambda: START.timestamp())


def test_read_follows_same_second_cursor_and_renews_only_expired_token():
    next_item = '000201'
    transport = Transport(
        page(change(), more={'moreFrom': CHANGE_TIME.isoformat(), 'moreSequence': next_item}),
        ApiFailure(401, refreshable=True), page(change(next_item)),
        {'data': [detail(next_item), detail()]},
    )
    result = client(transport).read_orders(START, END)
    assert (result.pages, result.changed, result.review, result.other_channels) == (2, 2, 0, 0)
    assert [item.line.item_key for item in result.items] == [ITEM, next_item]
    assert result.items[0].line.source_updated_at == CHANGE_TIME
    assert result.items[0].external_option_id == '0007'
    assert 'SYNTHETIC-PRIVATE' not in repr(result)
    requests = transport.calls
    token_body = parse_qs(requests[0].data.decode())
    assert token_body['type'] == ['SELF'] and token_body['grant_type'] == ['client_credentials']
    assert token_body['timestamp'] == [str(int(START.timestamp()*1000))]
    assert token_body['client_secret_sign'][0].startswith('JDJiJDA0')
    assert 'client_secret' not in token_body and CREDENTIALS.client_secret not in repr(CREDENTIALS)
    assert all(urlsplit(request.full_url).hostname == 'api.commerce.naver.com' for request in requests)
    queries = [request for request in requests if request.full_url.split('?')[0].endswith('/last-changed-statuses')]
    assert parse_qs(urlsplit(queries[-1].full_url).query) == {
        'lastChangedFrom': [CHANGE_TIME.isoformat(timespec='milliseconds')],
        'lastChangedTo': [END.isoformat(timespec='milliseconds')], 'limitCount': ['300'], 'moreSequence': [next_item],
    }
    assert queries[-1].get_header('Authorization') == 'Bearer mock-token-2'
    assert json.loads(requests[-1].data) == {'productOrderIds': [ITEM, next_item], 'quantityClaimCompatibility': True}


@pytest.mark.parametrize('response,error', [
    (page(change(), more={'moreFrom': CHANGE_TIME.isoformat(), 'moreSequence': ITEM}), 'cursor'),
    (page(change('000299'), more={'moreFrom': CHANGE_TIME.isoformat(), 'moreSequence': '000201'}), 'cursor'),
    (page(change('000299'), change('000201')), 'change_response'),
    ({'data': {'count': 5, 'lastChangeStatuses': []}}, 'change_response'),
    (ApiFailure(403), 'http_error'),
])
def test_invalid_or_denied_change_response_stops_before_detail(response, error):
    transport = Transport(response)
    with pytest.raises(ReadCheckError) as raised:
        client(transport).read_orders(START, END)
    assert raised.value.code == error
    assert transport.tokens == 1
    assert not any(request.full_url.endswith('/query') for request in transport.calls)


def test_wrong_account_is_rejected_without_reading_orders():
    class WrongAccount(Transport):
        def __call__(self, request):
            result = super().__call__(request)
            return {'accountUid': 'wrong-account'} if request.full_url.endswith('/seller/account') else result

    transport = WrongAccount()
    with pytest.raises(ReadCheckError) as raised:
        client(transport).read_orders(START, END)
    assert raised.value.code == 'seller_scope'
    assert len(transport.calls) == 2


def test_missing_detail_is_not_an_empty_success_and_other_channel_not_included():
    with pytest.raises(ReadCheckError, match='detail_response'):
        client(Transport(page(change()), {'data': []})).read_orders(START, END)
    fresh = client(Transport(page(change()), {'data': [detail(merchantChannelId='102')]})).read_orders(START, END)
    assert (fresh.items, fresh.other_channels, fresh.review) == ((), 1, 0)


def test_read_batches_at_the_provider_limit_and_rejects_incomplete_window():
    ids = [f'{index:06}' for index in range(1, 302)]
    first = page(*(change(item) for item in ids[:300]),
                 more={'moreFrom': CHANGE_TIME.isoformat(), 'moreSequence': ids[300]})
    transport = Transport(first, page(change(ids[300])),
                          {'data': [detail(item) for item in ids[:300]]}, {'data': [detail(ids[300])]})
    result = client(transport).read_orders(START, END)
    assert (result.pages, result.changed, len(result.items)) == (2, 301, 301)
    batch_sizes = [len(json.loads(request.data)['productOrderIds'])
                   for request in transport.calls if request.full_url.endswith('/query')]
    assert batch_sizes == [300, 1]
    with pytest.raises(ReadCheckError, match='page_limit'):
        client(Transport(first)).read_orders(START, END, max_pages=1)


def test_pending_or_unproven_cancellation_is_never_applied_as_confirmed():
    for fields in (
        {'claimType': 'CANCEL', 'claimStatus': 'CANCEL_DONE'},
        {'claimType': 'CANCEL', 'claimStatus': 'CANCEL_REQUEST', 'remainQuantity': 1, 'remainPaymentAmount': 9_000},
        {'productOrderStatus': 'RETURNED'},
        {'initialPaymentAmount': 1, 'totalPaymentAmount': 2},
    ):
        result = client(Transport(page(change()), {'data': [detail(**fields)]})).read_orders(START, END)
        assert (result.items, result.review) == ((), 1)


def test_cancel_detail_cannot_advance_beyond_the_change_snapshot():
    claim = {'claimType': 'CANCEL', 'claimStatus': 'CANCEL_DONE'}
    changed = page(change(**claim))
    item = detail(remainQuantity=1, remainPaymentAmount=9_000, **claim)
    item['currentClaim'] = {'cancel': {'cancelCompletedDate': (CHANGE_TIME+timedelta(seconds=1)).isoformat()}}
    result = client(Transport(changed, {'data': [item]})).read_orders(START, END)
    assert (result.items, result.review) == ((), 1)
    item['currentClaim']['cancel']['cancelCompletedDate'] = CHANGE_TIME.isoformat()
    result = client(Transport(changed, {'data': [item]})).read_orders(START, END)
    assert result.items[0].line.amount_after_cancellation == 9_000


def test_api_and_xlsx_share_order_keys_and_conservative_cancellation(tmp_path):
    catalog = CatalogStore(tmp_path/'synthetic.sqlite3')
    seller = ('smartstore', ACCOUNT)
    spreadsheet = xlsx(SMARTSTORE_COLUMNS, smart(order=ORDER, item=ITEM, at=START.isoformat()))

    def collect(at, **fields):
        claim = {key: fields[key] for key in ('claimType', 'claimStatus') if key in fields}
        return client(Transport(page(change(at=at, **claim)), {'data': [detail(**fields)]})).read_orders(START, END)

    def save(result):
        batch = DemoOrderImportBatch(channel='smartstore', seller_account_id=ACCOUNT, source='synthetic_api',
                                     source_ref='qa-smartstore-api', items=result.items)
        return import_demo_orders(catalog, batch, {})

    assert [row.status for row in import_demo_xlsx(catalog, seller, 'qa-xlsx', spreadsheet, {})] == ['inserted']
    old = collect(CHANGE_TIME)
    assert save(old) == ('updated',)
    assert save(old) == ('duplicate',)
    assert [row.status for row in import_demo_xlsx(catalog, seller, 'qa-xlsx-again', spreadsheet, {})] == ['duplicate']
    later = CHANGE_TIME + timedelta(minutes=1)
    partial = collect(later, remainQuantity=1, remainPaymentAmount=9000, claimType='CANCEL', claimStatus='CANCEL_DONE')
    assert save(partial) == ('updated',)
    assert save(old) == ('stale',)
    conflicting = collect(later+timedelta(minutes=1), initialPaymentAmount=23_000, remainQuantity=1,
                          remainPaymentAmount=9000, claimType='CANCEL', claimStatus='CANCEL_DONE')
    assert save(conflicting) == ('conflict',)
    store = ExternalOrderStore(catalog, demo=True)
    order = store.get(*seller, ORDER, ITEM)
    assert (order.quantity, order.goods_amount, order.remaining_quantity, order.amount_after_cancellation) == (2, 20_000, 1, 9000)
    unknown = collect(later, remainQuantity=1, claimType='CANCEL', claimStatus='CANCEL_DONE')
    assert unknown.items[0].line.amount_after_cancellation is None
    inconsistent = collect(later, remainPaymentAmount=9000)
    assert (inconsistent.items, inconsistent.review) == ((), 1)
    assert store.get('smartstore', 'other-account', ORDER, ITEM) is None


def test_check_only_uses_env_names_without_sending_a_request(tmp_path, monkeypatch, capsys):
    import app.smartstore_orders as orders

    env = tmp_path/'synthetic.env'
    for key in orders.ENV_NAMES:
        monkeypatch.delenv(key, raising=False)
    env.write_text('\n'.join(f'{key}={value}' for key, value in zip(orders.ENV_NAMES,
                   (CREDENTIALS.client_id, CREDENTIALS.client_secret, ACCOUNT, CHANNEL), strict=True)))
    monkeypatch.setattr(orders, 'fetch_json', lambda request: pytest.fail('Unexpected provider call'))
    assert main(['--check-only'], env_file=env) == 0
    assert CREDENTIALS.client_secret not in capsys.readouterr().out

    transport = Transport(page(change()), {'data': [detail()]})
    monkeypatch.setattr(orders, 'fetch_json', transport)
    assert main(['--live', '--from', START.isoformat(), '--to', END.isoformat()], env_file=env) == 0
    summary = capsys.readouterr().out
    assert json.loads(summary) == {'pages': 1, 'changed_items': 1, 'other_channel_items': 0,
                                  'orders': 1, 'candidate_items': 1, 'review_items': 0,
                                  'unknown_cancellation_amounts': 0}
    assert all(value not in summary for value in (ORDER, ITEM, ACCOUNT, 'SYNTHETIC-PRIVATE'))
