import Link from 'next/link';
import { SalesCategoryIcon } from '@/components/sales-category-icon';
import { CatalogActionIcon } from '../catalog/catalog-action-icon';

export const topCategoryListPath = '/admin/categories';
const detailCategoryListPath = '/admin/catalog/categories';

export function CategoryManagementHeader({current}: {current: 'top' | 'detail'}) {
  return (
    <>
      <header className="catalog-heading category-management-heading">
        <div><h1>카테고리 관리</h1></div>
      </header>
      <nav className="category-management-nav" aria-label="카테고리 관리 화면">
        <Link href={topCategoryListPath} aria-current={current === 'top' ? 'page' : undefined}>
          <SalesCategoryIcon icon="grid"/><span>최상위 카테고리</span>
        </Link>
        <Link href={detailCategoryListPath} aria-current={current === 'detail' ? 'page' : undefined}>
          <CatalogActionIcon action="tag"/><span>세부 카테고리</span>
        </Link>
      </nav>
    </>
  );
}
