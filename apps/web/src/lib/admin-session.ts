import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { lookupSession, SESSION_COOKIE } from './admin-session-core';
import { ADMIN_PATH_HEADER, DENIED_PATH, PASSWORD_PATH, canOpenAdminPath, homeForAdmin, type AdminIdentity } from './admin-permissions';

export async function getAdminSession() { return lookupSession((await cookies()).get(SESSION_COOKIE)?.value); }
export const getAdminIdentity = cache(async () => {
  const session = await getAdminSession();
  if (!session) return null;
  const response = await requestAdminAccount('/session', {token:session.token});
  if (response?.status === 401) return null;
  if (!response?.ok) throw new Error('관리자 계정 서버에 연결하지 못했습니다.');
  return {...session, identity:await response.json() as AdminIdentity};
});

export async function requireAdminSession() {
  const session = await getAdminIdentity();
  if (!session) redirect('/admin/login');
  const pathname = (await headers()).get(ADMIN_PATH_HEADER);
  const path = pathname?.replace(/\/$/, '');
  if (session.identity.must_change_password && path !== PASSWORD_PATH) redirect(PASSWORD_PATH);
  if (path === '/admin' && session.identity.role !== 'owner') redirect(homeForAdmin(session.identity.role));
  if (session.identity.role !== 'owner' && (!path || !canOpenAdminPath(session.identity.role, path))) redirect(DENIED_PATH);
  return session;
}

export function adminApiBase() { return (process.env.ADMIN_API_BASE_URL || 'http://127.0.0.1:8100').replace(/\/$/, ''); }

export async function requestAdminAccount(relativePath:string, options:{token?:string; method?:string; body?:string} = {}) {
  const {token, method, body} = options;
  try {
    return await fetch(`${adminApiBase()}/api/v1/admin${relativePath}`, {
      method, body, cache:'no-store', signal:AbortSignal.timeout(10000),
      headers:{...(token?{Authorization:`Bearer ${token}`} : {}), ...(body?{'Content-Type':'application/json'} : {})},
    });
  } catch { return null; }
}

export async function adminAccountMode() {
  const response = await requestAdminAccount('/session/mode');
  if (!response?.ok) return null;
  return (await response.json() as {named_accounts:boolean}).named_accounts;
}
export async function localTestToken(): Promise<string> {
  if (process.env.NODE_ENV !== 'development') return '';
  if (process.env.STORE_ADMIN_TOKEN !== undefined) return process.env.STORE_ADMIN_TOKEN.trim();
  const cwd = process.cwd();
  const root = path.basename(cwd) === 'web' && path.basename(path.dirname(cwd)) === 'apps' ? path.resolve(cwd, '../..') : cwd;
  try {
    const text = await readFile(path.join(root, 'services/api/.env'), 'utf8');
    const matches = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => /^STORE_ADMIN_TOKEN=/.test(line));
    if (matches.length !== 1) return '';
    const value = matches[0].slice('STORE_ADMIN_TOKEN='.length).trim();
    return /^(".*"|'.*')$/.test(value) ? value.slice(1, -1) : value;
  } catch { return ''; }
}
