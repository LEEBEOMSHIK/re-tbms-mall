"""Read-only Smartstore order verification and normalization."""

import argparse
from base64 import standard_b64encode
from dataclasses import dataclass, field
from datetime import datetime, timedelta
import json
import os
from pathlib import Path
import re
from time import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, build_opener

import bcrypt
from dotenv import dotenv_values

from .config import SERVICE_DIR
from .coupang_orders import KOREA_TIME, MAX_RESPONSE_BYTES, NoRedirect, numeric_id
from .demo_order_import import DemoOrderImportItem
from .external_order_import import DemoExternalOrderLine


BASE = 'https://api.commerce.naver.com/external/v1'
ORDER_PATH = '/pay-order/seller/product-orders'
PAGE_SIZE = 300
ENV_NAMES = ('SMARTSTORE_CLIENT_ID', 'SMARTSTORE_CLIENT_SECRET', 'SMARTSTORE_ACCOUNT_UID', 'SMARTSTORE_CHANNEL_NO')
PAID_STATUSES = ('PAYED', 'DELIVERING', 'DELIVERED', 'PURCHASE_DECIDED')
CONFIRMED_CANCELLATIONS = (('CANCEL', 'CANCEL_DONE'), ('ADMIN_CANCEL', 'ADMIN_CANCEL_DONE'))
SCOPE_IDENTIFIER = re.compile(r'[A-Za-z0-9_-]{1,120}')
STATUS_CODE = re.compile(r'[A-Z_]{1,60}')


class ReadCheckError(ValueError):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


class ApiFailure(ReadCheckError):
    def __init__(self, status, *, refreshable=False):
        super().__init__('http_error')
        self.status = status
        self.refreshable = refreshable


@dataclass(frozen=True)
class Credentials:
    client_id: str = field(repr=False)
    client_secret: str = field(repr=False)
    account_uid: str = field(repr=False)
    channel_no: str = field(repr=False)

    def validate(self):
        if not (re.fullmatch(r'[A-Za-z0-9_-]{1,58}', self.client_id)
                and re.fullmatch(r'\$2[aby]\$(?:0[4-9]|[12][0-9]|3[01])\$[./A-Za-z0-9]{22}', self.client_secret)
                and SCOPE_IDENTIFIER.fullmatch(self.account_uid)
                and re.fullmatch(r'[0-9]{1,19}', self.channel_no) and int(self.channel_no) > 0):
            raise ReadCheckError('invalid_credentials')


def load_credentials(env_file=None):
    path = env_file if env_file is not None else SERVICE_DIR / '.env'
    values = dotenv_values(path, encoding='utf-8-sig', interpolate=False)
    missing = [name for name in ENV_NAMES if not os.environ.get(name, values.get(name) or '').strip()]
    if missing:
        raise ReadCheckError('missing_settings: '+', '.join(missing))
    return Credentials(*(os.environ.get(name, values.get(name) or '').strip() for name in ENV_NAMES))


def fetch_json(request):
    try:
        with build_opener(NoRedirect()).open(request, timeout=15) as response:
            body = response.read(MAX_RESPONSE_BYTES + 1)
    except HTTPError as error:
        with error:
            refreshable = False
            if error.code == 401:
                try:
                    body = json.loads(error.read(4096))
                    refreshable = isinstance(body, dict) and body.get('code') == 'GW.AUTHN'
                except (ValueError, OSError):
                    pass
            raise ApiFailure(error.code, refreshable=refreshable) from None
    except (URLError, OSError, ValueError):
        raise ReadCheckError('connection') from None
    if len(body) > MAX_RESPONSE_BYTES:
        raise ReadCheckError('response_size')
    try:
        return json.loads(body)
    except ValueError:
        raise ReadCheckError('invalid_json') from None


def date_time(value):
    parsed = datetime.fromisoformat(value) if isinstance(value, str) else value
    if not isinstance(parsed, datetime) or parsed.utcoffset() is None:
        raise ValueError
    return parsed


def integer(value, minimum=0):
    if type(value) is not int or not minimum <= value <= 2**63 - 1:
        raise ValueError
    return value


