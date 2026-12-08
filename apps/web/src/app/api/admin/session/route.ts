import {FACTORY_SESSION_COOKIE,revokeFactorySession,factoryCookieOptions} from '@/lib/factory-session-core';
import { cookies } from 'next/headers';
import { adminApiBase, getAdminIdentity, getAdminSession, localTestToken, requestAdminAccount } from '@/lib/admin-session';
import { createSession, revokeSession, sameOrigin, SESSION_COOKIE, sessionCookieOptions, testLoginAllowed, validateAdminToken } from '@/lib/admin-session-core';
import { homeForAdmin, PASSWORD_PATH, type AdminIdentity } from '@/lib/admin-permissions';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const reply = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET() {
  try {
    const session = await getAdminIdentity();
    return reply({authenticated:Boolean(session), expiresAt:session?.expiresAt ?? null});
  } catch { return reply({error:'관리 서버에 연결하지 못했습니다.'},503); }
}
export async function POST(request: Request) {
  if (!sameOrigin(request)) return reply({ error: '허용하지 않는 요청입니다.' }, 403);
  let body: unknown;
  try { const text = await request.text(); if (text.length > 4096) return reply({ error: '입력이 너무 깁니다.' }, 422); body = JSON.parse(text); }
  catch { return reply({ error: '로그인 입력을 확인해 주세요.' }, 422); }
  if (!body || typeof body !== 'object') return reply({ error: '로그인 입력을 확인해 주세요.' }, 422);
  const input = body as {mode?:unknown; key?:unknown; username?:unknown; password?:unknown};
  let token = '';
  let next = '/admin';
  if (input.mode === 'account') {
    if (typeof input.username !== 'string' || typeof input.password !== 'string') return reply({error:'아이디와 비밀번호를 입력해 주세요.'},422);
    const response = await requestAdminAccount('/session/login', {method:'POST', body:JSON.stringify({username:input.username,password:input.password})});
    if (!response?.ok) {
      const status = response?.status;
      if (status === 429) return reply({error:'로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.'},429);
      if (status === 401 || status === 422) return reply({error:'아이디와 비밀번호를 확인해 주세요.'},401);
      return reply({error:'관리 서버에 연결하지 못했습니다.'},503);
    }
    const result = await response.json() as {token:string; account:AdminIdentity};
    token = result.token;
    next = result.account.must_change_password ? PASSWORD_PATH : homeForAdmin(result.account.role);
  } else if (input.mode === 'test') {
    if (!testLoginAllowed(request)) return reply({ error: '테스트 로그인은 로컬 개발에서만 사용할 수 있습니다.' }, 403);
    token = await localTestToken();
    if (!token) return reply({ error: '로컬 관리자 키 설정을 확인해 주세요.' }, 503);
  } else if (input.mode === 'key' && typeof input.key === 'string' && input.key.trim() && input.key.length <= 1024) token = input.key.trim();
  else return reply({ error: '관리자 접근 키를 입력해 주세요.' }, 422);
  if (input.mode !== 'account') {
    const status = await validateAdminToken(token, adminApiBase());
    if (status !== 200) return reply({ error: status === 401 ? '관리자 접근 키를 확인해 주세요.' : '관리 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.' }, status);
  }
  const jar = await cookies();
  try {
    const id = createSession(token);
    revokeSession(jar.get(SESSION_COOKIE)?.value);
    jar.set(SESSION_COOKIE, id, sessionCookieOptions());
    revokeFactorySession(jar.get(FACTORY_SESSION_COOKIE)?.value);
    jar.set(FACTORY_SESSION_COOKIE, '', {...factoryCookieOptions(), maxAge:0});
  } catch { return reply({ error: '로그인을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.' }, 503); }
  return reply({ authenticated: true, next });
}
export async function DELETE(request: Request) {
  if (!sameOrigin(request)) return reply({ error: '허용하지 않는 요청입니다.' }, 403);
  const jar = await cookies();
  const session = await getAdminSession();
  if (session?.token.startsWith('adm_')) await requestAdminAccount('/session', {token:session.token,method:'DELETE'});
  revokeSession(jar.get(SESSION_COOKIE)?.value);
  jar.set(SESSION_COOKIE, '', { ...sessionCookieOptions(), maxAge: 0 });
  return reply({ authenticated: false });
}

export async function PATCH(request: Request) {
  if (!sameOrigin(request)) return reply({error:'허용하지 않는 요청입니다.'},403);
  const session = await getAdminSession();
  if (!session) return reply({error:'다시 로그인해 주세요.'},401);
  const body = await request.text();
  if (body.length > 4096) return reply({error:'입력이 너무 깁니다.'},422);
  const response = await requestAdminAccount('/session/password', {token:session.token,method:'POST',body});
  if (!response) return reply({error:'관리 서버에 연결하지 못했습니다.'},503);
  if (!response.ok) {
    const result = await response.json().catch(()=>null);
    return reply({error:result?.detail ?? '비밀번호를 변경하지 못했습니다.'},response.status);
  }
  const result = await response.json() as {token:string; account:AdminIdentity};
  const jar = await cookies();
  revokeSession(jar.get(SESSION_COOKIE)?.value);
  jar.set(SESSION_COOKIE, createSession(result.token), sessionCookieOptions());
  return reply({next:homeForAdmin(result.account.role)});
}
