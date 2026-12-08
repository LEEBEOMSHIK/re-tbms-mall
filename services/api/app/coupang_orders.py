"""Scope-limited smoke check for the official read-only Coupang ordersheets API."""

import argparse
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
import hmac
import json
import os
from pathlib import Path
import re
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

from dotenv import dotenv_values

from .config import SERVICE_DIR


HOST = 'https://api-gateway.coupang.com'
KOREA_TIME = timezone(timedelta(hours=9))
STATUSES = ('ACCEPT', 'INSTRUCT', 'FINAL_DELIVERY')
ENV_NAMES = ('COUPANG_VENDOR_ID', 'COUPANG_ACCESS_KEY', 'COUPANG_SECRET_KEY')
MAX_RESPONSE_BYTES = 8 * 1024 * 1024


class ReadCheckError(ValueError):
    pass


def load_credentials(env_file: Path | None = None) -> tuple[str, str, str]:
    path = env_file if env_file is not None else SERVICE_DIR / '.env'
    values = dotenv_values(path, encoding='utf-8-sig', interpolate=False)
    vendor, access, secret = (os.environ.get(name, values.get(name) or '').strip() for name in ENV_NAMES)
    return vendor, access, secret


def check_credentials(credentials):
    missing = [name for name, value in zip(ENV_NAMES, credentials) if not value]
    if missing:
        raise ReadCheckError(f'쿠팡 설정 누락 항목 {", ".join(missing)}. services/api/.env에서 입력해 주세요.')
    vendor, access, _ = credentials
    if not re.fullmatch(r'[A-Za-z0-9]{2,40}', vendor):
        raise ReadCheckError('쿠팡 업체코드 형식을 확인해 주세요.')
    if not access.isascii() or not access.isprintable() or ' ' in access or ',' in access:
        raise ReadCheckError('쿠팡 액세스 키 형식을 확인해 주세요.')


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def make_request(credentials, start, end, status, timestamp, next_token=None, page_size=10):
    check_credentials(credentials)
    vendor, access, secret = credentials
    if status not in STATUSES or not 0 <= (end - start).days < 31 or not 1 <= page_size <= 50:
        raise ReadCheckError('조회 기간·상태·페이지 크기를 확인해 주세요.')

    path = f'/v2/providers/openapi/apis/api/v5/vendors/{vendor}/ordersheets'
    params = {'createdAtFrom': f'{start.isoformat()}+09:00', 'createdAtTo': f'{end.isoformat()}+09:00',
              'maxPerPage': page_size, 'status': status}
    if next_token:
        params['nextToken'] = next_token
    query = urlencode(params, safe=':')
    signed_date = timestamp.astimezone(timezone.utc).strftime('%y%m%dT%H%M%SZ')
    message = f'{signed_date}GET{path}{query}'
    signature = hmac.digest(secret.encode('utf-8'), message.encode('utf-8'), 'sha256').hex()
    authorization = f'CEA algorithm=HmacSHA256, access-key={access}, signed-date={signed_date}, signature={signature}'
    return Request(f'{HOST}{path}?{query}', method='GET', headers={
        'Authorization': authorization, 'X-Requested-By': vendor, 'Accept': 'application/json',
    })


def fetch_json(request):
    try:
        with build_opener(NoRedirect()).open(request, timeout=15) as response:
            raw = response.read(MAX_RESPONSE_BYTES + 1)
    except HTTPError as error:
        error.close()
        raise ReadCheckError(f'쿠팡 API가 HTTP {error.code}으로 응답했습니다.') from None
    except (URLError, TimeoutError, OSError, ValueError):
        raise ReadCheckError('쿠팡 API에 연결하지 못했습니다.') from None
    if len(raw) > MAX_RESPONSE_BYTES:
        raise ReadCheckError('응답 크기가 검증 범위를 초과했습니다.')
    try:
        return json.loads(raw)
    except (ValueError, UnicodeError):
        raise ReadCheckError('쿠팡 응답을 JSON으로 읽을 수 없습니다.') from None


def numeric_id(value):
    if type(value) is int and value > 0:
        return str(value)
    if isinstance(value, str) and re.fullmatch(r'[0-9]{1,30}', value) and value.strip('0'):
        return value
    raise ValueError