@dataclass(frozen=True)
class OrderChange:
    order_id: str
    item_id: str
    changed_at: datetime
    status: str
    claim_type: str | None
    claim_status: str | None

    @property
    def position(self):
        return self.changed_at, int(self.item_id), self.item_id

    @classmethod
    def parse(cls, row):
        status, claim_type, claim_status = row['productOrderStatus'], row.get('claimType'), row.get('claimStatus')
        if not isinstance(status, str) or not STATUS_CODE.fullmatch(status):
            raise ValueError
        if any(value is not None and (not isinstance(value, str) or not STATUS_CODE.fullmatch(value))
               for value in (claim_type, claim_status)):
            raise ValueError
        return cls(numeric_id(row['orderId']), numeric_id(row['productOrderId']), date_time(row['lastChangedDate']),
                   status, claim_type, claim_status)


@dataclass(frozen=True)
class ReadResult:
    pages: int
    changed: int
    other_channels: int
    review: int
    items: tuple[DemoOrderImportItem, ...]

    def summary(self):
        return {'pages': self.pages, 'changed_items': self.changed, 'other_channel_items': self.other_channels,
                'orders': len({item.line.order_id for item in self.items}), 'candidate_items': len(self.items),
                'review_items': self.review,
                'unknown_cancellation_amounts': sum(item.line.amount_after_cancellation is None for item in self.items)}


def original_integer(record, current_key, legacy_key, minimum=0):
    current, legacy = record.get(current_key), record.get(legacy_key)
    if current is not None and legacy is not None and integer(legacy, minimum) != current:
        raise ValueError
    return integer(legacy if current is None else current, minimum)


def cancellation_at(detail, change):
    current = detail.get('currentClaim') or {}
    if not isinstance(current, dict):
        raise ValueError
    dates = []
    for cancel in (current.get('cancel'), detail.get('cancel')):
        if cancel is None:
            continue
        if not isinstance(cancel, dict):
            raise ValueError
        for key in ('claimRequestDate', 'cancelApprovalDate', 'cancelCompletedDate'):
            if cancel.get(key) is not None and date_time(cancel[key]) > change.changed_at:
                raise ValueError
        if cancel.get('cancelCompletedDate') is not None:
            dates.append(date_time(cancel['cancelCompletedDate']))
    return max(dates, default=None)


def candidate(detail, change, account_uid):
    order, product = detail['order'], detail['productOrder']
    if product['productOrderStatus'] != change.status or change.status not in (*PAID_STATUSES, 'CANCELED'):
        raise ValueError
    quantity = original_integer(product, 'initialQuantity', 'quantity', 1)
    amount = original_integer(product, 'initialPaymentAmount', 'totalPaymentAmount')
    for detail_key, source_value in (('claimType', change.claim_type), ('claimStatus', change.claim_status)):
        if source_value and product.get(detail_key) and product[detail_key] != source_value:
            raise ValueError

    claim_type = product.get('claimType') or change.claim_type
    claim_status = product.get('claimStatus') or change.claim_status
    confirmed_cancel = (claim_type, claim_status) in CONFIRMED_CANCELLATIONS
    completed_at = cancellation_at(detail, change)
    remaining = product.get('remainQuantity')
    if remaining is None and confirmed_cancel and change.status != 'CANCELED':
        raise ValueError
    remaining = (0 if change.status == 'CANCELED' else quantity) if remaining is None else integer(remaining)
    if (change.status == 'CANCELED') != (remaining == 0) or remaining > quantity:
        raise ValueError
    canceled = quantity - remaining
    if remaining and bool(canceled) != confirmed_cancel:
        raise ValueError
    if remaining and canceled and (change.claim_type, change.claim_status) not in CONFIRMED_CANCELLATIONS and completed_at is None:
        raise ValueError
    payment = product.get('remainPaymentAmount')
    if payment is not None:
        payment = integer(payment)
        if payment > amount or (not canceled and payment != amount) or (not remaining and payment != 0):
            raise ValueError

    option = product.get('optionManageCode')
    if option in (None, ''):
        if product.get('itemNo') or product.get('productOption'):
            raise ValueError
        option = ''
    ordered_at = date_time(order['orderDate'])
    if ordered_at > change.changed_at:
        raise ValueError
    return DemoOrderImportItem(
        line=DemoExternalOrderLine(
            channel='smartstore', seller_account_id=account_uid, order_id=change.order_id, item_key=change.item_id,
            quantity=quantity, goods_amount=amount, ordered_at=ordered_at,
            canceled_quantity=canceled, canceled_amount=amount-payment if canceled and payment is not None else None,
            source_updated_at=change.changed_at,
        ),
        external_product_id=numeric_id(product['productId']), external_option_id=option,
    )


