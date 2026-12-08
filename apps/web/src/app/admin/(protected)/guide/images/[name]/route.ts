import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { getAdminIdentity } from '@/lib/admin-session';
import { ADMIN_GUIDES } from '@/lib/admin-guide';
import { guideCapture } from '@/lib/admin-guide-captures';
import { productionDeployment } from '@/lib/deployment';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
export async function GET(_request: Request, { params }: { params: Promise<{ name: string }> }) {
  const session = await getAdminIdentity();
  if (!session) return new Response('Unauthorized', { status: 401, headers });
  if (session.identity.role !== 'owner' || session.identity.must_change_password) return new Response('Forbidden', { status: 403, headers });
  const { name } = await params;
  const production = productionDeployment();
  const permitted = /^[a-zA-Z0-9_-]+\.jpg$/.test(name) && ADMIN_GUIDES.some(guide =>
    !(production && guide.developmentOnly) && guide.steps.some((_, index) => guideCapture(`${guide.id}:${index}`, production)?.file === name));
  if (!permitted) return new Response('Not found', { status: 404, headers });
  const directories = [path.join(process.cwd(), 'guide-assets'), path.join(process.cwd(), 'apps', 'web', 'guide-assets')];
  for (const directory of directories) {
    try {
      const file = path.join(/*turbopackIgnore: true*/ directory, name);
      const data = await readFile(/*turbopackIgnore: true*/ file);
      return new Response(new Uint8Array(data), { headers: { ...headers, 'Content-Type': 'image/jpeg' } });
    } catch { /* Only try the known application asset directories. */ }
  }
  return new Response('Not found', { status: 404, headers });
}
