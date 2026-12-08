import {catalogProxy} from '@/lib/catalog-proxy';
import {orderIdentifier, parseFulfillmentState} from '@/lib/sales-fulfillment';

export const dynamic = 'force-dynamic';

function proxy(request:Request, id:string, method:'GET'|'POST') {
  if (!orderIdentifier.test(id)) return Response.json({error:'주문을 찾을 수 없습니다.'},{status:404});
  return catalogProxy(request, `sales-orders/${id}/fulfillment`, method, value=>parseFulfillmentState(value,id), 2048);
}

export async function GET(request:Request, {params}:{params:Promise<{id:string}>}) {
  return proxy(request,(await params).id,'GET');
}

export async function POST(request:Request, {params}:{params:Promise<{id:string}>}) {
  return proxy(request,(await params).id,'POST');
}
