"""Normalize synthetic spreadsheet/API inputs for the existing demo order importer."""

from collections.abc import Callable
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime, timezone
from io import BytesIO
from itertools import islice
import re
from sqlite3 import Connection
from typing import Literal
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile, ZipFile
from zlib import error as CompressionError

from defusedxml.common import DefusedXmlException
from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException

from .coupang_orders import KOREA_TIME, STATUSES, OrderItem, select_item
from .demo_order_import import DemoOrderImportBatch, DemoOrderImportItem, import_demo_orders_in_transaction
from .external_order_import import DemoExternalOrderLine, ExternalOrderStore, ImportDecision, order_table_exists
from .external_sku_evidence import DemoChannel, DemoEvidenceSource, DemoSeller, require_compatible_demo_order_codes
from .external_sku_review import AccountSkuCandidates, SellerAccount
from .inventory import CatalogStore


SMARTSTORE_COLUMNS = ('주문번호', '상품주문번호', '상품번호', '옵션관리코드', '수량',
                      '최종 상품별 총 주문금액', '주문상태', '주문일시')
COUPANG_COLUMNS = ('orderId', 'shipmentBoxId', 'sequenceNo', 'sellerProductId', 'vendorItemId', 'shippingCount',
                   'orderPriceKRW', 'status', 'orderedAt')
SMARTSTORE_STATUSES = ('신규주문', '취소완료')


@dataclass(frozen=True)
class DemoSpreadsheetFormat:
    columns: tuple[str, ...]
    text_columns: tuple[str, ...]
    optional_values: tuple[str, ...]
    header_rows: int
    statuses: tuple[str, ...]


SPREADSHEET_FORMATS: dict[DemoChannel, DemoSpreadsheetFormat] = {
    'smartstore': DemoSpreadsheetFormat(SMARTSTORE_COLUMNS, SMARTSTORE_COLUMNS[:4], ('옵션관리코드',), 2, SMARTSTORE_STATUSES),
    'coupang': DemoSpreadsheetFormat(COUPANG_COLUMNS, COUPANG_COLUMNS[:5], (), 1, STATUSES),
}

IDENTIFIER = re.compile(r'[A-Za-z0-9_-]{1,120}')
WHOLE_NUMBER = re.compile(r'(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)')
OFFICE_CONTAINER = bytes.fromhex('D0CF11E0A1B11AE1')
MAX_ROWS = 5_000
MAX_XLSX_BYTES = 8 * 1024 * 1024
MAX_EXPANDED_BYTES = 64 * 1024 * 1024


