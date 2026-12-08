import {adminApiBase,getAdminSession,requestAdminAccount} from '@/lib/admin-session';
import {sameOrigin} from '@/lib/admin-session-core';
import {idPattern,importFileErrors,IMPORTS_API,importSampleFilename,parseImportDetails,parseImportHeaderIssues,parseImportPreview,
  previewTokenPattern,XLSX_LIMIT,XLSX_MEDIA_TYPE} from '@/lib/demo-order-imports';

const reply = (data:unknown,status:number) => Response.json(data,{status,headers:{'Cache-Control':'no-store'}});

export async function GET(request:Request) {
  const session = await getAdminSession();
  if (!session) return reply({error:'auth'},401);
  const channel = new URL(request.url).searchParams.get('channel');
  if (channel !== 'smartstore' && channel !== 'coupang') return reply({error:'invalid_input'},422);
  const response = await requestAdminAccount(`${IMPORTS_API}/sample?channel=${channel}`,{token:session.token});
  if (response?.status === 401 || response?.status === 403) return reply({error:'denied'},response.status);
  if (!response?.ok || !response.body || response.headers.get('content-type') !== XLSX_MEDIA_TYPE) {
    return reply({error:'sample_unavailable'},503);
  }
  return new Response(response.body,{headers:{
    'Content-Type':XLSX_MEDIA_TYPE,
    'Content-Disposition':`attachment; filename="${importSampleFilename(channel)}"`,
    'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff',
  }});
}

export async function POST(request:Request) {
  const session = await getAdminSession();
  if (!session) return reply({error:'auth'},401);
  if (!sameOrigin(request)) return reply({error:'denied'},403);
  const query = new URL(request.url).searchParams;
  const channel = query.get('channel');
  const seller = query.get('seller_account_id');
  const id = query.get('request_id');
  const preview = query.get('mode') === 'preview';
  const previewToken = query.get('preview_token');
  if ((channel !== 'smartstore' && channel !== 'coupang') || !seller || !/^\S{1,160}$/.test(seller) ||
      (!preview && (!id || !idPattern.test(id)))) {
    return reply({error:'invalid_input'},422);
  }
  if (!preview && (!previewToken || !previewTokenPattern.test(previewToken))) {
    return reply({error:'import_preview_changed'},409);
  }
  if (!request.body || request.headers.get('content-type') !== 'application/octet-stream') return reply({error:'invalid_xlsx'},422);
  if (Number(request.headers.get('content-length')) > XLSX_LIMIT) return reply({error:'xlsx_too_large'},413);

  try {
    const reader = request.body.getReader();
    const chunks:Uint8Array[] = [];
    let size = 0;
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > XLSX_LIMIT) {await reader.cancel();return reply({error:'xlsx_too_large'},413);}
      chunks.push(value);
    }
    const data = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {data.set(chunk,offset);offset += chunk.byteLength;}
    const params = new URLSearchParams({channel,seller_account_id:seller});
    if (!preview && id && previewToken) {params.set('request_id',id);params.set('preview_token',previewToken);}
    const response = await fetch(`${adminApiBase()}/api/v1/admin${IMPORTS_API}${preview ? '/preview' : ''}?${params}`,{
      method:'POST',cache:'no-store',signal:AbortSignal.timeout(30000),body:data,
      headers:{Authorization:`Bearer ${session.token}`,'Content-Type':'application/octet-stream'},
    });
    if (response.ok) {
      const payload:unknown = await response.json();
      return reply(preview ? parseImportPreview(payload) : parseImportDetails(payload),response.status);
    }
    if (response.status === 401 || response.status === 403) return reply({error:'denied'},response.status);
    if ([409,413,415,422].includes(response.status)) {
      const payload:unknown = await response.json().catch(()=>null);
      const detail = payload && typeof payload === 'object' && 'detail' in payload ? payload.detail : null;
      if (response.status === 422 && detail === 'invalid_headers' && payload && typeof payload === 'object' && 'header_issues' in payload) {
        const headerIssues = parseImportHeaderIssues(payload.header_issues);
        if (headerIssues) return reply({error:detail,header_issues:headerIssues},422);
      }
      const allowed = typeof detail === 'string' && (Object.hasOwn(importFileErrors,detail) ||
        detail === 'import_request_conflict' || detail === 'import_preview_changed');
      return reply({error:allowed ? detail : response.status === 409 ? 'import_conflict' : 'invalid_input'}, response.status);
    }
    return reply({error:'unconfirmed'},503);
  } catch {return reply({error:'unconfirmed'},503);}
}
