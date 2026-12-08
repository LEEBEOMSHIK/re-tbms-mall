"""Offline snapshots of the API data volume. Use with the sole writer stopped."""

import argparse
import hashlib
import json
import shutil
import sqlite3
import tempfile
from contextlib import closing, contextmanager
from pathlib import Path

from app.storefront import MAX_FILE_BYTES, StorefrontUpdate
from app.shop_information import FILENAME as SHOP_INFORMATION_FILENAME


DATABASES = (
    'catalog.sqlite3', 'customers.sqlite3', 'admin-accounts.sqlite3', 'admin-navigation.sqlite3',
    'designs.sqlite3', 'brand-about.sqlite3', 'brand-library.sqlite3', 'faq.sqlite3', 'inquiries.sqlite3',
    SHOP_INFORMATION_FILENAME,
)
MARKER = 'production-volume.json'
VOLUME_FORMAT = {'format': 1, 'application': 're-tbms-mall'}
DATA_FILES = (*DATABASES, 'storefront.json', MARKER)
MANIFEST = 'manifest.json'
SESSIONS = {
    'catalog.sqlite3': ('factory_sessions',),
    'customers.sqlite3': ('sessions', 'flows'),
    'admin-accounts.sqlite3': ('internal_admin_sessions',),
}
DEMO_ROWS = (
    ('sales_orders', "is_demo = 1 OR public_number LIKE 'LOCAL-DEMO-%' OR public_number LIKE 'DEMO-%'"),
    ('demo_external_order_lines', '1=1'),
    ('demo_order_import_runs', '1=1'),
    ('product_reviews', "purchase_reference LIKE 'SYNTHETIC-NOT-A-PURCHASE-%' OR customer_id LIKE 'local-review-demo-%'"),
    ('factory_accounts', "username LIKE 'factory.demo.%'"),
    ('products', "name GLOB '[[]테스트[]]*' OR name GLOB '[[]스튜디오 샘플[]]*' OR name GLOB '[[]반품 연결 테스트[]]*' OR name GLOB '[[]교환 연결 테스트[]]*'"),
)


def regular_file(path: Path) -> None:
    if path.is_symlink() or not path.is_file():
        raise ValueError(f'Expected a regular file: {path.name}')


def checksum(path: Path) -> str:
    with path.open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest()


def read_database(path: Path) -> sqlite3.Connection:
    return sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True, timeout=5)


def tables(db: sqlite3.Connection) -> set[str]:
    return {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}


def check_database(path: Path) -> None:
    try:
        with closing(read_database(path)) as db:
            # SQLite reports a zero-page file as an empty, valid database in quick_check.
            pages = db.execute('PRAGMA page_count').fetchone()[0]
            valid = pages > 0 and db.execute('PRAGMA quick_check').fetchall() == [('ok',)]
    except sqlite3.Error:
        raise ValueError(f'Database integrity check failed: {path.name}') from None
    if not valid:
        raise ValueError(f'Database integrity check failed: {path.name}')


def check_settings(path: Path) -> None:
    with path.open('rb') as source:
        raw = source.read(MAX_FILE_BYTES + 1)
    if len(raw) > MAX_FILE_BYTES:
        raise ValueError(f'Settings file exceeds size limit: {path.name}')
    try:
        if path.name == MARKER:
            if json.loads(raw) != VOLUME_FORMAT:
                raise ValueError('Unsupported production volume format.')
        else:
            StorefrontUpdate.model_validate_json(raw)
    except ValueError:
        raise ValueError(f'Invalid contents in {path.name}.') from None


def initialize(path: Path) -> None:
    if path.is_symlink() or not path.is_dir() or any(path.iterdir()):
        raise ValueError('An existing, empty volume is required for initialization.')
    with (path / MARKER).open('x', encoding='utf-8') as marker:
        json.dump(VOLUME_FORMAT, marker)


