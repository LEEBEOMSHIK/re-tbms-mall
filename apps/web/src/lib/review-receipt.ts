export type ReviewReceipt={orderId:string;lineId:string;productName:string;rating:number;hidden:boolean};
let receipt:ReviewReceipt|null=null;
const listeners=new Set<()=>void>();
let watching=false;
export function clearReviewReceipt(){receipt=null;listeners.forEach(fn=>fn())}
export function rememberReviewReceipt(value:ReviewReceipt){
 if(typeof window!=='undefined'&&!watching){window.addEventListener('customer-session-changed',clearReviewReceipt);watching=true;}
 receipt=value;listeners.forEach(fn=>fn());
}
export function readReviewReceipt(){return receipt}
export function subscribeReviewReceipt(listener:()=>void){listeners.add(listener);return()=>{listeners.delete(listener)}}
