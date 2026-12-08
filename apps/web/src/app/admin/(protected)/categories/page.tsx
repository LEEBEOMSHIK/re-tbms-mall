import { requireAdminSession } from '@/lib/admin-session';
import { SalesCategoryManager } from '../catalog/sales-categories/manager';

export default async function CategoryManagementPage() {
  await requireAdminSession();
  return <SalesCategoryManager />;
}
