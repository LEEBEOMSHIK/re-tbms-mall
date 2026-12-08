'use client';

import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {freightHoldLabels,refundCheckLabels} from '@/lib/order-claims';
import {parseReviewWork,type ReviewWork,type ReviewSummary,type ReviewEvent} from '@/lib/return-review-work';
import {AdminActionIcon} from './ui/admin-action-icon';
import {FormLabel,FormSelect} from './ui/form-controls';
import {SaveResult} from './ui/save-result';
import {useFeedbackFocus} from './ui/use-feedback-focus';
import './order-claims.css';

const reasons:Record<string,string>={...freightHoldLabels,...refundCheckLabels,refund_unchecked:'환불 확인 대기',freight_recheck:'운임 재검토 필요'};
export function reviewLabel(summary:ReviewSummary){return summary.reason?reasons[summary.reason]??'검토 필요':'검토 종료';}

type Command={request_id:string;case_id:string;version:number;claim_version:number;action:'assign'|'evidence';note:string;assignee_id?:string|null};
const root='/admin/orders/claims';
const errorMessage=(status:number)=>status===409?'검토 내용이 바뀌었어요. 최신 상태를 불러온 뒤 다시 확인해 주세요.':status===422?'담당자와 메모를 확인해 주세요.':status===403||status===401?'개인 총괄 또는 주문·CS 계정이 필요해요.':'처리 결과를 확인하지 못했어요.';

