import { NextResponse, type NextRequest } from 'next/server';
import { ADMIN_PATH_HEADER, canOpenAdminPath, type AdminIdentity } from '@/lib/admin-permissions';
import { lookupSession, SESSION_COOKIE } from '@/lib/admin-session-core';
import { productionDeployment } from '@/lib/deployment';

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  if (productionDeployment()) {
    if (/^\/admin\/sales-channels\/(imports|review)(\/|$)/.test(pathname) ||
        /^\/api\/admin\/(demo-order-imports|external-sku-review|dashboard)(\/|$)/.test(pathname) ||
        pathname.startsWith('/images/products/')) {
      return new NextResponse(null, {status:404, headers:{'Cache-Control':'no-store'}});
    }
    if (pathname === '/garment-studio' || pathname === '/garment-studio/index.html') {
      const session = lookupSession(request.cookies.get(SESSION_COOKIE)?.value);
      if (!session) return new NextResponse(null, {status:404, headers:{'Cache-Control':'no-store'}});
      const base = (process.env.ADMIN_API_BASE_URL || 'http://127.0.0.1:8100').replace(/\/$/, '');
      const response = await fetch(`${base}/api/v1/admin/session`, {
        headers:{Authorization:`Bearer ${session.token}`},cache:'no-store',signal:AbortSignal.timeout(5000),
      }).catch(()=>null);
      const identity = response?.ok ? await response.json().catch(()=>null) as AdminIdentity | null : null;
      if (!identity || identity.must_change_password || !canOpenAdminPath(identity.role, '/admin/designs')) {
        return new NextResponse(null, {status:404, headers:{'Cache-Control':'no-store'}});
      }
      return NextResponse.next({headers:{'Cache-Control':'private, no-store'}});
    }
  }
  const headers = new Headers(request.headers);
  headers.set(ADMIN_PATH_HEADER, pathname);
  return NextResponse.next({request:{headers}});
}

export const config = {matcher: ['/admin/:path*', '/api/admin/demo-order-imports/:path*',
  '/api/admin/external-sku-review/:path*', '/api/admin/dashboard', '/garment-studio', '/garment-studio/index.html', '/images/products/:path*']};
