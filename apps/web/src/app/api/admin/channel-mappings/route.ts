import {catalogProxy} from '@/lib/catalog-proxy';
import {parseChannelMapping, parseChannelMappings} from '@/lib/sales-operations';

export function GET(request: Request) {
  return catalogProxy(request, 'channel-mappings', 'GET', parseChannelMappings);
}
export function POST(request: Request) {
  return catalogProxy(request, 'channel-mappings', 'POST', parseChannelMapping);
}
