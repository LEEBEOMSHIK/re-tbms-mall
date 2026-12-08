'use client';

import Link from 'next/link';
import {inSalesCategory} from '@/lib/sales-categories';
import {SalesCategoryNav,useSalesCategories} from './sales-category-nav';

import {useEffect, useState} from 'react';
import {requestStorefront, visibleSections, type Storefront} from '@/lib/storefront';
import {ProductCarousel} from './product-carousel';
import {HomePromotion} from './home-promotion';
import './shop.css';
import styles from './storefront-view.module.css';

function Arrow() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M4 12h15m-6-6 6 6-6 6"/></svg>;
}

type Collection = ReturnType<typeof visibleSections>[number];

function CollectionSection({section, index, productType}: {section: Collection; index: number; productType:string}) {
  const params=new URLSearchParams();if(section.id!=='all')params.set('collection',section.id);if(productType)params.set('sales_category',productType);
  const collectionHref=`/products${params.size?'?'+params:''}`;
  return <section className="product-section" aria-label={section.title}>
    <div className="section-heading"><div><h2>{section.title}</h2>{section.subtitle && <p className="section-subtitle">{section.subtitle}</p>}</div>
      <Link className={styles.more} href={collectionHref}>모두 보기 <Arrow/></Link>
    </div>
    <ProductCarousel title={section.title} products={section.products} priority={index === 0} suspended={false}/>
  </section>;
}

export function StorefrontView() {
  const [productType,setProductType]=useState('');const sales=useSalesCategories();const group=sales.items.find(c=>c.id===productType);
  const [data, setData] = useState<Storefront | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void requestStorefront({signal: controller.signal}).then(result => {
      if (controller.signal.aborted) return;
      if (result.ok) setData(result.data);
      else setError(true);
    });
    return () => controller.abort();
  }, [attempt]);
  const allSections = data ? visibleSections(data, 'all') : [];
  const filteredSections=allSections.map(section=>({...section,products:section.products.filter(p=>!productType||inSalesCategory(data?.categories||[],group,p.category_id))})).filter(section=>section.products.length);
  const typeProducts=(data?.products??[]).filter(p=>!productType||inSalesCategory(data?.categories||[],group,p.category_id));
  const sections=productType&&filteredSections.length===0&&typeProducts.length?[{id:'all',title:group?.name||'상품',subtitle:'',kind:'category' as const,product_ids:typeProducts.map(p=>p.id),enabled:true,products:typeProducts}]:filteredSections;
  return <div className="shop-home">
    {data?.hero_enabled && <HomePromotion sections={allSections} configured={data.hero_slides}/>}
    <header className="shop-intro"><div><p className="eyebrow">THE EVERYDAY EDIT</p><h1>취향을 담은 일상</h1></div>
      <Link className={styles.more} href="/products">전체 상품 보기 <Arrow/></Link>
    </header>
    <SalesCategoryNav items={sales.items} value={productType} onChange={setProductType}/>
    {sales.state==='error'&&<p role="alert">최상위 카테고리를 불러오지 못했습니다.</p>}
    {error ? <div className={`empty-state ${styles.status}`} role="alert"><h2>상품을 불러오지 못했어요.</h2><button onClick={() => {setError(false); setAttempt(v => v + 1);}}>다시 보기</button></div>
      : !data ? <p className={`empty-state ${styles.status}`} role="status">상품을 불러오고 있어요.</p>
      : sections.length === 0 ? <div className={`empty-state ${styles.status}`}><h2>선택한 카테고리의 상품을 준비하고 있어요.</h2><p>전체 상품에서 다양한 상품을 만나보세요.</p></div>
      : sections.map((section, index) => <CollectionSection key={section.id} section={section} index={index} productType={productType}/>)}
  </div>;
}
