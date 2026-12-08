'use client';

import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {adminAuthFetch,ADMIN_EXPIRED_EVENT} from '@/lib/admin-auth-fetch';
import {channelLabels} from '@/lib/sales-operations';
import {approvalInput,parseReviewApprovals,parseReviewRows,reviewHref,reviewItemInput,reviewItemKey,
  reviewSellerKey,type Approval,type ReviewRows,type ReviewSeller,type SkuLabels} from '@/lib/external-sku-review';
import {FormChoice,FormLabel,FormSelect} from '@/components/ui/form-controls';
import {AdminActionIcon} from '@/components/ui/admin-action-icon';
import {SaveResult} from '@/components/ui/save-result';
import {ReviewSku,ReviewTable} from './review-content';

export function ReviewSellerSelect({sellers,seller,mode}:{sellers:ReviewSeller[];seller?:ReviewSeller;mode:''|'history'}) {
  const router = useRouter();
  return <div className="ds-form sku-review-seller">
    <FormLabel htmlFor="sku-review-seller">판매 계정</FormLabel>
    <FormSelect id="sku-review-seller" value={seller ? reviewSellerKey(seller) : ''}
      options={sellers.map(item=>({value:reviewSellerKey(item),label:`${channelLabels[item.channel]} · ${item.seller_account_id}`}))}
      onChange={key=>router.push(reviewHref(sellers.find(item=>reviewSellerKey(item) === key),mode))}/>
  </div>;
}

export function RetryReview({message}:{message:string}) {
  const router = useRouter();
  return <section className="catalog-panel sku-review-retry" role="alert">
    <p>{message}</p><button className="catalog-link-button sales-action" onClick={()=>router.refresh()}>
      <AdminActionIcon action="refresh"/>다시 조회</button>
  </section>;
}

type Receipt = {managerId:string;sellerKey:string;approvals:Approval[];labels:SkuLabels};
let lastReceipt:Receipt|null = null;
const receiptListeners = new Set<()=>void>();
function setReceipt(receipt:Receipt|null) {
  lastReceipt = receipt;
  receiptListeners.forEach(listener=>listener());
}
function subscribeReceipt(listener:()=>void) {
  receiptListeners.add(listener);
  return ()=>{receiptListeners.delete(listener);};
}
const getReceipt = ()=>lastReceipt;
const noReceipt = ()=>null;

export function ReviewReceipt({managerId,seller}:{managerId:string;seller:ReviewSeller}) {
  const router = useRouter();
  const receipt = useSyncExternalStore(subscribeReceipt,getReceipt,noReceipt);
  const matches = receipt?.managerId === managerId && receipt.sellerKey === reviewSellerKey(seller);
  useEffect(()=>{
    if (matches) router.refresh();
    else if (receipt) setReceipt(null);
  },[matches,receipt,router]);
  useEffect(()=>{
    const clear = ()=>setReceipt(null);
    window.addEventListener(ADMIN_EXPIRED_EVENT, clear);
    return ()=>window.removeEventListener(ADMIN_EXPIRED_EVENT,clear);
  },[]);
  if (!matches || !receipt) return null;
  const approvedByMe = receipt.approvals.every(item=>item.manager_id === managerId);
  return <SaveResult className="sku-review-receipt" title={approvedByMe ? `${receipt.approvals.length}개 품목의 SKU 연결을 승인했어요.` :
    `${receipt.approvals.length}개 품목의 SKU 연결을 확인했어요.`} status={approvedByMe ? '승인 완료' : '연결 확인'}
    actions={<><Link className="catalog-link-button sales-action" href={reviewHref(seller,'history')}><AdminActionIcon action="history"/>변경 이력</Link>
      <button className="catalog-link-button" onClick={()=>setReceipt(null)}>안내 닫기</button></>}>
    <ul className="sku-review-receipt-list">{receipt.approvals.map(item=><li key={item.id}>
      <strong>{item.order_id} · {item.item_key}</strong><div><ReviewSku id={item.after_sku_id} labels={receipt.labels}/></div>
    </li>)}</ul>
  </SaveResult>;
}

const problems = {
  conflict:'다른 관리자가 연결했거나 후보 근거가 바뀌었습니다. 선택은 그대로 유지됩니다.',
  refresh:'최신 후보를 불러오지 못했습니다. 선택은 그대로 유지됩니다.',
  uncertain:'승인 결과를 확인하지 못했습니다. 같은 선택으로 결과를 다시 확인할 수 있습니다.',
  denied:'이 판매 계정의 SKU를 승인할 권한이 없습니다.',
  validation:'선택한 품목을 처리하지 못했습니다. 최신 후보를 확인해 주세요.',
} as const;
type Problem = keyof typeof problems;

async function postReview(seller:ReviewSeller,mode:'preview'|'approvals',items:unknown) {
  const query = new URLSearchParams({channel:seller.channel,seller:seller.seller_account_id,action:mode});
  return adminAuthFetch(`/api/admin/external-sku-review?${query}`,{
    method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({items}),signal:AbortSignal.timeout(15000),
  });
}

