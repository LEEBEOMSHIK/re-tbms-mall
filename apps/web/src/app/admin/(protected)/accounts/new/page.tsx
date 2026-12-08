import {redirect} from 'next/navigation';
import {requireAdminSession} from '@/lib/admin-session';
import {AccountEditor} from '../account-manager';

export default async function AccountNewPage() {
  const {identity} = await requireAdminSession();
  if (!identity.id) redirect('/admin/access-denied');
  return <AccountEditor/>;
}
