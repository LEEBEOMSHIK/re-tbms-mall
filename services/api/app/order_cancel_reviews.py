"""Pending customer cancellation reviews in the order transaction."""
from .order_reservations import installed

REVIEWS = 'sales_order_cancel_reviews'


def initialize_reviews(db):
    db.execute(f"""CREATE TABLE IF NOT EXISTS {REVIEWS}(
        request_id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES sales_orders(id),
        state TEXT NOT NULL CHECK(state IN ('pending','dismissed','accepted')),
        requested_at REAL NOT NULL, decided_at REAL, actor_id TEXT)""")
    db.execute(f"""CREATE UNIQUE INDEX IF NOT EXISTS sales_order_cancel_review_pending
        ON {REVIEWS}(order_id) WHERE state='pending'""")
    db.execute(f'CREATE INDEX IF NOT EXISTS sales_order_cancel_review_order ON {REVIEWS}(order_id)')


def latest_review(db, order_id):
    if installed(db, REVIEWS):
        return db.execute(f'SELECT * FROM {REVIEWS} WHERE order_id=? ORDER BY rowid DESC LIMIT 1', (order_id,)).fetchone()
    return None


def pending_review(db, order_id):
    review = latest_review(db,order_id)
    return review if review and review['state']=='pending' else None
