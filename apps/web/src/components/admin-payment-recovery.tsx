'use client';

import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {parsePaymentRecovery,paymentRecoveryLabels,type PaymentRecovery,type PaymentRecoveryState} from '@/lib/payment-recovery';
import {AdminActionIcon} from './ui/admin-action-icon';
import {SaveResult} from './ui/save-result';
import './sales-orders.css';
import './admin-payment-recovery.css';

const descriptions:Record<PaymentRecoveryState,string>={
  checking:'결과를 확인하는 동안 상품 재고를 확보합니다.',
  expired:'재고 확보가 해제된 주문입니다. 늦은 승인이 확인되면 결제 취소를 요청합니다.',
  approved:'결제 승인을 확인하고 출고 수량을 배정했습니다.',
  failed:'결제 실패를 확인하고 확보한 재고를 해제했습니다.',
  cancel_pending:'이 주문의 출고는 중단됐습니다. 결제 취소 결과를 다시 확인할 수 있습니다.',
  cancelled:'늦게 승인된 결제의 취소를 확인했습니다.',
};
const complete=(state:PaymentRecoveryState)=>state==='approved'||state==='failed'||state==='cancelled';
const money=(amount:number)=>amount.toLocaleString('ko-KR')+'원';
const time=new Intl.DateTimeFormat('ko-KR',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Seoul'});

async function requestResult(id:string,method:'GET'|'POST',signal?:AbortSignal){
  const response=await fetch('/api/admin/sales-orders/'+id+'/payment-recovery',{
    method,cache:'no-store',signal:signal??AbortSignal.timeout(15000),
    ...(method==='POST'?{headers:{'Content-Type':'application/json'},body:'{}'}:{}),
  });
  if(response.status===401||response.status===403) throw Error('결제 확인 권한을 확인해 주세요.');
  if(response.status===404) throw Error('주문을 찾을 수 없습니다.');
  if(response.status===409) throw Error(method==='GET'?'이 주문에는 확인할 결제 내역이 없어요.':'주문과 결제 정보를 대조할 수 없어요. 주문 상태를 확인한 뒤 다시 조회해 주세요.');
  if(!response.ok) throw Error(method==='GET'?'결제 상태를 불러오지 못했어요.':'결제 확인 결과를 받지 못했어요. 다시 조회해 주세요.');
  return parsePaymentRecovery(await response.json(),id);
}

export function AdminPaymentRecovery({id}:{id:string}){
  const [state,setState]=useState<PaymentRecovery|null>(null);
  const [result,setResult]=useState<PaymentRecovery|null>(null);
  const [error,setError]=useState('');
  const [attempt,setAttempt]=useState(0);
  const [busy,setBusy]=useState(false);
  const inProgress=useRef(false);
  const message=useRef<HTMLParagraphElement>(null);
  const detail='/admin/orders/'+id;

  useEffect(()=>{
    const controller=new AbortController();
    void requestResult(id,'GET',AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]))
      .then(value=>{if(!controller.signal.aborted){setState(value);setError('');}})
      .catch((failure:Error)=>{if(!controller.signal.aborted)setError(failure.message);});
    return ()=>controller.abort();
  },[id,attempt]);
  useEffect(()=>{if(error)message.current?.focus();},[error]);

  async function check(){
    if(inProgress.current||!state?.can_check)return;
    inProgress.current=true;
    setBusy(true);
    setError('');
    setResult(null);
    try{
      const value=await requestResult(id,'POST');
      setState(value);
      if(value.retry==='lookup')setError('결제사 조회 결과를 받지 못했어요. 잠시 후 다시 조회해 주세요.');
      else if(value.retry==='cancel')setError('결제 취소 응답을 받지 못했어요. 같은 취소 요청의 결과를 다시 확인할 수 있어요.');
      else if(complete(value.state))setResult(value);
    }catch(failure){
      setError(failure instanceof Error?failure.message:'결제 결과를 확인하지 못했어요.');
    }finally{
      inProgress.current=false;
      setBusy(false);
    }
  }

  const checkAction=state?.can_check&&<button type="button" className="sales-action admin-action payment-recovery-check" disabled={busy} onClick={()=>void check()}>
    <AdminActionIcon action="refresh"/>{busy?'결제사 조회 중':state.state==='cancel_pending'?'취소 결과 다시 확인':'결제 결과 조회'}
  </button>;

  return <section className="sales-orders sales-orders-admin payment-recovery">
    <header className="sales-orders-heading"><div><h1>결제 결과 확인</h1><p>주문의 결제와 취소 결과를 조회합니다.</p></div>
      <Link className="sales-action admin-action" href={detail}><AdminActionIcon action="back"/>주문 상세</Link>
    </header>
    {error&&<div className="sales-panel payment-recovery-feedback"><p ref={message} role="alert" tabIndex={-1}>{error}</p>
      {!state&&<button type="button" className="sales-action admin-action" onClick={()=>{setError('');setAttempt(n=>n+1);}}><AdminActionIcon action="refresh"/>상태 다시 불러오기</button>}</div>}
    {!state&&!error&&<p role="status">결제 상태를 불러오고 있어요.</p>}
    {result&&<SaveResult title={paymentRecoveryLabels[result.state]} status="결제 확인" actions={<>
      <Link className="sales-action admin-action" href={detail}><AdminActionIcon action="back"/>주문 상세로 돌아가기</Link>
      {checkAction}
    </>}>
      <p>{result.number} · {money(result.amount)}</p><p>{descriptions[result.state]}</p>
    </SaveResult>}
    {state&&!result&&<section className="sales-panel">
      <h2>현재 결제 상태</h2>
      <dl className="sales-facts"><div><dt>주문번호</dt><dd>{state.number}</dd></div><div><dt>주문 결제금액</dt><dd>{money(state.amount)}</dd></div>
        <div><dt>확인 상태</dt><dd role="status">{paymentRecoveryLabels[state.state]}</dd></div></dl>
      {state.is_demo&&<p className="sales-demo">테스트 주문 · 실제 결제·취소 없음</p>}
      <p className="sales-muted">{descriptions[state.state]}</p>
      {state.updated_at&&<p className="sales-muted">상태 변경 {time.format(new Date(state.updated_at))}</p>}
      {!state.can_check&&!complete(state.state)&&<p className="sales-muted">결제사 연동이 완료되면 결과를 조회할 수 있어요.</p>}
      {checkAction}
    </section>}
  </section>;
}
