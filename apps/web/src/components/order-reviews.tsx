'use client';
import Link from 'next/link';
import {createContext,useContext,useEffect,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import {parseOrderReviews,type OrderReviews,type ReviewLine} from '@/lib/order-reviews';
import {useRouter} from 'next/navigation';
import {rememberReviewReceipt,clearReviewReceipt,readReviewReceipt,subscribeReviewReceipt} from '@/lib/review-receipt';
import {ReviewRatingInput} from './ui/review-rating-input';
import {FormLabel} from './ui/form-controls';
import type {OrderDetail} from '@/lib/sales-orders';
import {ShoppingOption} from './shopping-option';
import {productSizeLabel} from '@/lib/product-option-labels';
import './order-reviews.css';

const explanation=(line:ReviewLine)=>line.reason==='product_unavailable'?'상품 정보를 확인할 수 없어 리뷰를 작성할 수 없어요.':'결제와 배송이 완료된 상품부터 리뷰를 작성할 수 있어요.';
function useReviewContext(orderId:string){
 const [data,setData]=useState<OrderReviews|null>(null),[guard,setGuard]=useState(''),[error,setError]=useState(''),[loading,setLoading]=useState(true),[attempt,setAttempt]=useState(0);
 const epoch=useRef(0);
 useEffect(()=>{const generation=epoch;const c=new AbortController();let active=true;const clear=()=>{epoch.current++;active=false;c.abort();setData(null);setGuard('');setError('다시 로그인해 주세요.');setLoading(false)};
  window.addEventListener('customer-session-changed',clear);
  void fetch(`/api/customer/sales-orders/${orderId}/reviews`,{cache:'no-store',signal:AbortSignal.any([c.signal,AbortSignal.timeout(20000)])}).then(async r=>{if(!r.ok)throw Error(r.status===401?'로그인 후 리뷰를 확인해 주세요.':'리뷰 정보를 불러오지 못했어요.');const raw=await r.json(),parsed=parseOrderReviews(raw);if(parsed.order_id!==orderId||! /^[a-f0-9]{64}$/.test(raw.session_guard||''))throw Error('리뷰 정보를 확인하지 못했어요.');if(active){setData(parsed);setGuard(raw.session_guard);setError('')}}).catch(e=>{if(active)setError(e instanceof Error?e.message:'리뷰 조회에 실패했어요.')}).finally(()=>{if(active)setLoading(false)});
  return()=>{generation.current++;active=false;c.abort();window.removeEventListener('customer-session-changed',clear)};
 },[orderId,attempt]);
 return{data,guard,error,loading,epoch,reload:()=>{setLoading(true);setAttempt(v=>v+1)}};
}

const ReviewContext=createContext<ReturnType<typeof useReviewContext>|null>(null);
export function OrderReviewsProvider({orderId,children}:{orderId:string;children:ReactNode}){const context=useReviewContext(orderId);return <ReviewContext.Provider value={context}>{children}</ReviewContext.Provider>}
export function ReviewSavedQueryFailure({orderId}:{orderId:string}){const receipt=useSyncExternalStore(subscribeReviewReceipt,readReviewReceipt,()=>null);return receipt?.orderId===orderId?<p role="status">리뷰는 저장되었습니다. 주문 정보를 다시 불러와 주세요.</p>:null}
export function WrittenOrderReviews({orderId}:{orderId:string}){
 const context=useContext(ReviewContext)!,receipt=useSyncExternalStore(subscribeReviewReceipt,readReviewReceipt,()=>null),root=useRef<HTMLElement>(null),focused=useRef(false);
 const lines=context.data?.lines.filter(l=>l.review)??[],saved=receipt?.orderId===orderId?receipt:null;
 useEffect(()=>{if(saved&&!focused.current&&context.data){const target=root.current?.querySelector<HTMLElement>(`[id="written-review-${saved.lineId}"]`);if(target){focused.current=true;target.focus();target.scrollIntoView({block:'center',behavior:'instant'})}}},[saved,context.data]);
 return <section className="sales-panel written-order-reviews" aria-labelledby="written-reviews-heading" ref={root}><h2 id="written-reviews-heading">작성한 리뷰</h2>{saved&&<p className="written-review-saved" role="status">리뷰가 저장되었습니다.</p>}{context.loading?<p role="status">작성한 리뷰를 불러오고 있어요.</p>:context.error?<div role="alert"><p>{context.error}</p><button className="sales-action" onClick={context.reload}>리뷰 다시 확인</button></div>:!lines.length?<p className="sales-muted">아직 작성한 리뷰가 없어요. 배송 완료된 주문 상품에서 리뷰를 작성해 주세요.</p>:lines.map(l=>{const r=l.review!;return <article className="written-review-card" id={`written-review-${l.line_id}`} tabIndex={-1} key={l.line_id}><header><div><h3>{l.product_name}</h3><p className="sales-muted">{l.color} / {productSizeLabel(l.size,l.product_type)}</p></div><Link className="sales-action" href={`/account/orders/${orderId}/reviews/${l.line_id}`}>리뷰 수정</Link></header><div className="written-review-meta"><ReviewStars value={r.rating}/><time dateTime={r.created_at}>{new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'long',day:'numeric'}).format(new Date(r.created_at))} 작성</time>{r.hidden&&<span>숨김 상태</span>}</div><p className="order-review-body">{r.body}</p>{r.reply&&<div className="written-review-reply"><strong>RE:TAG 답변</strong><p className="order-review-body">{r.reply}</p></div>}</article>})}</section>;
}
export function ReviewStars({value}:{value:number}){return <span className="written-review-stars" aria-label={`5점 만점에 ${value}점`}><span aria-hidden="true">{[1,2,3,4,5].map(n=><span className="written-star" key={n}><svg viewBox="0 0 24 24"><path d="m12 2.8 2.8 5.68 6.27.91-4.54 4.43 1.07 6.25L12 17.12l-5.6 2.95 1.07-6.25-4.54-4.43 6.27-.91Z"/></svg><svg viewBox="0 0 24 24" className="written-star-fill" style={{clipPath:`inset(0 ${100-Math.min(1,Math.max(0,value-n+1))*100}% 0 0)`}}><path d="m12 2.8 2.8 5.68 6.27.91-4.54 4.43 1.07 6.25L12 17.12l-5.6 2.95 1.07-6.25-4.54-4.43 6.27-.91Z"/></svg></span>)}</span><strong>{value.toFixed(1)}</strong></span>}
export function OrderReviewLinks({orderId,orderLines}:{orderId:string;orderLines:OrderDetail['lines']}){
 const {data,error,loading,reload}=useContext(ReviewContext)!;
 return <>{orderLines.map(item=>{const l=data?.lines.find(l=>l.line_id===item.id);return <div className="order-review-link" key={item.id}><div><h3>{item.product_name}</h3><div className="sales-options"><ShoppingOption productType={item.product_type} color={item.color} size={item.size}/><span>{item.quantity}개</span></div><p className="order-review-muted">개당 {item.unit_price.toLocaleString('ko-KR')}원</p>{l&&!l.eligible&&<p className="order-review-muted">{explanation(l)}</p>}</div><div className="order-review-item-actions"><strong>{item.line_total.toLocaleString('ko-KR')}원</strong>{l&&(l.eligible||l.review)&&<Link className="sales-action" href={l.review?`#written-review-${l.line_id}`:`/account/orders/${orderId}/reviews/${l.line_id}`}>{l.review?'작성한 리뷰':'리뷰 작성'}</Link>}</div></div>})}{loading&&<p role="status" className="order-review-muted">리뷰 작성 가능 여부를 확인하고 있어요.</p>}{error&&<div className="order-review-notice" role="alert"><p>{error}</p><button type="button" className="sales-action" onClick={reload}>리뷰 다시 확인</button></div>}</>;
}

