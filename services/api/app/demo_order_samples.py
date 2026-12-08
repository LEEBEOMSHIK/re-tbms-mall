"""Create small, synthetic XLSX examples for the administrator's import form."""

from io import BytesIO

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill

from .demo_order_sources import SPREADSHEET_FORMATS
from .external_sku_evidence import DemoChannel


XLSX_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
ORDERED_AT = '2026-11-26T10:30:00+09:00'
SAMPLE_ROWS = {
    'smartstore': (
        ('000292001', '000292011', 'DEMO-PRODUCT-01', '0007', 2, 20000, '신규주문', ORDERED_AT),
        ('000292002', '000292012', 'DEMO-PRODUCT-02', None, 1, 12000, '신규주문', ORDERED_AT),
    ),
    'coupang': (
        ('000292101', '000292201', '001', '000292301', '000292401', 2, 24000, 'ACCEPT', ORDERED_AT),
        ('000292101', '000292202', '001', '000292301', '000292402', 1, 11000, 'ACCEPT', ORDERED_AT),
    ),
}


def demo_order_sample(channel: DemoChannel) -> bytes:
    layout = SPREADSHEET_FORMATS[channel]
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = '합성 주문 예시'
    sheet.freeze_panes = 'A2'
    sheet.append(layout.columns)
    for values in SAMPLE_ROWS[channel]:
        sheet.append(values)

    for column in sheet.columns:
        heading, *values = column
        heading.font = Font(bold=True, color='FFFFFF')
        heading.fill = PatternFill(fill_type='solid', fgColor='34285B')
        if heading.value in layout.text_columns:
            for cell in values:
                cell.number_format = '@'
        sheet.column_dimensions[heading.column_letter].width = max(16, max(
            len(str(cell.value or '')) for cell in column) * 1.4 + 3)
    with BytesIO() as output:
        workbook.save(output)
        workbook.close()
        return output.getvalue()