def production_directory(path: Path, *, verify_databases: bool = False) -> Path:
    if not path.is_absolute() or path.is_symlink() or not (path / MARKER).is_file():
        raise ValueError('An absolute, initialized production volume is required.')
    for name in DATA_FILES:
        candidate = path / name
        if candidate.exists() or candidate.is_symlink():
            regular_file(candidate)
            if verify_databases and name in DATABASES:
                check_database(candidate)
    check_settings(path / MARKER)
    if (path / 'storefront.json').is_file():
        check_settings(path / 'storefront.json')
    catalogue = path / 'catalog.sqlite3'
    if catalogue.exists():
        with closing(read_database(catalogue)) as db:
            installed = tables(db)
            for table, condition in DEMO_ROWS:
                if table in installed and db.execute(f'SELECT 1 FROM {table} WHERE {condition} LIMIT 1').fetchone():
                    raise ValueError(f'Production volume contains known synthetic records in {table}.')
    return path.resolve(strict=True)


@contextmanager
def staging(target: Path):
    if target.exists() or target.is_symlink():
        raise FileExistsError(target)
    with tempfile.TemporaryDirectory(prefix='.re-tbms-snapshot-', dir=target.parent) as location:
        yield Path(location)


def publish(staged: Path, target: Path, names: list[str]) -> None:
    target.mkdir(mode=0o700, exist_ok=False)
    for name in names:
        (staged / name).replace(target / name)


def backup(source: Path, target: Path) -> None:
    if not source.is_dir() or source.is_symlink():
        raise ValueError('Expected a data volume directory.')
    with staging(target) as staged:
        digest = {}
        for name in DATA_FILES:
            path = source / name
            if not path.exists() and not path.is_symlink():
                continue
            regular_file(path)
            output = staged / name
            if name in DATABASES:
                with closing(read_database(path)) as db, closing(sqlite3.connect(output)) as snapshot:
                    db.backup(snapshot)
                check_database(output)
            else:
                shutil.copyfile(path, output)
                check_settings(output)
            digest[name] = checksum(output)
        if not (set(digest) - {MARKER}):
            raise ValueError('The volume has no business data to back up.')
        (staged / MANIFEST).write_text(json.dumps({'format': 1, 'sha256': digest}, indent=2), encoding='utf-8')
        publish(staged, target, [*digest, MANIFEST])


def restore(source: Path, target: Path) -> None:
    manifest = source / MANIFEST
    regular_file(manifest)
    metadata = json.loads(manifest.read_text(encoding='utf-8'))
    checksums = metadata.get('sha256') if isinstance(metadata, dict) and metadata.get('format') == 1 else None
    if not isinstance(checksums, dict) or not (set(checksums) - {MARKER}) or set(checksums) - set(DATA_FILES):
        raise ValueError('Invalid backup manifest.')
    with staging(target) as staged:
        for name, expected in checksums.items():
            original = source / name
            regular_file(original)
            output = staged / name
            shutil.copyfile(original, output)
            if checksum(output) != expected:
                raise ValueError(f'Backup integrity check failed: {name}')
            if name not in DATABASES:
                check_settings(output)
                continue
            with closing(sqlite3.connect(output)) as db, db:
                db.execute('PRAGMA secure_delete=ON')
                installed = tables(db)
                for table in SESSIONS.get(name, ()):
                    if table in installed:
                        db.execute(f'DELETE FROM {table}')
            check_database(output)
        publish(staged, target, [name for name in DATA_FILES if name in checksums])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['initialize', 'check', 'backup', 'restore'])
    parser.add_argument('source', type=Path)
    parser.add_argument('target', type=Path, nargs='?')
    args = parser.parse_args()
    if (args.action in ('backup', 'restore')) != (args.target is not None):
        parser.error('backup and restore require source and target, initialize and check require source only')
    try:
        if args.action == 'initialize':
            initialize(args.source)
        elif args.action == 'check':
            production_directory(args.source, verify_databases=True)
        elif args.action == 'backup':
            backup(args.source, args.target)
        else:
            restore(args.source, args.target)
    except (OSError, sqlite3.Error, ValueError) as error:
        parser.exit(1, f'{error}\n')
    print(f'{args.action} complete')


if __name__ == '__main__':
    main()
