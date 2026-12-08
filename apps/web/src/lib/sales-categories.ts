import type {ManagedCategory} from './category-scope.ts';
export const salesIconLabels = {
  auto: '자동', grid: '기본 격자', apparel: '티셔츠', accessory: '키링', diy_kit: '키트 상자', gift: '선물 상자',
} as const;
export type SalesIconChoice = keyof typeof salesIconLabels;
export type SalesIcon = Exclude<SalesIconChoice, 'auto'>;

function isSalesIconChoice(value: unknown): value is SalesIconChoice {
  return typeof value === 'string' && Object.hasOwn(salesIconLabels, value);
}

export function automaticSalesIcon(types: Array<string | undefined>): SalesIcon {
  const unique = new Set(types.map(type => type ?? 'apparel'));
  const type = unique.size === 1 ? [...unique][0] : undefined;
  return type === 'apparel' || type === 'accessory' || type === 'diy_kit' ? type : 'grid';
}

export type SalesCategory={icon:SalesIconChoice;resolved_icon:SalesIcon;id:string;name:string;sort_order:number;is_active:boolean;version:number;root_category_ids:string[]};
export function parseSalesCategory(value:unknown):SalesCategory {
 if(!value||typeof value!=='object')throw Error('Invalid category');const v=value as Record<string,unknown>;
 if(typeof v.id!=='string'||!v.id||typeof v.name!=='string'||!v.name.trim()||!Number.isSafeInteger(v.sort_order)||Number(v.sort_order)<0||!Number.isSafeInteger(v.version)||Number(v.version)<0||typeof v.is_active!=='boolean'||!Array.isArray(v.root_category_ids)||v.root_category_ids.some(x=>typeof x!=='string'||!x)||new Set(v.root_category_ids).size!==v.root_category_ids.length)throw Error('Invalid category');
 const icon = v.icon === undefined ? 'auto' : v.icon;
 const resolved = v.resolved_icon === undefined ? (icon === 'auto' ? 'grid' : icon) : v.resolved_icon;
 if (!isSalesIconChoice(icon) || !isSalesIconChoice(resolved) || resolved === 'auto' || (icon !== 'auto' && resolved !== icon)) {
   throw Error('Invalid category icon');
 }
 return {icon,resolved_icon:resolved,id:v.id,name:v.name,sort_order:Number(v.sort_order),version:Number(v.version),is_active:v.is_active,root_category_ids:v.root_category_ids as string[]};
}
export function parseSalesCategories(value:unknown){const v=value as {items?:unknown[]};if(!v||!Array.isArray(v.items))throw Error('Invalid categories');const items=v.items.map(parseSalesCategory);if(new Set(items.map(i=>i.id)).size!==items.length)throw Error('Duplicate category');return {items};}
export function inSalesCategory(categories:ManagedCategory[],group:SalesCategory|undefined,categoryId:string){return !!group&&(group.root_category_ids.includes(categoryId)||categories.some(c=>c.id===categoryId&&!!c.parent_id&&group.root_category_ids.includes(c.parent_id)));}


export function scopeSalesCatalog<T extends import('./catalog.ts').Catalog>(catalog:T,group:SalesCategory|undefined):T {const products=catalog.products.filter(p=>inSalesCategory(catalog.categories,group,p.category_id));const ids=new Set(products.map(p=>p.id));const skus=catalog.skus.filter(s=>ids.has(s.product_id));const skuIds=new Set(skus.map(s=>s.id));return {...catalog,categories:catalog.categories.filter(c=>inSalesCategory(catalog.categories,group,c.id)),products,skus,movements:catalog.movements.filter(m=>skuIds.has(m.sku_id)),product_readiness:catalog.product_readiness?.filter(p=>ids.has(p.product_id))};}