class SmartstoreClient:
    def __init__(self, credentials, *, transport=fetch_json, clock=time):
        credentials.validate()
        self.credentials = credentials
        self.transport = transport
        self.clock = clock
        self._token = None

    def _issue_token(self):
        credentials = self.credentials
        stamp = int(self.clock()*1000)
        try:
            signed = bcrypt.hashpw(f'{credentials.client_id}_{stamp}'.encode(), credentials.client_secret.encode())
        except ValueError:
            raise ReadCheckError('invalid_credentials') from None
        fields = {'client_id': credentials.client_id, 'timestamp': stamp, 'grant_type': 'client_credentials',
                  'type': 'SELF', 'client_secret_sign': standard_b64encode(signed).decode('ascii')}
        result = self.transport(Request(BASE+'/oauth2/token', data=urlencode(fields).encode(), headers={
            'Accept': 'application/json', 'Content-Type': 'application/x-www-form-urlencoded',
        }, method='POST'))
        token = result.get('access_token') if isinstance(result, dict) else None
        if not isinstance(token, str) or not re.fullmatch(r'[A-Za-z0-9._~+/=-]{1,8192}', token):
            raise ReadCheckError('token_response')
        self._token = token

    def _read(self, path, *, params=None, body=None):
        url = BASE+path+('?' + urlencode(params) if params else '')
        data = None if body is None else json.dumps(body).encode()
        if self._token is None:
            self._issue_token()
        for attempt in range(2):
            headers = {'Accept': 'application/json', 'Authorization': 'Bearer '+self._token}
            if data is not None:
                headers['Content-Type'] = 'application/json'
            try:
                return self.transport(Request(url, data=data, headers=headers, method='GET' if data is None else 'POST'))
            except ApiFailure as error:
                if attempt or error.status != 401 or not error.refreshable:
                    raise
                self._issue_token()

    def _verify_scope(self):
        account = self._read('/seller/account')
        if not isinstance(account, dict) or account.get('accountUid') != self.credentials.account_uid:
            raise ReadCheckError('seller_scope')
        channels = self._read('/seller/channels')
        if isinstance(channels, dict):
            channels = [channels]
        if not isinstance(channels, list) or not any(
            isinstance(row, dict) and row.get('channelType') == 'STOREFARM'
            and type(row.get('channelNo')) is int and row['channelNo'] == int(self.credentials.channel_no)
            for row in channels
        ):
            raise ReadCheckError('seller_scope')

    def _changes(self, start, end, max_pages):
        changes, seen_cursors = {}, set()
        current, sequence = start, None
        last_position = None
        for page_number in range(1, max_pages+1):
            params = {'lastChangedFrom': current.isoformat(timespec='milliseconds'),
                      'lastChangedTo': end.isoformat(timespec='milliseconds'), 'limitCount': PAGE_SIZE}
            if sequence is not None:
                params['moreSequence'] = sequence
            payload = self._read(ORDER_PATH+'/last-changed-statuses', params=params)
            try:
                data = payload['data']
                rows = data['lastChangeStatuses']
                if not isinstance(rows, list) or integer(data['count']) != len(rows) or len(rows) > PAGE_SIZE:
                    raise ValueError
                parsed = [OrderChange.parse(row) for row in rows]
                for change in parsed:
                    position = change.position
                    if (not current <= change.changed_at <= end
                            or (last_position is not None and position < last_position)
                            or (sequence is not None and sequence.isdigit() and position < (current, int(sequence), sequence))):
                        raise ValueError
                    last_position = position
                    previous = changes.get(change.item_id)
                    if previous and (previous.order_id != change.order_id
                                     or (previous.changed_at == change.changed_at and previous != change)):
                        raise ValueError
                    if previous is None or previous.changed_at < change.changed_at:
                        changes[change.item_id] = change
            except (AttributeError, KeyError, TypeError, ValueError, OverflowError):
                raise ReadCheckError('change_response') from None
            more = data.get('more')
            if more is None:
                return page_number, changes
            try:
                next_time = date_time(more['moreFrom'])
                next_sequence = more['moreSequence']
                if not isinstance(next_sequence, str) or not re.fullmatch(r'[!-~]{1,160}', next_sequence):
                    raise ValueError
                cursor = next_time, next_sequence
                if (not parsed or not parsed[-1].changed_at <= next_time <= end or cursor in seen_cursors
                        or (next_sequence.isdigit() and (next_time, int(next_sequence), next_sequence) <= last_position)):
                    raise ValueError
            except (KeyError, TypeError, ValueError, OverflowError):
                raise ReadCheckError('cursor') from None
            seen_cursors.add(cursor)
            current, sequence = cursor
        raise ReadCheckError('page_limit')

    def _details(self, ids, changes):
        payload = self._read(ORDER_PATH+'/query', body={'productOrderIds': ids, 'quantityClaimCompatibility': True})
        try:
            details = {}
            rows = payload['data']
            if not isinstance(rows, list) or len(rows) != len(ids):
                raise ValueError
            wanted = set(ids)
            for row in rows:
                order, product = row['order'], row['productOrder']
                item_id = numeric_id(product['productOrderId'])
                if item_id not in wanted or item_id in details or numeric_id(order['orderId']) != changes[item_id].order_id:
                    raise ValueError
                details[item_id] = row
            return details
        except (KeyError, TypeError, ValueError):
            raise ReadCheckError('detail_response') from None

    def read_orders(self, start, end, *, max_pages=20):
        try:
            start, end = date_time(start), date_time(end)
            if (not timedelta(0) < end-start <= timedelta(hours=24) or not 1 <= max_pages <= 20
                    or start.microsecond % 1000 or end.microsecond % 1000):
                raise ValueError
        except (TypeError, ValueError, OverflowError):
            raise ReadCheckError('invalid_window') from None
        self._verify_scope()
        pages, changes = self._changes(start, end, max_pages)
        items, review, other_channels = [], 0, 0
        ids = list(changes)
        for offset in range(0, len(ids), PAGE_SIZE):
            batch = ids[offset:offset+PAGE_SIZE]
            details = self._details(batch, changes)
            for item_id in batch:
                detail = details[item_id]
                try:
                    channel_no = numeric_id(detail['productOrder']['merchantChannelId'])
                    if int(channel_no) != int(self.credentials.channel_no):
                        other_channels += 1
                        continue
                    items.append(candidate(detail, changes[item_id], self.credentials.account_uid))
                except (KeyError, TypeError, ValueError, OverflowError):
                    review += 1
        return ReadResult(pages, len(changes), other_channels, review, tuple(items))


