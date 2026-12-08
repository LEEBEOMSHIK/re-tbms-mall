"""Authenticated, delivered-order review writes using the existing review ledger."""
from datetime import datetime, timezone
import hashlib
import json
from uuid import UUID
from typing import Literal

from fastapi import Depends, Header, HTTPException, Response, Query
from pydantic import Field

from .reviews import ReviewCreate, ReviewStore
from .sales_orders import SalesOrderStore


class OrderReviewWrite(ReviewCreate):
    # None creates; a version updates the customer's existing product review.
    version: int | None = Field(ge=0, le=2_147_483_647)


class OrderReviewStore:
    def __init__(self, catalog):
        self.orders = SalesOrderStore(catalog)

    @staticmethod
    def order(db, order_id, customer_id):
        order = db.execute('SELECT * FROM sales_orders WHERE id=? AND customer_id=?',
                           (order_id, customer_id)).fetchone()
        if order is None:
            raise HTTPException(404, 'Order not found.')
        return order

    @staticmethod
    def eligible(order):
        return (order['status'] in ('confirmed', 'closed')
                and order['payment_status'] == 'succeeded'
                and order['fulfillment_status'] == 'delivered')

    @classmethod
    def context(cls, db, order):
        rows = db.execute('''SELECT l.id,l.product_name,l.color,l.size,p.product_type,p.id AS product_id
            FROM sales_order_lines l LEFT JOIN skus s ON s.id=l.sku_id
            LEFT JOIN products p ON p.id=s.product_id
            WHERE l.order_id=? ORDER BY l.position''', (order['id'],)).fetchall()
        result = []
        eligible = cls.eligible(order)
        for line in rows:
            review = db.execute('''SELECT * FROM product_reviews
                WHERE customer_id=? AND product_id=? AND deleted=0''',
                (order['customer_id'], line['product_id'])).fetchone()
            reason = ('product_unavailable' if line['product_id'] is None
                      else 'delivery_required' if not eligible else None)
            result.append({'line_id': line['id'], 'product_id': line['product_id'],
                           'product_name': line['product_name'], 'color': line['color'],
                           'size': line['size'], 'product_type': line['product_type'] or 'apparel', 'eligible': reason is None, 'reason': reason,
                           'review': ReviewStore.owned_row(review) if review else None})
        return {'order_id': order['id'], 'lines': result}

    def get(self, order_id, customer_id):
        with self.orders.transaction() as db:
            return self.context(db, self.order(db, order_id, customer_id))

    def list_mine(self, customer_id, kind, page):
        with self.orders.transaction() as db:
            # Only server-confirmed, owned delivered purchases can supply an edit target.
            cte = """WITH purchases AS (
              SELECT l.id AS line_id,o.id AS order_id,l.product_name,l.color,l.size,s.product_id,product.product_type,
                ROW_NUMBER() OVER(PARTITION BY s.product_id ORDER BY o.created_at DESC,o.id,l.position) AS rank
              FROM sales_orders o JOIN sales_order_lines l ON l.order_id=o.id JOIN skus s ON s.id=l.sku_id JOIN products product ON product.id=s.product_id
              WHERE o.customer_id=? AND o.status IN ('confirmed','closed')
              AND o.payment_status='succeeded' AND o.fulfillment_status='delivered') """
            if kind == 'written':
                query = """FROM product_reviews r LEFT JOIN purchases p ON p.product_id=r.product_id AND p.rank=1
                  JOIN products product ON product.id=r.product_id WHERE r.customer_id=? AND r.deleted=0"""
                columns = "r.*,p.order_id,p.line_id,COALESCE(p.product_name,product.name) AS product_name,p.color,p.size,product.product_type"
                ordering = 'r.updated_at DESC,r.id'
            else:
                query = """FROM purchases p LEFT JOIN product_reviews r ON r.product_id=p.product_id AND r.customer_id=? AND r.deleted=0
                  WHERE p.rank=1 AND r.id IS NULL"""
                columns = 'p.*'
                ordering = 'p.order_id DESC,p.line_id'
            args=(customer_id,customer_id)
            total=db.execute(cte+'SELECT COUNT(*) '+query,args).fetchone()[0]
            rows=db.execute(cte+'SELECT '+columns+' '+query+' ORDER BY '+ordering+' LIMIT 20 OFFSET ?',(*args,(page-1)*20)).fetchall()
            items=[{'order_id':r['order_id'],'line_id':r['line_id'],'product_id':r['product_id'],
              'product_name':r['product_name'],'product_type':r['product_type'],'color':r['color'] or '', 'size':r['size'] or '',
              'review':ReviewStore.owned_row(r) if kind=='written' else None} for r in rows]
            return {'items':items,'total':total,'page':page,'page_size':20,'kind':kind}

    def save(self, order_id, line_id, customer, body):
        # The same writer lock covers the order check, duplicate/version checks,
        # review write and history record. No client product/customer IDs are trusted.
        with self.orders.transaction() as db:
            order = self.order(db, order_id, customer['id'])
            line = db.execute('''SELECT p.id AS product_id FROM sales_order_lines l
                LEFT JOIN skus s ON s.id=l.sku_id LEFT JOIN products p ON p.id=s.product_id
                WHERE l.order_id=? AND l.id=?''', (order_id, line_id)).fetchone()
            if line is None:
                raise HTTPException(404, 'Order item not found.')
            if not self.eligible(order) or line['product_id'] is None:
                raise HTTPException(403, 'Only a delivered purchased item can be reviewed.')
            product_id = line['product_id']
            fingerprint = hashlib.sha256(json.dumps({
                'scope': 'order-review', 'customer_id': customer['id'],
                'order_id': order_id, 'line_id': line_id, **body.model_dump(),
                'rating': int(body.rating) if body.rating.is_integer() else body.rating,
            }, sort_keys=True).encode()).hexdigest()
            row = db.execute('SELECT * FROM product_reviews WHERE id=?', (body.id,)).fetchone()
            if row is not None:
                if row['customer_id'] != customer['id'] or row['product_id'] != product_id:
                    raise HTTPException(409, 'Review identifier is not available.')
                if row['deleted']:
                    raise HTTPException(409, 'Review was deleted.')
                if row['request_hash'] == fingerprint:
                    return self.context(db, order)
            now = datetime.now(timezone.utc).isoformat()
            if body.version is None:
                if row is not None or db.execute('''SELECT id FROM product_reviews
                    WHERE product_id=? AND customer_id=? AND deleted=0''',
                    (product_id, customer['id'])).fetchone() is not None:
                    raise HTTPException(409, 'A product review already exists. Edit it instead.')
                # Public reviews must not expose the customer's full account name.
                name = (customer.get('display_name') or '').strip()
                author = name[:1] + '**' if name else '구매 고객'
                db.execute('''INSERT INTO product_reviews
                    (id,product_id,customer_id,purchase_reference,author_label,rating,body,
                     created_at,updated_at,request_hash) VALUES(?,?,?,?,?,?,?,?,?,?)''',
                    (body.id, product_id, customer['id'], f'{order_id}:{line_id}', author,
                     body.rating, body.body, now, now, fingerprint))
                action = 'created'
            else:
                if row is None:
                    raise HTTPException(404, 'Review not found.')
                if row['version'] != body.version:
                    raise HTTPException(409, 'Review changed. Reload before saving.')
                # Leave moderation visibility and the administrator's reply intact.
                db.execute('''UPDATE product_reviews SET rating=?,body=?,version=version+1,
                    updated_at=?,request_hash=? WHERE id=?''',
                    (body.rating, body.body, now, fingerprint, body.id))
                action = 'updated'
            saved = db.execute('SELECT * FROM product_reviews WHERE id=?', (body.id,)).fetchone()
            ReviewStore.history(db, saved, action, '', customer['id'])
            return self.context(db, order)


def register_order_review_routes(app, catalog, customers):
    store = OrderReviewStore(catalog)

    def customer(authorization: str | None = Header(default=None)):
        return customers.authenticate(authorization)

    @app.get('/api/v1/customer/reviews')
    def mine(response: Response, kind: Literal['written','available']='written',
             page: int=Query(default=1,ge=1,le=10000),who=Depends(customer)):
        response.headers['Cache-Control']='no-store'
        return store.list_mine(who['id'],kind,page)

    @app.get('/api/v1/customer/sales-orders/{order_id}/reviews')
    def context(order_id: UUID, response: Response, who=Depends(customer)):
        response.headers['Cache-Control'] = 'no-store'
        return store.get(str(order_id), who['id'])

    @app.put('/api/v1/customer/sales-orders/{order_id}/reviews/{line_id}')
    def save(order_id: UUID, line_id: UUID, body: OrderReviewWrite,
             response: Response, who=Depends(customer)):
        response.headers['Cache-Control'] = 'no-store'
        return store.save(str(order_id), str(line_id), who, body)
