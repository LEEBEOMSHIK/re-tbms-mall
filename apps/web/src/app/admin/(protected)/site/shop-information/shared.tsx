import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requestAdminAccount,requireAdminSession} from '@/lib/admin-session';
import {INFORMATION_ADMIN} from '@/lib/shop-information';
import {AdminActionIcon} from '@/components/ui/admin-action-icon';
import './shop-information.css';

export async function readAdminInformation<T>(suffix:string,parse:(value:unknown)=>T) {
  const session=await requireAdminSession();
  if (!session.identity.id||session.identity.role!=='owner')redirect('/admin/access-denied');
  const result=await requestAdminAccount('/shop-information'+suffix,{token:session.token});
  if (result?.status===403)redirect('/admin/access-denied');
  try {return result?.ok?parse(await result.json()):null;} catch {return null;}
}

export function InformationHeader({title,description,index=false}:{title:string;description:string;index?:boolean}) {
  return <header className="information-heading"><div><h1>{title}</h1><p>{description}</p></div>
    <Link className="information-action" href={index?'/admin/site':INFORMATION_ADMIN}><AdminActionIcon action="back"/>{index?'사이트 관리':'고객 안내 목록'}</Link></header>;
}

export function InformationLoadFailure({href}:{href:string}) {
  return <section className="information-panel" role="alert"><h2>고객 안내를 불러오지 못했어요.</h2><p>잠시 후 다시 확인해 주세요.</p><a className="information-action" href={href}><AdminActionIcon action="refresh"/>다시 불러오기</a></section>;
}