@dataclass(frozen=True)
class OrderItem:
    order_id: str
    shipment_id: str
    sequence: str
    product_id: str
    option_id: str
    quantity: int
    order_price: int
    ordered_at: datetime
    status: str

    @property
    def key(self):
        return self.order_id, self.shipment_id, self.sequence


def select_item(sheet, item, status):
    if sheet['status'] != status:
        raise ValueError
    sequence = item['sequenceNo']
    ordered_at = datetime.fromisoformat(sheet['orderedAt'])
    quantity, price = item['shippingCount'], item['orderPrice']
    if (not isinstance(sequence, str) or not re.fullmatch(r'[0-9]{3}', sequence) or sequence == '000'
            or ordered_at.utcoffset() is None or type(quantity) is not int or quantity < 1
            or price['currencyCode'] != 'KRW' or type(price['nanos']) is not int or price['nanos'] != 0
            or type(price['units']) is not int or price['units'] < 0):
        raise ValueError
    return OrderItem(numeric_id(sheet['orderId']), numeric_id(sheet['shipmentBoxId']), sequence,
                     numeric_id(item['sellerProductId']), numeric_id(item['vendorItemId']),
                     quantity, price['units'], ordered_at, status)


def summarize(orders, credentials, start, end, status, max_pages=2, clock=None):
    clock = clock or (lambda: datetime.now(timezone.utc))
    seen_tokens, duplicates, invalid = set(), 0, 0
    items, conflicts = {}, set()
    token = None
    for page in range(1, max_pages + 1):
        payload = orders(make_request(credentials, start, end, status, clock(), token))
        if not isinstance(payload, dict) or payload.get('code') != 200 or not isinstance(payload.get('data'), list):
            raise ReadCheckError('성공한 발주서 목록 응답을 받지 못했습니다.')
        for sheet in payload['data']:
            if not isinstance(sheet, dict) or not isinstance(sheet.get('orderItems'), list) or not sheet['orderItems']:
                invalid += 1
                continue
            for raw_item in sheet['orderItems']:
                try:
                    item = select_item(sheet, raw_item, status)
                except (TypeError, ValueError, KeyError):
                    invalid += 1
                    continue
                if item.key not in items:
                    items[item.key] = item
                elif items[item.key] == item:
                    duplicates += 1
                else:
                    conflicts.add(item.key)
        token = payload.get('nextToken')
        if token is None or token == '':
            break
        if not isinstance(token, str) or token in seen_tokens:
            raise ReadCheckError('다음 페이지 토큰이 유효하지 않습니다.')
        seen_tokens.add(token)

    eligible = [item for key, item in items.items() if key not in conflicts]
    return {'pages': page, 'orders': len({item.order_id for item in eligible}), 'items': len(eligible),
            'duplicates': duplicates, 'invalid': invalid, 'conflicts': len(conflicts), 'has_more': bool(token)}


def main(argv=None, *, env_file=None):
    parser = argparse.ArgumentParser(description='쿠팡 공식 주문 API 읽기 검증')
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument('--live', action='store_true', help='실제 판매처 주문을 읽기 전용으로 조회')
    action.add_argument('--check-only', action='store_true', help='외부 호출 없이 로컬 설정을 확인')
    parser.add_argument('--from', dest='start', type=date.fromisoformat)
    parser.add_argument('--to', dest='end', type=date.fromisoformat)
    parser.add_argument('--status', choices=STATUSES, default='ACCEPT')
    args = parser.parse_args(argv)
    if (args.start is None) != (args.end is None):
        parser.error('날짜를 지정하려면 --from과 --to를 함께 입력해 주세요.')
    try:
        credentials = load_credentials(env_file)
        check_credentials(credentials)
    except (OSError, UnicodeError):
        parser.exit(2, '쿠팡 로컬 설정 파일을 읽을 수 없습니다. API를 호출하지 않았습니다.\n')
    except ReadCheckError as error:
        parser.exit(2, f'{error} API를 호출하지 않았습니다.\n')
    if args.check_only:
        print('쿠팡 로컬 설정 확인 완료. API를 호출하지 않았습니다.')
        return 0

    end = args.end or datetime.now(KOREA_TIME).date()
    start = args.start or end - timedelta(days=6)
    try:
        result = summarize(fetch_json, credentials, start, end, args.status)
    except ReadCheckError as error:
        parser.exit(1, f'{error}\n')
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
