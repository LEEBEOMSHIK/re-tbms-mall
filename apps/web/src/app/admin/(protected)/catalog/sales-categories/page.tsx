import { redirect } from 'next/navigation';
import { requireAdminSession } from '@/lib/admin-session';
import { topCategoryListPath } from '../../categories/category-management-header';

export default async function Page() {
  await requireAdminSession();
  redirect(topCategoryListPath);
}
