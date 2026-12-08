import {getAdminSession, requestAdminAccount} from '@/lib/admin-session';
import {sameOrigin} from '@/lib/admin-session-core';

type Context = {params:Promise<{path?:string[]}>};
const reply = (data:unknown,status:number) => Response.json(data,{status,headers:{'Cache-Control':'no-store'}});

async function proxy(request: Request, {params}:Context) {
  const method = request.method;
  if (method !== 'GET' && !sameOrigin(request)) return reply({detail:'허용하지 않는 요청입니다.'},403);
  const session = await getAdminSession();
  if (!session) return reply({detail:'다시 로그인해 주세요.'},401);
  const {path=[]} = await params;
  if (path.length > 1 || (path.length && !/^[0-9a-f-]{36}$/.test(path[0]))) return reply({detail:'계정을 찾을 수 없습니다.'},404);
  const body = method === 'GET' ? undefined : await request.text();
  if (body && body.length > 4096) return reply({detail:'입력이 너무 깁니다.'},422);
  const upstream = await requestAdminAccount('/accounts' + (path.length ? `/${path[0]}` : ''), {token:session.token,method,body});
  if (!upstream) return reply({detail:'계정 관리 서버에 연결하지 못했습니다.'},503);
  return reply(await upstream.json().catch(()=>({detail:'요청을 처리하지 못했습니다.'})),upstream.status);
}

export {proxy as GET, proxy as POST, proxy as PUT};
