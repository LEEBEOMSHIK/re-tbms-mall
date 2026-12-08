'use client';

import Link from 'next/link';
import { useSalesCategories } from './sales-category-nav';
import { SalesCategoryIcon } from './sales-category-icon';

export function CustomerCategoryLinks() {
  const { items } = useSalesCategories();
  return <>{items.map(item => (
    <Link key={item.id} href={`/products?sales_category=${encodeURIComponent(item.id)}`}>
      <span className="sales-category-icon-label"><SalesCategoryIcon icon={item.resolved_icon}/><span>{item.name}</span></span>
      <span aria-hidden="true">›</span>
    </Link>
  ))}</>;
}
