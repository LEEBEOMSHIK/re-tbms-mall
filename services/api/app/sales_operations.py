"""Administrator sales analysis and external SKU associations."""

import hashlib
import json
from datetime import date, datetime, timedelta, timezone
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

from .customer import Mutation
from .external_order_import import DEMO_ORDER_LINES


Channel = Literal['all', 'storefront', 'smartstore', 'coupang']
Dimension = Literal['category', 'product', 'sku', 'channel']
MappingChannel = Literal['smartstore', 'coupang']
KOREA_TIME = timezone(timedelta(hours=9))
DateQuery = Annotated[str, Query(pattern=r'^\d{4}-\d{2}-\d{2}$')]
UNASSIGNED = {'id': 'unassigned', 'name': '미분류'}


def korean_order_day(timestamp):
    try:
        return datetime.fromisoformat(timestamp.replace('Z', '+00:00')).astimezone(KOREA_TIME).date().isoformat()
    except (ValueError, OverflowError):
        return None


def table_exists(db, table):
    return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone() is not None


ORDER_COUNTS = '''COUNT(DISTINCT order_id) AS order_count,
    COALESCE(SUM(quantity), 0) AS sold_units,
    COALESCE(SUM(line_total), CASE WHEN COUNT(*) = 0 THEN 0 END) AS goods_total,
    SUM(return_requested_units) AS return_requested_units'''
MISSING_AMOUNTS = ', COUNT(*) - COUNT(line_total) AS missing_goods_count'

CATEGORY_ROWS = '''category_id AS id, MAX(category_name) AS label,
    NULL AS detail, NULL AS on_hand'''
PRODUCT_ROWS = '''CASE WHEN sku_id IS NULL THEN 'external-unmapped'
        ELSE COALESCE(product_id, 'snapshot:' || snapshot_name) END AS id,
    MAX(COALESCE(product_name, snapshot_name)) AS label, NULL AS detail, NULL AS on_hand'''
SKU_ROWS = '''COALESCE(sku_id, 'external-unmapped') AS id, MAX(COALESCE(product_name, snapshot_name)) AS label,
    MAX(TRIM(COALESCE(sku_code || ' · ', '') ||
        CASE WHEN display_color = '' THEN display_size WHEN display_size = '' THEN display_color
             ELSE display_color || ' · ' || display_size END,
        ' ·')) AS detail, MAX(on_hand) AS on_hand'''
CHANNEL_ROWS = '''channel AS id, CASE channel WHEN 'storefront' THEN '자사몰'
    WHEN 'smartstore' THEN '네이버 스마트스토어' WHEN 'coupang' THEN '쿠팡' END AS label,
    NULL AS detail, NULL AS on_hand'''
ROW_DIMENSIONS = {'category': CATEGORY_ROWS, 'product': PRODUCT_ROWS, 'sku': SKU_ROWS, 'channel': CHANNEL_ROWS}


