import Link from 'next/link';
import {notFound} from 'next/navigation';
import {AdminActionIcon} from '@/components/ui/admin-action-icon';
import {SaveResult} from '@/components/ui/save-result';
import {idPattern,importInputHref,IMPORTS_API,IMPORTS_PATH,parseImportDetails,type ImportRunDetails} from '@/lib/demo-order-imports';
import {reviewHref} from '@/lib/external-sku-review';
import {channelLabels,demoAnalysisHref} from '@/lib/sales-operations';
import {formatImportTime,ImportHeading,loadImports,requireImportAdmin} from '../import-server';
import {ImportRows,RetryImportRead} from '../import-client';

function ImportSummary({run}:{run:ImportRunDetails}) {
  const {summary} = run;
  return <>
    <p className="demo-import-context"><strong>{channelLabels[run.channel]} · {run.seller_account_id}</strong>
      <time dateTime={run.created_at}>{formatImportTime(run.created_at)}</time></p>
    <dl className="demo-import-metrics">
      <div><dt>신규 반영</dt><dd>{summary.inserted}개</dd></div>
      <div><dt>중복</dt><dd>{summary.duplicate}개</dd></div>
      <div><dt>오류 제외</dt><dd>{summary.invalid}개</dd></div>
    </dl>
    {(summary.updated>0 || summary.stale>0 || summary.conflict>0) && <p className="catalog-note">
      갱신 {summary.updated}개 · 이전 자료 {summary.stale}개 · 충돌 보류 {summary.conflict}개</p>}
    {run.order_period && <p className="catalog-note">
      주문일 {run.order_period.date_from === run.order_period.date_to ?
        run.order_period.date_from : `${run.order_period.date_from} ~ ${run.order_period.date_to}`}</p>}
  </>;
}

function ImportActions({run}:{run:ImportRunDetails}) {
  const hasOrders = run.summary.inserted + run.summary.updated + run.summary.duplicate > 0;
  return <div className="demo-import-result-actions">
    {hasOrders && <>
      <Link href={reviewHref(run)} className="catalog-link-button catalog-primary sales-action">
        <AdminActionIcon action="search"/>판매 계정 SKU 검토</Link>
      <Link href={demoAnalysisHref(run.channel,run.order_period)} className="catalog-link-button sales-action">
        <AdminActionIcon action="next"/>채널 판매 분석</Link>
    </>}
    <Link href={importInputHref(run)} className={`catalog-link-button sales-action${hasOrders ? '' : ' catalog-primary'}`}>
      <AdminActionIcon action="refresh"/>수정한 엑셀 다시 가져오기</Link>
  </div>;
}

export default async function Page({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{saved?:string}>}) {
  const {token} = await requireImportAdmin();
  const {id} = await params;
  if (!idPattern.test(id)) notFound();
  const result = await loadImports(`${IMPORTS_API}/${id}`,token,parseImportDetails);
  if (result.state === 'missing') notFound();
  const saved = (await searchParams).saved === '1';
  const run = result.state === 'ready' ? result.data : null;
  return <main id="main" className="catalog-manager sales-operations demo-import">
    <ImportHeading title="합성 주문 가져오기 상세" description="엑셀 행별 처리 결과를 확인합니다."
      back={IMPORTS_PATH} backLabel="가져오기 내역"/>
    {!run ? <div className="catalog-panel"><RetryImportRead message="결과를 불러오지 못했습니다. 저장 내역은 다시 조회할 수 있습니다."/></div> : <>
      {saved ? <SaveResult className="demo-import-result" status="결과 저장 완료" title="가져오기 결과를 저장했어요." actions={<ImportActions run={run}/>}>
        <ImportSummary run={run}/>
      </SaveResult> : <section className="catalog-panel demo-import-summary" aria-labelledby="import-summary-heading">
        <div className="demo-import-section-heading"><h2 id="import-summary-heading">처리 요약</h2></div>
        <ImportSummary run={run}/>
        <ImportActions run={run}/>
      </section>}
      <ImportRows rows={run.rows}/>
    </>}
  </main>;
}
