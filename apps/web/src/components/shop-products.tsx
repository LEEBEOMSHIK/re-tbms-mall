'use client';
import {CategoryFilter} from './category-filter';
import {SalesCategoryNav,useSalesCategories} from './sales-category-nav';
import {inSalesCategory} from '@/lib/sales-categories';
import {scopeType,typeSelection} from '@/lib/product-type-scope';
import {ProductOptionPreview} from './product-option-preview';
import Image from 'next/image';
import {productTypeLabels,productOptionLabels} from '@/lib/catalog';
import {productColorLabel} from '@/lib/product-option-labels';
import {productSizeLabel} from '@/lib/product-option-labels';
import {ShopPrice} from './shop-price';
import {ReviewRating} from './review-rating';
import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {useSearchParams} from 'next/navigation';
import {FormSelect} from '@/components/ui/form-controls';
import {requestStorefront,filterProducts,shopImage,type Storefront} from '@/lib/storefront';
import './shop.css';
function SearchIcon(){return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" strokeWidth="1.6"/><path d="m16 16 5 5" stroke="currentColor" strokeWidth="1.6"/></svg>}
function FilterIcon(){return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 7h18M3 17h18" stroke="currentColor" strokeWidth="1.6"/><circle cx="9" cy="7" r="3" fill="var(--color-surface)" stroke="currentColor" strokeWidth="1.6"/><circle cx="16" cy="17" r="3" fill="var(--color-surface)" stroke="currentColor" strokeWidth="1.6"/></svg>}
function SearchBox({query,onSearch}:{query:string;onSearch:(value:string)=>void}){const [value,setValue]=useState(query);return <form className="shop-search-form" role="search" onSubmit={e=>{e.preventDefault();onSearch(value)}}><label className="sr-only" htmlFor="shop-query">상품 검색</label><input id="shop-query" type="search" value={value} placeholder="찾고 있는 상품을 검색하세요" onChange={e=>setValue(e.target.value)}/><button type="submit" aria-label="검색"><SearchIcon/></button></form>}
export function ShopProducts(){
 const sales=useSalesCategories();const params=useSearchParams();const salesId=params.get('sales_category')||'';const salesGroup=sales.items.find(c=>c.id===salesId);const [data,setData]=useState<Storefront|null>(null),[error,setError]=useState(false),[attempt,setAttempt]=useState(0),[filtersOpen,setFiltersOpen]=useState(false);const filterToggle=useRef<HTMLButtonElement>(null);
 useEffect(()=>{const c=new AbortController();void requestStorefront({signal:c.signal}).then(r=>{if(c.signal.aborted)return;if(r.ok)setData(r.data);else setError(true)});return()=>c.abort()},[attempt]);
 const resultHeading=useRef<HTMLParagraphElement>(null);
 const pendingPage=useRef<string|null>(null);
 const pageParam=params.get('page');
 useEffect(()=>{
  if(pendingPage.current===null || pendingPage.current!==pageParam)return;
  pendingPage.current=null;
  resultHeading.current?.focus({preventScroll:true});
  resultHeading.current?.scrollIntoView({block:'start'});
 },[pageParam]);
 const filters={product_type:typeSelection(params.get('product_type')),q:params.get('q')||'',category:params.get('category')||'',color:params.get('color')||'',size:params.get('size')||'',stock:params.get('stock')||'',sort:params.get('sort')||''};
 function change(key:string,value:string){pendingPage.current=key==='page'?value:null;const p=new URLSearchParams(window.location.search);if(value)p.set(key,value);else p.delete(key);if(key!=='page')p.delete('page');if(key==='sales_category'){p.delete('product_type');p.delete('category');p.delete('color');p.delete('size');}if(key==='category'){p.delete('color');p.delete('size');}if(key==='product_type'){p.delete('color');p.delete('size');p.delete('category');}window.history.replaceState(null,'',`/products${p.size?'?'+p.toString():''}`);}
 function closeFilters(){setFiltersOpen(false);filterToggle.current?.focus();}
 function clearFilters(){const p=new URLSearchParams();const collection=params.get('collection');if(collection)p.set('collection',collection);if(filters.q)p.set('q',filters.q);if(salesId)p.set('sales_category',salesId);if(filters.product_type)p.set('product_type',filters.product_type);window.history.replaceState(null,'',`/products${p.size?'?'+p.toString():''}`);}
 const collection=params.get('collection')||'',section=data?.sections.find(s=>s.enabled&&s.id===collection);
 const rawSource=data?(collection?(section?data.products.filter(p=>section.product_ids.includes(p.id)):[]):data.products):[];
 const source=salesId?rawSource.filter(p=>inSalesCategory(data?.categories||[],salesGroup,p.category_id)):rawSource;
 const rows=data?filterProducts(source,data.categories,filters):[];const pageSize=[12,24,48].includes(Number(params.get('limit')))?Number(params.get('limit')):12;const max=Math.max(1,Math.ceil(rows.length/pageSize));const page=Math.min(max,Math.max(1,Number.parseInt(params.get('page')||'1')||1));
 const typeSource=scopeType(source,filters.product_type);
 const categories=scopeType(data?.categories||[],filters.product_type).filter(c=>!salesId||inSalesCategory(data?.categories||[],salesGroup,c.id));
 const labels=filters.product_type?productOptionLabels(filters.product_type):{color:'색상·디자인',size:'사이즈·규격·구성'};
 const colors=[...new Set(typeSource.flatMap(p=>p.options.map(o=>productColorLabel(o.color,p.product_type))))],sizes=[...new Set(typeSource.flatMap(p=>p.options.map(o=>productSizeLabel(o.size,p.product_type))))];
 const options=(values:string[],label:string)=>[{value:'',label},...values.map(v=>({value:v,label:v}))];
 const activeFilters=[...(filters.product_type?[{key:'product_type',label:productTypeLabels[filters.product_type as keyof typeof productTypeLabels]||'상품 유형'}]:[]),...(filters.q?[{key:'q',label:`검색: ${filters.q}`}]:[]),...(filters.category?[{key:'category',label:data?.categories.find(c=>c.id===filters.category)?.name||'선택한 카테고리'}]:[]),...(filters.color?[{key:'color',label:filters.color}]:[]),...(filters.size?[{key:'size',label:filters.size}]:[]),...(filters.stock?[{key:'stock',label:'재고 있는 옵션'}]:[]),...(filters.sort?[{key:'sort',label:'상품명순'}]:[]),...(pageSize!==12?[{key:'limit',label:`${pageSize}개씩`}]:[])];
 const detailCount=activeFilters.filter(f=>f.key!=='q'&&f.key!=='product_type').length;
 const returnTo=`/products${params.size?'?'+params.toString():''}`;
 return <div className="shop-products ds-form" onKeyDown={event=>{if(filtersOpen&&event.key==='Escape'&&!event.defaultPrevented){event.preventDefault();closeFilters();}}}>
 <header className="shop-editorial-heading"><p className="eyebrow">THE COLLECTION</p><h1>{collection ? section?.title || '선택한 컬렉션' : salesGroup?.name || '전체 상품'}</h1>{collection&&section?.subtitle&&<p className="shop-heading-caption">{section.subtitle}</p>}</header>
 <SalesCategoryNav items={sales.items} value={salesId} onChange={value=>change('sales_category',value)}/>{sales.state==='error'&&<p role="alert">최상위 카테고리를 불러오지 못했습니다. 다시 접속해 주세요.</p>}<CategoryFilter categories={categories} value={filters.category} onChange={value=>change('category',value)}/><div className="shop-discovery-toolbar"><SearchBox key={filters.q} query={filters.q} onSearch={v=>change('q',v)}/><button ref={filterToggle} className="shop-filter-toggle" aria-expanded={filtersOpen} aria-controls="shop-refinements" onClick={()=>setFiltersOpen(open=>!open)}><FilterIcon/><span>필터</span>{detailCount>0&&<span className="shop-filter-count">{detailCount}</span>}<span className="sr-only"> 및 정렬 {filtersOpen?'닫기':'열기'}</span></button></div>
 <section hidden={!filtersOpen} id="shop-refinements" className="shop-refinements" aria-label="상세 필터와 보기 설정">{filtersOpen&&<><div className="shop-refinement-heading"><h2>원하는 상품 찾기</h2><button type="button" className="shop-quiet-button" onClick={closeFilters}>닫기 <span aria-hidden="true">×</span></button></div><div className="shop-filter-grid"><label><span id="shop-color-label">{labels.color}</span><FormSelect id="shop-color" value={filters.color} onChange={v=>change('color',v)} options={options(colors,`전체 ${labels.color}`)}/></label><label><span id="shop-size-label">{labels.size}</span><FormSelect id="shop-size" value={filters.size} onChange={v=>change('size',v)} options={options(sizes,`전체 ${labels.size}`)}/></label><label><span id="shop-stock-label">재고</span><FormSelect id="shop-stock" value={filters.stock} onChange={v=>change('stock',v)} options={[{value:'',label:'품절 포함'},{value:'available',label:'재고 있는 옵션'}]}/></label><label><span id="shop-sort-label">정렬</span><FormSelect id="shop-sort" value={filters.sort} onChange={v=>change('sort',v)} options={[{value:'',label:'기본순'},{value:'name',label:'상품명순'}]}/></label><label><span id="shop-limit-label">표시 개수</span><FormSelect id="shop-limit" value={String(pageSize)} onChange={v=>change('limit',v)} options={[12,24,48].map(v=>({value:String(v),label:`${v}개씩`}))}/></label></div></>}</section>
 {activeFilters.length>0&&<div className="shop-active-filters" aria-label="적용 중인 검색 조건">{activeFilters.map(f=><button className="shop-filter-chip" key={f.key} onClick={()=>change(f.key,'')} aria-label={`${f.label} 조건 해제`}><span>{f.label}</span><span aria-hidden="true">×</span></button>)}{detailCount>0&&<button className="shop-quiet-button" onClick={clearFilters}>필터 초기화</button>}</div>}
 {(error||(!!salesId&&sales.state==='error'))?<div className="empty-state" role="alert"><h2>상품을 불러오지 못했어요.</h2><button onClick={()=>{setError(false);setAttempt(v=>v+1);sales.retry()}}>다시 보기</button></div>:(!data||(!!salesId&&sales.state==='loading'))?<p className="empty-state" role="status">상품을 불러오고 있어요.</p>:<><div className="shop-results-heading"><p role="status" ref={resultHeading} tabIndex={-1}><strong>{rows.length.toLocaleString('ko-KR')}</strong> items</p>{collection&&<Link href="/products" className="shop-all-link">전체 상품 →</Link>}</div>{rows.length===0?<div className="empty-state"><h2>조건에 맞는 상품이 없어요.</h2><p>검색어를 바꾸거나 필터를 해제해 보세요.</p>{detailCount>0?<button onClick={clearFilters}>필터 초기화</button>:filters.q?<button onClick={()=>change('q','')}>검색어 지우기</button>:null}{collection&&<Link className="shop-action" href="/products">전체 상품 보기 →</Link>}</div>:<div className="product-grid shop-product-grid">{rows.slice((page-1)*pageSize,page*pageSize).map(p=><Link className="product-card" href={`/products/${p.id}?from=${encodeURIComponent(returnTo)}`} key={p.id}><div className="product-image">{p.image&&<Image unoptimized src={shopImage(p.image)} width={480} height={640} alt={p.name}/>} {p.sold_out&&<span className="shop-soldout">품절</span>}</div><div className="product-info"><h2>{p.name}</h2><ShopPrice pricing={p}/><ProductOptionPreview productType={p.product_type} options={p.options}/><ReviewRating summary={p.review_summary}/></div></Link>)}</div>}<nav className="shop-pagination" aria-label="상품 목록 페이지"><button disabled={page<=1} onClick={()=>change('page',String(page-1))}>이전</button><span>{rows.length?page:0} / {rows.length?max:0}</span><button disabled={page>=max} onClick={()=>change('page',String(page+1))}>다음</button></nav></>}
 </div>;
}
