"use client";
import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {catalogRequest,parseCatalog,type Catalog} from '@/lib/catalog';
import {
  automaticSalesIcon, parseSalesCategories, parseSalesCategory, salesIconLabels,
  type SalesCategory, type SalesIconChoice,
} from '@/lib/sales-categories';
import { SalesCategoryIcon } from '@/components/sales-category-icon';
import {FormChoice,FormLabel,FormSelect} from '@/components/ui/form-controls';
import { ValueStatus } from '@/components/ui/key-facts';
import { CategoryManagementHeader, topCategoryListPath } from '../../categories/category-management-header';
import { CatalogActionIcon } from '../catalog-action-icon';
import {SaveResult} from '@/components/ui/save-result';
import '../catalog.css';
import './sales-categories.css';
const editorPath = '/admin/catalog/sales-categories';
const blank={icon:'auto' as SalesIconChoice,name:'',sort_order:0,is_active:true,root_category_ids:[] as string[],version:0};
export function SalesCategoryManager({mode='list',id}:{mode?:'list'|'new'|'edit';id?:string}){
 const [items,setItems]=useState<SalesCategory[]>([]),[catalog,setCatalog]=useState<Catalog|null>(null),[state,setState]=useState('loading'),[form,setForm]=useState(blank),[error,setError]=useState(''),[busy,setBusy]=useState(false),[saved,setSaved]=useState<SalesCategory|null>(null),[attempt,setAttempt]=useState(0);const errorRef=useRef<HTMLParagraphElement>(null);
 useEffect(()=>{const c=new AbortController();void Promise.all([catalogRequest('/api/admin/sales-categories',parseSalesCategories,{signal:c.signal}),catalogRequest('/api/admin/catalog',parseCatalog,{signal:c.signal})]).then(([a,b])=>{if(c.signal.aborted)return;if(!a.ok||!b.ok){setState('error');return;}setItems(a.data.items);setCatalog(b.data);const selected=a.data.items.find(v=>v.id===id);if(mode==='edit'&&!selected){setState('missing');return;}if(selected)setForm(selected);setState('ready');});return()=>c.abort();},[id,mode,attempt]);
 useEffect(()=>{if(error){errorRef.current?.focus();errorRef.current?.scrollIntoView({block:'center'});}},[error]);
 const roots = catalog?.categories.filter(category => !category.parent_id) || [];
 const previewIcon = form.icon === 'auto'
   ? automaticSalesIcon(roots.filter(root => form.root_category_ids.includes(root.id)).map(root => root.product_type))
   : form.icon;
 async function submit(e:React.FormEvent){e.preventDefault();if(busy)return;setBusy(true);setError('');const body={icon:form.icon,name:form.name,sort_order:form.sort_order,is_active:form.is_active,root_category_ids:form.root_category_ids,...(mode==='edit'?{version:form.version}:{})};const r=await catalogRequest(mode==='edit'?`/api/admin/sales-categories/${encodeURIComponent(id!)}`:'/api/admin/sales-categories',parseSalesCategory,{method:mode==='edit'?'PUT':'POST',body});setBusy(false);if(r.ok)setSaved(r.data);else setError(r.reason==='conflict'?'이미 사용 중인 이름이거나, 분류 연결 또는 설정이 변경되었습니다. 입력은 유지됩니다. 목록에서 최신 설정을 확인해 주세요.':r.reason==='validation'?'이름, 아이콘과 연결할 세부 분류를 확인해 주세요. 입력은 유지됩니다.':'저장하지 못했습니다. 입력을 유지했으니 연결을 확인한 후 다시 시도해 주세요.');}
 const isList = mode === 'list';
 return <main id="main" className="catalog-manager ds-form">
  {isList ? <CategoryManagementHeader current="top"/> :
    <header className="catalog-heading">
      <div>
        <h1>{mode === 'new' ? '최상위 카테고리 등록' : '최상위 카테고리 수정'}</h1>
        <p>고객 메뉴와 관리자 홈에 표시할 판매 분류를 설정합니다.</p>
      </div>
      <Link className="catalog-link-button" href={topCategoryListPath}>최상위 카테고리 목록으로</Link>
    </header>}
  {isList && <div className="sales-category-toolbar">
    <p className="catalog-note">고객 메뉴와 관리자 홈에 표시할 판매 분류를 관리합니다.</p>
    <Link className="catalog-link-button catalog-primary category-register" href={editorPath + '/new'}>
      <CatalogActionIcon action="add"/><span>최상위 카테고리 등록</span>
    </Link>
  </div>}
 {state==='loading'?<p role="status">설정을 불러오는 중입니다.</p>:state==='error'?<div role="alert"><p>설정을 불러오지 못했습니다.</p><button onClick={()=>setAttempt(n=>n+1)}>다시 조회</button></div>:state==='missing'?<p role="alert">카테고리를 찾을 수 없습니다.</p>:saved?<SaveResult title="최상위 카테고리를 저장했습니다" actions={<Link className="catalog-link-button catalog-primary" href={topCategoryListPath}>최상위 카테고리 목록으로</Link>}><h3 className="sales-category-icon-label"><SalesCategoryIcon icon={saved.resolved_icon}/><span>{saved.name}</span></h3><p>아이콘 {salesIconLabels[saved.icon]}</p><p>{saved.is_active?'사용 중':'사용 중지'} · 표시 순서 {saved.sort_order}</p><p>연결된 세부 분류: {saved.root_category_ids.map(root=>roots.find(c=>c.id===root)?.name||root).join(', ')||'없음'}</p><p>사용 중인 최상위 카테고리는 고객 메뉴와 관리자 홈에 같은 이름·아이콘·순서로 표시됩니다.</p></SaveResult>:isList ? (
    items.length === 0 ? <div className="catalog-panel catalog-empty-state">
      <p>등록된 최상위 카테고리가 없습니다.</p>
      <p className="catalog-note">판매 분류를 등록하고 기존 세부 분류 그룹을 연결해 주세요.</p>
    </div> :
    <section className="sales-category-list" aria-label="최상위 카테고리 목록">
      <div className="sales-category-row sales-category-column-headings" aria-hidden="true">
        <span>카테고리</span><span>연결된 세부 분류</span><span>사용 상태</span><span>표시 순서</span><span>관리</span>
      </div>
      <ul role="list">
        {items.map(category => (
          <li className="sales-category-row" key={category.id}>
            <h2 className="sales-category-icon-label">
              <SalesCategoryIcon icon={category.resolved_icon}/>
              <span>{category.name}</span>
            </h2>
            <p className="sales-category-groups">
              <span className="sales-category-mobile-label">연결된 세부 분류 </span>
              {category.root_category_ids.map(root => roots.find(group => group.id === root)?.name || root).join(', ') || '없음'}
            </p>
            <div className="sales-category-status">
              <ValueStatus tone={category.is_active ? 'success' : 'neutral'}>
                {category.is_active ? '사용 중' : '사용 중지'}
              </ValueStatus>
            </div>
            <p className="sales-category-order">
              <span className="sales-category-mobile-label">표시 순서 </span>{category.sort_order}
            </p>
            <Link className="catalog-row-action sales-category-edit"
              href={editorPath + '/' + encodeURIComponent(category.id) + '/edit'} aria-label={category.name + ' 수정'}>
              <CatalogActionIcon action="edit"/>수정
            </Link>
          </li>
        ))}
      </ul>
    </section>
  ):<form className="catalog-panel sales-category-form" onSubmit={submit}><div className="sales-category-fields"><FormLabel htmlFor="sales-name" required>최상위 카테고리 이름</FormLabel><input id="sales-name" required maxLength={80} value={form.name} disabled={busy} onChange={e=>setForm({...form,name:e.target.value})}/><div className="sales-category-icon-field">
   <FormLabel htmlFor="sales-icon">카테고리 아이콘</FormLabel>
   <div className="sales-category-icon-control">
     <FormSelect id="sales-icon" value={form.icon} disabled={busy} describedBy="sales-icon-help"
       onChange={value => setForm(current => ({ ...current, icon: value as SalesIconChoice }))}
       options={Object.entries(salesIconLabels).map(([value, label]) => ({ value, label }))}/>
     <span className="sales-category-icon-preview" aria-label={`미리보기 ${salesIconLabels[previewIcon]}`} role="img">
       <SalesCategoryIcon icon={previewIcon}/>
     </span>
   </div>
   <p className="catalog-note" id="sales-icon-help">자동은 연결된 세부 분류의 상품 유형에 맞춰 표시합니다.</p>
 </div><FormLabel htmlFor="sales-order">표시 순서</FormLabel><input id="sales-order" type="number" min={0} max={10000} required value={form.sort_order} disabled={busy} onChange={e=>setForm({...form,sort_order:Number(e.target.value)})}/><FormChoice id="sales-active" variant="row" label="사용하기" caption="사용 중인 최상위 카테고리를 고객 메뉴와 관리자 홈에 표시합니다." checked={form.is_active} disabled={busy} onChange={e=>setForm({...form,is_active:e.target.checked})}/></div><fieldset className="sales-category-roots"><legend>연결할 세부 분류 그룹</legend><p>선택한 그룹의 하위 분류와 기존 상품까지 포함합니다. 다른 최상위 카테고리에 연결된 그룹은 중복 선택할 수 없습니다.</p>{roots.length===0&&<p>먼저 <Link href="/admin/catalog/categories">세부 카테고리</Link>를 등록해 주세요.</p>}{roots.map(root=>{const owner=items.find(c=>c.id!==id&&c.root_category_ids.includes(root.id));return <FormChoice key={root.id} id={`root-${root.id}`} variant="row" label={root.name} caption={owner?`${owner.name}에 연결됨`:!root.is_active?'사용 중지된 세부 분류':undefined} checked={form.root_category_ids.includes(root.id)} disabled={busy||!!owner} onChange={e=>setForm({...form,root_category_ids:e.target.checked?[...form.root_category_ids,root.id]:form.root_category_ids.filter(v=>v!==root.id)})}/>;})}</fieldset>{error&&<p role="alert" ref={errorRef} tabIndex={-1}>{error}</p>}<div className="sales-category-save"><button type="submit" className="catalog-primary" disabled={busy}>{busy?'저장 중…':'최상위 카테고리 저장'}</button><Link href={topCategoryListPath}>취소</Link></div></form>}</main>;
}
