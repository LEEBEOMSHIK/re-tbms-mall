import {catalogProxy} from '@/lib/catalog-proxy';
import {parseSalesAnalysis} from '@/lib/sales-operations';

export async function GET(request: Request) {
  const posted = new URL(request.url).searchParams;
  const query = new URLSearchParams();
  for (const key of ['date_from', 'date_to', 'channel', 'scope', 'dimension', 'category_id']) {
    const value = posted.get(key);
    if (value) query.set(key, value);
  }
  return catalogProxy(request, 'sales-analysis?' + query, 'GET', parseSalesAnalysis);
}
