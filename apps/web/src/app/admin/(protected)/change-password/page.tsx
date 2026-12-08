import {redirect} from 'next/navigation';
import {requireAdminSession} from '@/lib/admin-session';
import {homeForAdmin} from '@/lib/admin-permissions';
import {ChangePasswordForm} from './password-form';
import '../accounts/accounts.css';

export default async function ChangePasswordPage() {
  const {identity} = await requireAdminSession();
  if (!identity.id) redirect('/admin/access-denied');
  return <ChangePasswordForm temporary={identity.must_change_password} home={homeForAdmin(identity.role)}/>;
}