type Draft={id:string;version:number|null;rating:number;body:string};
export function OrderReviewEditor({orderId,lineId,fromReviews=false}:{orderId:string;lineId:string;fromReviews?:boolean}){
 const router=useRouter();
 const context=useReviewContext(orderId),line=context.data?.lines.find(l=>l.line_id===lineId);
 const [draft,setDraft]=useState<Draft|null>(null),[returning,setReturning]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false),[conflict,setConflict]=useState(false);
 const lock=useRef(false),errorRef=useRef<HTMLDivElement>(null),pending=useRef<Draft|null>(null);
 const [conflictBase,setConflictBase]=useState<OrderReviews|null>(null);
 const back=fromReviews?'/account/reviews':`/account/orders/${orderId}`,self=`/account/orders/${orderId}/reviews/${lineId}`+(fromReviews?'?from=reviews':'');
 useEffect(()=>{clearReviewReceipt();const clear=()=>{setDraft(null);setReturning(false);setError('');setConflictBase(null);setConflict(false);setUncertain(false);pending.current=null};window.addEventListener('customer-session-changed',clear);return()=>window.removeEventListener('customer-session-changed',clear)},[]);
 useEffect(()=>{if(error)errorRef.current?.focus()},[error]);
 // The server snapshot supplies initial values; subsequent reads never discard edits.
 const values=draft??{id:line?.review?.id||'',version:line?.review?.version??null,rating:line?.review?.rating??0,body:line?.review?.body||''};
 function change(fields:Partial<Draft>){setDraft({...values,...fields})}
 async function submit(e:React.FormEvent){e.preventDefault();if(lock.current||!line?.eligible||!context.guard||conflict)return;
  const payload=pending.current??{...values,id:values.id||crypto.randomUUID()};if(!payload.rating||!payload.body.trim()){setError('별점과 리뷰 내용을 입력해 주세요.');return}
  pending.current=payload;setDraft(payload);lock.current=true;setBusy(true);setError('');const epoch=context.epoch.current;let confirmed=false;
  try{const r=await fetch(`/api/customer/sales-orders/${orderId}/reviews/${lineId}`,{method:'PUT',headers:{'Content-Type':'application/json','x-cart-session':context.guard},body:JSON.stringify(payload),signal:AbortSignal.timeout(20000)});
   if(epoch!==context.epoch.current)return;
   const raw=await r.json();if(epoch!==context.epoch.current)return;if(!r.ok){if([400,401,403,404,409,422].includes(r.status)){pending.current=null;setUncertain(false);if(r.status===409){setConflictBase(context.data);setConflict(true)}}else setUncertain(true);throw Error(raw.error||'저장하지 못했어요. 입력은 유지됩니다.')}
   const result=parseOrderReviews(raw),updated=result.lines.find(l=>l.line_id===lineId);if(result.order_id!==orderId||updated?.review?.id!==payload.id)throw Error('저장 결과를 확인하지 못했어요.');rememberReviewReceipt({orderId,lineId,productName:updated.product_name,rating:updated.review.rating,hidden:updated.review.hidden});pending.current=null;setUncertain(false);confirmed=true;setReturning(true);router.replace(back);
  }catch(e){if(epoch===context.epoch.current){if(pending.current)setUncertain(true);setError(e instanceof Error?e.message:'저장 결과를 확인하지 못했어요.')}}finally{if(!confirmed){lock.current=false;setBusy(false)}}
 }
 return <section className="order-review-page"><header className="order-review-heading"><div><p className="eyebrow">MY REVIEW</p><h1>{line?.review?'구매 리뷰 수정':'구매 리뷰 작성'}</h1><p>직접 받아 본 상품의 경험을 들려주세요.</p></div><Link className="sales-action" href={back}>{fromReviews?'나의 리뷰':'주문 상세'}</Link></header>
 {context.loading?<p role="status">리뷰 정보를 확인하고 있어요.</p>:context.error?<div role="alert" className="order-review-notice"><p>{context.error}</p><button onClick={context.reload} className="sales-action">다시 확인</button><Link className="sales-action" href={'/login?return_to='+encodeURIComponent(self)}>로그인</Link></div>:!line?<p role="alert">주문 상품을 찾을 수 없어요.</p>:<>
 <div className="order-review-product"><h2>{line.product_name}</h2><p>{line.color} / {line.size}</p><p className="order-review-muted">{line.eligible?'배송 완료 · 구매 확인된 상품':explanation(line)}</p></div>
 {line.review?.hidden&&<p className="order-review-notice">관리자가 숨김 처리한 리뷰입니다. 내용을 수정해도 숨김 상태가 유지됩니다.</p>}
 {line.review?.reply&&<aside className="order-review-reply"><h3>↳ RE:TAG 답변</h3><p className="order-review-body">{line.review.reply}</p></aside>}
 <form className="ds-form order-review-form" onSubmit={submit}>{error&&<div ref={errorRef} tabIndex={-1} role="alert" className="order-review-notice"><p>{error}</p>{uncertain&&<p>응답이 불확실해 입력을 잠시 잠갔어요. 아래 ‘저장 결과 재확인’으로 같은 요청을 다시 확인해 주세요.</p>}{conflict&&<button type="button" className="sales-action" onClick={()=>{context.reload();setError('최신 상태를 불러왔는지 확인한 뒤, 작성한 내용으로 다시 저장해 주세요.')}}>입력 유지하고 최신 상태 조회</button>}</div>}
 {conflict&&context.data&&<div className="order-review-notice"><p>현재 서버 리뷰: {line.review?`★ ${line.review.rating}점 · ${line.review.body}`:'등록된 리뷰 없음'}</p><button type="button" className="sales-action" disabled={context.data===conflictBase} onClick={()=>{setDraft({...values,id:line.review?.id||values.id,version:line.review?.version??null});setConflict(false);setError('');pending.current=null}}>최신 상태에 내 입력 적용</button></div>}
 <fieldset disabled={busy||uncertain||conflict||!line.eligible}><legend className="sr-only">리뷰 내용</legend><ReviewRatingInput value={values.rating} onChange={rating=>change({rating})} disabled={busy||uncertain||conflict||!line.eligible}/><div className="order-review-field"><FormLabel htmlFor="review-body" required>리뷰 내용</FormLabel><textarea id="review-body" required maxLength={3000} rows={7} value={values.body} onChange={e=>change({body:e.target.value})} aria-describedby="review-help"/><p id="review-help" className="order-review-muted">착용감·사이즈·소재 등 구매 경험을 적어 주세요. 연락처 등 개인정보는 적지 마세요.</p><p className="order-review-count">{values.body.length.toLocaleString('ko-KR')} / 3,000자</p></div></fieldset>
 {line.eligible&&<footer className="order-review-save"><p>저장하면 {fromReviews?'나의 리뷰':'주문 상세'}로 돌아갑니다.</p><button className="sales-action order-review-primary" disabled={busy||conflict||!context.guard}>{returning?'저장한 리뷰로 이동 중…':busy?'저장 중…':uncertain?'저장 결과 재확인':'리뷰 저장'}</button></footer>}</form></>}
 </section>;
}
