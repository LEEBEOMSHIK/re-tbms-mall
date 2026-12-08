import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireAdminSession, requestAdminAccount} from '@/lib/admin-session';
import {DENIED_PATH} from '@/lib/admin-permissions';
import {channelLabels} from '@/lib/sales-operations';
import {parseReviewHistory,parseReviewPage,parseReviewSellers,reviewApiPath,reviewHref,SKU_REVIEW_API,
  SKU_REVIEW_PAGE_SIZE} from '@/lib/external-sku-review';
import {AdminActionIcon} from '@/components/ui/admin-action-icon';
import {ReviewApprover, ReviewReceipt, ReviewSellerSelect, RetryReview} from './review-client';
import {ReviewHistory, ReviewTable} from './review-content';
import '../../catalog/catalog.css';
import '../../sales-operations.css';
import './review.css';

export type ReviewSearch = Record<string,string|string[]|undefined>;
type Mode = 'approve'|'history'|'';
const titles = {'':'합성 주문 SKU 검토',approve:'선택한 SKU 승인',history:'SKU 변경 이력'};
const descriptions = {'':'판매 계정별 후보와 현재 연결을 확인합니다.',
  approve:'연결할 품목만 선택해 승인하세요.',history:'판매 계정의 후보 근거와 품목별 승인 내역을 확인합니다.'};
const historyLimit = 20;

function queryNumber(value:ReviewSearch[string], max=Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return 0;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= max ? parsed : 0;
}

async function loadReview<T>(token:string,path:string,parse:(data:unknown)=>T) {
  const response = await requestAdminAccount(path,{token});
  if (response?.status === 401) redirect('/admin/login');
  if (response?.status === 403) redirect(DENIED_PATH);
  if (!response?.ok) return null;
  try {return parse(await response.json());} catch {return null;}
}

export async function SkuReviewPage({searchParams,mode=''}:{searchParams:Promise<ReviewSearch>;mode?:Mode}) {
  const {identity,token} = await requireAdminSession();
  if (identity.role !== 'owner' || !identity.id) redirect(DENIED_PATH);
  const query = await searchParams;
  const sellers = await loadReview(token,`${SKU_REVIEW_API}/sellers`,parseReviewSellers);
  const seller = sellers?.find(item => item.channel === query.channel && item.seller_account_id === query.seller) ??
    (query.channel === undefined && query.seller === undefined ? sellers?.[0] : undefined);
  const offset = seller ? Math.min(Math.floor(queryNumber(query.offset,2**31-1)/SKU_REVIEW_PAGE_SIZE),
    Math.floor((seller.item_count-1)/SKU_REVIEW_PAGE_SIZE))*SKU_REVIEW_PAGE_SIZE : 0;
  const rows = seller && mode !== 'history' ? await loadReview(token,
    reviewApiPath(seller,'items',new URLSearchParams({offset:String(offset),limit:String(SKU_REVIEW_PAGE_SIZE)})),parseReviewPage) : null;
  const historyQuery = new URLSearchParams({limit:String(historyLimit+1)});
  for (const key of ['evidence_before','approval_before']) {
    const value = queryNumber(query[key]);
    if (value) historyQuery.set(key,String(value));
  }
  const history = seller && mode === 'history' ? await loadReview(token,
    reviewApiPath(seller,'history',historyQuery),parseReviewHistory) : null;

  return <main id="main" className="catalog-manager sales-operations sku-review">
    <header className="catalog-heading sku-review-heading">
      <div>
        <Link className="sku-review-back" href={mode ? reviewHref(seller,'',offset) : '/admin/sales-channels'}>
          <AdminActionIcon action="back"/>{mode ? 'SKU 검토 목록' : '판매 채널 관리'}
        </Link>
        <h1>{titles[mode]}</h1><p>{descriptions[mode]}</p>
      </div>
      <span className="sku-review-scope">합성 주문</span>
    </header>
    {!sellers ? <RetryReview message="판매 계정을 불러오지 못했습니다."/> : sellers.length === 0 ?
      <section className="catalog-panel"><p>검토할 합성 주문이 없습니다.</p></section> : mode === 'approve' ?
        <section className="catalog-panel sku-review-account" aria-label="선택한 판매 계정">
          {seller ? <><span>판매 계정</span><strong>{channelLabels[seller.channel]} · {seller.seller_account_id}</strong></> :
            <p>검토 목록에서 판매 계정을 선택해 주세요.</p>}
        </section> : <section className="catalog-panel sku-review-toolbar">
          <ReviewSellerSelect sellers={sellers} seller={seller} mode={mode}/>
          {seller && mode !== 'history' && <div className="catalog-actions">
            <Link className="catalog-link-button sales-action" href={reviewHref(seller,'history')}>
              <AdminActionIcon action="history"/>변경 이력
            </Link>
            {rows?.items.some(row=>row.status === 'ready') && <Link className="catalog-link-button catalog-primary sales-action" href={reviewHref(seller,'approve',offset)}>
              <AdminActionIcon action="save"/>선택 승인
            </Link>}
          </div>}
          {!seller && <p role="status">판매 계정을 선택해 주세요.</p>}
        </section>}
    {seller && mode === '' && <>
      <ReviewReceipt managerId={identity.id} seller={seller}/>
      {rows ? <section className="catalog-panel sku-review-panel" aria-labelledby="sku-review-list-title">
        <div className="sku-review-section-heading"><h2 id="sku-review-list-title">주문 품목</h2><span>총 {rows.total}개</span></div>
        {rows.items.length ? <ReviewTable rows={rows.items} labels={rows.sku_labels}/> : <p>이 계정에 검토할 품목이 없습니다.</p>}
        {rows.total > SKU_REVIEW_PAGE_SIZE && <nav aria-label="주문 품목 페이지" className="sku-review-pagination">
          {offset > 0 && <Link className="catalog-link-button sales-action" href={reviewHref(seller,'',offset-SKU_REVIEW_PAGE_SIZE)}><AdminActionIcon action="back"/>이전</Link>}
          <span>{1 + offset/SKU_REVIEW_PAGE_SIZE} / {Math.ceil(rows.total/SKU_REVIEW_PAGE_SIZE)}</span>
          {offset+SKU_REVIEW_PAGE_SIZE < rows.total && <Link className="catalog-link-button sales-action" href={reviewHref(seller,'',offset+SKU_REVIEW_PAGE_SIZE)}>다음<AdminActionIcon action="next"/></Link>}
        </nav>}
      </section> : <RetryReview message="주문 품목을 불러오지 못했습니다."/>}
    </>}
    {seller && mode === 'approve' && (rows ? <ReviewApprover key={reviewHref(seller,'approve',offset)}
      initial={rows} seller={seller} managerId={identity.id} offset={offset}/> : <RetryReview message="승인할 품목을 불러오지 못했습니다."/>)}
    {seller && mode === 'history' && (history ? <ReviewHistory history={history} seller={seller} managerId={identity.id}
      historyLimit={historyLimit} query={historyQuery.toString()}/> : <RetryReview message="변경 이력을 불러오지 못했습니다."/>)}
  </main>;
}
