import Link from 'next/link';
import {requireAdminSession} from '@/lib/admin-session';
import {homeForAdmin, roleLabels} from '@/lib/admin-permissions';
import {AdminActionIcon} from '@/components/ui/admin-action-icon';

export default async function AccessDeniedPage() {
  const {identity} = await requireAdminSession();
  return <main id="main" className="admin-page">
    <h1>이 업무에 접근할 권한이 없어요</h1>
    <p>{identity.id ? `현재 계정의 역할은 ${roleLabels[identity.role]}입니다. 다른 업무가 필요하면 총괄 관리자에게 문의해 주세요.` : '이 화면을 이용하려면 개인 총괄 계정으로 로그인해 주세요.'}</p>
    <Link className="button admin-action" href={homeForAdmin(identity.role)}><AdminActionIcon action="back"/>내 업무로 돌아가기</Link>
  </main>;
}
