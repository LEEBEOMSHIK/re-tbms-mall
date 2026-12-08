import Link from 'next/link';
import {AdminActionIcon} from '@/components/ui/admin-action-icon';
import {INFORMATION_ADMIN,informationDate,informationLabels,parseInformationList} from '@/lib/shop-information';
import {InformationHeader,InformationLoadFailure,readAdminInformation} from './shared';

export default async function Page() {
  const list=await readAdminInformation('',parseInformationList);
  return <main id="main" className="admin-page shop-information">
    <InformationHeader title="고객 안내 관리" description="사업자·고객센터 정보와 구매 안내를 작성하고, 고객에게 표시할 내용만 게시합니다." index/>
    {!list?<InformationLoadFailure href={INFORMATION_ADMIN}/>:<ul className="information-list">{list.map(row=>{
      const changed=row.published_revision!==null&&row.published_revision!==row.revision;
      const state=changed?'게시되지 않은 변경 있음':row.published?'게시 중':row.revision?'저장된 초안':'작성 전';
      return <li key={row.key} className="information-row"><div><div className="information-row-title">
        <h2>{informationLabels[row.key]}</h2><span className="information-badge" data-live={Boolean(row.published)}>{state}</span></div>
        {row.published_at&&<p className="information-note">최근 게시일 {informationDate(row.published_at)}</p>}</div>
        <div className="information-actions"><Link className="information-action" href={`${INFORMATION_ADMIN}/${row.key}/edit`} aria-label={`${informationLabels[row.key]} 편집`}><AdminActionIcon action="edit"/>편집</Link>
          {row.revision>0&&<Link className="information-action" href={`${INFORMATION_ADMIN}/${row.key}/preview`} aria-label={`${informationLabels[row.key]} 게시 검토`}><AdminActionIcon action="search"/>게시 검토</Link>}
        </div></li>;
    })}</ul>}
  </main>;
}
