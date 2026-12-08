import {productTypes, type ProductType, type Catalog} from './catalog.ts';

export type TypeSelection = ProductType | '';
export function typeSelection(value: unknown): TypeSelection {
  return productTypes.includes(value as ProductType) ? value as ProductType : '';
}
export function scopeType<T extends {product_type?: ProductType}>(rows: T[], type: TypeSelection): T[] {
  return type ? rows.filter(row => (row.product_type ?? 'apparel') === type) : rows;
}
export function scopeCatalogType(catalog: Catalog, type: TypeSelection): Catalog {
  if (!type) return catalog;
  const products = scopeType(catalog.products, type);
  const ids = new Set(products.map(product => product.id));
  const skus = catalog.skus.filter(sku => ids.has(sku.product_id));
  const skuIds = new Set(skus.map(sku => sku.id));
  return {...catalog, products, skus, categories: scopeType(catalog.categories, type),
    option_values: catalog.option_values && scopeType(catalog.option_values, type),
    movements: catalog.movements.filter(movement => skuIds.has(movement.sku_id)),
    product_readiness: catalog.product_readiness?.filter(item => ids.has(item.product_id))};
}
export function typeNavigationUrl(path: string, query: string, type: TypeSelection): string {
  const params = new URLSearchParams(query);
  for (const key of ['category','color','size','page','product_id','sku_id','saved']) params.delete(key);
  if (type) params.set('product_type', type); else params.delete('product_type');
  return `${path}${params.size ? `?${params}` : ''}`;
}
