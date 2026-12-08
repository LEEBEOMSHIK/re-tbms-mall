import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireAdminSession,requestAdminAccount} from '@/lib/admin-session';
import {DENIED_PATH} from '@/lib/admin-permissions';
import {AdminActionIcon} from '@/components/ui/admin-action-icon';

export async function requireImportAdmin() {
  const session = await requireAdminSession();
  if (session.identity.role !== 'owner' || !session.identity.id) redirect(DENIED_PATH);
  return session;
}

export async function loadImports<T>(path:string,token:string,parse:(value:unknown)=>T) {
  const response = await requestAdminAccount(path,{token});
  if (response?.status === 401) redirect('/admin/login');
  if (response?.status === 403) redirect(DENIED_PATH);
  if (response?.status === 404) return {state:'missing'} as const;
  if (!response?.ok) return {state:'unavailable'} as const;
  try {return {state:'ready',data:parse(await response.json())} as const;} catch {return {state:'unavailable'} as const;}
}

export function ImportHeading({title,description,back,backLabel}:{title:string;description:string;back:string;backLabel:string}) {
  return <header className="catalog-heading demo-import-heading">
    <div><Link href={back} className="demo-import-back"><AdminActionIcon action="back"/>{backLabel}</Link>
      <h1>{title}</h1><p>{description}</p></div>
    <span className="demo-import-scope">합성 주문</span>
  </header>;
}

const importTime = new Intl.DateTimeFormat('ko-KR',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Seoul'});
export const formatImportTime = (value:string) => importTime.format(new Date(value));
