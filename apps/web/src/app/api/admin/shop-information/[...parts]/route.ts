import {adminApiBase,getAdminSession} from '@/lib/admin-session';
import {sameOrigin} from '@/lib/admin-session-core';
import {boundedBody} from '@/lib/design-proxy-core';
import {isInformationKey,parseInformationState} from '@/lib/shop-information';

type Context={params:Promise<{parts:string[]}>};
const reply=(data:object,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});

async function handler(request:Request,{params}:Context) {
  const session=await getAdminSession();
  if (!session)return reply({error:'auth'},401);
  const {parts}=await params;
  const [key,suffix]=parts;
  if (!key||!isInformationKey(key)||parts.length>2||(parts.length===2&&suffix!=='publish'))return reply({error:'not_found'},404);
  if (suffix?request.method!=='POST':!['GET','PUT'].includes(request.method))return reply({error:'method'},405);
  let body:string|undefined;
  if (request.method!=='GET') {
    if (!sameOrigin(request))return reply({error:'origin'},403);
    try {body=await boundedBody(request,80*1024);JSON.parse(body);}
    catch(error){return reply({error:'invalid'},error instanceof RangeError?413:422);}
  }
  try {
    const response=await fetch(`${adminApiBase()}/api/v1/admin/shop-information/${parts.join('/')}`,{
      method:request.method,body,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000),
      headers:{Authorization:`Bearer ${session.token}`,...(body!==undefined?{'Content-Type':'application/json'}:{})},
    });
    if (!response.ok)return reply({error:'unconfirmed'},[401,403,404,409,413,422].includes(response.status)?response.status:503);
    return reply(parseInformationState(key,await response.json()));
  } catch {return reply({error:'unavailable'},503);}
}

export const GET=handler;
export const PUT=handler;
export const POST=handler;
