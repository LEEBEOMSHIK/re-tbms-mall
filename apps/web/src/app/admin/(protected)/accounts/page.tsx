import {redirect} from 'next/navigation';
import {requireAdminSession} from '@/lib/admin-session';
import {AccountList} from './account-manager';

export default async function AccountsPage() {
  const {identity} = await requireAdminSession();
  if (!identity.id) redirect('/admin/access-denied');
  return <AccountList/>;
}