def sales_analysis(catalog, start, end, channel, scope, dimension, category_id):
    try:
        first, last = date.fromisoformat(start), date.fromisoformat(end)
    except ValueError:
        raise HTTPException(422, 'Use valid YYYY-MM-DD dates.') from None
    if not 0 <= (last - first).days < 93:
        raise HTTPException(422, 'Use a date range in chronological order of at most 93 days.')

    with catalog.transaction() as db:
        categories = [dict(row) for row in db.execute('SELECT id,name FROM sales_categories ORDER BY sort_order,rowid')]
        categories.append(UNASSIGNED)
        if category_id and not any(category_id == category['id'] for category in categories):
            raise HTTPException(422, 'Choose an existing sales category.')

        external_only = channel in ('smartstore', 'coupang')
        has_external = (scope == 'demo' and channel != 'storefront' and table_exists(db, DEMO_ORDER_LINES)
                        and db.execute(f'''SELECT 1 FROM {DEMO_ORDER_LINES}
                            WHERE (? = 'all' OR channel = ?) LIMIT 1''', (channel, channel)).fetchone() is not None)
        if external_only and not has_external:
            return {'available': False, 'summary': None, 'rows': [], 'days': [], 'categories': categories}

        db.create_function('korean_order_day', 1, korean_order_day, deterministic=True)
        has_storefront = not external_only and table_exists(db, 'sales_orders')
        storefront_orders = '''SELECT id, shipping_total, korean_order_day(created_at) AS day
            FROM sales_orders WHERE status IN ('confirmed','closed')
            AND payment_status='succeeded' AND is_demo=:demo
            AND korean_order_day(created_at) BETWEEN :start AND :end''' if has_storefront else '''
            SELECT NULL AS id, NULL AS shipping_total, NULL AS day WHERE 0'''
        claims = '''COALESCE((
            SELECT SUM(claim.quantity) FROM order_claims AS claim
            WHERE claim.line_id=line.id AND claim.order_id=line.order_id
            AND claim.status NOT IN ('rejected','withdrawn') AND json_extract(claim.document,'$.kind')='return'
        ), 0)''' if table_exists(db, 'order_claims') else '0'
        items = [f'''SELECT json_array('storefront', orders.id) AS order_id, 'storefront' AS channel,
            orders.day, line.quantity, line.line_total, line.sku_id, line.product_name AS snapshot_name,
            line.color, line.size, {claims} AS return_requested_units
            FROM orders JOIN sales_order_lines AS line ON line.order_id=orders.id'''] if has_storefront else []
        if has_external:
            items.append(f'''SELECT json_array(line.channel, line.seller_account_id, line.order_id) AS order_id,
                line.channel, korean_order_day(line.ordered_at) AS day, line.quantity - line.canceled_quantity AS quantity,
                CASE WHEN line.canceled_quantity = 0 THEN line.goods_amount
                    ELSE line.goods_amount - line.canceled_amount END AS line_total,
                sku.id AS sku_id, 'SKU 미연결' AS snapshot_name, '' AS color, '' AS size, NULL AS return_requested_units
                FROM {DEMO_ORDER_LINES} AS line LEFT JOIN skus AS sku ON sku.id=line.sku_id
                WHERE (:channel='all' OR line.channel=:channel) AND line.quantity > line.canceled_quantity
                AND korean_order_day(line.ordered_at) BETWEEN :start AND :end''')
        if not items:
            items.append('''SELECT NULL AS order_id, NULL AS channel, NULL AS day, NULL AS quantity,
                NULL AS line_total, NULL AS sku_id, NULL AS snapshot_name, NULL AS color, NULL AS size,
                NULL AS return_requested_units WHERE 0''')
        source = f'''WITH orders AS ({storefront_orders}), items AS ({' UNION ALL '.join(items)}), classified AS (
            SELECT items.*, product.id AS product_id, product.name AS product_name,
                sku.code AS sku_code, COALESCE(sku.color,items.color) AS display_color,
                COALESCE(sku.size,items.size) AS display_size, sku.on_hand,
                COALESCE(sale.id,'unassigned') AS category_id,
                COALESCE(sale.name,'미분류') AS category_name
            FROM items LEFT JOIN skus AS sku ON sku.id=items.sku_id
            LEFT JOIN products AS product ON product.id=sku.product_id
            LEFT JOIN categories AS category ON category.id=product.category_id
            LEFT JOIN sales_category_roots AS link ON link.root_category_id=COALESCE(category.parent_id,category.id)
            LEFT JOIN sales_categories AS sale ON sale.id=link.sales_category_id
        ), lines AS (
            SELECT * FROM classified WHERE :category_id IS NULL OR category_id=:category_id
        ) '''
        params = {'demo': int(scope == 'demo'), 'start': start, 'end': end, 'category_id': category_id or None,
                  'channel': channel, 'external_only': external_only}
        summary = dict(db.execute(source + f'SELECT {ORDER_COUNTS}{MISSING_AMOUNTS}, '
                                  "COALESCE(MAX(channel != 'storefront'), 0) AS has_external_items, "
                                  "CASE WHEN :category_id IS NULL AND NOT :external_only "
                                  "AND NOT COALESCE(MAX(channel != 'storefront'), 0) THEN "
                                  '(SELECT COALESCE(SUM(shipping_total),0) FROM orders) END AS shipping_total '
                                  'FROM lines', params).fetchone())
        has_external_items = summary.pop('has_external_items')
        includes_external = external_only or bool(has_external_items)
        if includes_external:
            summary['includes_external'] = True
        else:
            summary.pop('missing_goods_count')
            if summary['return_requested_units'] is None:
                summary['return_requested_units'] = 0
        missing_amounts = MISSING_AMOUNTS if includes_external else ''
        rows = db.execute(source + f'SELECT {ROW_DIMENSIONS[dimension]}, {ORDER_COUNTS}{missing_amounts} '
                          'FROM lines GROUP BY id ORDER BY goods_total DESC, label, id', params)
        days = db.execute(source + f'SELECT day AS date, SUM(quantity) AS sold_units, '
                          f'SUM(line_total) AS goods_total{missing_amounts} '
                          'FROM lines GROUP BY day ORDER BY day', params)
        return {'available': True, 'summary': summary, 'rows': [dict(row) for row in rows],
                'days': [dict(row) for row in days], 'categories': categories}


