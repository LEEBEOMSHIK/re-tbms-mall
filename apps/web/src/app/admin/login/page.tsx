import {BrandLogo} from '@/components/brand-logo';
import { redirect } from 'next/navigation';
import { adminAccountMode, getAdminIdentity } from '@/lib/admin-session';
import { LoginForm } from './login-form';
import { SiteSettingsButton } from '@/components/site-settings';
import { SiteSettingsContent } from '@/components/site-settings-content';
export const dynamic='force-dynamic';
export default async function LoginPage({searchParams}:{searchParams:Promise<{reason?:string}>}){
  const reason=(await searchParams).reason;
  if(reason!=='expired'&&await getAdminIdentity().catch(() => null))redirect('/admin');
  const namedAccounts = await adminAccountMode();
  return <main id="main" className="admin-login ds-login-page"><BrandLogo/><p className="eyebrow">RE:TAG / ADMIN</p><div className="admin-login-heading ds-login-heading"><h1>관리자 로그인</h1><SiteSettingsButton><SiteSettingsContent /></SiteSettingsButton></div><p className="admin-home-intro ds-login-intro">로그인하면 담당 업무를 확인할 수 있습니다.</p>{reason==='expired'&&<p role="status">로그인이 만료되었습니다. 다시 로그인해 주세요.</p>}{reason==='account-changed'&&<p role="status">계정 설정이 변경되면 다시 로그인해야 합니다.</p>}{namedAccounts === null && <p role="status">관리 서버에 연결하지 못했습니다.</p>}<LoginForm namedAccounts={namedAccounts !== false} allowTestLogin={process.env.NODE_ENV==='development'}/></main>;
}
