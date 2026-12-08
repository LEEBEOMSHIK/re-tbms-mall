from fastapi import HTTPException
import pytest
from app.inventory import CatalogStore, ProductCreate, ProductUpdate, OptionValueCreate, SkuCreate
from app.public_catalog import PublicCatalog

@pytest.mark.parametrize('kind,category', [('accessory','accessory-general'),('diy_kit','diy-kit-general')])
def test_typed_products_options_and_immutable_sku_type(tmp_path, kind, category):
    store=CatalogStore(tmp_path/'typed.sqlite3')
    p=store.create_product(ProductCreate(name='키링',category_id=category,product_type=kind,seasons=[],details={'included_items':'고리 1개','required_tools':'가위','difficulty':'beginner'}))
    assert p['seasons']==[] and p['product_type']==kind
    def option(axis, type_, code):
        return store.create_option_value(OptionValueCreate(kind=axis,product_type=type_,name='기본',code=code,is_active=True,sort_order=0))
    a=option('color','apparel','A'); c=option('color',kind,'B'); s=option('size',kind,'S')
    with pytest.raises(HTTPException) as mismatch:
        store.create_sku(SkuCreate(product_id=p['id'],color_id=a['id'],size_id=s['id'],reorder_point=0))
    assert mismatch.value.status_code==422
    sku=store.create_sku(SkuCreate(product_id=p['id'],color_id=c['id'],size_id=s['id'],reorder_point=0))
    assert sku['color']==sku['size']=='기본'
    with pytest.raises(HTTPException) as immutable:
        store.update_product(p['id'],ProductUpdate(name='new',category_id='tops-tee',product_type='apparel',seasons=['SP'],version=0))
    assert immutable.value.status_code==409
    with store.transaction() as db:
        projected=PublicCatalog.product(db,p['id'],False)
    assert projected['product_type']==kind and projected['details']['included_items']=='고리 1개'
    assert store.get()['products'][0]['product_type']==kind


def test_nonapparel_seasons_and_category_mismatch_rejected(tmp_path):
    store=CatalogStore(tmp_path/'bad.sqlite3')
    for category,seasons in [('tops-tee',[]),('accessory-general',['SP'])]:
        with pytest.raises((HTTPException,ValueError)):
            store.create_product(ProductCreate(name='bad',category_id=category,product_type='accessory',seasons=seasons))

def test_v19_migration_backup_rollback_and_preservation(tmp_path, monkeypatch):
    import sqlite3
    import app.inventory as inventory
    path=tmp_path/'old.sqlite3'
    original=inventory.migrate_product_types
    monkeypatch.setattr(inventory,'migrate_product_types',lambda db: db.execute('PRAGMA user_version=20'))
    store=CatalogStore(path)
    with store.transaction() as db:
        db.execute("INSERT INTO products(id,name,category,description,version,internal_name,category_id,seasons,details) VALUES('old','Old','상의','preserve',2,'OLD-NAME','tops-tee','[\"SP\"]','{}')")
        db.execute("INSERT INTO option_values(id,kind,name,name_key,code) VALUES('old-option','color','Original','original','OLD')")
        db.execute('PRAGMA user_version=19')
    with sqlite3.connect(path) as db:
        schema=db.execute('SELECT name,sql FROM sqlite_master ORDER BY name').fetchall()
        product=db.execute('SELECT * FROM products').fetchone()
        option=db.execute('SELECT * FROM option_values').fetchone()
    def fail(db):
        original(db)
        raise RuntimeError('synthetic failure')
    monkeypatch.setattr(inventory,'migrate_product_types',fail)
    with pytest.raises(RuntimeError):
        with store.transaction(): pass
    with sqlite3.connect(path) as db:
        assert db.execute('PRAGMA user_version').fetchone()[0]==19
        assert db.execute('SELECT name,sql FROM sqlite_master ORDER BY name').fetchall()==schema
    backup=next(tmp_path.glob('*.pre-v20-*.bak'))
    with sqlite3.connect(backup) as db:
        assert db.execute('SELECT * FROM products').fetchone()==product
    monkeypatch.setattr(inventory,'migrate_product_types',original)
    for _ in range(2):
        with store.transaction() as db:
            assert tuple(db.execute('SELECT * FROM products').fetchone())==(*product,'apparel')
            assert tuple(db.execute('SELECT * FROM option_values').fetchone())==(*option,'apparel')
            assert db.execute('PRAGMA user_version').fetchone()[0]==22
            assert not db.execute('PRAGMA foreign_key_check').fetchall()

from test_customer import customer
from test_sales_orders import orders
from test_order_reviews import purchased

@pytest.mark.parametrize('product_type',['accessory','diy_kit'])
def test_customer_order_and_review_metadata_preserves_snapshots(purchased,product_type):
    c,store,auth,_,_,pid,sku,oid,lid,base=purchased
    with store.transaction() as db:
        before=tuple(db.execute('SELECT product_name,color,size FROM sales_order_lines WHERE id=?',(lid,)).fetchone())
        db.execute('UPDATE products SET product_type=? WHERE id=?',(product_type,pid))
    order=c.get('/api/v1/customer/sales-orders/'+oid,headers=auth).json()['lines'][0]
    review=c.get(base,headers=auth).json()['lines'][0]
    assert order['product_type']==review['product_type']==product_type
    assert tuple(order[k] for k in ['product_name','color','size'])==before
    assert tuple(review[k] for k in ['product_name','color','size'])==before
    mine=c.get('/api/v1/customer/reviews?kind=available',headers=auth)
    assert mine.status_code==200, mine.text
    assert mine.json()['items'][0]['product_type']==product_type

@pytest.mark.parametrize('detail',[{'included_items':'x'*2001},{'required_tools':'x'*1001},{'difficulty':'expert'},{'difficulty':None}])
def test_typed_detail_limits(detail):
    with pytest.raises(ValueError):
        ProductCreate(name='bad',category_id='diy-kit-general',product_type='diy_kit',details=detail)


def test_new_type_category_child_inheritance_and_option_uniqueness(tmp_path):
    from app.inventory import CategoryCreate, OptionValueUpdate
    store=CatalogStore(tmp_path/'categories.sqlite3')
    child=store.create_category(CategoryCreate(name='Custom kit',code='CUSTOMKIT',parent_id='diy-kit',sort_order=0,is_active=True))
    assert child['product_type']=='diy_kit'
    p=store.create_product(ProductCreate(name='Kit',category_id=child['id'],product_type='diy_kit'))
    assert p['seasons']==[]
    value=store.create_option_value(OptionValueCreate(kind='color',product_type='diy_kit',name='Default',code='DEFAULTK',is_active=True,sort_order=0))
    updated=store.update_option_value(value['id'],OptionValueUpdate(name='New design',is_active=True,sort_order=0,version=0))
    assert updated['product_type']=='diy_kit'
    with pytest.raises(HTTPException) as duplicate:
        store.create_option_value(OptionValueCreate(kind='color',product_type='diy_kit',name='New design',code='DEFAULTK2',is_active=True,sort_order=0))
    assert duplicate.value.status_code==409


def test_category_projection_keeps_type_for_dependent_navigation(tmp_path):
    store=CatalogStore(tmp_path/'navigation.sqlite3')
    rows={c['id']:c for c in PublicCatalog(store).listing(public=False)['categories']}
    assert rows['diy-kit']['product_type']==rows['diy-kit-general']['product_type']=='diy_kit'
    assert rows['accessory']['product_type']==rows['accessory-general']['product_type']=='accessory'
    assert rows['tops-tee']['product_type']=='apparel'
