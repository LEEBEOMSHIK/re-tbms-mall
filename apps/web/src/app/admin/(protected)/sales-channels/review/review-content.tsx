import Link from 'next/link';
import type {ReactNode} from 'react';
import {AdminActionIcon} from '@/components/ui/admin-action-icon';
import {reviewHref,reviewItemKey,reviewStatuses,type ReviewRow,type ReviewSeller,type SkuLabels,type parseReviewHistory} from '@/lib/external-sku-review';

const koreaTime = new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'short'});

export function ReviewSku({id,labels}:{id:string|null;labels:SkuLabels}) {
  if (!id) return <span className="sku-review-secondary">미연결</span>;
  const label = Object.hasOwn(labels,id) ? labels[id] : null;
  return label ? <><strong>{label.product_name}</strong><small>{label.sku_code}</small></> : <span>{id}</span>;
}

export function ReviewTable({rows,labels,selection}:{rows:ReviewRow[];labels:SkuLabels;selection?:(row:ReviewRow,index:number)=>ReactNode}) {
  return <table className="sales-rows sku-review-table" role="table">
    <thead role="rowgroup"><tr role="row">
      <th scope="col">주문 품목</th><th scope="col">후보 SKU</th><th scope="col">현재 연결</th><th scope="col">검토 상태</th>
      {selection && <th scope="col">승인 선택</th>}
    </tr></thead>
    <tbody role="rowgroup">{rows.map((row,index)=><tr role="row" key={reviewItemKey(row)}>
      <th scope="row" role="rowheader" id={`sku-review-item-${index}`}>
        <strong>{row.order_id} · {row.item_key}</strong>
        {row.external_product_id && <small>상품 코드 {row.external_product_id}{row.external_option_id && ` · 옵션 ${row.external_option_id}`}</small>}
      </th>
      <td role="cell"><span className="sku-review-mobile-label">후보 SKU</span>
        {row.evidence?.candidate_ids.length ? <ul className="sku-review-candidates">{row.evidence.candidate_ids.map(id=><li key={id}><ReviewSku id={id} labels={labels}/></li>)}</ul> : <span className="sku-review-secondary">—</span>}
        {row.evidence && <small>근거 v{row.evidence.version}</small>}
      </td>
      <td role="cell"><span className="sku-review-mobile-label">현재 연결</span><ReviewSku id={row.linked_sku_id} labels={labels}/></td>
      <td role="cell"><span className="sku-review-mobile-label">검토 상태</span>
        <span className="sku-review-status" data-status={row.status}>{reviewStatuses[row.status]}</span>
      </td>
      {selection && <td role="cell" className="sku-review-selection">{selection(row,index)}</td>}
    </tr>)}</tbody>
  </table>;
}

export function ReviewHistory({history,seller,managerId,historyLimit,query}:{history:ReturnType<typeof parseReviewHistory>;
  seller:ReviewSeller;managerId:string;historyLimit:number;query:string}) {
  function older(key:'evidence_before'|'approval_before',last:number) {
    const params = new URLSearchParams(query);
    params.delete('limit');
    params.set(key,String(last));
    return `${reviewHref(seller,'history')}&${params}`;
  }
  const candidates = history.candidate_changes.slice(0,historyLimit);
  const approvals = history.approvals.slice(0,historyLimit);
  return <>
    {query.includes('_before=') && <div className="sku-review-history-latest"><Link className="catalog-link-button sales-action"
      href={reviewHref(seller,'history')}><AdminActionIcon action="back"/>최신 이력 보기</Link></div>}
    <section className="catalog-panel sku-review-panel" aria-labelledby="sku-candidates-history">
      <div className="sku-review-section-heading"><h2 id="sku-candidates-history">후보 근거 변경</h2></div>
      {candidates.length ? <ul className="sku-review-history-list">{candidates.map(row=><li key={row.id}>
        <div><strong>상품 {row.external_product_id}{row.external_option_id && ` · 옵션 ${row.external_option_id}`}</strong>
          <small>{row.source === 'synthetic_file' ? '합성 파일' : '합성 API'} · {row.source_ref}</small>
        </div>
        <div>{row.candidate_ids.length ? <ul className="sku-review-candidates">{row.candidate_ids.map(id=><li key={id}><ReviewSku id={id} labels={history.sku_labels}/></li>)}</ul> : <span>후보 없음</span>}</div>
        <div><span className="sku-review-status">근거 v{row.version}</span><small>{koreaTime.format(new Date(row.recorded_at))}</small></div>
      </li>)}</ul> : <p>{query.includes('evidence_before=') ? '이전 후보 변경 이력이 없습니다.' : '이 계정의 후보 변경 이력이 없습니다.'}</p>}
      {history.candidate_changes.length > historyLimit && <Link className="catalog-link-button sales-action sku-review-history-more"
        href={older('evidence_before',candidates[historyLimit-1].id)}>이전 근거 보기<AdminActionIcon action="next"/></Link>}
    </section>
    <section className="catalog-panel sku-review-panel" aria-labelledby="sku-approvals-history">
      <div className="sku-review-section-heading"><h2 id="sku-approvals-history">품목 승인 내역</h2></div>
      {approvals.length ? <ul className="sku-review-history-list">{approvals.map(row=><li key={row.id}>
        <div><strong>{row.order_id} · {row.item_key}</strong><small>근거 번호 {row.evidence_id}</small></div>
        <div className="sku-review-before-after">
          <div><span className="sku-review-secondary">연결 전</span><ReviewSku id={row.before_sku_id} labels={history.sku_labels}/></div>
          <div><span className="sku-review-secondary">연결 후</span><ReviewSku id={row.after_sku_id} labels={history.sku_labels}/></div>
        </div>
        <div><span>{row.manager_id === managerId ? '내 승인' : `관리자 ${row.manager_id}`}</span><small>{koreaTime.format(new Date(row.approved_at))}</small></div>
      </li>)}</ul> : <p>{query.includes('approval_before=') ? '이전 승인 내역이 없습니다.' : '이 계정의 승인 내역이 없습니다.'}</p>}
      {history.approvals.length > historyLimit && <Link className="catalog-link-button sales-action sku-review-history-more"
        href={older('approval_before',approvals[historyLimit-1].id)}>이전 승인 보기<AdminActionIcon action="next"/></Link>}
    </section>
  </>;
}
