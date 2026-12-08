"""Import normalized synthetic orders and prepare their SKU review in one transaction."""

from collections import defaultdict
from sqlite3 import Connection

from pydantic import BaseModel, ConfigDict

from .external_order_import import DemoExternalOrderLine, ExternalOrderStore, Identifier, ImportDecision
from .external_sku_evidence import (
    DemoChannel, DemoEvidenceRef, DemoEvidenceSource, DemoSkuEvidenceInput, DemoSkuOrderKey, ExternalOptionId,
    bind_demo_order_codes, initialize_demo_sku_evidence, latest_evidence, record_demo_sku_evidence_in_transaction,
)
from .external_sku_review import AccountSkuCandidates
from .inventory import CatalogStore


class DemoOrderImportItem(BaseModel):
    model_config = ConfigDict(extra='forbid', frozen=True)
    line: DemoExternalOrderLine
    external_product_id: Identifier
    external_option_id: ExternalOptionId = ''


class DemoOrderImportBatch(BaseModel):
    model_config = ConfigDict(extra='forbid', frozen=True)
    channel: DemoChannel
    seller_account_id: Identifier
    source: DemoEvidenceSource
    source_ref: DemoEvidenceRef
    items: tuple[DemoOrderImportItem, ...]


def import_demo_orders(catalog: CatalogStore, batch: DemoOrderImportBatch,
                       verified_candidates: AccountSkuCandidates) -> tuple[ImportDecision, ...]:
    """Use account-scoped candidates supplied by the trusted server, independently of order data."""
    with catalog.transaction() as db:
        return import_demo_orders_in_transaction(catalog, db, batch, verified_candidates)


def import_demo_orders_in_transaction(catalog: CatalogStore, db: Connection, batch: DemoOrderImportBatch,
                                      verified_candidates: AccountSkuCandidates) -> tuple[ImportDecision, ...]:
    seller = (batch.channel, batch.seller_account_id)
    codes_by_item = {}
    for item in batch.items:
        if (item.line.channel, item.line.seller_account_id) != seller:
            raise ValueError('Each item must belong to the verified seller account.')
        if item.line.sku_id is not None:
            raise ValueError('Imported items need SKU review before assignment.')
        codes = (item.external_product_id, item.external_option_id)
        if codes_by_item.setdefault(item.line.key, codes) != codes:
            raise ValueError('Order item has conflicting external codes in this batch.')

    results = ExternalOrderStore(catalog, demo=True).apply_in_transaction(db, (item.line for item in batch.items))
    accepted_by_codes: dict[tuple[str, str], set[tuple[str, str]]] = defaultdict(set)
    for item, result in zip(batch.items, results, strict=True):
        if result in ('inserted', 'updated', 'duplicate'):
            accepted_by_codes[codes_by_item[item.line.key]].add((item.line.order_id, item.line.item_key))
    if accepted_by_codes:
        initialize_demo_sku_evidence(db)
    for codes, keys in accepted_by_codes.items():
        code_key = (*seller, *codes)
        items = [DemoSkuOrderKey(order_id=order_id, item_key=item_key) for order_id, item_key in sorted(keys)]
        if latest_evidence(db, code_key) is not None:
            # Use the current review evidence. Replaying orders cannot overwrite it.
            bind_demo_order_codes(db, seller, codes, items)
            continue
        record_demo_sku_evidence_in_transaction(db, seller, DemoSkuEvidenceInput(
            external_product_id=codes[0], external_option_id=codes[1],
            candidate_ids=verified_candidates.get(code_key, ()), source=batch.source,
            source_ref=batch.source_ref, expected_version=0,
        ), items)
    return results
