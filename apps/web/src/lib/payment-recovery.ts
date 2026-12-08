export const paymentRecoveryLabels = {
  checking:'결제 확인 중',
  expired:'확보 해제',
  approved:'결제 승인 확인',
  failed:'결제 실패 확인',
  cancel_pending:'늦은 승인 취소 확인 중',
  cancelled:'늦은 승인 취소 완료',
} as const;
export type PaymentRecoveryState = keyof typeof paymentRecoveryLabels;
const lookupStates: PaymentRecoveryState[] = ['checking','expired','failed'];

export function parsePaymentRecovery(value:unknown, orderId:string){
  if(!value||typeof value!=='object'||Array.isArray(value)) throw Error('Invalid payment recovery');
  const {order_id,number,amount,state,updated_at,can_check,is_demo,retry}=value as Record<string,unknown>;
  if(order_id!==orderId||typeof number!=='string'||!number||number.length>80||
    typeof amount!=='number'||!Number.isSafeInteger(amount)||amount<0||
    typeof state!=='string'||!Object.hasOwn(paymentRecoveryLabels,state)||
    (updated_at!==null&&(typeof updated_at!=='string'||!Number.isFinite(Date.parse(updated_at))))||
    typeof can_check!=='boolean'||typeof is_demo!=='boolean') throw Error('Invalid payment recovery');
  const key=state as PaymentRecoveryState;
  if(can_check&&!(lookupStates.includes(key)||key==='cancel_pending')) throw Error('Invalid payment action');
  if(retry!==undefined&&(!can_check||!((retry==='lookup'&&lookupStates.includes(key))||(retry==='cancel'&&key==='cancel_pending')))){
    throw Error('Invalid payment retry state');
  }
  return {order_id:orderId,number,amount,state:key,updated_at,can_check,is_demo,...(retry===undefined?{}:{retry:retry as 'lookup'|'cancel'})};
}
export type PaymentRecovery = ReturnType<typeof parsePaymentRecovery>;
