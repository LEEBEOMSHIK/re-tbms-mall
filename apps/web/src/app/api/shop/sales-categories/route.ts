import {adminApiBase} from '@/lib/admin-session';
import {parseSalesCategories} from '@/lib/sales-categories';
export const dynamic='force-dynamic';
export async function GET(){try{const r=await fetch(`${adminApiBase()}/api/v1/sales-categories`,{cache:'no-store',signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error();return Response.json(parseSalesCategories(await r.json()),{headers:{'Cache-Control':'no-store'}});}catch{return Response.json({error:'카테고리를 불러오지 못했습니다.'},{status:503});}}
