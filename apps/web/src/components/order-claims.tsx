'use client';
import Link from 'next/link';
import Image from 'next/image';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {claimKinds,claimStatuses,claimReasons,claimActions,freightHoldLabels,refundCheckLabels,parseClaimContext,parseClaimDetail,parseClaims,type ClaimContext,type ClaimDetail,type ClaimSummary,type RefundCheck} from '@/lib/order-claims';
import {emptyShipping,type Shipping} from '@/lib/customer-checkout';
import {won} from '@/lib/customer-shopping';
import {ClaimRequestGuide} from './claim-request-guide';
import {ShippingFields} from './customer-shipping-fields';
import {FormLabel,FormRequiredHint,FormSelect} from './ui/form-controls';
import {SaveResult} from './ui/save-result';
import {useFeedbackFocus} from './ui/use-feedback-focus';
import {AdminActionIcon} from './ui/admin-action-icon';
import {reviewFilters,type ReviewFilter} from '@/lib/return-review-work';
import {reviewLabel,ReviewWorkHistory} from './return-review-editor';
import {ShoppingOption} from './shopping-option';
import {productSizeLabel} from '@/lib/product-option-labels';
import './live-checkout.css';
import './order-claims.css';

type Mode='list'|'new'|'detail'|'edit';
type Pending={path:string;body:Record<string,unknown>};
const date=(value:string)=>new Intl.DateTimeFormat('ko-KR',{dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
const text=(labels:Record<string,string>,key:string)=>labels[key]??key;
const failure=(status:number)=>status===401?'로그인이 필요합니다. 다시 로그인한 뒤 확인해 주세요.':status===403?'이 처리는 개인 총괄 또는 주문·CS 계정에서 할 수 있어요.':status===404?'접수 또는 주문을 찾을 수 없습니다.':status===409?'다른 처리나 접수로 상태가 바뀌었어요. 입력은 유지됩니다. 최신 상태를 확인해 주세요.':status===422?'상품·수량·사유·수령일·회수주소와 검수 수량을 확인해 주세요. 입력은 유지됩니다.':'처리 결과를 확인하지 못했어요. 입력을 바꾸지 않고 같은 요청 결과를 확인해 주세요.';
const actionButtons={settle_return_freight:{label:'반품 운임 정산',icon:'save'},request_conversion:{label:'반품 전환 요청',icon:'next'},queue_exchange:{label:'교환 재고 확보',icon:'stock'},check_exchange_fee:{label:'교환 배송비 확인',icon:'refresh'},register_exchange_shipment:{label:'운송장 저장',icon:'save'},dispatch_exchange:{label:'택배사 인계 확인',icon:'stock'},release_exchange:{label:'교환 재고 확보 해제',icon:'cancel'}} as const;
const freightHoldSteps={region_unverified:'회수지와 원 배송지의 운임 적용 지역을 확인하세요.',shipment_unverified:'원 주문의 결제 승인과 출고 기록을 대조하세요.',pickup_scope:'실제 같은 운송장으로 회수한 상품과 접수 범위를 다시 확인하세요.',pickup_already_used:'주문에 연결된 기존 반품 정산과 회수 운송장을 대조하세요.',previous_deduction:'같은 주문의 기존 환불과 배송비 차감 내역을 확인하세요.',approval_limit:'원 승인 금액과 이전 환불 합계를 대조하세요.',cost_exceeds_goods:'차감 후 환불할 금액이 없어요. 운영 기준을 확인하세요.',original_shipping_review:'원 주문에서 결제한 최초 배송비를 환불할지 확인하세요.'};

export function OrderClaims({admin=false,mode='list',id,orderId,initialReview=''}:{admin?:boolean;mode?:Mode;id?:string;orderId?:string;initialReview?:ReviewFilter|''}){
 const root=admin?'/admin/orders/claims':'/account/claims',api=admin?'/api/admin':'/api/customer';
 const [rows,setRows]=useState<ClaimSummary[]>([]),[detail,setDetail]=useState<ClaimDetail|null>(null),[context,setContext]=useState<ClaimContext|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[busy,setBusy]=useState(false),[saved,setSaved]=useState<ClaimDetail|null>(null),[pending,setPending]=useState<Pending|null>(null),[conflict,setConflict]=useState(false),[auth,setAuth]=useState(false);
 const [guard,setGuard]=useState(''),[attempt,setAttempt]=useState(0),[status,setStatus]=useState(''),[cursor,setCursor]=useState(''),[next,setNext]=useState<string|null>(null);
 const [paymentAwaiting,setPaymentAwaiting]=useState(false);
 const [reviewFilter,setReviewFilter]=useState(initialReview),[reviewEnabled,setReviewEnabled]=useState(false),[reviewLoading,setReviewLoading]=useState(false);
 const [carrier,setCarrier]=useState(''),[tracking,setTracking]=useState('');
 const [pickupCode,setPickupCode]=useState(''),[relatedClaims,setRelatedClaims]=useState<string[]>([]);
 const [lineId,setLineId]=useState(''),[kind,setKind]=useState('return'),[reason,setReason]=useState('change_mind'),[quantity,setQuantity]=useState(1),[description,setDescription]=useState(''),[received,setReceived]=useState(''),[shipping,setShipping]=useState<Shipping>({...emptyShipping}),[target,setTarget]=useState(''),[photos,setPhotos]=useState<string[]>([]),[photoBusy,setPhotoBusy]=useState(false),[action,setAction]=useState(''),[note,setNote]=useState(''),[saleable,setSaleable]=useState(''),[confirm,setConfirm]=useState<string|null>(null),[viewPhoto,setViewPhoto]=useState<string|null>(null);
 const lock=useRef(false),generation=useRef(0),initialized=useRef(false),errorRef=useFeedbackFocus(error);
 useEffect(()=>{
  if(admin&&mode==='detail'&&detail?.refund_checks&&window.location.hash==='#refund-check-history'){
   document.getElementById('refund-check-history')?.scrollIntoView();
  }
 },[admin,mode,detail]);
 useEffect(()=>{let alive=true;const controller=new AbortController();const gen=generation.current;
  const path=mode==='new'?'/claim-context/'+encodeURIComponent(orderId??''):id?'/claims/'+encodeURIComponent(id):'/claims?'+new URLSearchParams({...orderId?{order_id:orderId}:{},...status?{status}:{},...cursor?{cursor}:{},...admin&&reviewFilter?{review:reviewFilter}:{}});
  void fetch(api+path,{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(20000)])}).then(async r=>{if(r.status===401&&alive&&gen===generation.current){setAuth(true);setContext(null);setDetail(null);setRows([]);setGuard('')}if(!r.ok)throw new Error(failure(r.status));const raw=await r.json();if(!alive||gen!==generation.current)return;setGuard(typeof raw.session_guard==='string'?raw.session_guard:'');
   if(mode==='new'){const value=parseClaimContext(raw);setContext(value);if(!initialized.current){setShipping(value.order.shipping);setLineId(value.lines.find(l=>l.remaining_quantity>0)?.line_id??'');initialized.current=true}}
   else if(id){const value=parseClaimDetail(raw);setDetail(value);setRelatedClaims(current=>current.filter(id=>value.return_freight_candidates?.some(candidate=>candidate.id===id)));const available=value.admin_actions.filter(a=>a!=='queue_exchange'||value.exchange_stock_available!==false);setAction(current=>available.some(a=>a===current)?current:available[0]??'')}
   else{const value=parseClaims(raw);setRows(value.claims);setNext(value.next_cursor);setReviewEnabled(value.review_enabled===true)}setError('');setConflict(false);
  }).catch(e=>{if(alive&&!controller.signal.aborted){setRows([]);setError(e instanceof Error?e.message:'정보를 불러오지 못했어요.')}}).finally(()=>{if(alive){setLoading(false);setReviewLoading(false)}});
  return()=>{alive=false;controller.abort()};
 },[admin,api,mode,id,orderId,attempt,status,cursor,reviewFilter]);
 useEffect(()=>{const reset=()=>{generation.current++;setAuth(true);setContext(null);setDetail(null);setRows([]);setSaved(null);setPending(null);setPhotos([]);setDescription('');setNote('');setShipping({...emptyShipping});setConfirm(null);setViewPhoto(null);setGuard('');setError('로그인 계정이 바뀌었어요. 새로고침 후 다시 확인해 주세요.')};window.addEventListener('customer-session-changed',reset);return()=>window.removeEventListener('customer-session-changed',reset)},[]);
 function refresh(){if(lock.current)return;setAttempt(v=>v+1);setLoading(true);setPending(null)}
 const line=context?.order.lines.find(l=>l.id===lineId),availability=context?.lines.find(l=>l.line_id===lineId);
 const locked=busy||!!pending||photoBusy;
 const inspecting=admin&&action==='inspect'&&detail?.kind==='return';
 const saleableValid=!inspecting||!detail?.restock_allowed||(/^\d+$/.test(saleable)&&Number(saleable)<=detail.quantity);
 const registering=action==='register_exchange_shipment';
 const settling=action==='settle_return_freight';
 const checkingPayment=action==='check_refund'||action==='check_exchange_fee';
 const actionButton=actionButtons[action as keyof typeof actionButtons];
 const needsNote=!checkingPayment&&!registering&&action!=='dispatch_exchange';
 const shortage=action==='queue_exchange'&&detail?.exchange_stock_available===false;
 async function submit(chosenAction?:string){
  if(lock.current||photoBusy||conflict||auth||!saleableValid||shortage)return;
  const req=pending??{path:api+'/claims'+(mode==='new'?'':'/'+id),body:mode==='new'?{request_id:crypto.randomUUID(),order_id:orderId,line_id:lineId,kind,quantity,reason,description,received_date:received,shipping,target_sku_id:kind==='exchange'?target:null,photos}:{request_id:crypto.randomUUID(),version:detail?.version,action:chosenAction??action,note,...(settling?{pickup_code:pickupCode.trim(),related_claim_ids:relatedClaims}:{}),...(registering?{carrier:carrier.trim(),tracking_number:tracking.trim()}:{}),...(inspecting?{saleable_quantity:detail?.restock_allowed?Number(saleable):0}:{})}};
  lock.current=true;setBusy(true);setPending(req);setError('');setPaymentAwaiting(false);const gen=generation.current;
  try{const r=await fetch(req.path,{method:'POST',credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(20000),headers:{'Content-Type':'application/json',...!admin?{'X-Cart-Session':guard}:{}},body:JSON.stringify(req.body)});
   if(gen!==generation.current)return;
   if(!r.ok){
    let message=failure(r.status),retryable=false;
    if(r.status===409&&admin){
     if(req.body.action==='check_exchange_fee')message='배송비 결제 내역을 확정하지 못했어요. 최신 상태를 확인해 주세요.';
     if(req.body.action==='queue_exchange')message='교환 재고가 바뀌었어요. 최신 수량을 다시 확인해 주세요.';
     if(req.body.action==='check_refund'||req.body.action==='settle_return_freight'){
      message=req.body.action==='check_refund'?'환불 결과를 확정하지 못했어요. 접수 상태와 확인 이력을 확인해 주세요.':'반품 운임을 확정하지 못했어요. 보류 사유와 접수 상태를 확인해 주세요.';
      const latest=await fetch(req.path,{cache:'no-store',signal:AbortSignal.timeout(7000)})
       .then(response=>response.ok?response.json().then(parseClaimDetail):null).catch(()=>null);
      if(gen!==generation.current)return;
      if(latest){
       setDetail(latest);
       const checked=latest.refund_checks?.find(check=>check.id===req.body.request_id);
       if(checked?.outcome==='amount_mismatch'||checked?.outcome==='receipt_mismatch'){
        message=refundCheckLabels[checked.outcome]+'로 이번 확인에서 환불을 확정하지 않았어요.';
        retryable=latest.admin_actions.includes('check_refund');
       }
      }
     }
     setConflict(!retryable);
    }else if(r.status===409)setConflict(true);
    setError(message);
    if([401,403,404,409,422].includes(r.status)){setPending(null);setConfirm(null);}
    if(r.status===401){setAuth(true);setContext(null);setDetail(null);setPhotos([]);setShipping({...emptyShipping})}
    return;
   }
   const value=parseClaimDetail(await r.json());if(gen!==generation.current)return;
   setPending(null);setDetail(value);setConfirm(null);
   if(req.body.action==='check_refund'&&value.status==='refund_pending'||req.body.action==='check_exchange_fee'&&value.exchange?.fee_status==='awaiting'){
    setPaymentAwaiting(true);
    return;
   }
   setSaved(value);
  }catch{if(gen===generation.current)setError(failure(503))}finally{lock.current=false;setBusy(false)}
 }
 async function selectPhotos(files:FileList|null){if(!files)return;setPhotoBusy(true);setError('');try{const selected=[...files];if(photos.length+selected.length>3||selected.some(f=>!['image/png','image/jpeg'].includes(f.type)||f.size>2*1024*1024))throw Error('사진은 PNG·JPEG, 장당 2MB 이하로 최대 3장 첨부해 주세요.');const gen=generation.current;const images=await Promise.all(selected.map(file=>new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(Error('사진을 읽지 못했어요.'));reader.readAsDataURL(file)})));if(gen===generation.current)setPhotos(previous=>[...previous,...images]);}catch(e){setError(e instanceof Error?e.message:'사진을 확인해 주세요.')}finally{setPhotoBusy(false)}}
 const title=mode==='new'?'반품·교환 신청':mode==='edit'?'접수 처리':mode==='detail'?'반품·교환 상세':'반품·교환';
 return <section className="claims-page ds-form"><header className="claims-heading"><div><p className="eyebrow">{admin?'AFTER SALES':'MY REQUESTS'}</p><h1>{title}</h1><p>{admin?'고객의 요청을 확인하고 처리 단계를 기록합니다.':'신청부터 처리까지, 진행 상황을 한곳에서 확인하세요.'}</p></div><Link className="claims-button" href={mode==='list'?(admin?'/admin/orders':'/account/orders'):root+(orderId?'?order_id='+orderId:'')}>{mode==='list'?'주문 내역':'접수 목록'}</Link></header>
 {error&&<div ref={errorRef} role="alert" tabIndex={-1} className="claims-error">{error}{(!pending||mode==='detail')&&<div className="claims-actions">{pending?<button type="button" disabled={busy} onClick={()=>void submit()}>같은 요청 결과 확인</button>:<button type="button" disabled={busy} onClick={refresh}>최신 상태 확인 · 입력 유지</button>}</div>}</div>}
 {auth?<Link href={admin?'/admin/login':'/login?return_to='+encodeURIComponent(root+(mode==='new'?'/new':id?'/'+id:'')+(orderId?'?order_id='+orderId:''))}>로그인하기</Link>:saved?<SaveResult title={mode==='new'?'반품·교환 신청을 접수했어요.':saved.status==='refunded'?'환불 금액을 확인했어요.':saved.status==='exchange_shipped'?'교환 상품 인계를 기록했어요.':saved.return_freight?'반품 운임을 반영했어요.':'처리 내용을 저장했어요.'} status="접수 상태 확인" actions={<><Link className="claims-button primary" href={root+'/'+saved.id}>접수 상세 확인</Link><Link className="claims-button" href={root}>접수 목록</Link></>}><p>{saved.product_name} · {saved.quantity}개</p><p><ClaimBadge status={saved.status}/></p>{!saved.return_freight&&!saved.exchange&&(!saved.inspection||saved.refund_amount!==undefined||saved.refund_expected_amount!==undefined)&&<p>{saved.refund_amount!==undefined?'확정 환불 금액 '+won(saved.refund_amount):saved.refund_expected_amount!==undefined?'환불 예정 상품 금액 '+won(saved.refund_expected_amount):'접수 상세에서 다음 단계를 확인해 주세요.'}</p>}{saved.return_freight&&<ReturnFreightAmounts detail={saved}/>} {saved.exchange&&<ExchangeProgress detail={saved} admin={admin}/>} {admin&&saved.inspection&&<p>판매 가능 {saved.inspection.saleable_quantity}개 · 재입고 {saved.inspection.restocked_quantity}개</p>}</SaveResult>:loading?<p className="claims-panel" role="status">접수 정보를 불러오고 있어요.</p>:<>
 {mode==='list'&&<>{admin&&(reviewEnabled||reviewFilter)&&<div className="claims-review-filters" role="group" aria-label="검토 대상">{(['',...Object.keys(reviewFilters)] as (ReviewFilter|'')[]).map(value=><button key={value} type="button" aria-pressed={reviewFilter===value} className={reviewFilter===value?'primary':''} onClick={()=>{if(value===reviewFilter)return;setReviewFilter(value);setCursor('');setNext(null);setReviewLoading(true)}}>{value?reviewFilters[value]:'전체 접수'}</button>)}</div>}<div className="claims-toolbar"><label htmlFor="claim-status">처리 상태</label><FormSelect id="claim-status" value={status} options={[{value:'',label:'전체 상태'},...Object.entries(claimStatuses).map(([value,label])=>({value,label}))]} onChange={v=>{setStatus(v);setCursor('')}}/>{!admin&&orderId&&<Link className="claims-button primary" href={root+'/new?order_id='+orderId}>반품·교환 신청</Link>}</div>{reviewLoading?<p role="status">검토 목록을 불러오고 있어요.</p>:rows.length?<div className="claims-list">{rows.map(c=><Link key={c.id} className="claims-row" href={root+'/'+c.id}><div><span className="claims-meta">{text(claimKinds,c.kind)} · {date(c.created_at)}</span><h2>{c.product_name}</h2><p>{c.review_work&&c.review_work.group_size>1?`합회수 ${c.review_work.group_size}건`:`${productSizeLabel(c.size,c.product_type)} · ${c.quantity}개`} <span className="claims-muted">/ 주문 {c.order_number}</span></p></div><div className="claims-row-end"><ClaimBadge status={c.status}/>{c.review_work&&<><strong>{reviewLabel(c.review_work)}</strong><span className="claims-review-assignee">담당 · {c.review_work.assignee?.name??'미배정'}</span></>}<span>상세 확인 →</span></div></Link>)}</div>:!error&&<div className="claims-empty"><h2>{reviewFilter?'해당하는 검토 대기 건이 없어요.':'아직 접수 내역이 없어요.'}</h2><p>{reviewFilter?'다른 검토 조건을 선택해 보세요.':'주문 상세에서 신청할 상품을 확인해 주세요.'}</p><Link className="claims-button" href={admin?'/admin/orders':'/account/orders'}>주문 확인</Link></div>}<nav className="claims-actions" aria-label="접수 목록 페이지"><button disabled={!cursor} onClick={()=>setCursor('')}>처음으로</button><button disabled={!next} onClick={()=>setCursor(next??'')}>다음</button></nav></>}
 {mode==='new'&&context&&(!context.eligible?<section className="claims-panel"><h2>현재 이 주문은 신청할 수 없어요.</h2><p>{context.ineligibility_reason}</p><Link href={'/account/orders/'+orderId}>주문 상세 확인</Link></section>:<form onSubmit={e=>{e.preventDefault();void submit()}}><FormRequiredHint/><div className="claims-grid"><div><section className="claims-panel"><h2><span className="claims-step">01</span> 상품과 신청 유형</h2><fieldset disabled={locked}><div className="claims-field"><FormLabel htmlFor="claim-line" required>신청할 상품</FormLabel><FormSelect id="claim-line" value={lineId} required options={context.order.lines.map(l=>({value:l.id,label:`${l.product_name} · ${l.color} / ${productSizeLabel(l.size,l.product_type)}`,disabled:!context.lines.find(v=>v.line_id===l.id)?.remaining_quantity}))} onChange={v=>{setLineId(v);setQuantity(1);setTarget('')}}/></div>{line&&<div className="claims-item"><ShoppingOption productType={line.product_type} color={line.color} size={line.size}/><span>주문 {line.quantity}개 · 신청 가능 {availability?.remaining_quantity??0}개</span></div>}<div className="claims-two"><div className="claims-field"><FormLabel htmlFor="claim-kind" required>신청 유형</FormLabel><FormSelect id="claim-kind" value={kind} options={Object.entries(claimKinds).map(([value,label])=>({value,label}))} onChange={v=>{setKind(v);setTarget('')}}/></div><div className="claims-field"><FormLabel htmlFor="claim-quantity" required>신청 수량</FormLabel><input id="claim-quantity" type="number" min={1} max={availability?.remaining_quantity??0} required value={quantity} onChange={e=>setQuantity(Number(e.target.value))}/></div></div>{kind==='exchange'&&<div className="claims-field"><FormLabel htmlFor="claim-target" required>교환할 옵션</FormLabel><FormSelect id="claim-target" value={target} required placeholder="교환 옵션 선택" options={(availability?.exchange_options??[]).map(o=>({value:o.sku_id,label:`${o.color} / ${productSizeLabel(o.size,line?.product_type)}${o.available_quantity<quantity?' · 재고 부족':''}`,disabled:o.available_quantity<quantity}))} onChange={setTarget}/><p className="claims-muted">접수만으로 교환 재고가 확보되지는 않아요. 품절이면 안내 후 반품 전환 동의를 요청합니다.</p></div>}</fieldset></section>
 <section className="claims-panel"><h2><span className="claims-step">02</span> 신청 사유</h2><fieldset disabled={locked}><div className="claims-two"><div className="claims-field"><FormLabel htmlFor="claim-reason" required>사유 선택</FormLabel><FormSelect id="claim-reason" value={reason} options={Object.entries(claimReasons).map(([value,label])=>({value,label}))} onChange={setReason}/></div><div className="claims-field"><FormLabel htmlFor="claim-received" required>실제 수령일</FormLabel><input id="claim-received" type="date" required value={received} onChange={e=>setReceived(e.target.value)}/></div></div><div className="claims-field"><FormLabel htmlFor="claim-description" required>상세 내용</FormLabel><textarea id="claim-description" required minLength={10} maxLength={2000} rows={5} value={description} onChange={e=>setDescription(e.target.value)} placeholder="어떤 부분을 확인하면 될까요? 10자 이상 자세히 알려주세요."/></div><div className="claims-field"><FormLabel htmlFor="claim-photo" hint="선택">사진 첨부</FormLabel><input id="claim-photo" type="file" accept="image/png,image/jpeg" multiple onChange={e=>{void selectPhotos(e.target.files);e.target.value=''}}/><p className="claims-muted">PNG·JPEG / 장당 2MB 이하 / 최대 3장. 접수 확인에 필요한 부분만 촬영해 주세요.</p></div><div className="claims-photos">{photos.map((src,i)=><figure key={i}><Image unoptimized width={120} height={120} src={src} alt={`첨부 사진 ${i+1}`}/><button type="button" onClick={()=>setPhotos(values=>values.filter((_,n)=>n!==i))}>사진 {i+1} 삭제</button></figure>)}</div></fieldset></section>
 <section className="claims-panel"><h2><span className="claims-step">03</span> 회수 주소</h2><p className="claims-muted">주문 당시 배송지를 불러왔어요. 방문 수거할 주소를 확인해 주세요.</p><ShippingFields value={shipping} onChange={setShipping} disabled={locked} showRequiredHint={false}/></section></div><aside><ClaimRequestGuide sellerPays={['defective','wrong_item'].includes(reason)}/></aside></div><div className="claims-savebar"><p>{pending?'같은 신청의 결과를 확인합니다.':'신청 후 접수 내역에서 진행 상황을 확인할 수 있어요.'}</p><button className="claims-button primary" disabled={busy||photoBusy||conflict||!lineId||!guard} type="submit">{busy?'접수 중…':pending?'같은 요청 결과 확인':'반품·교환 접수하기'}</button></div></form>)}
 {(mode==='detail'||mode==='edit')&&detail&&<><div className="claims-detail-top"><div><ClaimBadge status={detail.status}/>{!detail.return_freight&&detail.refund_amount!==undefined&&<p className="claims-refund-amount">확정 환불 금액 {won(detail.refund_amount)}</p>}{!detail.return_freight&&detail.status==='refund_pending'&&detail.refund_expected_amount!==undefined&&<p className="claims-refund-amount">환불 예정 상품 금액 {won(detail.refund_expected_amount)}</p>}<p className="claims-meta">주문 {detail.order_number} · {date(detail.created_at)}</p></div>{admin&&mode==='detail'&&detail.admin_actions.length>0&&<Link className="claims-button primary" href={root+'/'+id+'/edit'}>접수 처리</Link>}<Link className="claims-button" href={(admin?'/admin/orders/':'/account/orders/')+detail.order_id}>주문 상세</Link></div><div className="claims-grid"><div>{admin&&<FreightHoldPanel detail={detail} edit={mode==='edit'} root={root}/>}
 {admin&&mode==='detail'&&detail.review_work&&<section className="claims-panel claims-review" aria-label="검토 담당과 이력"><h2>검토 담당과 이력</h2><p><strong>{reviewLabel(detail.review_work)}</strong></p><p>담당 · {detail.review_work.assignee?.name??'미배정'}</p>
 {detail.review_work.kind&&<Link className="claims-button" href={root+'/'+detail.id+'/review'}><AdminActionIcon action="edit"/>담당·증빙 기록</Link>}
 <div className="claims-review-history"><ReviewWorkHistory events={detail.review_work_events??[]}/></div></section>}
 <section className="claims-panel"><span className="claims-meta">고객 신청 내용</span><h2>{detail.product_name}</h2><div className="claims-item"><ShoppingOption productType={detail.product_type} color={detail.color} size={detail.size}/><strong>{detail.quantity}개 · {text(claimKinds,detail.kind)}</strong></div><dl className="claims-facts"><div><dt>신청 사유</dt><dd>{text(claimReasons,detail.reason)}</dd></div><div><dt>고객 입력 수령일</dt><dd>{detail.received_date}</dd></div></dl><p className="claims-body">{detail.description}</p>{admin&&detail.inspection&&<p className="claims-meta">판매 가능 {detail.inspection.saleable_quantity}개 · 재입고 {detail.inspection.restocked_quantity}개</p>}{detail.target_sku_id&&<div className="claims-item"><span>교환 요청 옵션</span><ShoppingOption productType={detail.product_type} color={detail.target_color??detail.color} size={detail.target_size??detail.size}/></div>}<div className="claims-photos">{detail.photos.map((src,i)=><button key={i} type="button" className="claims-photo-open" aria-label={`첨부 사진 ${i+1} 크게 보기`} onClick={()=>setViewPhoto(src)}><Image unoptimized width={120} height={120} src={src} alt={`접수 첨부 사진 ${i+1}`}/></button>)}</div></section><section className="claims-panel"><h2>회수 주소</h2><p>{detail.shipping.recipient} · {detail.shipping.phone}</p><p>({detail.shipping.postal_code}) {detail.shipping.address} {detail.shipping.address_detail}</p><p className="claims-muted">{detail.shipping.memo||'별도 요청사항 없음'}</p></section>{detail.return_freight&&<section className="claims-panel"><h2>반품 환불 정산</h2><ReturnFreightAmounts detail={detail}/></section>}{detail.exchange&&<section className="claims-panel"><h2>교환 출고 정보</h2><ExchangeProgress detail={detail} admin={admin}/></section>}{admin&&detail.refund_checks&&<section className="claims-panel claims-review" id={mode==='detail'?'refund-check-history':undefined} aria-label={mode==='edit'?'최근 환불 확인':'환불 확인 이력'}><h2>{mode==='edit'?'최근 환불 확인':'환불 확인 이력'}</h2>
 {detail.refund_checks.length>0?<ol className="claims-refund-check-list">{(mode==='edit'?detail.refund_checks.slice(0,1):detail.refund_checks).map(check=><li key={check.id}><RefundCheckEntry check={check}/></li>)}</ol>:<p className="claims-muted">아직 결제사 환불을 확인한 기록이 없어요.</p>}
 {mode==='edit'&&<Link className="claims-button" href={root+'/'+detail.id+'#refund-check-history'}>전체 확인 이력 보기</Link>}
 </section>}{mode==='edit'&&admin&&detail.admin_actions.length>0&&<form className="claims-panel" onSubmit={e=>{e.preventDefault();void submit()}}><h2>처리 내용 기록</h2><fieldset disabled={locked||conflict}><div className="claims-field"><FormLabel htmlFor="claim-action" required>다음 처리</FormLabel><FormSelect id="claim-action" value={action} required options={detail.admin_actions.map(value=>({value,label:text(claimActions,value),disabled:value==='queue_exchange'&&detail.exchange_stock_available===false}))} onChange={setAction}/></div><>
 {inspecting&&<div className="claims-field">{detail.restock_allowed?<><FormLabel htmlFor="claim-saleable" required>판매 가능 수량</FormLabel><input id="claim-saleable" type="number" inputMode="numeric" required min={0} max={detail.quantity} step={1} value={saleable} onChange={e=>setSaleable(e.target.value)}/><p className="claims-muted">원 주문 상품·옵션과 일치하고 다시 판매할 수 있는 수량을 입력하세요. 반품 {detail.quantity}개 중 해당 상품이 없으면 0을 입력하세요.</p></>:<p className="claims-muted">원래 SKU가 사용 중이고 출고 차감이 확인된 경우에 판매 재고에 반영할 수 있어요.</p>}</div>}
 {detail.exchange_stock_available===false&&<p className="claims-muted">교환 옵션 재고가 부족해요. 고객에게 반품 전환을 요청할 수 있어요.</p>}
 {registering&&<div className="claims-two"><div className="claims-field"><FormLabel htmlFor="exchange-carrier" required>택배사</FormLabel><input id="exchange-carrier" required maxLength={80} value={carrier} onChange={e=>setCarrier(e.target.value)}/></div><div className="claims-field"><FormLabel htmlFor="exchange-tracking" required>교환 운송장 번호</FormLabel><input id="exchange-tracking" required maxLength={60} pattern="[A-Za-z0-9][A-Za-z0-9\\-]*" value={tracking} onChange={e=>setTracking(e.target.value)}/></div><p className='claims-muted'>원 주문 상세의 배송지로 교환 상품을 보냅니다.</p></div>}

 {settling&&<><div className="claims-field"><FormLabel htmlFor="return-pickup" required>회수 운송장 번호</FormLabel><input id="return-pickup" required value={pickupCode} minLength={3} maxLength={80} onChange={e=>setPickupCode(e.target.value)}/><p className="claims-muted">실제 회수 운송장 번호를 입력하세요. 같은 운송장의 회수 배송비는 한 번만 차감합니다.</p></div>
  {!!detail.return_freight_candidates?.length&&<div><p><strong>같이 회수한 접수</strong></p><p className="claims-muted">이 접수는 포함됩니다. 같은 운송장으로 회수한 접수를 모두 선택하세요.</p>{detail.return_freight_candidates.map(candidate=><label className="claims-freight-choice" key={candidate.id}><input type="checkbox" checked={relatedClaims.includes(candidate.id)} onChange={e=>setRelatedClaims(current=>e.target.checked?[...current,candidate.id]:current.filter(id=>id!==candidate.id))}/><span>{candidate.product_name} · {candidate.color} / {candidate.size} · {candidate.quantity}개<br/><small>{date(candidate.created_at)} · {candidate.id.slice(0,8)}</small></span></label>)}</div>}</>}
 {needsNote&&<div className="claims-field"><FormLabel htmlFor="claim-note" required>고객에게 안내할 내용</FormLabel><textarea id="claim-note" minLength={2} maxLength={2000} required rows={5} value={note} onChange={e=>setNote(e.target.value)}/><p className="claims-muted">고객에게 표시됩니다. 내부 정보나 결제 인증정보를 입력하지 마세요.</p></div>}</></fieldset>{paymentAwaiting&&checkingPayment&&<p role="status" className="claims-muted">{action==='check_refund'?'아직 환불 결과가 확인되지 않았어요.':'아직 배송비 결제가 확인되지 않았어요.'} 잠시 후 다시 확인해 주세요.</p>}<div className="claims-savebar"><p>{inspecting?'판매 가능 수량만 원래 SKU에 재입고합니다.':checkingPayment?'결제사에서 확인된 금액을 원장과 대조합니다.':action==='dispatch_exchange'?'실제 상품을 택배사에 넘긴 뒤 확인하세요. 확보 수량이 재고에서 차감됩니다.':'저장 후 접수 상세에서 처리 상태를 확인하세요.'}</p><button className="claims-button primary" disabled={busy||conflict||!action||!saleableValid||shortage} type="submit">{actionButton&&<AdminActionIcon action={actionButton.icon}/>} {busy?(checkingPayment?'확인 중…':'저장 중…'):pending?'같은 요청 결과 확인':action==='check_refund'?'환불 결과 확인':actionButton?.label??'처리 내용 저장'}</button></div></form>}</div><aside><section className="claims-panel"><h2>진행 내역</h2><ol className="claims-timeline">{detail.events.map(event=><li key={event.id}><strong>{text(claimStatuses,event.status)}</strong><p>{event.note||text(claimActions,event.action)}</p><small>{event.actor==='admin'?'관리자':'고객'} · {date(event.at)}</small></li>)}</ol></section>{detail.status!=='refunded'&&detail.status!=='exchange_shipped'&&<section className="claims-panel claims-summary"><h2>다음 단계 안내</h2><p>{detail.return_freight_hold?'보류 사유를 확인하고 주문과 정산 근거를 대조해 주세요.':detail.refund_review_pending?'관리자가 확인 중이에요. 정산이 끝나면 환불 금액을 안내해 드릴게요.':detail.status==='refund_pending'?'환불 결과가 확인되면 확정 금액을 표시합니다.':detail.status==='exchange_pending'?'교환 상품을 택배사에 인계하면 운송장을 표시합니다.':detail.status==='conversion_requested'?'교환이 어려워 반품 전환 동의를 요청했어요. 처리 내용을 확인한 뒤 동의해 주세요.':'관리자의 확인 및 안내를 기다려 주세요. 추가 안내는 진행 내역에서 확인할 수 있어요.'}</p>{!admin&&detail.customer_actions.map(value=><button key={value} type="button" className="claims-button" disabled={busy||conflict} onClick={()=>setConfirm(value)}>{text(claimActions,value)}</button>)}</section>}</aside></div></>}
 </>}
 {viewPhoto&&<ClaimPhoto src={viewPhoto} onClose={()=>setViewPhoto(null)}/>}
 {confirm&&<ClaimConfirm title={text(claimActions,confirm)} busy={busy} onClose={()=>!busy&&setConfirm(null)} onConfirm={()=>void submit(confirm)}>{confirm==='convert_return'?'교환 요청을 반품으로 전환할까요? 전환 후 관리자가 반품 조건을 다시 확인합니다.':'이 신청을 철회할까요? 이미 수거가 진행 중인 접수는 철회할 수 없습니다.'}{error&&<p role="alert">{error}</p>}</ClaimConfirm>}
 </section>;
}
function ClaimBadge({status}:{status:string}){return <span className={`claim-badge claim-${status}`}>{text(claimStatuses,status)}</span>}
function FreightHoldPanel({detail,edit,root}:{detail:ClaimDetail;edit:boolean;root:string}){
 const hold=detail.return_freight_hold;
 if(!hold)return null;
 return <section className="claims-panel claims-review" aria-label="운임 검토 보류">
  <h2>운임 검토 보류</h2><p><strong>{freightHoldLabels[hold]}</strong></p><p className="claims-muted">{freightHoldSteps[hold]}</p>
  <div className="claims-actions">
   <Link className="claims-button" href={'/admin/orders/'+detail.order_id}><AdminActionIcon action="search"/>주문 증빙 확인</Link>
   {!edit&&detail.admin_actions.includes('settle_return_freight')&&<Link className="claims-button" href={root+'/'+detail.id+'/edit'}><AdminActionIcon action="edit"/>정산 검토 열기</Link>}
  </div>
 </section>;
}
function RefundCheckEntry({check}:{check:RefundCheck}){
 return <div className="claims-refund-check-entry">
  <strong>{refundCheckLabels[check.outcome]}</strong><time className="claims-meta" dateTime={check.checked_at}>{date(check.checked_at)}</time>
  <span>예정액 {won(check.expected_amount)}{check.reported_amount!==null&&<> · 결제사 응답액 {won(check.reported_amount)}</>}</span>
 </div>;
}
function ReturnFreightAmounts({detail}:{detail:ClaimDetail}){
 const freight=detail.return_freight;
 if(!freight)return null;
 return <div className="claims-freight-amounts">
  {freight.claim_count>1&&<p className="claims-muted">합회수 {freight.claim_count}건 전체의 정산이에요. 이 접수의 반품 상품 금액은 {won(freight.claim_goods_amount)}입니다.</p>}
  {freight.pickup_code&&<p className="claims-meta">회수 운송장 · {freight.pickup_code}</p>}
  <dl>
   <div><dt>반품 상품 금액</dt><dd>{won(freight.goods_amount)}</dd></div>
   <div><dt>회수 배송비 차감</dt><dd>−{won(freight.pickup_fee)}</dd></div>
   <div><dt>최초 배송비 차감</dt><dd>{freight.initial_shipping_fee?`−${won(freight.initial_shipping_fee)}`:won(0)}</dd></div>
   <div><dt>{detail.status==='refunded'?'확정 환불 금액':'예상 환불 금액'}</dt><dd>{won(freight.net_amount)}</dd></div>
  </dl>
 </div>;
}
function ExchangeProgress({detail,admin}:{detail:ClaimDetail;admin:boolean}){
 const exchange=detail.exchange;
 if(!exchange)return null;
 const status={not_required:'고객 부담 배송비 없음',review:'배송비 별도 확인 필요',awaiting:'배송비 결제 확인 대기',confirmed:'배송비 결제 확인'}[exchange.fee_status];
 return <div className="claims-exchange">
  <p><strong>{detail.status==='exchange_shipped'?`교환 출고 ${detail.quantity}개`:`교환 재고 확보 ${detail.quantity}개`}</strong></p>
  <p>{status}{exchange.fee_amount?` · ${won(exchange.fee_amount)}`:''}</p>
  {exchange.tracking_number&&(admin||exchange.shipped_at)&&<p>교환 운송장 · {exchange.carrier} {exchange.tracking_number}</p>}
  {exchange.shipped_at&&<p className="claims-meta">택배사 인계 · {date(exchange.shipped_at)}</p>}
 </div>;
}
function ClaimConfirm({title,children,busy,onClose,onConfirm}:{title:string;children:ReactNode;busy:boolean;onClose:()=>void;onConfirm:()=>void}){const ref=useRef<HTMLDialogElement>(null);useEffect(()=>{const opener=document.activeElement as HTMLElement|null;ref.current?.showModal();return()=>{if(opener?.isConnected)opener.focus({preventScroll:true})}},[]);return <dialog ref={ref} className="claims-dialog" aria-labelledby="claim-confirm-title" onCancel={e=>{if(busy)e.preventDefault()}} onClose={onClose}><h2 id="claim-confirm-title">{title}</h2><div>{children}</div><div className="claims-actions"><button disabled={busy} onClick={()=>ref.current?.close()}>돌아가기</button><button className="claims-button primary" disabled={busy} onClick={onConfirm}>{busy?'처리 중…':'확인'}</button></div></dialog>}

function ClaimPhoto({src,onClose}:{src:string;onClose:()=>void}){const ref=useRef<HTMLDialogElement>(null);useEffect(()=>{const opener=document.activeElement as HTMLElement|null;ref.current?.showModal();return()=>{if(opener?.isConnected)opener.focus({preventScroll:true})}},[]);return <dialog className="claims-dialog claims-photo-dialog" ref={ref} onClose={onClose} aria-label="첨부 사진 크게 보기"><header><h2>첨부 사진</h2><button type="button" onClick={()=>ref.current?.close()}>닫기</button></header><Image unoptimized src={src} alt="접수 확인용 첨부 사진" width={1024} height={1024}/></dialog>}
