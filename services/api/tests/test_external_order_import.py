from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.external_order_import import ExternalOrderLine, ExternalOrderStore
from app.inventory import CatalogStore


AT = datetime(2026, 11, 25, 15, 30, tzinfo=timezone.utc)


def line(**values):
    return ExternalOrderLine(**({'channel': 'coupang', 'seller_account_id': 'qa-seller',
                                 'order_id': '0001', 'item_key': 'box-1-001',
                                 'quantity': 3, 'goods_amount': 31_000, 'source_updated_at': AT} | values))


@pytest.fixture
def catalog(tmp_path):
    return CatalogStore(tmp_path / 'external-orders.sqlite3')


@pytest.fixture
def store(catalog):
    return ExternalOrderStore(catalog)


def test_new_replay_and_account_order_shipment_boundaries(store):
    first = line()
    other_lines = [line(seller_account_id='other'), line(channel='smartstore'), line(order_id='0002'),
                   line(item_key='box-2-001')]
    assert store.apply([first, *other_lines]) == ('inserted',) * 5
    assert store.apply([first, *other_lines]) == ('duplicate',) * 5
    assert store.get(*first.key) == first
    assert all(store.get(*item.key) == item for item in other_lines)


def test_newer_partial_cancel_survives_older_snapshot_and_replay(store):
    first = line()
    cancel = line(source_updated_at=AT + timedelta(hours=2), canceled_quantity=1, canceled_amount=9_000)
    assert store.apply([cancel]) == ('inserted',)
    assert store.apply([first, cancel]) == ('stale', 'duplicate')
    latest = store.get(*first.key)
    assert latest.remaining_quantity == 2
    assert latest.amount_after_cancellation == 22_000


def test_unknown_canceled_amount_is_distinct_from_zero(store):
    unknown = line(canceled_quantity=1)
    known_zero = line(canceled_quantity=1, canceled_amount=0, source_updated_at=AT + timedelta(seconds=1))
    assert store.apply([unknown]) == ('inserted',)
    assert store.get(*unknown.key).remaining_quantity == 2
    assert store.get(*unknown.key).amount_after_cancellation is None
    assert store.apply([known_zero]) == ('updated',)
    assert store.get(*unknown.key).amount_after_cancellation == 31_000


def test_equal_instants_and_unknown_ordering_do_not_overwrite(store):
    first = line()
    korean_time = AT.astimezone(timezone(timedelta(hours=9)))
    assert store.get(*first.key) is None
    assert store.apply([first, line(source_updated_at=korean_time)]) == ('inserted', 'duplicate')
    assert store.apply([line(source_updated_at=korean_time, canceled_quantity=1),
                        line(source_updated_at=None, canceled_quantity=1)]) == ('conflict', 'conflict')
    assert store.get(*first.key) == first


def test_newer_inconsistent_original_or_confirmed_cancellation_is_held(store):
    first = line(canceled_quantity=1, canceled_amount=9_000)
    later = AT + timedelta(days=1)
    assert store.apply([first]) == ('inserted',)
    assert store.apply([line(source_updated_at=later), line(source_updated_at=later, quantity=4),
                        line(source_updated_at=later, canceled_quantity=1),
                        line(source_updated_at=later, canceled_quantity=1, canceled_amount=1)]) == ('conflict',) * 4
    assert store.get(*first.key) == first


def test_timestamp_bootstrap_and_newer_identical_snapshot_update_watermark(store):
    first = line(source_updated_at=None)
    second = line()
    third = line(source_updated_at=AT + timedelta(minutes=2))
    unknown_ordering = line(source_updated_at=AT - timedelta(seconds=1), canceled_quantity=1)
    assert store.apply([first]) == ('inserted',)
    assert store.apply([unknown_ordering]) == ('conflict',)
    assert store.apply([third, second]) == ('updated', 'updated')
    assert store.apply([line(source_updated_at=AT + timedelta(minutes=1), canceled_quantity=1)]) == ('stale',)
    assert store.get(*first.key) == third


@pytest.mark.parametrize('reverse', [False, True])
def test_new_same_time_conflicting_lines_are_held_in_both_directions(store, reverse):
    initial = line()
    partial = line(canceled_quantity=1, canceled_amount=9_000)
    snapshots = [partial, initial] if reverse else [initial, partial]
    independent = line(item_key='independent')
    assert store.apply([*snapshots, independent]) == ('conflict', 'conflict', 'inserted')
    assert store.get(*initial.key) is None
    assert store.get(*independent.key) == independent


def test_same_time_batch_conflict_retains_existing_snapshot(store):
    current = line(source_updated_at=AT - timedelta(minutes=1))
    assert store.apply([current]) == ('inserted',)
    assert store.apply([line(canceled_quantity=1), line(canceled_quantity=2)]) == ('conflict', 'conflict')
    assert store.get(*current.key) == current


def test_reversed_first_batch_does_not_hide_a_cancellation_regression(store):
    confirmed = line(canceled_quantity=1, canceled_amount=9_000)
    inconsistent = line(source_updated_at=AT + timedelta(minutes=1))
    assert store.apply([inconsistent, confirmed]) == ('conflict', 'inserted')
    assert store.get(*confirmed.key) == confirmed


def test_undated_item_in_first_batch_cannot_preempt_dated_item(store):
    undated = line(source_updated_at=None)
    dated = line(canceled_quantity=1)
    assert store.apply([undated, dated]) == ('conflict', 'inserted')
    assert store.get(*dated.key) == dated


def test_unknown_later_amount_never_erases_known_lower_bound(store):
    first = line(canceled_quantity=1, canceled_amount=9_000)
    second = line(canceled_quantity=2, source_updated_at=AT + timedelta(minutes=1))
    conflicting = line(canceled_quantity=2, canceled_amount=8_000, source_updated_at=AT + timedelta(minutes=2))
    resolved = line(canceled_quantity=2, canceled_amount=19_000, source_updated_at=AT + timedelta(minutes=3))
    assert store.apply([first, second, conflicting]) == ('inserted', 'updated', 'conflict')
    assert store.get(*first.key).amount_after_cancellation is None
    assert store.apply([resolved]) == ('updated',)
    assert store.get(*first.key).amount_after_cancellation == 12_000


@pytest.mark.parametrize('invalid', [{'quantity': '3'}, {'quantity': True}, {'quantity': 2**63}, {'canceled_quantity': 4},
                                     {'canceled_quantity': 1, 'canceled_amount': 31_001}, {'canceled_amount': 1},
                                     {'source_updated_at': AT.replace(tzinfo=None)}, {'buyer_name': 'synthetic'}])
def test_rejects_unconfirmed_input_and_overflow(invalid):
    with pytest.raises(ValidationError):
        line(**invalid)


def test_concurrent_replay_inserts_once(catalog):
    item = line()
    with ThreadPoolExecutor(max_workers=4) as pool:
        outcomes = list(pool.map(lambda _: ExternalOrderStore(catalog).apply([item]), range(6)))
    assert outcomes.count(('inserted',)) == 1
    assert outcomes.count(('duplicate',)) == 5


def test_batch_storage_failure_rolls_back_prior_change(store, catalog):
    first = line()
    store.apply([first])
    with catalog.transaction() as db:
        db.execute("""CREATE TRIGGER reject_qa_line BEFORE INSERT ON external_order_lines
            WHEN NEW.item_key = 'reject-qa' BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END""")
    update = line(source_updated_at=AT + timedelta(seconds=1), canceled_quantity=1)
    with pytest.raises(HTTPException) as error:
        store.apply([update, line(item_key='reject-qa')])
    assert error.value.status_code == 503
    assert store.get(*first.key) == first
