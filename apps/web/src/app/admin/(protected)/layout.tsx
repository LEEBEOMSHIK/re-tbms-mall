import {AdminSessionGuard} from '../admin-session-guard';
import { requireAdminSession } from '@/lib/admin-session';
import { AdminNavigation } from '../admin-navigation';
import { AdminRoleProvider } from '../admin-role-context';
export const dynamic = 'force-dynamic';
export default async function ProtectedAdminLayout({children}:{children:React.ReactNode}) {
  const session=await requireAdminSession();
  return <AdminSessionGuard expiresAt={session.expiresAt}><AdminRoleProvider role={session.identity.role}><a className="skip-link" href="#main">본문으로 건너뛰기</a><div className="admin-workspace"><AdminNavigation identity={session.identity}/><div className="admin-workspace-content">{children}</div></div></AdminRoleProvider></AdminSessionGuard>;
}
