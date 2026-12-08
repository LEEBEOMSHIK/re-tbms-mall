import {redirect} from 'next/navigation';
import {requireAdminSession} from '@/lib/admin-session';
import {AccountEdit} from '../../account-manager';

export default async function AccountEditPage({params}:{params:Promise<{id:string}>}) {
  const {identity} = await requireAdminSession();
  if (!identity.id) redirect('/admin/access-denied');
  return <AccountEdit id={(await params).id} currentAccountId={identity.id}/>;
}
