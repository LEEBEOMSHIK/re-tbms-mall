"""Review trusted account-scoped SKU candidates for synthetic external orders."""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from sqlite3 import Connection
from typing import Literal

from .external_order_import import AssignmentResult, OrderLineKey, assign_demo_order_sku, read_demo_sku_assignment
from .inventory import CatalogStore


SellerAccount = tuple[str, str]
AccountSkuCandidates = Mapping[tuple[str, str, str, str], tuple[str, ...]]
ReviewStatus = Literal['ready', 'no_candidate', 'multiple_candidates', 'missing_order', 'missing_sku',
                       'already_linked', 'conflict']


@dataclass(frozen=True)
class DemoOrderSkuCodes:
    key: OrderLineKey
    external_product_id: str
    external_option_id: str = ''


@dataclass(frozen=True)
class DemoSkuReviewRow:
    item: DemoOrderSkuCodes
    candidate_ids: tuple[str, ...]
    linked_sku_id: str | None
    status: ReviewStatus


@dataclass(frozen=True)
class DemoSkuPreview:
    seller: SellerAccount
    rows: tuple[DemoSkuReviewRow, ...]


def review_demo_sku_item(db: Connection, item: DemoOrderSkuCodes, candidates: AccountSkuCandidates) -> DemoSkuReviewRow:
    lookup_key = (*item.key[:2], item.external_product_id, item.external_option_id)
    candidate_ids = tuple(sorted(set(candidates.get(lookup_key, ()))))
    assignment = read_demo_sku_assignment(db, item.key)
    linked_sku_id = assignment['sku_id'] if assignment is not None and assignment['is_linked'] else None

    status: ReviewStatus
    if assignment is None:
        status = 'missing_order'
    elif not candidate_ids:
        status = 'no_candidate'
    elif len(candidate_ids) > 1:
        status = 'multiple_candidates'
    elif not db.execute('SELECT 1 FROM skus WHERE id=?', candidate_ids).fetchone():
        status = 'missing_sku'
    elif linked_sku_id is None:
        status = 'ready'
    else:
        status = 'already_linked' if linked_sku_id == candidate_ids[0] else 'conflict'
    return DemoSkuReviewRow(item, candidate_ids, linked_sku_id, status)


def preview_demo_skus(catalog: CatalogStore, seller: SellerAccount, items: Iterable[DemoOrderSkuCodes],
                      candidates: AccountSkuCandidates) -> DemoSkuPreview:
    items = tuple(items)
    if any(item.key[:2] != seller for item in items):
        raise ValueError('Preview items must belong to the selected seller account.')
    if len({item.key for item in items}) != len(items):
        raise ValueError('Preview items must have unique order line keys.')
    with catalog.transaction() as db:
        return DemoSkuPreview(seller, tuple(review_demo_sku_item(db, item, candidates) for item in items))


def apply_demo_sku_approvals(catalog: CatalogStore, preview: DemoSkuPreview,
                             approved_keys: Iterable[OrderLineKey],
                             candidates: AccountSkuCandidates) -> tuple[AssignmentResult, ...]:
    keys = tuple(approved_keys)
    if len(set(keys)) != len(keys):
        raise ValueError('Approved order line keys must be unique.')
    ready = {row.item.key: row for row in preview.rows if row.status == 'ready' and row.item.key[:2] == preview.seller}
    if any(key not in ready for key in keys):
        raise ValueError('Each approved order line must be ready in the preview.')
    if not keys:
        return ()

    with catalog.transaction() as db:
        reviewed = [review_demo_sku_item(db, ready[key].item, candidates) for key in keys]
        if any(row.status not in ('ready', 'already_linked') or row.candidate_ids != ready[row.item.key].candidate_ids
               for row in reviewed):
            raise ValueError('Selected SKU candidates or assignments changed after preview.')
        results = tuple(assign_demo_order_sku(db, row.item.key, row.candidate_ids[0]) for row in reviewed)
        if any(result not in ('assigned', 'unchanged') for result in results):
            raise ValueError('Selected SKU candidates or assignments changed during approval.')
        return results
