import {catalogProxy} from '@/lib/catalog-proxy';
import {parseInventoryOverview} from '@/lib/inventory-overview';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(request:Request){const params=new URL(request.url).searchParams;const category=params.get('category')||'';const sales=params.get('sales_category')||'';return catalogProxy(request,`inventory/overview?category=${encodeURIComponent(category)}&sales_category=${encodeURIComponent(sales)}`,'GET',parseInventoryOverview);}