export function ReviewApprover({initial,seller,managerId,offset}:{initial:ReviewRows;seller:ReviewSeller;managerId:string;offset:number}) {
  const [rows,setRows] = useState(initial);
  const [selected,setSelected] = useState(new Set<string>());
  const [problem,setProblem] = useState<Problem|null>(null);
  const [busy,setBusy] = useState(false);
  const [refreshed,setRefreshed] = useState(false);
  const alert = useRef<HTMLDivElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const requestLock = useRef(false);
  const router = useRouter();
  const pendingItems = approvalInput(rows.items,selected);
  const blockedSelection = selected.size > pendingItems.length;
  const needsRefresh = problem === 'conflict' || problem === 'refresh' || problem === 'validation';

  useEffect(()=>{if (problem) alert.current?.focus();},[problem]);
  useEffect(()=>{if (refreshed) status.current?.focus();},[refreshed]);

  async function refresh() {
    if (requestLock.current) return;
    requestLock.current = true;
    setBusy(true);
    setRefreshed(false);
    try {
      const response = await postReview(seller,'preview',rows.items.map(reviewItemInput));
      if (response.status === 403) {setProblem('denied');return;}
      if (!response.ok) throw Error('Preview refresh unsuccessful');
      const latest = parseReviewRows(await response.json());
      const expected = new Set(rows.items.map(reviewItemKey));
      if (latest.items.length !== expected.size || latest.items.some(item=>!expected.has(reviewItemKey(item)))) {
        throw Error('Preview scope changed');
      }
      setRows(latest);
      setProblem(null);
      setRefreshed(true);
    } catch {setProblem('refresh');}
    finally {requestLock.current=false;setBusy(false);}
  }

  async function approve() {
    if (requestLock.current || !pendingItems.length || blockedSelection || needsRefresh || problem === 'denied') return;
    requestLock.current = true;
    setBusy(true);
    try {
      const response = await postReview(seller,'approvals',pendingItems);
      if (response.status === 409) {setProblem('conflict');return;}
      if (response.status === 403) {setProblem('denied');return;}
      if (response.status === 422) {setProblem('validation');return;}
      if (!response.ok) throw Error('Approval response unavailable');
      const {approvals} = parseReviewApprovals(await response.json());
      const expected = new Map(pendingItems.map(item=>[reviewItemKey(item),item.evidence_id]));
      const targets = new Map(rows.items.map(item=>[reviewItemKey(item),item.evidence?.candidate_ids[0]]));
      if (approvals.length !== expected.size || new Set(approvals.map(reviewItemKey)).size !== expected.size ||
          approvals.some(item=>expected.get(reviewItemKey(item)) !== item.evidence_id ||
            targets.get(reviewItemKey(item)) !== item.after_sku_id)) throw Error('Approval response mismatch');
      setReceipt({managerId,sellerKey:reviewSellerKey(seller),approvals,labels:rows.sku_labels});
      router.replace(reviewHref(seller,'',offset));
      return;
    } catch {setProblem('uncertain');}
    finally {requestLock.current=false;setBusy(false);}
  }

  return <section className="catalog-panel sku-review-panel" aria-labelledby="sku-approval-items">
    <div className="sku-review-section-heading"><h2 id="sku-approval-items">승인할 품목</h2><span>선택 {selected.size}개</span></div>
    {problem && <div ref={alert} tabIndex={-1} role="alert" className="sku-review-problem">
      <strong>{problems[problem]}</strong>
      {needsRefresh && <button className="catalog-link-button sales-action" disabled={busy} onClick={()=>void refresh()}>
        <AdminActionIcon action="refresh"/>{busy ? '확인 중' : '최신 후보 확인'}</button>}
    </div>}
    {refreshed && <p ref={status} tabIndex={-1} role="status" className="sku-review-inline-status">
      {blockedSelection ? '선택을 유지했습니다. 승인할 수 없는 품목은 선택을 해제해 주세요.' : '선택을 유지했습니다. 최신 후보를 확인한 뒤 다시 승인해 주세요.'}
    </p>}
    {rows.items.length ? <ReviewTable rows={rows.items} labels={rows.sku_labels} selection={(row,index)=>{
      const key = reviewItemKey(row);
      const isSelected = selected.has(key);
      return row.status === 'ready' || isSelected ? <FormChoice id={`sku-review-choice-${index}`} label="선택"
        aria-labelledby={`sku-review-choice-${index}-label sku-review-item-${index}`} checked={isSelected}
        disabled={busy || problem === 'uncertain' || problem === 'denied'}
        onChange={event=>{
          const checked = event.target.checked;
          setSelected(previous=>{
            const next = new Set(previous);
            if (checked) next.add(key); else next.delete(key);
            return next;
          });
        }}/> : <span className="sku-review-secondary">—</span>;
    }}/> : <p>승인할 품목이 없습니다.</p>}
    <div className="sku-review-approval-actions">
      <p aria-live="polite">{selected.size}개 품목 선택</p>
      <div className="catalog-actions">
        <Link className="catalog-link-button sales-action" href={reviewHref(seller,'',offset)}><AdminActionIcon action="back"/>목록으로</Link>
        <button className="catalog-link-button catalog-primary sales-action" type="button" onClick={()=>void approve()}
          disabled={busy || !pendingItems.length || blockedSelection || needsRefresh || problem === 'denied'}>
          <AdminActionIcon action="save"/>{busy && !needsRefresh ? '확인 중' : problem === 'uncertain' ? '승인 결과 다시 확인' : '선택 품목 승인'}
        </button>
      </div>
    </div>
  </section>;
}
