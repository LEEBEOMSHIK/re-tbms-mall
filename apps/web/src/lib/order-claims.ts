import {parseProductType,type ProductType} from './catalog.ts';
import {parseOrderDetail,type OrderDetail} from './sales-orders.ts';
import type {Shipping} from './customer-checkout.ts';
import {parseReviewSummary,parseReviewEvents,type ReviewSummary,type ReviewEvent} from './return-review-work.ts';

export const claimKinds={return:'반품',exchange:'교환'};
export const claimReasons={change_mind:'단순 변심',size_color:'옵션 변경',defective:'상품 불량',wrong_item:'오배송'};
export const claimStatuses={requested:'접수됨',reviewing:'검토 중',collection_pending:'회수 대기',received:'회수 확인',inspected:'검수 완료',refund_pending:'환불 처리 대기',refunded:'환불 완료',exchange_pending:'교환 출고 대기',exchange_shipped:'교환 출고 완료',conversion_requested:'반품 전환 동의 대기',rejected:'반려',withdrawn:'철회'};
export const claimActions={review:'검토 시작',approve_collection:'회수 안내',receive:'회수 확인',inspect:'검수 완료 기록',queue_refund:'환불 처리 대기',settle_return_freight:'반품 운임 정산',check_refund:'환불 결과 다시 확인',queue_exchange:'교환 재고 확보',check_exchange_fee:'교환 배송비 확인',register_exchange_shipment:'교환 운송장 등록·정정',dispatch_exchange:'교환 상품 인계 확인',release_exchange:'교환 재고 확보 해제',reject:'반려',request_conversion:'반품 전환 요청',withdraw:'접수 철회',convert_return:'반품 전환 동의'};
export const freightHoldLabels={region_unverified:'회수 지역 운임 확인 필요',shipment_unverified:'원 주문 출고·결제 증빙 확인 필요',pickup_scope:'합회수 대상 확인 필요',pickup_already_used:'이미 사용한 회수 운송장',previous_deduction:'이전 배송비 차감 이력 확인 필요',approval_limit:'원 주문 승인 금액 확인 필요',cost_exceeds_goods:'상품 금액이 운임 이하',original_shipping_review:'최초 배송비 환불 기준 확인 필요'};
export const refundCheckLabels={waiting:'결제사 응답 대기',amount_mismatch:'환불액 불일치',receipt_mismatch:'환불 거래 정보 불일치',confirmed:'환불액 일치'};
export type RefundCheck={id:string;outcome:keyof typeof refundCheckLabels;expected_amount:number;reported_amount:number|null;checked_at:string};
export type ClaimAction=keyof typeof claimActions;
export type ClaimSummary={product_type?:ProductType;id:string;order_id:string;order_number:string;line_id:string;product_name:string;color:string;size:string;kind:keyof typeof claimKinds;status:keyof typeof claimStatuses;quantity:number;reason:keyof typeof claimReasons;version:number;created_at:string;updated_at:string;review_work?:ReviewSummary};
export type ClaimDetail=ClaimSummary&{description:string;received_date:string;shipping:Shipping;target_sku_id:string|null;target_color:string|null;target_size:string|null;conversion_from:'reviewing'|'received'|'inspected'|null;photos:string[];events:{id:string;action:string;status:keyof typeof claimStatuses;note:string;actor:'customer'|'admin';at:string}[];customer_actions:ClaimAction[];admin_actions:ClaimAction[];session_guard?:string;refund_amount?:number;refund_expected_amount?:number;restock_allowed?:boolean;inspection?:{saleable_quantity:number;restocked_quantity:number};exchange_stock_available?:boolean;exchange?:ExchangeFulfillment;return_freight?:ReturnFreight;return_freight_candidates?:ReturnCandidate[];review_work_events?:ReviewEvent[];return_freight_hold?:keyof typeof freightHoldLabels;refund_review_pending?:true;refund_checks?:RefundCheck[]};
type ReturnFreight={goods_amount:number;pickup_fee:number;initial_shipping_fee:number;net_amount:number;claim_count:number;claim_goods_amount:number;pickup_code?:string};
type ReturnCandidate=Pick<ClaimSummary,'id'|'product_name'|'color'|'size'|'quantity'|'created_at'>;
type ExchangeFulfillment={fee_amount:number|null;fee_status:'review'|'not_required'|'awaiting'|'confirmed';carrier:string|null;tracking_number:string|null;shipped_at:string|null};
export type ClaimContext={order:OrderDetail;eligible:boolean;ineligibility_reason:string|null;lines:{line_id:string;remaining_quantity:number;exchange_options:{sku_id:string;color:string;size:string;available_quantity:number}[]}[];session_guard?:string};
export const claimUuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const obj=(v:unknown):Record<string,unknown>=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Invalid claim');return v as Record<string,unknown>};
const str=(v:unknown,max=2000)=>{if(typeof v!=='string'||v.length>max)throw Error('Invalid claim text');return v};
const id=(v:unknown)=>{const value=str(v,36);if(!claimUuid.test(value))throw Error('Invalid claim identifier');return value};
const integer=(v:unknown,min=0)=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min)throw Error('Invalid claim quantity');return v};
const timestamp=(v:unknown)=>{const s=str(v,64);if(!Number.isFinite(Date.parse(s)))throw Error('Invalid claim timestamp');return s};
const state=<T extends Record<string,string>>(v:unknown,values:T):keyof T=>{if(typeof v!=='string'||!Object.hasOwn(values,v))throw Error('Invalid claim state');return v as keyof T};
const array=(v:unknown,max:number)=>{if(!Array.isArray(v)||v.length>max)throw Error('Invalid claim list');return v as unknown[]};
const session=(v:unknown)=>{if(v===undefined)return {};const guard=str(v,64);if(!/^[a-f0-9]{64}$/.test(guard))throw Error('Invalid session guard');return {session_guard:guard}};
export function parseClaimPhoto(v:unknown){
 const s=str(v,4*Math.ceil(2*1024*1024/3)+32),match=/^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/]*={0,2})$/.exec(s);
 if(!match||!match[1]||match[1].length%4!==0||match[1].length/4*3-(match[1].endsWith('==')?2:match[1].endsWith('=')?1:0)>2*1024*1024)throw Error('Invalid claim photo');
 return s;
}
export function parseClaimSummary(raw:unknown):ClaimSummary{
 const v=obj(raw);return{...(v.review_work===undefined?{}:{review_work:parseReviewSummary(v.review_work)}),product_type:parseProductType(v.product_type),id:id(v.id),order_id:id(v.order_id),order_number:str(v.order_number,100),line_id:id(v.line_id),product_name:str(v.product_name,300),color:str(v.color,100),size:str(v.size,100),kind:state(v.kind,claimKinds),status:state(v.status,claimStatuses),quantity:integer(v.quantity,1),reason:state(v.reason,claimReasons),version:integer(v.version,1),created_at:timestamp(v.created_at),updated_at:timestamp(v.updated_at)};
}
export function parseClaimDetail(raw:unknown):ClaimDetail{
 const v=obj(raw),s=obj(v.shipping),received=str(v.received_date,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(received)||!Number.isFinite(Date.parse(received)))throw Error('Invalid received date');
 const summary=parseClaimSummary(v);
 const customer_actions=array(v.customer_actions,2).map(v=>state(v,claimActions));
 const admin_actions=array(v.admin_actions,10).map(v=>state(v,claimActions));
 const refund_amount=summary.status==='refunded'?integer(v.refund_amount,0):undefined;
 const expected=v.refund_expected_amount===undefined?undefined:integer(v.refund_expected_amount,1);
 if(expected!==undefined&&(summary.kind!=='return'||!['refund_pending','refunded'].includes(summary.status)||(refund_amount!==undefined&&refund_amount!==expected)))throw Error('Invalid refund amount');
 const allowed=v.restock_allowed;
 if(allowed!==undefined&&(typeof allowed!=='boolean'||summary.kind!=='return'||summary.status!=='received'))throw Error('Invalid restock availability');
 const inspection=v.inspection===undefined?undefined:parseInspection(v.inspection,summary);
 if(summary.status==='refunded'&&(summary.kind!=='return'||customer_actions.length||admin_actions.length)||summary.status!=='refunded'&&v.refund_amount!==undefined)throw Error('Invalid refund state');
 const exchange=v.exchange===undefined?undefined:parseExchange(v.exchange,summary);
 const stock=v.exchange_stock_available;
 if(summary.status==='exchange_shipped'&&!exchange||stock!==undefined&&(typeof stock!=='boolean'||summary.kind!=='exchange'||!['inspected','exchange_pending'].includes(summary.status)||exchange))throw Error('Invalid exchange stock');
 const freight=parseReturnFreight(v,summary,expected);
 return {...summary,...(v.review_work_events===undefined?{}:{review_work_events:parseReviewEvents(v.review_work_events)}),...freight,...(exchange?{exchange}:{}),...(typeof stock==='boolean'?{exchange_stock_available:stock}:{}),...(inspection?{inspection}:{}),...(expected===undefined?{}:{refund_expected_amount:expected}),...(typeof allowed==='boolean'?{restock_allowed:allowed}:{}),...session(v.session_guard),...(refund_amount===undefined?{}:{refund_amount}),description:str(v.description),received_date:received,shipping:{recipient:str(s.recipient,50),phone:str(s.phone,20),postal_code:str(s.postal_code,5),address:str(s.address,200),address_detail:str(s.address_detail,100),memo:str(s.memo,200)},target_sku_id:v.target_sku_id===null?null:str(v.target_sku_id,128),target_color:v.target_color===null?null:str(v.target_color,100),target_size:v.target_size===null?null:str(v.target_size,100),conversion_from:v.conversion_from===null?null:state(v.conversion_from,{reviewing:'',received:'',inspected:''}),photos:array(v.photos,3).map(parseClaimPhoto),events:array(v.events,1000).map(raw=>{const e=obj(raw);if(e.actor!=='customer'&&e.actor!=='admin')throw Error('Invalid claim actor');return{id:id(e.id),action:str(e.action,64),status:state(e.status,claimStatuses),note:str(e.note),actor:e.actor,at:timestamp(e.at)}}),customer_actions,admin_actions};
}
function parseReturnFreight(raw:Record<string,unknown>,summary:ClaimSummary,expected:number|undefined):Pick<ClaimDetail,'return_freight'|'return_freight_candidates'|'return_freight_hold'|'refund_review_pending'|'refund_checks'>{
 const result:Pick<ClaimDetail,'return_freight'|'return_freight_candidates'|'return_freight_hold'|'refund_review_pending'|'refund_checks'>={};
 if(raw.return_freight!==undefined){
  const v=obj(raw.return_freight),goods_amount=integer(v.goods_amount,1),pickup_fee=integer(v.pickup_fee),initial_shipping_fee=integer(v.initial_shipping_fee);
  const net_amount=integer(v.net_amount,1),claim_count=integer(v.claim_count,1),claim_goods_amount=integer(v.claim_goods_amount);
  const pickup_code=v.pickup_code===undefined?undefined:str(v.pickup_code,80);
  if(summary.kind!=='return'||net_amount!==expected||goods_amount!==net_amount+pickup_fee+initial_shipping_fee||pickup_fee!==3000||
    ![0,3000].includes(initial_shipping_fee)||claim_count>50||claim_goods_amount>goods_amount||claim_count===1&&claim_goods_amount!==goods_amount||
    pickup_code!==undefined&&!/^[A-Z0-9][A-Z0-9-]{2,79}$/.test(pickup_code))throw Error('Invalid return freight');
  result.return_freight={goods_amount,pickup_fee,initial_shipping_fee,net_amount,claim_count,claim_goods_amount,...(pickup_code?{pickup_code}:{})};
 }
 if(raw.return_freight_candidates!==undefined){
  const rows=array(raw.return_freight_candidates,49).map(raw=>{const v=obj(raw);return{id:id(v.id),product_name:str(v.product_name,300),color:str(v.color,100),size:str(v.size,100),quantity:integer(v.quantity,1),created_at:timestamp(v.created_at)}});
  if(summary.kind!=='return'||expected!==undefined||!['inspected','refund_pending'].includes(summary.status)||rows.some(row=>row.id===summary.id)||new Set(rows.map(row=>row.id)).size!==rows.length)throw Error('Invalid combined return candidates');
  result.return_freight_candidates=rows;
 }
 if(raw.return_freight_hold!==undefined||raw.refund_review_pending!==undefined){
  if(summary.kind!=='return'||expected!==undefined||!['inspected','refund_pending'].includes(summary.status))throw Error('Invalid return freight hold');
  if(raw.return_freight_hold!==undefined)result.return_freight_hold=state(raw.return_freight_hold,freightHoldLabels);
  if(raw.refund_review_pending===true)result.refund_review_pending=true;
 }
 if(raw.refund_checks!==undefined){
  if(summary.kind!=='return'||expected===undefined||!['refund_pending','refunded'].includes(summary.status))throw Error('Invalid refund checks');
  result.refund_checks=array(raw.refund_checks,20).map(raw=>{
   const v=obj(raw),outcome=state(v.outcome,refundCheckLabels),expected_amount=integer(v.expected_amount,1),reported_amount=v.reported_amount===null?null:integer(v.reported_amount);
   if(expected_amount!==expected||(outcome==='confirmed'?reported_amount!==expected_amount:outcome==='amount_mismatch'?reported_amount===null||reported_amount===expected_amount:reported_amount!==null))throw Error('Invalid refund check amounts');
   return {id:id(v.id),outcome,expected_amount,reported_amount,checked_at:timestamp(v.checked_at)};
  });
 }
 return result;
}
function parseExchange(raw:unknown,summary:ClaimSummary):ExchangeFulfillment{
 const v=obj(raw),fee_status=state(v.fee_status,{review:'',not_required:'',awaiting:'',confirmed:''});
 const fee_amount=v.fee_amount===null?null:integer(v.fee_amount),carrier=v.carrier===null?null:str(v.carrier,80);
 const tracking_number=v.tracking_number===null?null:str(v.tracking_number,60),shipped_at=v.shipped_at===null?null:timestamp(v.shipped_at);
 const ready=fee_status==='not_required'||fee_status==='confirmed';
 if(summary.kind!=='exchange'||!['exchange_pending','exchange_shipped'].includes(summary.status)||
    (fee_status==='review'?fee_amount!==null:fee_status==='not_required'?fee_amount!==0:!fee_amount)||
    (carrier===null)!==(tracking_number===null)||tracking_number!==null&&(!ready||!carrier?.trim()||!(/^[A-Za-z0-9][A-Za-z0-9-]*$/).test(tracking_number))||
    Boolean(shipped_at)!==(summary.status==='exchange_shipped')||shipped_at&&!tracking_number)throw Error('Invalid exchange fulfillment');
 return {fee_amount,fee_status,carrier,tracking_number,shipped_at};
}
function parseInspection(raw:unknown,summary:ClaimSummary){
 const v=obj(raw),saleable_quantity=integer(v.saleable_quantity,0),restocked_quantity=integer(v.restocked_quantity,0);
 if(summary.kind!=='return'||!['inspected','refund_pending','refunded'].includes(summary.status)||saleable_quantity>summary.quantity||restocked_quantity!==saleable_quantity)throw Error('Invalid return inspection');
 return {saleable_quantity,restocked_quantity};
}
export function parseClaims(raw:unknown){const v=obj(raw);return {...(typeof v.review_enabled==='boolean'?{review_enabled:v.review_enabled}:{}),claims:array(v.claims,50).map(parseClaimSummary),next_cursor:v.next_cursor===null?null:str(v.next_cursor,512)}};
export function parseClaimContext(raw:unknown):ClaimContext{
 const v=obj(raw);if(typeof v.eligible!=='boolean')throw Error('Invalid claim eligibility');
 const order=parseOrderDetail(v.order),lines=array(v.lines,500).map(raw=>{const l=obj(raw);return{line_id:id(l.line_id),remaining_quantity:integer(l.remaining_quantity),exchange_options:array(l.exchange_options,500).map(raw=>{const s=obj(raw);return{sku_id:str(s.sku_id,128),color:str(s.color,100),size:str(s.size,100),available_quantity:integer(s.available_quantity)}})}});
 if(lines.some(l=>!order.lines.some(o=>o.id===l.line_id&&l.remaining_quantity<=o.quantity))||new Set(lines.map(l=>l.line_id)).size!==lines.length)throw Error('Invalid claim lines');
 return{order,eligible:v.eligible,ineligibility_reason:v.ineligibility_reason===null?null:str(v.ineligibility_reason),lines,...session(v.session_guard)};
}
