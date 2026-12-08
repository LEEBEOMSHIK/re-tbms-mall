"""Local API with a synthetic catalogue and persistent demo merchandising."""

from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ValidationError
from starlette.concurrency import run_in_threadpool

from app.config import load_admin_token, load_cors_origins
from app.admin_accounts import AdminAccountStore, DEFAULT_PATH as DEFAULT_ADMIN_ACCOUNTS_PATH, register_admin_access
from app.dashboard import sample_dashboard
from app.brand_library import register_brand_library_routes, DEFAULT_PATH as DEFAULT_LIBRARY_PATH
from app.brand_about import register_brand_about_routes, DEFAULT_PATH as DEFAULT_BRAND_ABOUT_PATH
from app.admin_navigation import register_admin_navigation_routes, DEFAULT_PATH as DEFAULT_ADMIN_NAVIGATION_PATH
from app.inventory import CatalogStore, CategoryCreate, CategoryUpdate, ProductCreate, ProductUpdate, ProductDelete, SkuCreate, SkuBatchCreate, SelectedSkuBatchCreate, OptionValueCreate, OptionValueUpdate, MovementCreate, DEFAULT_CATALOG_PATH
from app.storefront import DEFAULT_PATH, StorefrontStore, StorefrontUpdate
from app.public_catalog import PublicCatalog, register_public_catalog_routes
from app.inventory import SupplierCreate, SupplierUpdate, SkuReorderPointUpdate, SkuSettingsUpdate
from app.product_images import ProductImageCreate, ProductImageStore, MAX_BODY
from app.factory import register_factory_routes
from app.reviews import PurchaseVerifier, ReviewStore, register_review_routes
from app.designs import register_design_routes
from app.customer import CustomerStore, DEFAULT_CUSTOMER_PATH, register_customer_routes
from app.sales_orders import register_sales_order_routes
from app.order_payment_recovery import PaymentProvider
from app.return_settlement import ReturnRefundProvider
from app.sales_operations import register_sales_operations_routes
from app.external_sku_evidence import register_demo_sku_review_routes
from app.demo_order_import_runs import register_demo_order_import_routes
from app.order_claims import register_order_claim_routes
from app.exchange_fulfillment import ExchangeFeeProvider
from app.order_reviews import register_order_review_routes
from app.faq import register_faq_routes
from app.inquiries import register_inquiry_routes
from app.sales_categories import register_sales_category_routes
from app.shop_information import FILENAME as SHOP_INFORMATION_FILENAME, ShopInformationStore, register_shop_information_routes


class HealthResponse(BaseModel):
    status: Literal['ok'] = 'ok'
    service: Literal['re-tbms-mall-api'] = 're-tbms-mall-api'


