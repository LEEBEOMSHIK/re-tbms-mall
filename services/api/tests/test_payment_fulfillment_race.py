"""Exercise delayed provider replies through the ordinary order workflow endpoints."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from threading import Event, Lock
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from app import order_cancellation, sales_fulfillment
from app.inventory import CatalogStore
from app.order_payment_recovery import PaymentResult, ProviderUnavailable, mark_payment_submitted
from app.sales_orders import SalesOrderStore
from support_launch_rehearsal import make_fixture


class DelayedProvider:
    def __init__(self):
        self.lookup_started = Event()
        self.release_lookup = Event()
        self.duplicate_lookup_started = Event()
        self.release_duplicate_lookup = Event()
        self.lookup_count = 0
        self.refund_started = Event()
        self.release_refund = Event()
        self.approval = None
        self.calls = []
        self.refunds = {}
        self.lock = Lock()

    def lookup(self, order_id):
        with self.lock:
            self.lookup_count += 1
            first = self.lookup_count == 1
        started = self.lookup_started if first else self.duplicate_lookup_started
        release = self.release_lookup if first else self.release_duplicate_lookup
        started.set()
        assert release.wait(12), 'Approval lookup was not released'
        assert self.approval.order_id == order_id
        return self.approval

    def cancel(self, order_id, reference, amount, key):
        entry = (order_id, reference, amount)
        with self.lock:
            first = key not in self.refunds
            self.calls.append((key, entry))
            assert self.refunds.setdefault(key, entry) == entry
        if first:
            self.refund_started.set()
            assert self.release_refund.wait(12), 'Refund response was not released'
            raise ProviderUnavailable()
        return True


@pytest.fixture
def transaction_case(tmp_path, monkeypatch):
    for name in ('STORE_ADMIN_TOKEN', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'CUSTOMER_WEB_ORIGIN'):
        monkeypatch.delenv(name, raising=False)
    provider = DelayedProvider()
    app, fixture = make_fixture(tmp_path, 'http://127.0.0.1:3100', payment_provider=provider)
    orders = SalesOrderStore(CatalogStore(tmp_path / 'catalog.sqlite3'))
    with TestClient(app) as client:
        yield client, fixture, orders, provider


def shipment(action, version, **fields):
    return {'action': action, 'version': version, 'request_id': str(uuid4()), **fields}


@pytest.mark.parametrize('winner', ['cancellation', 'dispatch', 'late_approval'])
def test_delayed_approval_and_fulfillment_race(transaction_case, monkeypatch, winner):
    client, fixture, orders, provider = transaction_case
    staff = {'Authorization': 'Bearer ' + fixture['admin_token']}
    customer = {'Authorization': 'Bearer ' + fixture['customer_token']}
    sku = fixture['sku_id']
    root = '/api/v1/customer'
    draft = client.post(root + '/checkouts', headers=customer, json={
        'source': 'direct', 'quantity': 2, 'sku_id': sku, 'request_id': str(uuid4()),
    })
    assert draft.status_code == 200, draft.text
    response = client.post(f"{root}/checkouts/{draft.json()['id']}/payment", headers=customer, json={
        'version': 0, 'request_id': str(uuid4()), 'shipping': fixture['shipping'],
        'expected_lines': {sku: 12000}, 'expected_goods_total': 24000, 'expected_shipping_total': 3000,
    })
    assert response.status_code == 200, response.text
    order = response.json()
    order_id = order['id']
    admin_path = '/api/v1/admin/sales-orders/' + order_id
    customer_path = root + '/sales-orders/' + order_id
    amount = 27000
    reference = 'synthetic:approval-' + winner
    assert order['grand_total'] == amount

    mark_payment_submitted(orders, order_id, synthetic=True)
    created_at = datetime.fromisoformat(order['created_at']).timestamp()
    expires_at = (created_at + orders.clock()) / 2
    assert created_at < expires_at < orders.clock()
    with orders.transaction() as db:
        db.execute('UPDATE order_reservations SET expires_at=? WHERE order_id=?', (expires_at, order_id))
    approved_at = expires_at if winner == 'late_approval' else created_at
    provider.approval = PaymentResult('approved', order_id, amount, 'KRW', reference, approved_at)

    def admin_post(action, body=None):
        return client.post(admin_path + '/' + action, headers=staff, json=body)

    def cancel_command(version):
        return {'request_id': str(uuid4()), 'version': version, 'reason': 'customer_request'}

    dispatch_started, release_dispatch, cancel_started = Event(), Event(), Event()
    with ThreadPoolExecutor(max_workers=3) as pool:
        try:
            lookup = pool.submit(admin_post, 'payment-recovery')
            assert provider.lookup_started.wait(12)
            pending = client.get(customer_path, headers=customer).json()
            assert pending['payment_status'] == 'unknown'
            assert pending['reservation']['status'] == 'held'
            assert not pending['can_cancel']
            assert admin_post('cancellation', cancel_command(0)).status_code == 409
            assert admin_post('fulfillment', shipment('prepare', 0)).status_code == 409
            assert admin_post('fulfillment', shipment('dispatch', 0)).status_code == 409
            assert client.post(customer_path + '/paid-cancellation', headers=customer,
                               json={'request_id': str(uuid4())}).status_code == 409
            assert not provider.calls
            held = orders.catalog.get()['skus'][0]
            assert (held['on_hand'], held['reserved_quantity'], held['available_quantity']) == (4, 2, 2)

            if winner != 'late_approval':
                duplicate = pool.submit(admin_post, 'payment-recovery')
                assert provider.duplicate_lookup_started.wait(12)

            provider.release_lookup.set()
            if winner == 'late_approval':
                assert provider.refund_started.wait(12)
                assert admin_post('cancellation', cancel_command(0)).status_code == 409
                assert admin_post('fulfillment', shipment('dispatch', 0)).status_code == 409
                replay = admin_post('payment-recovery')
                assert replay.status_code == 200 and replay.json()['state'] == 'cancelled'
                provider.release_refund.set()
                first = lookup.result(timeout=12)
                assert first.status_code == 200 and first.json()['state'] == 'cancelled'
                assert admin_post('payment-recovery').json()['state'] == 'cancelled'
            else:
                approved = lookup.result(timeout=12)
                assert approved.status_code == 200 and approved.json()['state'] == 'approved'
                allocated = orders.catalog.get()['skus'][0]
                assert (allocated['on_hand'], allocated['allocated_quantity']) == (4, 2)
                assert admin_post('fulfillment', shipment('prepare', 0)).status_code == 200
                assert admin_post('fulfillment', shipment('register', 1, carrier='합성택배',
                                                          tracking_number='001245')).status_code == 200
                cancel = cancel_command(2)
                dispatch = shipment('dispatch', 2)
                if winner == 'cancellation':
                    cancelled = pool.submit(admin_post, 'cancellation', cancel)
                    assert provider.refund_started.wait(12)
                    assert admin_post('fulfillment', dispatch).status_code == 409
                    provider.release_duplicate_lookup.set()
                    assert duplicate.result(timeout=12).status_code == 409
                    refund = admin_post('cancellation', {'action': 'check'})
                    assert refund.status_code == 200 and refund.json()['refunded_amount'] == amount
                    provider.release_refund.set()
                    assert cancelled.result(timeout=12).json() == refund.json()
                    assert admin_post('cancellation', cancel).json() == refund.json()
                else:
                    deduct = sales_fulfillment.deduct_order_stock
                    cancel_order = order_cancellation.cancel_before_dispatch

                    def pause_dispatch(db, record, now):
                        dispatch_started.set()
                        assert release_dispatch.wait(12)
                        return deduct(db, record, now)

                    def observe_cancellation(*args):
                        cancel_started.set()
                        return cancel_order(*args)

                    monkeypatch.setattr(sales_fulfillment, 'deduct_order_stock', pause_dispatch)
                    monkeypatch.setattr(order_cancellation, 'cancel_before_dispatch', observe_cancellation)
                    shipped = pool.submit(admin_post, 'fulfillment', dispatch)
                    assert dispatch_started.wait(12)
                    cancelled = pool.submit(admin_post, 'cancellation', cancel)
                    assert cancel_started.wait(12)
                    release_dispatch.set()
                    sent = shipped.result(timeout=12)
                    assert sent.status_code == 200 and sent.json()['fulfillment_status'] == 'shipped'
                    assert cancelled.result(timeout=12).status_code == 409
                    provider.release_duplicate_lookup.set()
                    repeated_approval = duplicate.result(timeout=12)
                    assert repeated_approval.status_code == 200 and repeated_approval.json()['state'] == 'approved'
                    assert admin_post('fulfillment', dispatch).json() == sent.json()
                    assert admin_post('fulfillment', dispatch | {'request_id': str(uuid4())}).status_code == 409
                    assert admin_post('cancellation', {'action': 'check'}).status_code == 409
        finally:
            provider.release_lookup.set()
            provider.release_duplicate_lookup.set()
            provider.release_refund.set()
            release_dispatch.set()

    detail = client.get(customer_path, headers=customer).json()
    assert detail['grand_total'] == amount
    assert reference not in str(detail)
    balance = orders.catalog.get()
    on_hand = balance['skus'][0]['on_hand']
    allocations = balance['skus'][0].get('allocated_quantity', 0)
    sales = [row['delta'] for row in balance['movements'] if row['reason_code'] == 'sale']
    labels = [event['label'] for event in detail['events']]
    if winner == 'dispatch':
        assert (on_hand, allocations, sales) == (2, 0, [-2])
        assert detail['payment_status'] == 'succeeded'
        assert detail['shipments'][0]['tracking_number'] == '001245'
        assert labels.count('택배사 인계 확인') == 1
        assert not provider.refunds
    else:
        assert (on_hand, allocations, sales) == (4, 0, [])
        assert detail['payment_status'] == 'cancelled'
        assert detail['shipments'] == []
        if winner == 'cancellation':
            assert detail['cancellation'] == {'state': 'refunded', 'amount': amount, 'refunded_amount': amount}
            assert labels.count('출고 전 전액 환불 확인') == 1
            key = 'pre-dispatch:' + order_id
        else:
            assert detail['payment_recovery'] == 'cancelled'
            assert 'cancellation' not in detail
            assert labels.count('늦은 결제 승인 취소 확인') == 1
            key = 'payment-recovery:' + order_id
        assert provider.refunds == {key: (order_id, reference, amount)}
        assert provider.calls == [(key, (order_id, reference, amount))] * 2
