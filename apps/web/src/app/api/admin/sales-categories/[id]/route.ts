import {catalogProxy} from '@/lib/catalog-proxy';
import {parseSalesCategory} from '@/lib/sales-categories';
export async function PUT(r:Request,{params}:{params:Promise<{id:string}>}){const {id}=await params;return catalogProxy(r,`sales-categories/${encodeURIComponent(id)}`,'PUT',parseSalesCategory)}