def create_app(*, env_file: Path | None = None, storefront_path: Path | None = None, catalog_path: Path | None = None, review_verifier: PurchaseVerifier | None = None, design_path: Path | None = None, customer_path: Path | None = None, customer_transport=None, customer_clock=None, brand_about_path: Path | None = None, admin_navigation_path: Path | None = None, admin_accounts_path: Path | None = None, payment_provider: PaymentProvider | None = None, return_refund_provider: ReturnRefundProvider | None = None, exchange_fee_provider: ExchangeFeeProvider | None = None, exchange_standard_route=None, return_standard_route=None, brand_library_path: Path | None = None, production: bool = False) -> FastAPI:
    application = FastAPI(title='re-tbms-mall API', version='0.1.0',
                          openapi_url=None if production else '/openapi.json')
    application.add_middleware(
        CORSMiddleware,
        allow_origins=load_cors_origins(env_file),
        allow_credentials=False,
        allow_methods=['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
        allow_headers=['Authorization', 'Content-Type'],
    )
    store = StorefrontStore(storefront_path if storefront_path is not None else DEFAULT_PATH)
    admin_token = '' if production else load_admin_token(env_file)
    catalog = CatalogStore(catalog_path if catalog_path is not None else DEFAULT_CATALOG_PATH)
    images = ProductImageStore(catalog)
    public_catalog = PublicCatalog(catalog)
    store.public_catalog = public_catalog

    accounts_path = admin_accounts_path or (catalog_path.with_name('admin-accounts.sqlite3') if catalog_path else DEFAULT_ADMIN_ACCOUNTS_PATH)
    accounts = AdminAccountStore(accounts_path)
    require_admin = register_admin_access(application, accounts, admin_token, enable_legacy=not production)

    register_brand_about_routes(application, require_admin, brand_about_path if brand_about_path is not None else (catalog_path.with_name("brand.sqlite3") if catalog_path is not None else DEFAULT_BRAND_ABOUT_PATH))
    information = ShopInformationStore(catalog.path.with_name(SHOP_INFORMATION_FILENAME))
    register_shop_information_routes(application, require_admin, information)
    register_admin_navigation_routes(application, require_admin, admin_navigation_path if admin_navigation_path is not None else (catalog_path.with_name("admin-navigation.sqlite3") if catalog_path is not None else DEFAULT_ADMIN_NAVIGATION_PATH))
    register_public_catalog_routes(application, public_catalog, require_admin)
    register_sales_category_routes(application, catalog, require_admin)
    register_review_routes(application, ReviewStore(catalog, review_verifier), require_admin)
    register_design_routes(application, require_admin, design_path if design_path is not None else Path(__file__).resolve().parents[3] / '.local' / 'designs.sqlite3')
    customers = CustomerStore(customer_path if customer_path is not None else (catalog_path.with_name(catalog_path.stem + ".customers.sqlite3") if catalog_path is not None else DEFAULT_CUSTOMER_PATH), catalog, env_file, customer_transport, customer_clock)
    register_customer_routes(application, customers, information)
    register_sales_order_routes(application, catalog, customers, require_admin, payment_provider)
    register_sales_operations_routes(application, catalog, require_admin, allow_demo=not production)
    if not production:
        register_demo_sku_review_routes(application, catalog, require_admin)
        register_demo_order_import_routes(application, catalog, require_admin)
    register_order_review_routes(application, catalog, customers)
    register_order_claim_routes(application,catalog,customers,require_admin,return_refund_provider,exchange_fee_provider,exchange_standard_route,return_standard_route,accounts=accounts)
    register_faq_routes(application, require_admin, (catalog_path if catalog_path is not None else DEFAULT_CATALOG_PATH).with_name("faq.sqlite3"))
    register_inquiry_routes(application, customers, require_admin, (catalog_path if catalog_path is not None else DEFAULT_CATALOG_PATH).with_name("inquiries.sqlite3"))
    register_factory_routes(application, catalog, require_admin)
    register_brand_library_routes(application, catalog, require_admin, brand_library_path if brand_library_path is not None else (catalog_path.with_name(catalog_path.stem + "-brand-library.sqlite3") if catalog_path is not None else DEFAULT_LIBRARY_PATH))
    from app.shipments import register_shipment_routes
    register_shipment_routes(application, catalog, require_admin)

    @application.get('/api/v1/health', response_model=HealthResponse)
    def health() -> HealthResponse:
        return HealthResponse()

    @application.get('/api/v1/storefront')
    def storefront() -> dict:
        return store.get(public=True)

    @application.get('/api/v1/admin/storefront', dependencies=[Depends(require_admin)])
    def admin_storefront() -> dict:
        return store.get()

    if not production:
        @application.get('/api/v1/admin/dashboard', dependencies=[Depends(require_admin)])
        def admin_dashboard() -> dict:
            return sample_dashboard()

    @application.put('/api/v1/admin/storefront', dependencies=[Depends(require_admin)])
    def save_storefront(body: StorefrontUpdate) -> dict:
        return store.update(body)

    @application.get('/api/v1/admin/catalog')
    def admin_catalog(account=Depends(require_admin)) -> dict:
        result = catalog.get()
        if account['role'] == 'catalog':
            result['suppliers'] = [{key: supplier[key] for key in ('id', 'name', 'is_active', 'version')}
                                   for supplier in result['suppliers']]
        return result

    @application.get('/api/v1/admin/inventory/overview', dependencies=[Depends(require_admin)])
    def inventory_overview(category: str = '', sales_category: str = '') -> dict:
        return catalog.overview(category, sales_category)

    @application.post('/api/v1/admin/suppliers', status_code=201, dependencies=[Depends(require_admin)])
    def create_supplier(body: SupplierCreate) -> dict:
        return catalog.create_supplier(body)

    @application.put('/api/v1/admin/suppliers/{supplier_id}', dependencies=[Depends(require_admin)])
    def update_supplier(supplier_id: str, body: SupplierUpdate) -> dict:
        return catalog.update_supplier(supplier_id, body)

    @application.post('/api/v1/admin/categories', status_code=201, dependencies=[Depends(require_admin)])
    def create_category(body: CategoryCreate) -> dict:
        return catalog.create_category(body)

    @application.put('/api/v1/admin/categories/{category_id}', dependencies=[Depends(require_admin)])
    def update_category(category_id: str, body: CategoryUpdate) -> dict:
        return catalog.update_category(category_id, body)

    @application.post('/api/v1/admin/products', status_code=201, dependencies=[Depends(require_admin)])
    def create_product(body: ProductCreate) -> dict:
        return catalog.create_product(body)

    @application.put('/api/v1/admin/products/{product_id}', dependencies=[Depends(require_admin)])
    def update_product(product_id: str, body: ProductUpdate) -> dict:
        return catalog.update_product(product_id, body)

    @application.delete('/api/v1/admin/products/{product_id}', dependencies=[Depends(require_admin)])
    def delete_product(product_id: str, body: ProductDelete) -> dict:
        return catalog.delete_product(product_id, body)

    @application.get('/api/v1/admin/products/{product_id}/images', dependencies=[Depends(require_admin)])
    def product_images(product_id: str) -> dict:
        return images.get(product_id)

    @application.post('/api/v1/admin/products/{product_id}/images', status_code=201, dependencies=[Depends(require_admin)])
    async def create_product_image(product_id: str, request: Request) -> dict:
        # Stream-bound JSON before parsing, including requests without Content-Length.
        raw = bytearray()
        async for chunk in request.stream():
            if len(raw) + len(chunk) > MAX_BODY:
                raise HTTPException(413, 'Image upload body exceeds 3 MiB.')
            raw.extend(chunk)
        try:
            body = ProductImageCreate.model_validate_json(raw)
        except ValidationError:
            # Never echo uploaded bytes in validation errors.
            raise HTTPException(422, 'Check image ID, category, name, alternative text and image data.') from None
        return await run_in_threadpool(images.create, product_id, body)

    @application.delete('/api/v1/admin/products/{product_id}/images/{image_id}', dependencies=[Depends(require_admin)])
    def delete_product_image(product_id: str, image_id: str) -> dict:
        return images.delete(product_id, image_id)

    @application.post('/api/v1/admin/skus', status_code=201, dependencies=[Depends(require_admin)])
    def create_sku(body: SkuCreate) -> dict:
        return catalog.create_sku(body)

    @application.put('/api/v1/admin/skus/{sku_id}/reorder-point', dependencies=[Depends(require_admin)])
    def update_reorder_point(sku_id: str, body: SkuReorderPointUpdate) -> dict:
        return catalog.update_reorder_point(sku_id, body)

    @application.put('/api/v1/admin/skus/{sku_id}/settings', dependencies=[Depends(require_admin)])
    def update_sku_settings(sku_id: str, body: SkuSettingsUpdate) -> dict:
        return catalog.update_sku_settings(sku_id, body)

    @application.post('/api/v1/admin/skus/batch', dependencies=[Depends(require_admin)])
    def create_sku_batch(body: SkuBatchCreate) -> dict:
        return catalog.create_sku_batch(body)

    @application.post('/api/v1/admin/skus/selected-batch', dependencies=[Depends(require_admin)])
    def create_selected_sku_batch(body: SelectedSkuBatchCreate) -> dict:
        return catalog.create_selected_sku_batch(body)

    @application.post('/api/v1/admin/option-values', status_code=201, dependencies=[Depends(require_admin)])
    def create_option_value(body: OptionValueCreate) -> dict:
        return catalog.create_option_value(body)

    @application.put('/api/v1/admin/option-values/{value_id}', dependencies=[Depends(require_admin)])
    def update_option_value(value_id: str, body: OptionValueUpdate) -> dict:
        return catalog.update_option_value(value_id, body)

    @application.post('/api/v1/admin/inventory/movements', dependencies=[Depends(require_admin)])
    def create_movement(body: MovementCreate) -> dict:
        return catalog.move(body)

    return application


app = create_app()