class MappingBody(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True, str_strip_whitespace=True)
    channel: MappingChannel
    external_product_id: str = Field(min_length=1, max_length=120)
    external_option_id: str = Field(max_length=120)
    sku_id: str = Field(min_length=1, max_length=128)


class MappingCreate(MappingBody):
    request_id: str = Field(min_length=36, max_length=36)
    _uuid = field_validator('request_id')(Mutation.valid_uuid.__func__)


class MappingUpdate(MappingBody):
    version: int = Field(ge=0, le=2_147_483_647)


def initialize_mapping_storage(db):
    db.execute('''CREATE TABLE IF NOT EXISTS channel_mappings (
        id TEXT PRIMARY KEY, channel TEXT NOT NULL CHECK(channel IN ('smartstore','coupang')),
        external_product_id TEXT NOT NULL, external_option_id TEXT NOT NULL,
        sku_id TEXT NOT NULL REFERENCES skus(id), version INTEGER NOT NULL CHECK(version >= 0),
        updated_at TEXT NOT NULL, UNIQUE(channel, external_product_id, external_option_id))''')
    db.execute('''CREATE TABLE IF NOT EXISTS channel_mapping_requests (
        request_id TEXT PRIMARY KEY, payload_hash TEXT NOT NULL, response TEXT NOT NULL)''')


MAPPING_DETAILS = '''SELECT mapping.*, sku.code AS sku_code, product.name AS product_name, sku.color, sku.size
    FROM channel_mappings AS mapping
    JOIN skus AS sku ON sku.id=mapping.sku_id
    JOIN products AS product ON product.id=sku.product_id'''


def mapping_response(row):
    data = dict(row)
    options = [data.pop('color'), data.pop('size')]
    return data | {'option_label': ' · '.join(filter(None, options))}


def mapping_detail(db, identifier):
    if table_exists(db, 'channel_mappings'):
        row = db.execute(MAPPING_DETAILS + ' WHERE mapping.id=?', (identifier,)).fetchone()
        if row is not None:
            return mapping_response(row)
    raise HTTPException(404, 'Channel mapping not found.')


