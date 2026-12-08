"""API process entry point for the production image."""

import os
from pathlib import Path

from app.main import create_app
from app.production_storage import production_directory


def application():
    data = production_directory(Path(os.environ['MALL_DATA_DIR']))
    return create_app(
        production=True, env_file=Path('/run/re-tbms-runtime.env'), catalog_path=data/'catalog.sqlite3',
        customer_path=data/'customers.sqlite3', storefront_path=data/'storefront.json',
        admin_accounts_path=data/'admin-accounts.sqlite3', admin_navigation_path=data/'admin-navigation.sqlite3',
        design_path=data/'designs.sqlite3', brand_about_path=data/'brand-about.sqlite3',
        brand_library_path=data/'brand-library.sqlite3',
    )
