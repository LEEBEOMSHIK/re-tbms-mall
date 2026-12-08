'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {usePathname,useSearchParams} from 'next/navigation';
import {useSalesCategories,SalesCategoryNav} from '@/components/sales-category-nav';
import {scopeSalesCatalog} from '@/lib/sales-categories';
import {CategoryFilter} from '@/components/category-filter';
import {scopeCatalogCategory} from '@/lib/category-scope';
import {catalogListCategoryFilter,productPublicationLabels,type PublicationFilter} from '@/lib/catalog-list-filters';
import {FormLabel,FormSelect} from '@/components/ui/form-controls';
import {scopeCatalogType,typeSelection} from '@/lib/product-type-scope';
import type {StockFilter} from '@/lib/inventory-overview';
import {scopeInventoryCatalog} from '@/lib/inventory-summary';
import { catalogRequest, parseCatalog, type Catalog, type CatalogFailure, type ProductDraft } from '@/lib/catalog';
import { CatalogList, MovementHistory } from './catalog-list';
import { ProductForm, OptionForm, InventoryForm } from './catalog-forms';
import {ProductDetail} from './product-detail';
import { CategoryManager } from './category-manager';
import { OptionValueManager } from './option-value-manager';
import { CategoryManagementHeader } from '../categories/category-management-header';
import { useAdminRole } from '../../admin-role-context';
import './catalog.css';

type Mode = 'list' | 'product' | 'detail' | 'edit' | 'options' | 'inventory' | 'inventory-new' | 'categories' | 'category-new' | 'category-edit' | 'option-values' | 'option-value-new' | 'option-value-edit';
const titles: Record<Mode, string> = {
  list: '상품 목록', product: '상품 등록', detail: '상품 상세', edit: '상품 수정',
  options: '옵션 등록', inventory: '재고 현황·입출고 내역', 'inventory-new': '재고 입고·출고·조정', categories: '세부 카테고리 관리',
  'option-values': '옵션 기준정보', 'category-new': '세부 카테고리 등록', 'category-edit': '세부 카테고리 수정', 'option-value-new': '옵션 기준정보 등록', 'option-value-edit': '옵션 기준정보 수정',
};
const publicationOptions = [
  {value: '', label: '전체 상태'},
  ...Object.entries(productPublicationLabels).map(([value, label]) => ({value, label})),
];

