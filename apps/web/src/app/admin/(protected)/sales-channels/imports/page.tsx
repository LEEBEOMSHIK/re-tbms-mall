import Link from 'next/link';
import {AdminActionIcon} from '@/components/ui/admin-action-icon';
import {IMPORTS_API,IMPORTS_PATH,parseImportList} from '@/lib/demo-order-imports';
import {channelLabels} from '@/lib/sales-operations';
import {formatImportTime,ImportHeading,loadImports,requireImportAdmin} from './import-server';
import {RetryImportRead} from './import-client';

const pageSize = 20;
export default async function Page({searchParams}:{searchParams:Promise<{page?:string|string[]}>}) {
  const {token} = await requireImportAdmin();
  const query = (await searchParams).page;
  const page = typeof query === 'string' && /^\d{1,7}$/.test(query) ? Math.max(1,Number(query)) : 1;
  const result = await loadImports(`${IMPORTS_API}?offset=${(page-1)*pageSize}&limit=${pageSize}`,token,parseImportList);
  return <main id="main" className="catalog-manager sales-operations demo-import">
    <ImportHeading title="합성 주문 가져오기 결과" description="엑셀에서 반영한 품목과 중복·오류 행을 확인합니다."
      back="/admin/sales-channels" backLabel="판매 채널 관리"/>
    <section className="catalog-panel" aria-labelledby="import-history-heading">
      <div className="demo-import-section-heading">
        <div><h2 id="import-history-heading">가져오기 내역</h2>
          {result.state === 'ready' && <p className="catalog-note">총 {result.data.total}건</p>}</div>
        <Link href={`${IMPORTS_PATH}/new`} className="catalog-link-button catalog-primary sales-action"><AdminActionIcon action="add"/>엑셀 가져오기</Link>
      </div>
      {result.state !== 'ready' ? <RetryImportRead message="가져오기 내역을 불러오지 못했습니다."/> :
        result.data.items.length ? <table className="sales-rows demo-import-table" role="table">
          <thead role="rowgroup"><tr role="row"><th scope="col">판매 계정</th><th scope="col">가져온 시각</th>
            <th scope="col">신규</th><th scope="col">중복</th><th scope="col">오류</th><th scope="col">결과</th></tr></thead>
          <tbody role="rowgroup">{result.data.items.map(run=><tr role="row" key={run.id}>
            <th scope="row" role="rowheader">{channelLabels[run.channel]}<small>{run.seller_account_id}</small></th>
            <td role="cell"><span className="demo-import-mobile-label">가져온 시각</span><time dateTime={run.created_at}>{formatImportTime(run.created_at)}</time></td>
            <td role="cell"><span className="demo-import-mobile-label">신규</span>{run.summary.inserted}</td>
            <td role="cell"><span className="demo-import-mobile-label">중복</span>{run.summary.duplicate}</td>
            <td role="cell"><span className="demo-import-mobile-label">오류</span>{run.summary.invalid}</td>
            <td role="cell"><Link href={`${IMPORTS_PATH}/${run.id}`} className="catalog-row-action sales-action"><AdminActionIcon action="search"/>결과 보기</Link></td>
          </tr>)}</tbody>
        </table> : <p>{page === 1 ? '가져온 합성 엑셀의 결과가 여기에 표시됩니다.' : '이 페이지에 결과가 없습니다.'}</p>}
      {result.state === 'ready' && (result.data.total > pageSize || page>1) && <nav aria-label="가져오기 결과 페이지" className="demo-import-navigation">
        {page > 1 && <Link className="catalog-link-button sales-action" href={`${IMPORTS_PATH}?page=${page-1}`}><AdminActionIcon action="back"/>이전</Link>}
        <span>{page} / {Math.max(1,Math.ceil(result.data.total/pageSize))}</span>
        {page*pageSize < result.data.total && <Link className="catalog-link-button sales-action" href={`${IMPORTS_PATH}?page=${page+1}`}>다음<AdminActionIcon action="next"/></Link>}
      </nav>}
    </section>
  </main>;
}
