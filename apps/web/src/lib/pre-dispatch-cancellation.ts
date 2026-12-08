export const cancellationReasons={
  customer_request:'고객 요청',
  inventory:'재고 문제',
  other:'기타 운영 사유',
} as const;
export type CancellationReason=keyof typeof cancellationReasons;
export type CancellationNotice={
  state:'refund_pending'|'refunded';
  amount:number;
  refunded_amount:number|null;
};

function object(value:unknown){
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid cancellation');
  return value as Record<string,unknown>;
}
const validAmount=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;

export function parseCancellationNotice(value:unknown,expectedAmount:number):CancellationNotice{
  const {state,amount,refunded_amount}=object(value);
  if(!validAmount(amount)||amount!==expectedAmount||(state!=='refund_pending'&&state!=='refunded')||
    (state==='refund_pending'?refunded_amount!==null:refunded_amount!==amount)) throw Error('Invalid refund confirmation');
  return {state,amount,refunded_amount:state==='refund_pending'?null:amount};
}

export function parseCancellation(value:unknown,id:string){
  const {order_id,number,is_demo,state,amount,refunded_amount,version,reason,can_act,review}=object(value);
  if(order_id!==id||typeof number!=='string'||!number||number.length>80||!validAmount(amount)||
    typeof is_demo!=='boolean'||typeof can_act!=='boolean') throw Error('Invalid cancellation order');
  const common={order_id:id,number,is_demo,can_act};
  if(state==='eligible'){
    if(!validAmount(version)||reason!==null||refunded_amount!==null)throw Error('Invalid cancellation draft');
    const reviewState=review===undefined?undefined:parseReview(review);
    return {...common,state,amount,version,reason:null,refunded_amount:null,...(reviewState?{review:reviewState}:{})} as const;
  }
  const notice=parseCancellationNotice(value,amount);
  if(version!==null||typeof reason!=='string'||!Object.hasOwn(cancellationReasons,reason)||
    (notice.state==='refunded'&&can_act)) throw Error('Invalid cancellation receipt');
  return {...common,...notice,version:null,reason:reason as CancellationReason};
}
function parseReview(value:unknown){
  const {id,state}=object(value);
  if(typeof id!=='string'||!/^[a-f0-9-]{36}$/i.test(id)||(state!=='pending'&&state!=='dismissed'))throw Error('Invalid cancellation review');
  return {id,state};
}
export type CancellationState=ReturnType<typeof parseCancellation>;
