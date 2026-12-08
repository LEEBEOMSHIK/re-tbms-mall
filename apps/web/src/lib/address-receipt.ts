export type AddressReceipt={id:string};
let receipt:AddressReceipt|null=null;
const listeners=new Set<()=>void>();
let watching=false;
export function clearAddressReceipt(){receipt=null;listeners.forEach(fn=>fn())}
export function rememberAddressReceipt(value:AddressReceipt){
 if(typeof window!=='undefined'&&!watching){window.addEventListener('customer-session-changed',clearAddressReceipt);watching=true;}
 receipt=value;listeners.forEach(fn=>fn());
}
export function readAddressReceipt(){return receipt}
export function subscribeAddressReceipt(listener:()=>void){listeners.add(listener);return()=>{listeners.delete(listener)}}
