"""Apply verified external order snapshots without changing storefront orders or inventory."""

from collections.abc import Iterable
from datetime import datetime, timezone
from sqlite3 import Connection
from typing import Annotated, Literal, Self

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from .inventory import CatalogStore


Identifier = Annotated[str, StringConstraints(min_length=1, max_length=160, pattern=r'^\S+$')]
Channel = Annotated[str, StringConstraints(pattern=r'^[a-z0-9][a-z0-9_-]{0,39}$')]
NonnegativeInteger = Annotated[int, Field(ge=0, le=2**63 - 1)]
PositiveInteger = Annotated[int, Field(gt=0, le=2**63 - 1)]
ImportDecision = Literal['inserted', 'updated', 'duplicate', 'stale', 'conflict']
AssignmentResult = Literal['assigned', 'unchanged', 'missing_order', 'missing_sku', 'conflict']
OrderLineKey = tuple[str, str, str, str]


class ExternalOrderLine(BaseModel):
    model_config = ConfigDict(extra='forbid', frozen=True, strict=True)

    channel: Channel
    seller_account_id: Identifier
    order_id: Identifier
    item_key: Identifier
    quantity: PositiveInteger
    goods_amount: NonnegativeInteger
    canceled_quantity: NonnegativeInteger = 0
    canceled_amount: NonnegativeInteger | None = None
    source_updated_at: AwareDatetime | None = None

    @field_validator('source_updated_at')
    @classmethod
    def normalize_source_time(cls, value: datetime | None) -> datetime | None:
        try:
            return value.astimezone(timezone.utc) if value is not None else None
        except OverflowError:
            raise ValueError('Invalid source update time.') from None

    @model_validator(mode='after')
    def validate_cancellation(self) -> Self:
        if self.canceled_quantity > self.quantity:
            raise ValueError('Canceled quantity exceeds the original quantity.')
        if self.canceled_amount is not None and self.canceled_amount > self.goods_amount:
            raise ValueError('Canceled amount exceeds the original goods amount.')
        if self.canceled_quantity == 0 and self.canceled_amount:
            raise ValueError('Canceled amount requires a canceled quantity.')
        return self

    @property
    def key(self) -> OrderLineKey:
        return self.channel, self.seller_account_id, self.order_id, self.item_key

    @property
    def remaining_quantity(self) -> int:
        return self.quantity - self.canceled_quantity

    @property
    def amount_after_cancellation(self) -> int | None:
        if self.canceled_quantity == 0:
            return self.goods_amount
        if self.canceled_amount is None:
            return None
        return self.goods_amount - self.canceled_amount

    @property
    def order_details(self) -> tuple:
        return self.quantity, self.goods_amount

    @property
    def content(self) -> tuple:
        return (*self.order_details, self.canceled_quantity, self.amount_after_cancellation)


class DemoExternalOrderLine(ExternalOrderLine):
    channel: Literal['smartstore', 'coupang']
    ordered_at: AwareDatetime
    sku_id: Identifier | None = None

    @field_validator('ordered_at')
    @classmethod
    def normalize_order_time(cls, value: datetime) -> datetime:
        try:
            return value.astimezone(timezone.utc)
        except OverflowError:
            raise ValueError('Invalid order time.') from None

    @property
    def order_details(self) -> tuple:
        return (*super().order_details, self.ordered_at)


DEMO_ORDER_LINES = 'demo_external_order_lines'
SCHEMA = '''CREATE TABLE IF NOT EXISTS {table} (
    channel TEXT NOT NULL, seller_account_id TEXT NOT NULL, order_id TEXT NOT NULL, item_key TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity > 0), goods_amount INTEGER NOT NULL CHECK(goods_amount >= 0),
    canceled_quantity INTEGER NOT NULL CHECK(canceled_quantity BETWEEN 0 AND quantity),
    canceled_amount INTEGER CHECK(canceled_amount BETWEEN 0 AND goods_amount),
    source_updated_at TEXT,
    confirmed_amount_floor INTEGER NOT NULL CHECK(confirmed_amount_floor BETWEEN 0 AND goods_amount),
    {demo_fields}PRIMARY KEY(channel, seller_account_id, order_id, item_key)
)'''
KEY_MATCH = 'WHERE (channel, seller_account_id, order_id, item_key) = (?, ?, ?, ?)'


def order_table_exists(db, table: str) -> bool:
    return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone() is not None


def read_demo_sku_assignment(db, key: OrderLineKey):
    if not order_table_exists(db, DEMO_ORDER_LINES):
        return None
    return db.execute(f'''SELECT sku_id, EXISTS(SELECT 1 FROM skus WHERE id=line.sku_id) AS is_linked
        FROM {DEMO_ORDER_LINES} AS line {KEY_MATCH}''', key).fetchone()


def assign_demo_order_sku(db, key: OrderLineKey, sku_id: str) -> AssignmentResult:
    row = read_demo_sku_assignment(db, key)
    if row is None:
        return 'missing_order'
    if not db.execute('SELECT 1 FROM skus WHERE id=?', (sku_id,)).fetchone():
        return 'missing_sku'
    if row['is_linked']:
        return 'unchanged' if row['sku_id'] == sku_id else 'conflict'
    db.execute(f'UPDATE {DEMO_ORDER_LINES} SET sku_id=? {KEY_MATCH}', (sku_id, *key))
    return 'assigned'


def load_snapshot(row) -> ExternalOrderLine:
    data = dict(row)
    data.pop('confirmed_amount_floor')
    if data['source_updated_at'] is not None:
        data['source_updated_at'] = datetime.fromisoformat(data['source_updated_at'])
    if 'ordered_at' in data:
        data['ordered_at'] = datetime.fromisoformat(data['ordered_at'])
        return DemoExternalOrderLine.model_validate(data)
    return ExternalOrderLine.model_validate(data)


