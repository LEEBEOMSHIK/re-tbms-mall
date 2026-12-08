import copy
from datetime import date, datetime, timedelta, timezone
import io
import json
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

import pytest

from app.coupang_orders import (
    ENV_NAMES, NoRedirect, ReadCheckError, fetch_json, load_credentials, main, make_request, select_item, summarize,
)


CREDS = ('AQA00001', 'fixture-access', 'fixture-secret')
START, END = date(2026, 11, 25), date(2026, 11, 26)
TIME = datetime(2026, 11, 26, 1, 2, 3, tzinfo=timezone.utc)
STATUS = 'ACCEPT'


def sheet(shipment=642538971006401429):
    return {'orderId': 22000009546234, 'shipmentBoxId': shipment, 'status': STATUS,
            'orderedAt': '2026-11-25T14:17:13.973885-08:00', 'orderer': {'name': 'SYNTHETIC_PII'},
            'receiver': {'addr1': 'SYNTHETIC_ADDRESS'}, 'orderItems': [
                {'sequenceNo': '001', 'sellerProductId': 80240831, 'vendorItemId': 3242596358,
                 'shippingCount': 2, 'orderPrice': {'currencyCode': 'KRW', 'units': 39800, 'nanos': 0}},
            ]}


class ReadCheck(unittest.TestCase):
    def run_pages(self, *payloads, max_pages=2):
        requests = []
        pages = iter(payloads)

        def transport(request):
            requests.append(request)
            return json.loads(json.dumps(next(pages)))

        result = summarize(transport, CREDS, START, END, STATUS, max_pages=max_pages, clock=lambda: TIME)
        return result, requests

    def test_get_and_official_signing_contract(self):
        request = make_request(CREDS, START, END, STATUS, TIME)
        self.assertEqual(request.get_method(), 'GET')
        self.assertIsNone(request.data)
        self.assertEqual(request.get_header('X-requested-by'), CREDS[0])
        self.assertEqual(request.get_header('Authorization'),
                         'CEA algorithm=HmacSHA256, access-key=fixture-access, signed-date=261126T010203Z, '
                         'signature=0496a96b2f5c4b777e10cc1aa3f59b226b92785e1583e6931d04b8b97557769e')
        self.assertIn('createdAtFrom=2026-11-25%2B09:00', request.full_url)

    def test_paging_exact_ids_duplicate_and_split(self):
        first = sheet()
        second = sheet('642538971006401430')
        part = select_item(first, first['orderItems'][0], STATUS)
        self.assertEqual(part.key, ('22000009546234', '642538971006401429', '001'))
        self.assertEqual((part.quantity, part.order_price), (2, 39800))
        token = 'tok+en/=='
        result, requests = self.run_pages({'code': 200, 'data': [first], 'nextToken': token},
                                          {'code': 200, 'data': [copy.deepcopy(first), second], 'nextToken': ''})
        self.assertEqual(result, {'pages': 2, 'orders': 1, 'items': 2, 'duplicates': 1,
                                  'invalid': 0, 'conflicts': 0, 'has_more': False})
        self.assertEqual(parse_qs(urlsplit(requests[1].full_url).query)['nextToken'], [token])
        self.assertNotEqual(requests[0].get_header('Authorization'), requests[1].get_header('Authorization'))
        self.assertNotIn('SYNTHETIC_', repr(result) + repr(part))

    def test_schema_errors_and_same_key_with_changed_quantity(self):
        first = sheet()
        conflict = copy.deepcopy(first)
        conflict['orderItems'][0]['shippingCount'] = 3
        invalid = sheet('642538971006401430')
        invalid['orderItems'][0]['orderPrice']['currencyCode'] = 'USD'
        result, _ = self.run_pages({'code': 200, 'data': [first, conflict, invalid]})
        self.assertEqual((result['items'], result['invalid'], result['conflicts']), (0, 1, 1))

    def test_empty_and_paging_budget(self):
        empty, _ = self.run_pages({'code': 200, 'data': []})
        self.assertEqual((empty['orders'], empty['items'], empty['has_more']), (0, 0, False))
        result, _ = self.run_pages({'code': 200, 'data': [sheet()], 'nextToken': 'later'}, max_pages=1)
        self.assertTrue(result['has_more'])

    def test_repeated_token_and_failed_api_status(self):
        with self.assertRaisesRegex(ReadCheckError, '토큰'):
            self.run_pages(*[{'code': 200, 'data': [], 'nextToken': 'same'}] * 2)
        with self.assertRaisesRegex(ReadCheckError, '토큰'):
            self.run_pages({'code': 200, 'data': [], 'nextToken': 123})
        with self.assertRaisesRegex(ReadCheckError, '목록 응답') as error:
            self.run_pages({'code': 401, 'message': 'SYNTHETIC_PII'})
        self.assertNotIn('SYNTHETIC_PII', str(error.exception))

    def test_invalid_dates_and_http_body_is_not_shown(self):
        with self.assertRaisesRegex(ReadCheckError, '기간'):
            make_request(CREDS, END, START, STATUS, TIME)
        request = make_request(CREDS, START, END, STATUS, TIME)
        error_response = HTTPError(request.full_url, 403, 'Forbidden', None, io.BytesIO(b'SYNTHETIC_PII'))
        with patch('app.coupang_orders.build_opener') as opener:
            opener.return_value.open.side_effect = error_response
            with self.assertRaisesRegex(ReadCheckError, 'HTTP 403') as error:
                fetch_json(request)
            self.assertNotIn('SYNTHETIC_PII', str(error.exception))
            self.assertIsInstance(opener.call_args.args[0], NoRedirect)