def main(argv=None, *, env_file: Path | None = None):
    parser = argparse.ArgumentParser(description='스마트스토어 공식 주문 API 읽기 검증')
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument('--check-only', action='store_true', help='외부 호출 없이 로컬 설정만 확인')
    action.add_argument('--live', action='store_true', help='스토어의 변경 주문을 읽고 건수만 확인')
    parser.add_argument('--from', dest='start')
    parser.add_argument('--to', dest='end')
    args = parser.parse_args(argv)
    if (args.start is None) != (args.end is None):
        parser.error('--from과 --to에는 시간대가 포함된 ISO 일시를 함께 지정해 주세요.')
    try:
        credentials = load_credentials(env_file)
        credentials.validate()
    except (OSError, UnicodeError):
        parser.exit(2, '스마트스토어 로컬 설정 파일을 읽을 수 없습니다.\n')
    except ReadCheckError as error:
        parser.exit(2, f'스마트스토어 설정 확인 실패 ({error.code}).\n')
    if args.check_only:
        print('스마트스토어 로컬 설정 확인 완료.')
        return 0
    end = args.end or datetime.now(KOREA_TIME).replace(microsecond=0)
    start = args.start or end-timedelta(days=1)
    try:
        result = SmartstoreClient(credentials, transport=fetch_json).read_orders(start, end)
    except ApiFailure as error:
        parser.exit(1, f'스마트스토어 API 조회 실패 (HTTP {error.status}).\n')
    except ReadCheckError as error:
        parser.exit(1, f'스마트스토어 조회 확인 실패 ({error.code}).\n')
    print(json.dumps(result.summary(), ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
