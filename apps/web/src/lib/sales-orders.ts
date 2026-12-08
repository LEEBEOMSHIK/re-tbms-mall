import {parseProductType,type ProductType} from './catalog.ts';
import {paymentRecoveryLabels,type PaymentRecoveryState} from './payment-recovery.ts';
import {parseCancellationNotice,type CancellationNotice} from './pre-dispatch-cancellation.ts';
export const orderStatuses={awaiting_payment:'결제 대기',confirmed:'주문 확정',closed:'처리 완료',cancelled:'취소됨',expired:'결제 기한 만료'};
export const paymentStatuses={pending:'결제 대기',succeeded:'결제 완료',failed:'결제 실패',cancelled:'결제 취소',unknown:'결제 확인 중'};
export const fulfillmentStatuses={unprepared:'준비 전',preparing:'상품 준비 중',partially_shipped:'일부 발송',shipped:'배송 중',delivered:'배송 완료'};
export type SalesOrder={id:string;number:string;created_at:string;status:keyof typeof orderStatuses;payment_status:keyof typeof paymentStatuses;fulfillment_status:keyof typeof fulfillmentStatuses;goods_total:number;shipping_total:number;grand_total:number;item_count:number;summary:string;is_demo:boolean;cancel_review?:'pending'|'dismissed'};
export type Reservation={status:'held'|'released';release_reason?:'customer_cancelled'|'expired';expires_at:string;server_now:string};
export type StockAllocation={status:'allocated'|'deducted'|'released';quantity:number};
export const stockAllocationLabels={allocated:'출고 배정',deducted:'출고 차감',released:'출고 배정 해제'} as const;
export function reservationSeconds(reservation:Reservation,elapsedMs:number){
 return Math.max(0,Math.ceil((Date.parse(reservation.expires_at)-Date.parse(reservation.server_now)-elapsedMs)/1000));
}
function parseReservation(raw:unknown):Reservation{
 const value=obj(raw);
 if(value.status!=='held'&&value.status!=='released')throw Error('Invalid reservation');
 function utc(v:unknown){
  const stamp=date(v);
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|\+00:00)$/.test(stamp))throw Error('Invalid reservation timestamp');
  return stamp;
 }
 const reason=value.release_reason;
 if(reason!==undefined&&(value.status!=='released'||(reason!=='customer_cancelled'&&reason!=='expired')))throw Error('Invalid release reason');
 return {status:value.status,...(reason===undefined?{}:{release_reason:reason}),expires_at:utc(value.expires_at),server_now:utc(value.server_now)};
}
export type OrderDetail=SalesOrder&{reservation?:Reservation;payment_recovery?:PaymentRecoveryState;paid_cancel_action?:'direct'|'review';paid_refund_retry?:true;return_refunded_amount?:number;cancellation?:CancellationNotice;stock_allocation?:StockAllocation;can_cancel?:boolean;lines:{product_type?:ProductType;id:string;product_name:string;color:string;size:string;quantity:number;unit_price:number;line_total:number}[];shipping:{recipient:string;phone:string;postal_code:string;address:string;address_detail:string;memo:string};shipments:{id:string;carrier:string;tracking_number:string;status:string;quantity:number}[];events:{id:string;label:string;at:string}[]};
const obj=(v:unknown):Record<string,unknown>=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Invalid order');return v as Record<string,unknown>};
const str=(v:unknown)=>{if(typeof v!=='string'||v.length>2000)throw Error('Invalid text');return v};
const num=(v:unknown)=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<0)throw Error('Invalid amount');return v};
const date=(v:unknown)=>{const s=str(v);if(!Number.isFinite(Date.parse(s)))throw Error('Invalid date');return s};
const state=<T extends Record<string,string>>(v:unknown,values:T):keyof T=>{if(typeof v!=='string'||!Object.hasOwn(values,v))throw Error('Invalid status');return v as keyof T};
export function parseStockAllocation(value:unknown, quantity:number):StockAllocation {
 const raw=obj(value);
 if(quantity<1||raw.quantity!==quantity)throw Error('Invalid allocated quantity');
 return {status:state(raw.status,stockAllocationLabels),quantity};
}
export function parseSalesOrder(raw:unknown):SalesOrder{const v=obj(raw);const id=str(v.id);if(!/^[a-f0-9-]{36}$/.test(id)||typeof v.is_demo!=='boolean')throw Error('Invalid order');const review=v.cancel_review===undefined?undefined:state(v.cancel_review,{pending:'pending',dismissed:'dismissed'});const result={id,...(review?{cancel_review:review}:{}),number:str(v.number),created_at:date(v.created_at),status:state(v.status,orderStatuses),payment_status:state(v.payment_status,paymentStatuses),fulfillment_status:state(v.fulfillment_status,fulfillmentStatuses),goods_total:num(v.goods_total),shipping_total:num(v.shipping_total),grand_total:num(v.grand_total),item_count:num(v.item_count),summary:str(v.summary),is_demo:v.is_demo};if(result.grand_total!==result.goods_total+result.shipping_total)throw Error('Invalid total');return result;}
export function parseSalesOrders(raw:unknown){const v=obj(raw);if(!Array.isArray(v.orders)||v.orders.length>50)throw Error('Invalid page');const next=v.next_cursor===null?null:str(v.next_cursor);if(next!==null&&next.length>512)throw Error('Invalid cursor');return {orders:v.orders.map(parseSalesOrder),next_cursor:next};}
export function parseOrderDetail(raw:unknown):OrderDetail{const v=obj(raw),base=parseSalesOrder(v),s=obj(v.shipping);if(!Array.isArray(v.lines)||!Array.isArray(v.shipments)||!Array.isArray(v.events))throw Error('Invalid details');const lines=v.lines.map(raw=>{const l=obj(raw);const result={product_type:parseProductType(l.product_type),id:str(l.id),product_name:str(l.product_name),color:str(l.color),size:str(l.size),quantity:num(l.quantity),unit_price:num(l.unit_price),line_total:num(l.line_total)};if(result.quantity<1||result.line_total!==result.quantity*result.unit_price)throw Error('Invalid line');return result});if(lines.reduce((n,l)=>n+l.quantity,0)!==base.item_count||lines.reduce((n,l)=>n+l.line_total,0)!==base.goods_total)throw Error('Invalid order lines');if(v.can_cancel!==undefined&&typeof v.can_cancel!=='boolean')throw Error('Invalid cancel flag');if(v.paid_refund_retry!==undefined&&v.paid_refund_retry!==true)throw Error('Invalid refund retry');const returned=v.return_refunded_amount===undefined?undefined:num(v.return_refunded_amount);if(returned!==undefined&&returned>base.grand_total)throw Error('Invalid return refund total');return {...base,...(returned===undefined?{}:{return_refunded_amount:returned}),...(v.paid_refund_retry===true?{paid_refund_retry:true as const}:{}),...(v.paid_cancel_action===undefined?{}:{paid_cancel_action:state(v.paid_cancel_action,{direct:'direct',review:'review'})}),...(v.cancellation===undefined?{}:{cancellation:parseCancellationNotice(v.cancellation,base.grand_total)}),...(v.payment_recovery===undefined?{}:{payment_recovery:state(v.payment_recovery,paymentRecoveryLabels)}),...(v.stock_allocation===undefined?{}:{stock_allocation:parseStockAllocation(v.stock_allocation,base.item_count)}),...(v.can_cancel===undefined?{}:{can_cancel:v.can_cancel}),...(v.reservation==null?{}:{reservation:parseReservation(v.reservation)}),lines,shipping:{recipient:str(s.recipient),phone:str(s.phone),postal_code:str(s.postal_code),address:str(s.address),address_detail:str(s.address_detail),memo:str(s.memo)},shipments:v.shipments.map(raw=>{const x=obj(raw);return{id:str(x.id),carrier:str(x.carrier),tracking_number:str(x.tracking_number),status:str(x.status),quantity:num(x.quantity)}}),events:v.events.map(raw=>{const x=obj(raw);return{id:str(x.id),label:str(x.label),at:date(x.at)}})};}
export function orderLabel(o:SalesOrder){if(o.cancel_review==='pending')return '취소 확인 대기';if(o.payment_status==='unknown'&&o.status!=='closed')return paymentStatuses.unknown;if(['cancelled','expired','closed'].includes(o.status))return orderStatuses[o.status];if(o.payment_status!=='succeeded')return paymentStatuses[o.payment_status];return o.fulfillment_status==='unprepared'?'결제 완료':fulfillmentStatuses[o.fulfillment_status];}
export function orderTone(o:SalesOrder):'waiting'|'attention'|'progress'|'success'|'stopped'{
 if(o.cancel_review==='pending')return 'attention';
 if(o.status==='closed')return 'success';
 if(o.payment_status==='unknown')return 'attention';
 if(o.status==='cancelled'||o.status==='expired')return 'stopped';
 if(o.payment_status==='failed')return 'attention';
 if(o.payment_status==='cancelled')return 'stopped';
 if(o.payment_status==='pending')return 'waiting';
 return o.fulfillment_status==='delivered'||o.fulfillment_status==='unprepared'?'success':'progress';
}