def save_mapping(catalog, body, identifier=None):
    with catalog.transaction() as db:
        if identifier is None:
            initialize_mapping_storage(db)
            serialized = body.model_dump_json(exclude={'request_id'})
            digest = hashlib.sha256(serialized.encode('utf-8')).hexdigest()
            previous = db.execute('SELECT payload_hash,response FROM channel_mapping_requests WHERE request_id=?',
                                  (body.request_id,)).fetchone()
            if previous is not None:
                if previous['payload_hash'] != digest:
                    raise HTTPException(409, 'Request ID was already used with different mapping details.')
                return json.loads(previous['response'])
            version = 0
            identifier = str(uuid4())
        else:
            current = mapping_detail(db, identifier)
            if current['version'] != body.version:
                raise HTTPException(409, 'The mapping changed. Reload before saving.')
            version = body.version + 1

        if db.execute('SELECT 1 FROM skus WHERE id=?', (body.sku_id,)).fetchone() is None:
            raise HTTPException(422, 'Choose an existing SKU.')
        if db.execute('''SELECT 1 FROM channel_mappings WHERE
                channel=? AND external_product_id=? AND external_option_id=? AND id<>?''',
                      (body.channel, body.external_product_id, body.external_option_id, identifier)).fetchone():
            raise HTTPException(409, 'That channel product and option already have a mapping.')

        db.execute('''INSERT INTO channel_mappings(id,channel,external_product_id,external_option_id,sku_id,version,updated_at)
            VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
                channel=excluded.channel, external_product_id=excluded.external_product_id,
                external_option_id=excluded.external_option_id, sku_id=excluded.sku_id,
                version=excluded.version, updated_at=excluded.updated_at''',
                   (identifier, body.channel, body.external_product_id, body.external_option_id,
                    body.sku_id, version, datetime.now(timezone.utc).isoformat()))
        result = mapping_detail(db, identifier)
        if version == 0:
            db.execute('INSERT INTO channel_mapping_requests VALUES (?,?,?)',
                       (body.request_id, digest, json.dumps(result, ensure_ascii=False)))
        return result


def register_sales_operations_routes(app, catalog, require_admin, *, allow_demo=True):
    admin = [Depends(require_admin)]

    @app.get('/api/v1/admin/sales-analysis', dependencies=admin)
    def analysis(response: Response, date_from: DateQuery, date_to: DateQuery,
                 channel: Channel = 'all', scope: Literal['live', 'demo'] = 'live',
                 dimension: Dimension = 'category', category_id: Annotated[str | None, Query(max_length=128)] = None):
        response.headers['Cache-Control'] = 'no-store'
        if scope == 'demo' and not allow_demo:
            raise HTTPException(404, 'Synthetic sales analysis is unavailable in this environment.')
        return sales_analysis(catalog, date_from, date_to, channel, scope, dimension, category_id)

    @app.get('/api/v1/admin/channel-mappings', dependencies=admin)
    def channel_mappings(response: Response):
        response.headers['Cache-Control'] = 'no-store'
        with catalog.transaction() as db:
            if not table_exists(db, 'channel_mappings'):
                return {'items': []}
            rows = db.execute(MAPPING_DETAILS + ' ORDER BY mapping.updated_at DESC,mapping.id')
            return {'items': [mapping_response(row) for row in rows]}

    @app.get('/api/v1/admin/channel-mappings/{identifier}', dependencies=admin)
    def channel_mapping(identifier: str, response: Response):
        response.headers['Cache-Control'] = 'no-store'
        with catalog.transaction() as db:
            return mapping_detail(db, identifier)

    @app.post('/api/v1/admin/channel-mappings', status_code=201, dependencies=admin)
    def create_mapping(body: MappingCreate, response: Response):
        response.headers['Cache-Control'] = 'no-store'
        return save_mapping(catalog, body)

    @app.put('/api/v1/admin/channel-mappings/{identifier}', dependencies=admin)
    def update_mapping(identifier: str, body: MappingUpdate, response: Response):
        response.headers['Cache-Control'] = 'no-store'
        return save_mapping(catalog, body, identifier)
