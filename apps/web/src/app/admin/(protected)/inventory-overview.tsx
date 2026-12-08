'use client';
import Link from 'next/link';
import {SalesCategoryNav} from '@/components/sales-category-nav';
import {parseSalesCategories,type SalesCategory} from '@/lib/sales-categories';
import {catalogRequest} from '@/lib/catalog';
import {useEffect,useRef,useState} from 'react';
import {StatusBadge} from '@/components/ui/status-badge';
import {dashboardDate} from '@/lib/dashboard';
import {requestInventoryOverview,stockHref,type InventoryOverview} from '@/lib/inventory-overview';

export function InventoryOverviewPanel(){
  const [category,setCategory]=useState('');
  const [categories,setCategories]=useState<SalesCategory[]>([]);
  const [categoryError,setCategoryError]=useState(false);
  const scopedHref=(filter:'all'|'low')=>`${stockHref(filter)}${category?'&sales_category='+encodeURIComponent(category):''}`;
  const [data,setData]=useState<InventoryOverview|null>(null);
  const [state,setState]=useState<'loading'|'ready'|'auth'|'error'>('loading');
  const reload=useRef<()=>void>(()=>{});
  useEffect(()=>{
    let active=true;let current:AbortController|null=null;
    function load(){
      if(current)return;
      const controller=new AbortController();current=controller;
      setState('loading');
      void Promise.all([requestInventoryOverview({sales_category:category,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])}),catalogRequest('/api/admin/sales-categories',parseSalesCategories)]).then(([result,catalogResult])=>{
        if(!active||controller.signal.aborted)return;
        if (catalogResult.ok) {
          setCategories(catalogResult.data.items);
          setCategoryError(false);
          if (category && !catalogResult.data.items.some(item => item.id === category && item.is_active)) {
            setData(null);
            setCategory('');
            return;
          }
        } else {
          setCategoryError(true);
        }
        if(result.ok){setData(result.data);setState('ready');}else {if(result.reason==='auth')setData(null);setState(result.reason==='auth'?'auth':'error');}
      }).finally(()=>{if(current===controller)current=null;});
    }
    const onReturn=()=>{if(document.visibilityState==='visible')load();};
    reload.current=load;load();
    window.addEventListener('focus',onReturn);window.addEventListener('pageshow',onReturn);document.addEventListener('visibilitychange',onReturn);
    return()=>{active=false;current?.abort();window.removeEventListener('focus',onReturn);window.removeEventListener('pageshow',onReturn);document.removeEventListener('visibilitychange',onReturn);};
  },[category]);
  return <section className="dashboard-panel dashboard-live-stock" aria-labelledby="live-stock-title">
    <header className="dashboard-panel-heading"><div><p className="eyebrow">실제 등록 데이터</p><h2 id="live-stock-title">카테고리별 재고 현황</h2></div><button className="dashboard-stock-refresh" onClick={()=>reload.current()}>재고 새로 조회</button></header>
    <SalesCategoryNav items={categories.filter(c=>c.is_active)} value={category} onChange={value=>{if(value===category)return;setData(null);setState('loading');setCategory(value);}}/>{categoryError&&<p role="alert">카테고리를 불러오지 못했습니다. 재고 새로 조회를 눌러 다시 확인해 주세요.</p>}<p className="dashboard-panel-note">선택한 카테고리의 재고와 입고 내역을 표시합니다.</p>
    {!categoryError&&state!=='loading'&&categories.filter(c=>c.is_active).length===0&&<div className="dashboard-empty-row"><h3>먼저 최상위 카테고리를 설정해 주세요</h3><p>고객 메뉴와 이 화면에 표시할 큰 판매 분류를 직접 정합니다. 기존 상품은 유지됩니다.</p><Link href="/admin/categories">카테고리 관리 →</Link></div>}
    <p className="dashboard-panel-note">사용 안 함 옵션을 포함한 보유 재고입니다. 입고·출고·조정이 저장되면 재진입 또는 새로 조회 시 반영됩니다.</p>
    <p className="dashboard-panel-note dashboard-refresh-status" role="status">{state==='loading'?(data?'표시된 수량을 유지하며 최신 재고를 확인하고 있습니다.':'최신 재고를 불러오는 중입니다.'):''}</p>
    {state==='auth'&&<p className="dashboard-stock-error" role="alert">관리자 로그인이 만료되었습니다. <Link href="/admin/login">다시 로그인 →</Link></p>}
    {state==='error'&&<p className="dashboard-stock-error" role="alert">{data?'최신 조회에 실패해 마지막 확인 재고와 입고 내역을 표시합니다.':'재고를 불러오지 못했습니다.'} 재고 새로 조회로 다시 확인해 주세요.</p>}
    {data&&state!=='auth'&&<>
      <nav className="dashboard-live-metrics" aria-label="실제 재고 요약" aria-busy={state==='loading'}>
        <Link className="dashboard-metric" href={scopedHref('all')}><span>현재 보유 재고</span><strong>{data.total_on_hand.toLocaleString('ko-KR')}<small>개</small></strong><span className="metric-hint">조회 범위 {data.option_count.toLocaleString('ko-KR')}개 옵션 · 재고 보기 →</span></Link>
        <Link className={`dashboard-metric ${data.low_stock_count?'dashboard-metric-low':'dashboard-metric-healthy'}`} href={scopedHref('low')}><span>재고 부족 옵션</span><strong>{data.low_stock_count.toLocaleString('ko-KR')}<small>개 옵션</small></strong><span className="metric-hint">옵션별 부족 기준 이하 · 부족 목록 보기 →</span></Link>
      </nav>
      {data.option_count===0?<p className="dashboard-empty-row">선택한 카테고리에 등록된 상품 옵션이 없습니다.</p>:data.low_stock_count===0?<p className="dashboard-stock-healthy"><StatusBadge kind="stock_healthy">조회 범위 재고 양호</StatusBadge></p>:<>
        <div className="dashboard-panel-heading"><h3>먼저 확인할 부족 옵션</h3><p className="dashboard-panel-note">현재 수량이 적은 순 · 최대 5개</p></div>
        <ul className="dashboard-stock-preview">{data.low_stock_preview.map(item=><li key={item.id}><Link href={`${scopedHref('low')}&product_id=${encodeURIComponent(item.product_id)}`} aria-label={`${item.product_name} ${item.color} ${item.size} 부족 재고 보기`}><div><strong>{item.product_name}</strong><span>{item.color} / {item.size}{!item.is_active?' · 사용 안 함':''}</span></div><div className="dashboard-stock-preview-value"><strong>{item.on_hand.toLocaleString('ko-KR')}개</strong><span>부족 기준 {item.reorder_point.toLocaleString('ko-KR')}개</span></div><StatusBadge kind="low_stock">부족</StatusBadge><span aria-hidden="true">→</span></Link></li>)}</ul>
      </>}
      <section className="dashboard-receipts" aria-labelledby="recent-receipts-title">
        <div className="dashboard-panel-heading">
          <h3 id="recent-receipts-title">최근 입고 내역</h3>
          <Link href={scopedHref('all')}>재고 관리 →</Link>
        </div>
        {data.recent_receipts.length === 0 ? (
          <p className="dashboard-empty-row">이 조회 범위에 기록된 입고가 없습니다.</p>
        ) : (
          <ul className="dashboard-receipt-list">
            {data.recent_receipts.map(receipt => (
              <li key={receipt.id}>
                <div>
                  <Link href={`${scopedHref('all')}&product_id=${encodeURIComponent(receipt.product_id)}`}>
                    {receipt.product_name}
                  </Link>
                  <span className="dashboard-row-meta">{receipt.code}</span>
                </div>
                <time className="dashboard-row-meta" dateTime={receipt.created_at}>{dashboardDate(receipt.created_at)}</time>
                <strong className="dashboard-receipt-quantity">+{receipt.quantity.toLocaleString('ko-KR')}개</strong>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="dashboard-panel-note">부족: 현재 수량이 옵션별 기준 이하인 경우입니다. <time dateTime={data.as_of}>조회 기준 {dashboardDate(data.as_of)} (한국 시간)</time></p>
    </>}
  </section>;
}
