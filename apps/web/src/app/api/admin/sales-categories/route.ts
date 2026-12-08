import {catalogProxy} from '@/lib/catalog-proxy';
import {parseSalesCategories,parseSalesCategory} from '@/lib/sales-categories';
export const dynamic='force-dynamic';
export async function GET(r:Request){return catalogProxy(r,'sales-categories','GET',parseSalesCategories)}
export async function POST(r:Request){return catalogProxy(r,'sales-categories','POST',parseSalesCategory)}