class DemoOrderSourceError(ValueError):
    """A fixed diagnostic code without data from the document or response."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class DemoOrderHeadersError(DemoOrderSourceError):
    def __init__(self, row: int | None, missing: tuple[str, ...], duplicate: tuple[str, ...]):
        super().__init__('invalid_headers')
        self.row = row
        self.missing = missing
        self.duplicate = duplicate


@dataclass(frozen=True)
class ImportRowResult:
    row: int
    item: int | None
    status: ImportDecision | Literal['invalid']
    reason: str | None = None


@dataclass(frozen=True)
class SourceRow:
    row: int
    item: int | None
    normalized: DemoOrderImportItem | None
    reason: str | None = None


def text_identifier(value: object) -> str:
    if not isinstance(value, str) or not IDENTIFIER.fullmatch(value):
        raise DemoOrderSourceError('invalid_identifier')
    return value


def whole_number(value: object, minimum: int, code: str) -> int:
    if isinstance(value, str) and WHOLE_NUMBER.fullmatch(value.strip()):
        try:
            value = int(value.replace(',', ''))
        except ValueError:
            raise DemoOrderSourceError(code) from None
    if type(value) is not int or not minimum <= value <= 2**63 - 1:
        raise DemoOrderSourceError(code)
    return value


def spreadsheet_time(value: object) -> datetime:
    if isinstance(value, str) and ('T' in value.strip() or ' ' in value.strip()):
        try:
            value = datetime.fromisoformat(value.strip())
        except ValueError:
            raise DemoOrderSourceError('invalid_order_time') from None
    if not isinstance(value, datetime):
        raise DemoOrderSourceError('invalid_order_time')
    if value.tzinfo is None:
        value = value.replace(tzinfo=KOREA_TIME)
    try:
        value.astimezone(timezone.utc).astimezone(KOREA_TIME)
    except OverflowError:
        raise DemoOrderSourceError('invalid_order_time') from None
    return value


def coupang_line(seller: SellerAccount, item: OrderItem) -> DemoOrderImportItem:
    return DemoOrderImportItem(line=DemoExternalOrderLine(
        channel=seller[0], seller_account_id=seller[1], order_id=item.order_id,
        item_key=f'{item.shipment_id}:{item.sequence}', quantity=item.quantity,
        goods_amount=item.order_price, ordered_at=spreadsheet_time(item.ordered_at),
    ), external_product_id=item.product_id, external_option_id=item.option_id)


def spreadsheet_line(seller: SellerAccount, values: list) -> DemoOrderImportItem:
    order = text_identifier(values[0])
    if seller[0] == 'smartstore':
        _, item, product, option, quantity, amount, status, ordered_at = values
        status = status.strip() if isinstance(status, str) else status
        if status not in SMARTSTORE_STATUSES:
            raise DemoOrderSourceError('unsupported_status')
        units = whole_number(quantity, 1, 'invalid_quantity')
        goods = whole_number(amount, 0, 'invalid_amount')
        canceled = status == '취소완료'
        return DemoOrderImportItem(line=DemoExternalOrderLine(
            channel=seller[0], seller_account_id=seller[1], order_id=order, item_key=text_identifier(item),
            quantity=units, goods_amount=goods, ordered_at=spreadsheet_time(ordered_at),
            canceled_quantity=units if canceled else 0, canceled_amount=goods if canceled else None,
        ), external_product_id=text_identifier(product), external_option_id='' if option in (None, '') else text_identifier(option))

    _, shipment, sequence, product, option, quantity, amount, status, ordered_at = values
    status = status.strip() if isinstance(status, str) else status
    if status not in STATUSES:
        raise DemoOrderSourceError('unsupported_status')
    sheet = {'orderId': order, 'shipmentBoxId': text_identifier(shipment), 'status': status,
             'orderedAt': spreadsheet_time(ordered_at).isoformat()}
    data = {'sequenceNo': text_identifier(sequence), 'sellerProductId': text_identifier(product),
            'vendorItemId': text_identifier(option), 'shippingCount': whole_number(quantity, 1, 'invalid_quantity'),
            'orderPrice': {'currencyCode': 'KRW', 'nanos': 0, 'units': whole_number(amount, 0, 'invalid_amount')}}
    try:
        return coupang_line(seller, select_item(sheet, data, status))
    except ValueError:
        raise DemoOrderSourceError('invalid_identifier') from None


def spreadsheet_rows(workbook, seller: SellerAccount) -> list[SourceRow]:
    worksheet = workbook.active
    if worksheet is None or not hasattr(worksheet, 'iter_rows'):
        raise DemoOrderSourceError('invalid_xlsx')
    worksheet.reset_dimensions()
    rows = enumerate(worksheet.iter_rows(max_col=64), start=1)
    layout = SPREADSHEET_FORMATS[seller[0]]
    columns = layout.columns
    closest: tuple[int | None, tuple[str, ...], tuple[str, ...]] = (None, columns, ())
    for header_number, cells in islice(rows, layout.header_rows):
        values = [cell.value for cell in cells]
        counts = {name: values.count(name) for name in columns}
        missing = tuple(name for name, count in counts.items() if count == 0)
        duplicate = tuple(name for name, count in counts.items() if count > 1)
        if not missing and not duplicate:
            positions = [values.index(name) for name in columns]
            break
        if len(missing) < len(closest[1]):
            closest = (header_number, missing, duplicate)
    else:
        raise DemoOrderHeadersError(*closest)

    report = []
    for number, cells in rows:
        if number - header_number > MAX_ROWS:
            raise DemoOrderSourceError('too_many_rows')
        selected = [cells[position] for position in positions]
        values = [cell.value for cell in selected]
        if all(value is None for value in values):
            continue
        try:
            if any(cell.data_type == 'f' for cell in selected):
                raise DemoOrderSourceError('formula_cell')
            report.append(SourceRow(number, None, spreadsheet_line(seller, values)))
        except DemoOrderSourceError as error:
            report.append(SourceRow(number, None, None, error.code))
        except ValueError:
            report.append(SourceRow(number, None, None, 'invalid_row'))
    return report


def apply_source_rows(catalog: CatalogStore, seller: SellerAccount, source: DemoEvidenceSource, source_ref: str,
                      rows: list[SourceRow], verified_candidates: AccountSkuCandidates) -> tuple[ImportRowResult, ...]:
    with catalog.transaction() as db:
        return apply_source_rows_in_transaction(catalog, db, seller, source, source_ref, rows, verified_candidates)


def apply_source_rows_in_transaction(catalog: CatalogStore, db: Connection, seller: SellerAccount,
                                     source: DemoEvidenceSource, source_ref: str, rows: list[SourceRow],
                                     verified_candidates: AccountSkuCandidates) -> tuple[ImportRowResult, ...]:
    def apply(items: tuple[DemoOrderImportItem, ...]) -> tuple[ImportDecision, ...]:
        batch = DemoOrderImportBatch(channel=seller[0], seller_account_id=seller[1],
                                     source=source, source_ref=source_ref, items=items)
        return import_demo_orders_in_transaction(catalog, db, batch, verified_candidates)

    return classify_source_rows(rows, apply)


def preview_source_rows(catalog: CatalogStore, db: Connection, rows: list[SourceRow]) -> tuple[ImportRowResult, ...]:
    def preview(items: tuple[DemoOrderImportItem, ...]) -> tuple[ImportDecision, ...]:
        results = ExternalOrderStore(catalog, demo=True).preview_in_transaction(db, (item.line for item in items))
        if order_table_exists(db, 'demo_sku_order_codes'):
            for item, result in zip(items, results, strict=True):
                if result in ('inserted', 'updated', 'duplicate'):
                    require_compatible_demo_order_codes(db, item.line.key, (item.external_product_id, item.external_option_id))
        return results

    return classify_source_rows(rows, preview)


def classify_source_rows(rows: list[SourceRow], evaluate: Callable[
        [tuple[DemoOrderImportItem, ...]], tuple[ImportDecision, ...]]) -> tuple[ImportRowResult, ...]:
    codes_by_key = {}
    conflicting_keys = set()
    for row in rows:
        item = row.normalized
        if item is not None:
            codes = item.external_product_id, item.external_option_id
            if codes_by_key.setdefault(item.line.key, codes) != codes:
                conflicting_keys.add(item.line.key)
    items = tuple(row.normalized for row in rows if row.normalized is not None and row.normalized.line.key not in conflicting_keys)
    results = iter(evaluate(items) if items else ())
    report = []
    for row in rows:
        if row.normalized is None:
            report.append(ImportRowResult(row.row, row.item, 'invalid', row.reason))
        elif row.normalized.line.key in conflicting_keys:
            report.append(ImportRowResult(row.row, row.item, 'conflict', 'conflicting_codes'))
        else:
            decision = next(results)
            reason = {'stale': 'older_snapshot', 'conflict': 'conflicting_snapshot'}.get(decision)
            report.append(ImportRowResult(row.row, row.item, decision, reason))
    return tuple(report)


def import_demo_xlsx(catalog: CatalogStore, seller: tuple[DemoChannel, str], source_ref: str, raw: bytes,
                     verified_candidates: AccountSkuCandidates) -> tuple[ImportRowResult, ...]:
    seller = DemoSeller.validate_python(seller)
    return apply_source_rows(catalog, seller, 'synthetic_file', source_ref, read_demo_xlsx(seller, raw), verified_candidates)


def read_demo_xlsx(seller: SellerAccount, raw: bytes) -> list[SourceRow]:
    if len(raw) > MAX_XLSX_BYTES:
        raise DemoOrderSourceError('xlsx_too_large')
    if raw.startswith(OFFICE_CONTAINER):
        raise DemoOrderSourceError('unsupported_xlsx')
    try:
        with ZipFile(BytesIO(raw)) as archive:
            entries = archive.infolist()
            if len(entries) > 256 or sum(entry.file_size for entry in entries) > MAX_EXPANDED_BYTES:
                raise DemoOrderSourceError('xlsx_too_large')
        with closing(load_workbook(BytesIO(raw), read_only=True, data_only=False, keep_links=False)) as workbook:
            return spreadsheet_rows(workbook, seller)
    except DemoOrderSourceError:
        raise
    except (BadZipFile, InvalidFileException, DefusedXmlException, ParseError, CompressionError, KeyError, ValueError,
            TypeError, IndexError, OSError, RuntimeError):
        raise DemoOrderSourceError('invalid_xlsx') from None


def import_coupang_demo_response(catalog: CatalogStore, seller_account_id: str, source_ref: str, payload: object,
                                 verified_candidates: AccountSkuCandidates) -> tuple[ImportRowResult, ...]:
    seller = DemoSeller.validate_python(('coupang', seller_account_id))
    if not isinstance(payload, dict) or payload.get('code') != 200 or not isinstance(payload.get('data'), list):
        raise DemoOrderSourceError('invalid_api_response')
    rows = []
    for position, sheet in enumerate(payload['data'], start=1):
        items = sheet.get('orderItems') if isinstance(sheet, dict) else None
        if not isinstance(items, list) or not items:
            rows.append(SourceRow(position, None, None, 'invalid_api_order'))
        else:
            if len(rows) + len(items) > MAX_ROWS:
                raise DemoOrderSourceError('too_many_rows')
            status = sheet.get('status')
            for index, raw_item in enumerate(items, start=1):
                if status not in STATUSES:
                    rows.append(SourceRow(position, index, None, 'unsupported_status'))
                    continue
                try:
                    rows.append(SourceRow(position, index, coupang_line(seller, select_item(sheet, raw_item, status))))
                except (KeyError, ValueError, TypeError):
                    rows.append(SourceRow(position, index, None, 'invalid_api_item'))
        if len(rows) > MAX_ROWS:
            raise DemoOrderSourceError('too_many_rows')
    return apply_source_rows(catalog, seller, 'synthetic_api', source_ref, rows, verified_candidates)
