'use client';

import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {cancellationReasons,parseCancellation,type CancellationReason,type CancellationState} from '@/lib/pre-dispatch-cancellation';
import {AdminActionIcon} from './ui/admin-action-icon';
import {SaveResult} from './ui/save-result';
import './sales-orders.css';
import './admin-order-cancellation.css';

type CancelRequest={request_id:string;version:number;reason:CancellationReason;review_id?:string};
type RefundCheck={action:'check'};
type ReviewDismissal={action:'dismiss';review_id:string};
const money=(amount:number)=>amount.toLocaleString('ko-KR')+'원';

async function readResult(id:string,signal:AbortSignal,body?:CancelRequest|RefundCheck|ReviewDismissal){
  const response=await fetch('/api/admin/sales-orders/'+id+'/cancellation',{
    cache:'no-store',signal,...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),
  });
  if(!response.ok)return {status:response.status};
  return {status:response.status,value:parseCancellation(await response.json(),id)};
}

export function AdminOrderCancellation({id}:{id:string}){
  const [record,setRecord]=useState<CancellationState|null>(null);
  const [reason,setReason]=useState<CancellationReason|''>('');
  const [attempt,setAttempt]=useState(0);
  const [error,setError]=useState('');
  const [refreshNeeded,setRefreshNeeded]=useState(false);
  const [busy,setBusy]=useState(false);
  const [confirmed,setConfirmed]=useState<'cancelled'|'dismissed'|null>(null);
  const [retry,setRetry]=useState<CancelRequest|null>(null);
  const errorFocus=useRef<HTMLParagraphElement>(null);
  const active=useRef<AbortController|null>(null);
  const detail='/admin/orders/'+id;

  useEffect(()=>{
    const controller=new AbortController();
    void readResult(id,AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]))
      .then(({status,value})=>{
        if(controller.signal.aborted)return;
        if(value){setRecord(value);setError('');setRefreshNeeded(false);return;}
        setRecord(null);
        setError(status===409?'이 주문은 출고 전 취소를 진행할 수 없어요. 주문 상세에서 배송 상태를 확인해 주세요.':'취소 정보를 불러오지 못했어요.');
      }).catch(()=>{if(!controller.signal.aborted)setError('취소 정보를 불러오지 못했어요.');});
    return ()=>controller.abort();
  },[id,attempt]);
  useEffect(()=>()=>active.current?.abort(),[]);
  useEffect(()=>{if(error)errorFocus.current?.focus();},[error]);

  async function submit(dismiss=false){
    if(active.current||!record||refreshNeeded||(!dismiss&&!record.can_act))return;
    let request:CancelRequest|RefundCheck|ReviewDismissal;
    if(record.state==='eligible'){
      const review=record.review?.state==='pending'?record.review.id:null;
      if(dismiss){
        if(!review)return;
        request={action:'dismiss',review_id:review};
      }else{
        const selected=review?'customer_request':reason;
        if(!selected)return;
        request=retry??{request_id:crypto.randomUUID(),version:record.version,reason:selected,...(review?{review_id:review}:{})};
        setRetry(request);
      }
    }else request={action:'check'};
    const controller=new AbortController();
    active.current=controller;
    setBusy(true);setError('');
    try{
      const {status,value}=await readResult(id,AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]),request);
      if(controller.signal.aborted)return;
      if(status===409){
        setRetry(null);
        setRefreshNeeded(true);
        setError('주문 상태가 바뀌었어요. 선택한 사유를 유지했습니다. 최신 상태를 확인해 주세요.');
      }else if(!value||(value.state==='eligible'&&(!dismiss||value.review?.state!=='dismissed'))){
        setError('처리 결과를 받지 못했어요. 같은 요청으로 결과를 다시 확인해 주세요.');
      }else{
        setRecord(value);
        setRetry(null);
        setConfirmed(dismiss?'dismissed':'cancelled');
      }
    }catch{
      if(!controller.signal.aborted)setError('처리 결과를 받지 못했어요. 같은 요청으로 결과를 다시 확인해 주세요.');
    }finally{
      active.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  const eligible=record?.state==='eligible';
  const reviewPending=eligible&&record.review?.state==='pending';
  const refunded=record?.state==='refunded';
  const checkAction=record?.can_act&&!eligible&&<button type="button" className="sales-action admin-action" disabled={busy||refreshNeeded} onClick={()=>void submit()}>
    <AdminActionIcon action="refresh"/>{busy?'환불 결과 확인 중':'환불 결과 다시 확인'}
  </button>;
  return <section className="sales-orders sales-orders-admin order-cancellation-editor">
    <header className="sales-orders-heading"><div><h1>{reviewPending?'고객 취소 요청 확인':'출고 전 주문 취소'}</h1><p>{reviewPending?'취소 요청을 확인하고 처리 방법을 선택하세요.':'택배사 인계 전 주문 전체를 취소합니다.'}</p></div>
      <Link href={detail} className="sales-action admin-action"><AdminActionIcon action="back"/>주문 상세</Link>
    </header>
    {error&&<div className="sales-panel order-cancellation-feedback"><p ref={errorFocus} role="alert" tabIndex={-1}>{error}</p>
      {(!record||refreshNeeded)&&<button type="button" className="sales-action admin-action" onClick={()=>{setError('');setAttempt(n=>n+1);}}><AdminActionIcon action="refresh"/>최신 주문 상태 조회</button>}
    </div>}
    {!record&&!error&&<p role="status">주문 정보를 불러오고 있어요.</p>}
    {record&&confirmed&&<SaveResult key={record.state} status={confirmed==='dismissed'?'확인 완료':refunded?'환불 확인':'취소 등록'} title={confirmed==='dismissed'?'출고 계속을 기록했어요.':refunded?'전액 환불을 확인했어요.':'주문 취소를 기록했어요.'} actions={<>
      <Link href={detail} className="sales-action admin-action"><AdminActionIcon action="back"/>주문 상세로 돌아가기</Link>
      {checkAction}
    </>}>
      <p>{record.number}{confirmed!=='dismissed'&&<> · {refunded?'확정 환불액':'환불 예정액'} {money(record.amount)}</>}</p>
      <p>{confirmed==='dismissed'?'택배사 인계 보류를 해제했어요.':refunded?'이 주문의 출고 배정은 해제됐어요.':'출고 배정을 해제했어요. 결제사 환불 결과를 기다리고 있어요.'}</p>
      {record.is_demo&&<p className="sales-demo">테스트 주문 · 실제 결제·환불 없음</p>}
    </SaveResult>}
    {record&&!confirmed&&<section className="sales-panel">
      <h2>{eligible?'취소 대상 주문':'취소·환불 상태'}</h2>
      <dl className="sales-facts"><div><dt>주문번호</dt><dd>{record.number}</dd></div>
        <div><dt>{refunded?'확정 환불액':'환불 예정액'}</dt><dd>{money(record.amount)}</dd></div>
        <div><dt>{eligible?'취소 범위':'환불 상태'}</dt><dd>{eligible?'주문 전체':refunded?'전액 환불 완료':'환불 확인 중'}</dd></div></dl>
      {record.is_demo&&<p className="sales-demo">테스트 주문 · 실제 결제·환불 없음</p>}
      {record.reason&&<p className="sales-muted">취소 사유 {cancellationReasons[record.reason]}</p>}
      {eligible&&<p className="sales-muted">취소를 등록하면 출고가 중단되고 배정된 재고가 해제됩니다. 배송비를 포함한 결제금액 전액의 환불을 요청합니다.</p>}
      {!record.can_act&&!refunded&&<p className="sales-muted">결제사 연동이 완료되면 처리할 수 있어요.</p>}
      {reviewPending&&<div className="sales-cancel">
        <p role="status">고객 요청 확인 대기 · 택배사 인계 보류</p>
        <div className="sales-cancel-actions">
          {record.can_act&&<button type="button" className="sales-action admin-action" disabled={busy||refreshNeeded} onClick={()=>void submit()}>
            <AdminActionIcon action={retry?'refresh':'cancel'}/>{retry?'같은 요청 결과 확인':'취소 승인 및 환불 요청'}
          </button>}
          <button type="button" className="sales-action admin-action" disabled={busy||refreshNeeded||!!retry} onClick={()=>void submit(true)}>
            <AdminActionIcon action="next"/>출고 계속
          </button>
        </div>
      </div>}
      {eligible&&!reviewPending&&record.can_act&&<form onSubmit={event=>{event.preventDefault();void submit();}}>
        <label htmlFor="cancellation-reason">취소 사유</label>
        <select id="cancellation-reason" required value={reason} disabled={busy||!!retry||refreshNeeded} onChange={event=>setReason(event.target.value as CancellationReason|'')}>
          <option value="">사유를 선택하세요</option>
          {Object.entries(cancellationReasons).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
        <button type="submit" className="sales-action admin-action" disabled={!reason||busy||refreshNeeded}>
          <AdminActionIcon action={retry?'refresh':'cancel'}/>{busy?'취소 처리 중':retry?'같은 요청 결과 확인':'취소 등록 및 환불 요청'}
        </button>
      </form>}
      {checkAction}
    </section>}
  </section>;
}
