"""Merchant-defined menu groups, independent from product input types."""

from typing import Annotated, Literal
from uuid import uuid4

from fastapi import Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator


SalesCategoryIcon = Literal['auto', 'grid', 'apparel', 'accessory', 'diy_kit', 'gift']


class SalesCategoryCreate(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True, str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=80)
    sort_order: int = Field(ge=0, le=10000)
    is_active: bool
    root_category_ids: list[Annotated[str, Field(min_length=1, max_length=80)]] = Field(max_length=1000)
    icon: SalesCategoryIcon = 'auto'

    @field_validator('root_category_ids')
    @classmethod
    def unique_roots(cls, value):
        if len(value) != len(set(value)):
            raise ValueError('Choose each root category only once.')
        return value


class SalesCategoryUpdate(SalesCategoryCreate):
    version: int = Field(ge=0, le=2_147_483_647)


def migrate_sales_categories(db):
    # IF NOT EXISTS supports legacy migration fixtures that retain newer tables.
    db.execute('''CREATE TABLE IF NOT EXISTS sales_categories (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE,
        sort_order INTEGER NOT NULL CHECK(sort_order BETWEEN 0 AND 10000),
        is_active INTEGER NOT NULL CHECK(is_active IN (0,1)),
        version INTEGER NOT NULL CHECK(version>=0))''')
    db.execute('''CREATE TABLE IF NOT EXISTS sales_category_roots (
        root_category_id TEXT PRIMARY KEY REFERENCES categories(id),
        sales_category_id TEXT NOT NULL REFERENCES sales_categories(id),
        position INTEGER NOT NULL CHECK(position>=0))''')
    db.execute('CREATE INDEX IF NOT EXISTS sales_category_roots_owner ON sales_category_roots(sales_category_id)')
    db.execute('PRAGMA user_version=21')


def migrate_sales_category_icons(db):
    if 'icon' not in {column['name'] for column in db.execute('PRAGMA table_info(sales_categories)')}:
        db.execute("""ALTER TABLE sales_categories ADD COLUMN icon TEXT NOT NULL DEFAULT 'auto'
            CHECK(icon IN ('auto', 'grid', 'apparel', 'accessory', 'diy_kit', 'gift'))""")
    db.execute('PRAGMA user_version=22')


def response(db, row):
    roots = db.execute('''SELECT link.root_category_id, category.product_type
        FROM sales_category_roots AS link
        LEFT JOIN categories AS category ON category.id=link.root_category_id
        WHERE link.sales_category_id=?
        ORDER BY link.position, link.root_category_id''', (row['id'],)).fetchall()
    resolved_icon = row['icon']
    if resolved_icon == 'auto':
        product_types = {root['product_type'] for root in roots}
        product_type = next(iter(product_types)) if len(product_types) == 1 else None
        resolved_icon = product_type if product_type in ('apparel', 'accessory', 'diy_kit') else 'grid'
    return {key: (bool(row[key]) if key == 'is_active' else row[key])
            for key in ['id', 'name', 'sort_order', 'is_active', 'version', 'icon']} | {
        'resolved_icon': resolved_icon,
        'root_category_ids': [root['root_category_id'] for root in roots],
    }


class SalesCategoryStore:
    def __init__(self, catalog):
        self.catalog = catalog

    def get(self, public=False):
        with self.catalog.transaction() as db:
            where = 'WHERE is_active=1' if public else ''
            return {'items': [response(db, row) for row in db.execute(
                f'SELECT * FROM sales_categories {where} ORDER BY sort_order,rowid')]}

    def save(self, body, category_id=None):
        with self.catalog.transaction() as db:
            version = 0
            icon = body.icon
            if category_id is not None:
                current = db.execute('SELECT * FROM sales_categories WHERE id=?', (category_id,)).fetchone()
                if current is None:
                    raise HTTPException(404, 'Sales category not found.')
                if current['version'] != body.version:
                    raise HTTPException(409, 'Sales category changed. Reload before saving.')
                version = body.version + 1
                if 'icon' not in body.model_fields_set:
                    icon = current['icon']
            else:
                category_id = str(uuid4())
            if db.execute('SELECT 1 FROM sales_categories WHERE name_key=? AND id<>?', (body.name.casefold(), category_id)).fetchone():
                raise HTTPException(409, 'A sales category already uses this name.')
            for root_id in body.root_category_ids:
                root = db.execute('SELECT parent_id FROM categories WHERE id=?', (root_id,)).fetchone()
                if root is None or root['parent_id'] is not None:
                    raise HTTPException(422, 'Choose existing root categories.')
                if db.execute('SELECT 1 FROM sales_category_roots WHERE root_category_id=? AND sales_category_id<>?', (root_id, category_id)).fetchone():
                    raise HTTPException(409, 'A root category is already linked to another sales category.')
            db.execute('''INSERT INTO sales_categories(id,name,name_key,sort_order,is_active,version,icon)
                VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,
                name_key=excluded.name_key,sort_order=excluded.sort_order,
                is_active=excluded.is_active,version=excluded.version,icon=excluded.icon''',
                (category_id, body.name, body.name.casefold(), body.sort_order, int(body.is_active), version, icon))
            db.execute('DELETE FROM sales_category_roots WHERE sales_category_id=?', (category_id,))
            db.executemany('INSERT INTO sales_category_roots(root_category_id,sales_category_id,position) VALUES(?,?,?)',
                           [(root, category_id, position) for position, root in enumerate(body.root_category_ids)])
            return response(db, db.execute('SELECT * FROM sales_categories WHERE id=?', (category_id,)).fetchone())


def register_sales_category_routes(app, catalog, require_admin):
    store = SalesCategoryStore(catalog)

    @app.get('/api/v1/sales-categories')
    def public_sales_categories():
        return store.get(public=True)

    @app.get('/api/v1/admin/sales-categories', dependencies=[Depends(require_admin)])
    def admin_sales_categories():
        return store.get()

    @app.post('/api/v1/admin/sales-categories', status_code=201, dependencies=[Depends(require_admin)])
    def create_sales_category(body: SalesCategoryCreate):
        return store.save(body)

    @app.put('/api/v1/admin/sales-categories/{category_id}', dependencies=[Depends(require_admin)])
    def update_sales_category(category_id: str, body: SalesCategoryUpdate):
        return store.save(body, category_id)