def decide(previous: ExternalOrderLine, incoming: ExternalOrderLine, confirmed_amount_floor: int) -> ImportDecision:
    current_time, new_time = previous.source_updated_at, incoming.source_updated_at
    original_matches = previous.order_details == incoming.order_details
    unchanged = previous.content == incoming.content
    if new_time is not None and current_time is not None and new_time < current_time:
        return 'stale'
    if new_time is None or new_time == current_time:
        return 'duplicate' if unchanged else 'conflict'
    if current_time is None and not unchanged:
        return 'conflict'
    if (not original_matches or incoming.canceled_quantity < previous.canceled_quantity
            or (incoming.canceled_amount is not None and incoming.canceled_amount < confirmed_amount_floor)
            or (incoming.canceled_quantity == previous.canceled_quantity
                and previous.canceled_amount is not None and incoming.canceled_amount is None
                and incoming.canceled_quantity > 0)):
        return 'conflict'
    return 'updated'


class ExternalOrderStore:
    def __init__(self, catalog: CatalogStore, *, demo: bool = False):
        self.catalog = catalog
        self._table = DEMO_ORDER_LINES if demo else 'external_order_lines'
        self._demo = demo

    def apply(self, lines: Iterable[ExternalOrderLine]) -> tuple[ImportDecision, ...]:
        snapshots = tuple(lines)
        with self.catalog.transaction() as db:
            return self.apply_in_transaction(db, snapshots)

    def apply_in_transaction(self, db: Connection, lines: Iterable[ExternalOrderLine]) -> tuple[ImportDecision, ...]:
        """Apply snapshots in a transaction owned by the caller."""
        demo_fields = 'ordered_at TEXT NOT NULL, sku_id TEXT, ' if self._demo else ''
        extra_values = ', :ordered_at, :sku_id' if self._demo else ''
        db.execute(SCHEMA.format(table=self._table, demo_fields=demo_fields))
        results, writes = self._plan(db, lines)
        for line, confirmed_amount_floor in writes:
            db.execute(f'''INSERT INTO {self._table} VALUES (:channel, :seller_account_id, :order_id, :item_key,
                :quantity, :goods_amount, :canceled_quantity, :canceled_amount, :source_updated_at,
                :confirmed_amount_floor{extra_values})
                ON CONFLICT(channel, seller_account_id, order_id, item_key) DO UPDATE SET
                canceled_quantity=excluded.canceled_quantity, canceled_amount=excluded.canceled_amount,
                source_updated_at=excluded.source_updated_at, confirmed_amount_floor=excluded.confirmed_amount_floor''',
                       line.model_dump(mode='json') | {'confirmed_amount_floor': confirmed_amount_floor})
        return results

    def preview_in_transaction(self, db: Connection, lines: Iterable[ExternalOrderLine]) -> tuple[ImportDecision, ...]:
        return self._plan(db, lines)[0]

    def _plan(self, db: Connection, lines: Iterable[ExternalOrderLine]
              ) -> tuple[tuple[ImportDecision, ...], list[tuple[ExternalOrderLine, int]]]:
        snapshots = tuple(lines)
        contents = {}
        ambiguous = set()
        sku_hints = {}
        ambiguous_initial_skus = set()
        for line in snapshots:
            if isinstance(line, DemoExternalOrderLine) != self._demo:
                raise ValueError('Order line does not match the selected storage scope.')
            version = (line.key, line.source_updated_at)
            if contents.setdefault(version, line.content) != line.content:
                ambiguous.add(version)
            if isinstance(line, DemoExternalOrderLine) and sku_hints.setdefault(version, line.sku_id) != line.sku_id:
                ambiguous_initial_skus.add(version)

        ordered = sorted(enumerate(snapshots), key=lambda pair: (pair[1].source_updated_at is None,
                                                                 pair[1].source_updated_at))
        results: list[ImportDecision] = ['conflict'] * len(snapshots)
        writes = []
        current: dict[OrderLineKey, tuple[ExternalOrderLine, int] | None] = {}
        exists = order_table_exists(db, self._table)
        for index, line in ordered:
            version = (line.key, line.source_updated_at)
            if version in ambiguous:
                continue
            if line.key not in current:
                row = db.execute(f'SELECT * FROM {self._table} {KEY_MATCH}', line.key).fetchone() if exists else None
                current[line.key] = (load_snapshot(row), row['confirmed_amount_floor']) if row is not None else None
            previous = current[line.key]
            # SKU hints select an initial assignment. Recollection preserves the stored SKU.
            if previous is None and version in ambiguous_initial_skus:
                continue
            decision = 'inserted' if previous is None else decide(previous[0], line, previous[1])
            results[index] = decision
            if decision in ('inserted', 'updated'):
                next_snapshot = line, max(previous[1] if previous is not None else 0, line.canceled_amount or 0)
                current[line.key] = next_snapshot
                writes.append(next_snapshot)
        return tuple(results), writes

    def assign_demo_sku(self, key: OrderLineKey, sku_id: str) -> AssignmentResult:
        """Attach a confirmed internal SKU to a demo item without changing its source snapshot."""
        if not self._demo:
            raise ValueError('SKU assignment is only enabled for demo orders.')
        with self.catalog.transaction() as db:
            return assign_demo_order_sku(db, key, sku_id)

    def get(self, channel: str, seller_account_id: str, order_id: str, item_key: str) -> ExternalOrderLine | None:
        with self.catalog.transaction() as db:
            if not order_table_exists(db, self._table):
                return None
            row = db.execute(f'SELECT * FROM {self._table} {KEY_MATCH}',
                             (channel, seller_account_id, order_id, item_key)).fetchone()
            return load_snapshot(row) if row is not None else None
