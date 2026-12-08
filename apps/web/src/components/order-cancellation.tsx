'use client';
import Link from 'next/link';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {parseOrderDetail,type OrderDetail} from '@/lib/sales-orders';
import {SaveResult} from './ui/save-result';

export function OrderCancellation({order,guard,onResult,onReload,children}:{
 children:ReactNode;order:OrderDetail;guard:string;onResult:(detail:OrderDetail)=>void;onReload:()=>void;
}){
 const [confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [finished,setFinished]=useState<'paid'|'unpaid'|null>(null);
 const requestId=useRef(''),active=useRef<AbortController|null>(null);
 const paid=!!order.paid_cancel_action, review=order.paid_cancel_action==='review';
 const storageKey=(paid?'paid-order-cancel:':'order-cancel:')+order.id+':'+guard;
 const paidNotice=order.cancellation?'주문이 취소됐어요.':order.cancel_review==='pending'?
  '취소 확인을 요청했어요.':order.cancel_review==='dismissed'?'관리자 확인 후 출고를 계속해요.':'';
 const refund=order.cancellation;
 useEffect(()=>()=>{active.current?.abort();},[]);
 async function cancel(checkRefund=false){
  if(active.current||!guard||(checkRefund?!order.paid_refund_retry:!paid&&!order.can_cancel))return;
  const paidRequest=paid||checkRefund;
  const controller=new AbortController();
  active.current=controller;setBusy(true);setError('');
  try{
   if(!checkRefund&&!requestId.current){
    try{requestId.current=sessionStorage.getItem(storageKey)||'';}catch{}
    if(!requestId.current)requestId.current=crypto.randomUUID();
    try{sessionStorage.setItem(storageKey,requestId.current);}catch{}
   }
   const response=await fetch('/api/customer/sales-orders/'+order.id+(paidRequest?'/paid-cancellation':'/cancel'),{
    method:'POST',credentials:'same-origin',cache:'no-store',
    signal:AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]),
    headers:{'Content-Type':'application/json','X-Cart-Session':guard},body:JSON.stringify(checkRefund?{action:'check'}:{request_id:requestId.current})
   });
   if(controller.signal.aborted)return;
   if(response.status===401||response.status===404){onReload();return;}
   if(response.status===409){
    setError('주문 상태가 바뀌었어요. 최신 주문 상태를 확인해 주세요.');return;
   }
   if(!response.ok)throw Error();
   const raw=await response.json(),updated=parseOrderDetail(raw);
   if(controller.signal.aborted)return;
   const outcome=paidRequest?!!updated.cancellation||(!checkRefund&&!!updated.cancel_review):['cancelled','expired'].includes(updated.status);
   if(updated.id!==order.id||raw.session_guard!==guard||!outcome)throw Error();
   if(!checkRefund){try{sessionStorage.removeItem(storageKey);}catch{}}
   requestId.current='';setFinished(paidRequest?'paid':'unpaid');setConfirm(false);onResult(updated);
  }catch{
   if(!controller.signal.aborted)setError('취소 결과를 확인하지 못했어요. 주문 상태를 확인하거나 같은 요청으로 다시 시도해 주세요.');
  }finally{
   if(!controller.signal.aborted){active.current=null;setBusy(false);}
  }
 }
 const explanation=refund?(refund.state==='refunded'?'확정 환불액 ':'환불 예정액 ')+refund.amount.toLocaleString('ko-KR')+'원':
  order.cancel_review==='pending'?'관리자가 확인하는 동안 택배사 인계를 보류해요.':'취소 요청에 대한 관리자 확인이 끝났어요.';
 const pending=refund?.state==='refund_pending'||order.cancel_review==='pending';
 const refreshAction=<button type="button" className="sales-action" disabled={busy}
  onClick={()=>order.paid_refund_retry?void cancel(true):onReload()}>{busy?'상태 확인 중…':'상태 다시 확인'}</button>;
 if(finished==='paid'&&paidNotice)return <SaveResult
  key={refund?.state??order.cancel_review}
  title={refund?.state==='refunded'?'전액 환불을 확인했어요.':paidNotice}
  status={pending?'확인 중':'처리 결과'}
  actions={pending?refreshAction:
   <Link className="sales-action" href="/account/orders">주문 내역으로</Link>}>
  <p>주문번호 {order.number}</p><p>{explanation}</p>{error&&<p role="alert">{error}</p>}
 </SaveResult>;
 if(finished==='unpaid'&&['cancelled','expired'].includes(order.status))return <SaveResult
  status={order.status==='cancelled'?'취소 완료':'결제 기한 만료'} title={order.status==='cancelled'?'주문을 취소했습니다.':'취소 요청 전에 결제 기한이 만료됐어요.'}
  actions={<Link className="sales-action" href="/account/orders">주문 내역으로</Link>}>
  <p>주문번호 {order.number}</p><p>이 주문에 확보했던 재고가 해제되었습니다.</p>
 </SaveResult>;
 const notice=paidNotice&&<div className="sales-reservation"><p role="status"><strong>{refund?.state==='refunded'?'주문이 취소되고 전액 환불을 확인했어요.':refund?'주문이 취소됐어요. 환불 결과를 확인하고 있어요.':paidNotice}</strong></p><p>{explanation}</p>
  {pending&&refreshAction}{pending&&error&&<p role="alert">{error}</p>}</div>;
 if((!paid&&order.can_cancel!==true)||!guard)return <>{children}{notice}</>;
 return <>{children}{notice}<div className="sales-cancel">
  {!confirm?<button type="button" className="sales-action" onClick={()=>setConfirm(true)}>{review?'취소 확인 요청':'주문 취소'}</button>:<>
   <h3>{review?'관리자에게 취소 확인을 요청할까요?':'이 주문을 취소할까요?'}</h3><p>{review?'요청을 보내면 관리자가 주문과 배송 상태를 확인해요.':paid?'상품 준비 전이면 배송비를 포함한 전액 환불을 요청해요. 준비가 시작됐다면 관리자 확인을 요청해요.':'취소하면 확보한 재고가 해제됩니다. 취소한 주문은 되돌릴 수 없습니다.'}</p>
   {error&&<p role="alert">{error}</p>}
   <div className="sales-cancel-actions"><button type="button" className="sales-action" disabled={busy} onClick={()=>void cancel()}>{busy?'취소 처리 중…':error?'같은 요청 다시 시도':review?'취소 확인 요청 보내기':'주문 취소 확정'}</button>
   {error?<button type="button" className="sales-action" onClick={onReload} disabled={busy}>최신 주문 상태 확인</button>:<button type="button" className="sales-action" disabled={busy} onClick={()=>setConfirm(false)}>주문 유지</button>}</div>
  </>}
 </div></>;
}