export function ReturnReviewEditor({claimId}:{claimId:string}){
 const endpoint='/api/admin/claims/'+encodeURIComponent(claimId)+'/review';
 const [data,setData]=useState<ReviewWork|null>(null),[saved,setSaved]=useState<{value:ReviewWork;action:Command['action']}|null>(null);
 const [action,setAction]=useState<Command['action']>('assign'),[assignee,setAssignee]=useState(''),[note,setNote]=useState('');
 const [error,setError]=useState(''),[attempt,setAttempt]=useState(0),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[conflict,setConflict]=useState(false);
 const [pending,setPending]=useState<Command|null>(null);
 const lock=useRef(false),initialized=useRef(false),errorRef=useFeedbackFocus(error);
 useEffect(()=>{
  const controller=new AbortController();
  void fetch(endpoint,{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])}).then(async response=>{
   if(!response.ok)throw Error(errorMessage(response.status));
   const value=parseReviewWork(await response.json());
   if(controller.signal.aborted)return;
   setData(value);setError('');setConflict(false);
   if(!initialized.current){setAssignee(value.assignee?.id??'');setAction(value.assignee?'evidence':'assign');initialized.current=true}
   else setAssignee(current=>value.reviewers.some(staff=>staff.id===current)?current:'');
  }).catch(issue=>{if(!controller.signal.aborted)setError(String(issue.message??issue));})
   .finally(()=>{if(!controller.signal.aborted)setLoading(false)});
  return()=>controller.abort();
 },[endpoint,attempt]);

 async function submit(){
  if(!data?.kind||lock.current||conflict)return;
  const body=pending??{request_id:crypto.randomUUID(),case_id:data.case_id,version:data.version,claim_version:data.claim_version,action,note:note.trim(),...(action==='assign'?{assignee_id:assignee||null}:{})};
  lock.current=true;setBusy(true);setPending(body);setError('');
  try{
   const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(15000)});
   if(!response.ok){
    if([401,403,404,409,422].includes(response.status))setPending(null);
    setConflict(response.status===409);
    setError(errorMessage(response.status));return;
   }
   const value=parseReviewWork(await response.json());
   setPending(null);setSaved({value,action:body.action});
  }catch{setError('저장 결과를 확인하지 못했어요. 같은 요청의 결과를 확인해 주세요.');}
  finally{lock.current=false;setBusy(false)}
 }
 function refresh(){setLoading(true);setAttempt(n=>n+1);}
 const detail=root+'/'+claimId,queue=root+'?review=open';
 return <section className="claims-page claims-work-editor ds-form">
  <header className="claims-heading"><div><h1>반품 검토 기록</h1>{data&&<p>{data.product_name} · 주문 {data.order_number}</p>}</div><Link className="claims-button" href={detail}>접수 상세</Link></header>
  {error&&<div role="alert" className="claims-error" tabIndex={-1} ref={errorRef}>{error}{!pending&&<div className="claims-actions"><button type="button" disabled={loading||busy} onClick={refresh}>최신 상태 확인 · 입력 유지</button></div>}</div>}
  {saved?<SaveResult title={saved.action==='assign'?'담당 인계를 저장했어요.':'증빙 확인을 기록했어요.'} status="검토 기록 반영" actions={<><Link className="claims-button primary" href={detail}>접수 상세 확인</Link><Link className="claims-button" href={queue}>검토 대기 목록</Link></>}>
    <p>담당 · {saved.value.assignee?.name??'미배정'}</p><p>{reviewLabel(saved.value)}</p>
   </SaveResult>:loading?<p role="status">검토 상태를 확인하고 있어요.</p>:data&&<>
  <section className="claims-panel claims-review"><h2>현재 검토</h2><p><strong>{reviewLabel(data)}</strong></p><p>담당 · {data.assignee?.name??'미배정'}</p></section>
  {data.kind?<form className="claims-panel" onSubmit={event=>{event.preventDefault();void submit()}}>
   <h2>검토 기록 입력</h2>
   <fieldset disabled={busy||!!pending||conflict}>
    <div className="claims-field"><FormLabel htmlFor="review-action" required>처리 유형</FormLabel><FormSelect id="review-action" value={action} options={[{value:'assign',label:'담당 인계'},{value:'evidence',label:'증빙 확인'}]} onChange={value=>setAction(value==='assign'?'assign':'evidence')}/></div>
    {action==='assign'&&<div className="claims-field"><FormLabel htmlFor="review-assignee" required>검토 담당자</FormLabel><FormSelect id="review-assignee" value={assignee} options={[{value:'',label:'미배정'},...data.reviewers.map(staff=>({value:staff.id,label:`${staff.name} · ${staff.role==='owner'?'총괄':'주문·CS'}`}))]} onChange={setAssignee}/></div>}
    <div className="claims-field"><FormLabel htmlFor="review-note" required>내부 확인 메모</FormLabel><textarea id="review-note" rows={4} required maxLength={500} value={note} onChange={event=>setNote(event.target.value)}/><p className="claims-muted">확인한 주문·회수·결제 근거와 다음 확인 항목을 적어 주세요. 고객 개인정보와 결제 인증정보는 제외해 주세요.</p></div>
   </fieldset>
   <div className="claims-savebar"><p>저장 후 접수 상세에서 검토 상태와 다음 처리를 확인하세요.</p><button className="claims-button primary" type="submit" disabled={busy||conflict||(!pending&&(note.trim().length<2||action==='assign'&&assignee===(data.assignee?.id??'')))}><AdminActionIcon action="save"/>{busy?'저장 중…':pending?'같은 요청 결과 확인':action==='assign'?'담당 인계 저장':'증빙 확인 저장'}</button></div>
   </form>:<section className="claims-panel claims-review"><h2>검토 이력</h2><ReviewWorkHistory events={data.events}/></section>}
  </>}
 </section>;
}

export function ReviewWorkHistory({events}:{events:ReviewEvent[]}){
 const timestamp=new Intl.DateTimeFormat('ko-KR',{dateStyle:'medium',timeStyle:'medium'});
 if(!events.length)return <p className="claims-muted">기록된 인계나 증빙 확인이 없어요.</p>;
 return <ol className="claims-refund-check-list">{events.map(event=><li key={event.id}><div className="claims-refund-check-entry">
  <strong>{event.action==='assign'?'담당 인계 · '+(event.assignee_name??'미배정'):'증빙 확인'}</strong>
  <time className="claims-meta" dateTime={event.recorded_at}>{timestamp.format(new Date(event.recorded_at))}</time>
  <span>{event.note}</span><span className="claims-meta">기록 · {event.actor_name}</span>
 </div></li>)}</ol>;
}