export function CatalogManager({ mode = 'list', productId = '', entityId = '', categoryKind = 'root', optionKind = 'color', savedMovementId = '', savedImageId = '', inventoryFlow = '', skuId = '', stockFilter = 'all' }: { mode?: Mode; productId?: string; entityId?: string; categoryKind?: 'root'|'child'; optionKind?: 'color'|'size'; savedMovementId?: string; savedImageId?: string; inventoryFlow?: string; skuId?: string; stockFilter?: StockFilter }) {
  const params=useSearchParams(),pathname=usePathname();
  const fullAccess = useAdminRole() === 'owner';
  const sales=useSalesCategories(true),salesId=params.get('sales_category')||'';const salesGroup=sales.items.find(c=>c.id===salesId);
  const requestedCategory=params.get('category')||'';
  const showSalesCategories = mode === 'list' || mode === 'categories' || (mode === 'inventory' && !productId);
  const selectedType = showSalesCategories ? '' : typeSelection(params.get('product_type'));
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<CatalogFailure | null>(null);
  const [query, setQuery] = useState('');
  const [publication, setPublication] = useState<PublicationFilter>('');
  const filterId = useId();
  const searchField = useRef<HTMLInputElement>(null);
  const pendingRefresh = useRef<Promise<Catalog | null> | null>(null);


  const refresh = useCallback((): Promise<Catalog | null> => {
    if (pendingRefresh.current) return pendingRefresh.current;

    const request = catalogRequest('/api/admin/catalog', parseCatalog).then(result => {
      if (result.ok) { setCatalog(result.data); setFailure(null); return result.data; }
      setFailure(result.reason);
      return null;
    }).finally(() => { pendingRefresh.current = null; });
    pendingRefresh.current = request;
    return request;
  }, []);
  const refreshAfterChange = useCallback(async () => {
    if (pendingRefresh.current) await pendingRefresh.current;
    return refresh();
  }, [refresh]);

  useEffect(() => {
    let active = true;
    void refresh().finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refresh]);

  useEffect(() => {
    if (!['options','option-values','option-value-new','option-value-edit'].includes(mode)) return;
    let returning: Promise<Catalog | null> | null = null;
    const onReturn = () => {
      if (document.visibilityState !== 'visible' || returning) return;
      returning = refreshAfterChange().finally(() => { returning = null; });
    };
    window.addEventListener('focus', onReturn);
    window.addEventListener('pageshow', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      window.removeEventListener('pageshow', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [mode, refreshAfterChange]);

  const updateProduct = (saved: ProductDraft) => setCatalog(current => current ? {...current, products: current.products.map(item => item.id === saved.id ? {...item, ...saved} : item)} : current);
  const product = catalog?.products.find(item => item.id === productId);
  const typed=useMemo(()=>catalog?scopeCatalogType(salesId?scopeSalesCatalog(catalog,salesGroup):catalog,selectedType):null,[catalog,salesId,salesGroup,selectedType]);
  const detailFilter = catalogListCategoryFilter(mode === 'list' && sales.state === 'ready' && !!salesGroup, typed?.categories ?? [], requestedCategory);
  const category = mode === 'list' ? detailFilter.value : requestedCategory;
  const scoped=useMemo(()=>typed?scopeCatalogCategory(typed,category):null,[typed,category]);
  const listRefresh=useCallback(async()=>{const updated=await refreshAfterChange();return updated?scopeCatalogCategory(scopeCatalogType(salesId?scopeSalesCatalog(updated,salesGroup):updated,selectedType),category):null;},[refreshAfterChange,selectedType,category,salesId,salesGroup]);
  const inventoryCatalog = catalog ? scopeInventoryCatalog(productId?catalog:scoped!,productId) : null;
  const typeHref=(path:string)=>selectedType?`${path}${path.includes('?')?'&':'?'}product_type=${selectedType}`:path;
  const allInventoryHref = '/admin/catalog/inventory' + (savedMovementId ? `?saved=${encodeURIComponent(savedMovementId)}` : '');
  const isInventory = mode === 'inventory' || mode === 'inventory-new';
  const isCategory = mode === 'categories' || mode === 'category-new' || mode === 'category-edit';

  function changeSalesCategory(value: string) {
    if (value === salesId) return;
    const next = new URLSearchParams(params.toString());
    for (const key of ['category', 'product_type', 'page', 'saved']) next.delete(key);
    if (value) next.set('sales_category', value);
    else next.delete('sales_category');
    window.history.replaceState(null, '', next.size ? `${pathname}?${next}` : pathname);
  }

  function changeCategory(value: string) {
    if (value === requestedCategory) return;
    const next = new URLSearchParams(params.toString());
    if (value) next.set('category', value);
    else next.delete('category');
    next.delete('page');
    next.delete('saved');
    window.history.replaceState(null, '', next.size ? `${pathname}?${next}` : pathname);
  }

  return (
    <main id="main" className="catalog-manager">
      {mode === 'categories' ? <CategoryManagementHeader current="detail"/> : <header className="catalog-heading">
        <div><p className="eyebrow">{isInventory ? '재고 관리' : isCategory ? '카테고리 관리' : '상품 관리'}</p><h1>{titles[mode]}</h1><p>{isInventory ? '입고부터 출고까지 재고 변동을 기록하고 확인합니다.' : isCategory ? '상품 등록에 쓰는 세부 분류와 그룹을 관리합니다.' : '등록 상품과 고객 화면 공개 설정을 관리합니다.'}</p></div>
        {productId && ['edit','options','inventory-new'].includes(mode) ? <Link className="catalog-link-button" href={`/admin/catalog/${encodeURIComponent(productId)}`}>상품 상세로</Link> : mode === 'category-new' || mode === 'category-edit' ? <Link className="catalog-link-button" href={typeHref('/admin/catalog/categories')}>세부 카테고리 목록으로</Link> : mode === 'option-value-new' || mode === 'option-value-edit' ? <Link className="catalog-link-button" href={typeHref('/admin/catalog/option-values')}>기준정보 목록으로</Link> : mode === 'inventory-new' ? <Link className="catalog-link-button" href={typeHref('/admin/catalog/inventory')}>재고 변경 이력으로</Link> : mode !== 'list' && mode !== 'inventory' && <Link className="catalog-link-button" href={typeHref('/admin/catalog')}>상품 목록으로</Link>}
      </header>}
      {mode === 'categories' && <p className="catalog-note category-management-note">상품 등록에 쓰는 세부 카테고리와 분류 그룹을 관리합니다.</p>}
      {!isInventory && !isCategory && <p className="catalog-note catalog-scope">상품 상세의 공개 설정에서 게시한 상품만 고객 쇼핑 화면에 표시됩니다. 상품 옵션은 상품 관리에서, 입고·출고 내역은 재고 관리에서 확인합니다.</p>}
      {showSalesCategories && (
        <>
          <SalesCategoryNav items={sales.items.filter(item => item.is_active)} value={salesId} onChange={changeSalesCategory}/>
          {!salesId && sales.state === 'error' && <p role="alert">최상위 카테고리를 불러오지 못했습니다. <button onClick={sales.retry}>다시 조회</button></p>}
        </>
      )}
      {typed && mode === 'inventory' && !productId && <CategoryFilter categories={typed.categories} value={category} onChange={changeCategory}/>}
      {mode === 'list' && typed && (
        <div className="ds-form catalog-product-filters" data-detail={detailFilter.options.length > 0 || undefined} role="group" aria-label="상품 목록 필터">
          <div className="catalog-product-filter-field">
            <FormLabel htmlFor={`${filterId}-query`}>상품 검색</FormLabel>
            <input ref={searchField} id={`${filterId}-query`} type="search" placeholder="상품명 또는 내부 관리명" value={query} onChange={event => setQuery(event.target.value)}/>
          </div>
          {detailFilter.options.length > 0 && <div className="catalog-product-filter-field">
            <FormLabel htmlFor={`${filterId}-category`}>세부 카테고리</FormLabel>
            <FormSelect id={`${filterId}-category`} value={category} onChange={changeCategory} options={detailFilter.options}/>
          </div>}
          <div className="catalog-product-filter-field">
            <FormLabel htmlFor={`${filterId}-publication`}>게시 상태</FormLabel>
            <FormSelect id={`${filterId}-publication`} value={publication} onChange={value => setPublication(value as PublicationFilter)} options={publicationOptions}/>
          </div>
          {(query || publication || category) && <button type="button" className="catalog-link-button catalog-filter-reset" onClick={() => {
            setQuery('');
            setPublication('');
            changeCategory('');
            searchField.current?.focus();
          }}>필터 초기화</button>}
        </div>
      )}
      {mode === 'list' && (
        <nav className="catalog-actions catalog-toolbar" aria-label="상품 관리 작업">
          <Link className="catalog-link-button catalog-primary" href={typeHref('/admin/catalog/new')}>상품 등록</Link>
          <Link className="catalog-link-button" href={typeHref('/admin/catalog/options/new')}>옵션 등록</Link>
          <Link className="catalog-link-button" href={typeHref('/admin/catalog/option-values')}>옵션 기준정보</Link>
          <button disabled={loading} onClick={() => void refresh()}>목록 새로고침</button>
        </nav>
      )}
      {mode === 'inventory' && <nav className="catalog-actions catalog-toolbar catalog-inventory-toolbar" aria-label="재고 관리 작업">
        {fullAccess && <Link className="catalog-link-button catalog-primary" href="/admin/shipments">발송 수령·검수</Link>}
        <Link className="catalog-link-button" href={typeHref('/admin/catalog/inventory/new?flow=receipt')}>기타 입고 등록</Link>
        <Link className="catalog-link-button" href={typeHref('/admin/catalog/inventory/new?flow=out')}>출고 등록</Link>
        <Link className="catalog-link-button" href={typeHref('/admin/catalog/inventory/new?flow=adjust')}>재고 조정</Link>
        {fullAccess && <Link className="catalog-link-button" href="/admin/catalog/suppliers">공장·공급처 관리</Link>}
        <button disabled={loading} onClick={() => void refresh()}>재고·내역 새로고침</button>
      </nav>}
      {loading && <p role="status">목록을 불러오는 중입니다.</p>}
      {failure && (
        <div role="alert" className="admin-session-error">
          {failure === 'auth' ? <>로그인이 만료되었습니다. <Link href="/admin/login">다시 로그인</Link>해 주세요.</> : '목록을 불러오지 못했습니다. 서버 상태를 확인해 주세요.'}
          <button onClick={() => void refresh()}>목록 다시 불러오기</button>
        </div>
      )}
      {salesId&&sales.state==='loading'&&<p role="status">최상위 카테고리를 확인하는 중입니다.</p>}
      {salesId&&sales.state==='error'&&<div role="alert"><p>최상위 카테고리를 조회하지 못해 목록을 표시할 수 없습니다.</p><button onClick={sales.retry}>카테고리 다시 조회</button></div>}
      {salesId&&sales.state==='ready'&&!salesGroup&&<p role="alert">선택한 최상위 카테고리를 찾을 수 없습니다. 전체를 선택하거나 카테고리 설정을 확인해 주세요.</p>}
      {catalog && (!salesId||(sales.state==='ready'&&salesGroup)) && <>
        {mode === 'list' && <CatalogList catalog={scoped!} refresh={listRefresh} query={query} publication={publication} categoryFiltered={!!(category || salesId)} scopeKey={JSON.stringify([selectedType, category, salesId])} />}
        {mode === 'detail' && (product ? <ProductDetail key={product.id} catalog={catalog} product={product} savedImageId={savedImageId} refresh={refreshAfterChange} onProductSaved={updateProduct}/> : <p role="alert">상품을 찾을 수 없습니다. 삭제되었거나 잘못된 주소일 수 있습니다. 상품 목록에서 다시 선택해 주세요.</p>)}
        {mode === 'product' && <ProductForm initialType={selectedType||undefined} categories={catalog.categories} seasonOptions={catalog.season_options} refresh={refreshAfterChange} />}
        {mode === 'edit' && (product
          ? <ProductForm hasSkus={catalog.skus.some(sku=>sku.product_id===product.id)} key={productId} initial={product} categories={catalog.categories} seasonOptions={catalog.season_options} refresh={refreshAfterChange} />
          : <p role="alert">상품을 찾을 수 없습니다. 상품 목록에서 다시 선택해 주세요.</p>)}
        {mode === 'options' && <OptionForm key={productId+selectedType} catalog={!productId?scoped!:catalog} productId={productId} refresh={refreshAfterChange} />}
        {mode === 'inventory' && inventoryCatalog && <>
          {productId && <section className="catalog-inventory-product-scope" aria-label="재고 조회 상품"><div>{product ? <><strong>{product.name}</strong><p className="catalog-note">{product.internal_name} · 이 상품의 재고와 입출고 기록만 표시합니다.</p></> : <p role="alert">선택한 상품을 찾을 수 없습니다. 다른 상품의 재고를 대신 표시하지 않습니다.</p>}</div><Link className="catalog-link-button" href={allInventoryHref}>전체 재고 보기</Link></section>}
          {(!productId || product) && <MovementHistory key={`${productId}:${stockFilter}:${selectedType}:${category}:${salesId}`} initialStockFilter={stockFilter} catalog={inventoryCatalog} productScoped={!!productId} typeScoped={!!(selectedType||category||salesId)&&!productId} savedMovement={!failure ? inventoryCatalog.movements.find(item => item.id === savedMovementId) : undefined} missingSaved={!failure && !!savedMovementId && !inventoryCatalog.movements.some(item => item.id === savedMovementId)} />}
        </>}
        {mode === 'inventory-new' && <InventoryForm skuId={skuId} productId={productId} key={inventoryFlow + productId + skuId} catalog={!productId&&!skuId?scoped!:catalog} refresh={refreshAfterChange} initialFlow={inventoryFlow} />}
        {['categories','category-new','category-edit'].includes(mode) && <CategoryManager key={mode + entityId + categoryKind + selectedType} catalog={mode==='categories'?scoped!:catalog} refresh={refreshAfterChange} mode={mode === 'categories' ? 'list' : mode === 'category-new' ? 'new' : 'edit'} categoryId={entityId} categoryKind={categoryKind} />}
        {['option-values','option-value-new','option-value-edit'].includes(mode) && <OptionValueManager key={mode + entityId + optionKind} catalog={catalog} refresh={refreshAfterChange} mode={mode === 'option-values' ? 'list' : mode === 'option-value-new' ? 'new' : 'edit'} valueId={entityId} initialKind={optionKind} />}
      </>}
    </main>
  );
}









