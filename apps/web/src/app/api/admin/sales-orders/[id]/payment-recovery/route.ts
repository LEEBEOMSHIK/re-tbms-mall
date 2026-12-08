import {catalogProxy} from '@/lib/catalog-proxy';
import {orderIdentifier} from '@/lib/sales-fulfillment';
import {parsePaymentRecovery} from '@/lib/payment-recovery';

export const dynamic = 'force-dynamic';

function proxy(request:Request,id:string,method:'GET'|'POST'){
  if(!orderIdentifier.test(id)) return Response.json({error:'주문을 찾을 수 없습니다.'},{status:404});
  return catalogProxy(request,`sales-orders/${id}/payment-recovery`,method,value=>parsePaymentRecovery(value,id),256);
}

export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
  return proxy(request,(await params).id,'GET');
}

export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){
  return proxy(request,(await params).id,'POST');
}
