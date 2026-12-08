import sqlite3
import pytest
from app.reviews import migrate_reviews, migrate_half_star_reviews, review_summary

def test_existing_reviews_history_and_mixed_average_preserved():
    db=sqlite3.connect(':memory:');db.row_factory=sqlite3.Row
    db.execute('PRAGMA foreign_keys=ON')
    db.execute('CREATE TABLE products(id TEXT PRIMARY KEY)')
    db.execute("INSERT INTO products VALUES('p')")
    migrate_reviews(db)
    db.execute("INSERT INTO product_reviews(id,product_id,customer_id,purchase_reference,author_label,rating,body,created_at,updated_at,request_hash) VALUES('r','p','c','o','name',4,'old','now','now','hash')")
    db.execute("INSERT INTO review_history VALUES(1,'r','created','reason','actor','snapshot','now')")
    before=tuple(db.execute('SELECT * FROM product_reviews').fetchone())
    history=tuple(db.execute('SELECT * FROM review_history').fetchone())
    db.commit()
    db.execute('BEGIN IMMEDIATE')
    migrate_half_star_reviews(db)
    db.rollback()
    assert tuple(db.execute('SELECT * FROM product_reviews').fetchone())==before
    assert tuple(db.execute('SELECT * FROM review_history').fetchone())==history
    assert db.execute('PRAGMA user_version').fetchone()[0]==15
    migrate_half_star_reviews(db)
    assert tuple(db.execute('SELECT * FROM product_reviews').fetchone())==before
    assert tuple(db.execute('SELECT * FROM review_history').fetchone())==history
    db.execute("INSERT INTO product_reviews SELECT 'r2',product_id,'c2',purchase_reference,author_label,4.5,body,hidden,deleted,reply,version,created_at,updated_at,request_hash FROM product_reviews WHERE id='r'")
    assert review_summary(db,'p')=={'review_count':2,'average_rating':4.3}
    for invalid in [0,0.1,4.7,5.5]:
        with pytest.raises(sqlite3.IntegrityError):db.execute('UPDATE product_reviews SET rating=? WHERE id=?',(invalid,'r2'))
    db.execute("UPDATE product_reviews SET hidden=1 WHERE id='r2'")
    assert review_summary(db,'p')=={'review_count':1,'average_rating':4.0}
    assert not db.execute('PRAGMA foreign_key_check').fetchall()

def test_migration_backup_and_failure_rollback(tmp_path, monkeypatch):
    import app.inventory as inventory
    path=tmp_path/'catalog.sqlite3'
    store=inventory.CatalogStore(path)
    with store.transaction(): pass
    with sqlite3.connect(path) as db: db.execute('PRAGMA user_version=18')
    with sqlite3.connect(path) as db: before=db.execute("SELECT name,sql FROM sqlite_master ORDER BY name").fetchall()
    original=inventory.migrate_half_star_reviews
    def fail(db):
        original(db)
        raise RuntimeError('synthetic migration failure')
    monkeypatch.setattr(inventory,'migrate_half_star_reviews',fail)
    with pytest.raises(RuntimeError):
        with store.transaction(): pass
    with sqlite3.connect(path) as db:
        assert db.execute('PRAGMA user_version').fetchone()[0]==18
        assert db.execute("SELECT name,sql FROM sqlite_master ORDER BY name").fetchall()==before
    backups=list(tmp_path.glob('*.pre-v19-*.bak'))
    assert backups
    with sqlite3.connect(backups[0]) as db: assert db.execute('PRAGMA user_version').fetchone()[0]==18
    monkeypatch.setattr(inventory,'migrate_half_star_reviews',original)
    with store.transaction() as db: assert db.execute('PRAGMA user_version').fetchone()[0]==22
