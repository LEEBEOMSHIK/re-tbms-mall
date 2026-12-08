import type {Catalog} from './catalog.ts';
export type ManagedCategory = {id:string; name:string; parent_id?:string|null; is_active?:boolean};
export function categoryMatches(categories:ManagedCategory[], category:string, productCategory:string) {
  return !category || productCategory===category || categories.some(c=>c.id===productCategory&&c.parent_id===category);
}
export function categoryOptions(categories:ManagedCategory[]) {
  return [{value:'',label:'전체 카테고리'},...categories.map(c=>({value:c.id,label:`${c.parent_id?`${categories.find(p=>p.id===c.parent_id)?.name??''} > `:''}${c.name}${c.is_active===false?' (사용 중지)':''}`}))];
}
export function scopeCatalogCategory(catalog:Catalog,category:string):Catalog {
  if(!category)return catalog;
  const products=catalog.products.filter(p=>categoryMatches(catalog.categories,category,p.category_id));
  const ids=new Set(products.map(p=>p.id));
  const skus=catalog.skus.filter(s=>ids.has(s.product_id));
  const skuIds=new Set(skus.map(s=>s.id));
  return {...catalog,products,skus,movements:catalog.movements.filter(m=>skuIds.has(m.sku_id)),product_readiness:catalog.product_readiness?.filter(p=>ids.has(p.product_id))};
}
