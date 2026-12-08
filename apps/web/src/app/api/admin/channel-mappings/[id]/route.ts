import {catalogProxy} from '@/lib/catalog-proxy';
import {parseChannelMapping} from '@/lib/sales-operations';

type Context = {params: Promise<{id: string}>};
export async function GET(request: Request, {params}: Context) {
  return catalogProxy(request, 'channel-mappings/' + encodeURIComponent((await params).id), 'GET', parseChannelMapping);
}
export async function PUT(request: Request, {params}: Context) {
  return catalogProxy(request, 'channel-mappings/' + encodeURIComponent((await params).id), 'PUT', parseChannelMapping);
}