@pytest.fixture
def credentials_file(tmp_path, monkeypatch):
    for field in ENV_NAMES:
        monkeypatch.delenv(field, raising=False)
    path = tmp_path / '.env'
    path.write_text('\n'.join(f'{field}={value}' for field, value in zip(ENV_NAMES, CREDS)), encoding='utf-8-sig')
    return path


def test_settings_use_api_env_and_process_override(credentials_file, monkeypatch):
    assert load_credentials(credentials_file) == CREDS
    monkeypatch.setenv('COUPANG_ACCESS_KEY', 'process-access')
    assert load_credentials(credentials_file) == (CREDS[0], 'process-access', CREDS[2])


def test_check_only_validates_settings_without_connection(credentials_file, capsys):
    with patch('app.coupang_orders.fetch_json') as transport:
        assert main(['--check-only'], env_file=credentials_file) == 0
        transport.assert_not_called()
    output = capsys.readouterr().out
    assert '설정 확인' in output
    assert all(value not in output for value in CREDS)


def test_missing_setting_exits_before_request(credentials_file, capsys):
    credentials_file.write_text('COUPANG_VENDOR_ID=AQA00001\nCOUPANG_ACCESS_KEY=fixture-access\n', encoding='utf-8')
    with patch('app.coupang_orders.fetch_json') as transport, pytest.raises(SystemExit) as error:
        main(['--live'], env_file=credentials_file)
    assert error.value.code == 2
    transport.assert_not_called()
    assert 'COUPANG_SECRET_KEY' in capsys.readouterr().err


def test_live_uses_config_and_default_korean_window(credentials_file, capsys):
    with (patch('app.coupang_orders.fetch_json', return_value={'code': 200, 'data': [sheet()]}) as transport,
          patch('app.coupang_orders.datetime', wraps=datetime) as time):
        time.now.side_effect = lambda tz: datetime(2026, 11, 25, 16, tzinfo=timezone.utc).astimezone(tz)
        assert main(['--live'], env_file=credentials_file) == 0
    request = transport.call_args.args[0]
    params = parse_qs(urlsplit(request.full_url).query)
    end = date(2026, 11, 26)
    assert params['createdAtTo'] == [f'{end}+09:00']
    assert params['createdAtFrom'] == [f'{end - timedelta(days=6)}+09:00']
    assert request.get_header('X-requested-by') == CREDS[0]
    output = capsys.readouterr().out
    assert json.loads(output)['items'] == 1
    assert all(value not in output for value in (*CREDS, 'SYNTHETIC_PII', '22000009546234'))
