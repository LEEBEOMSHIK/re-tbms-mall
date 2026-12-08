'use client';

import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {AdminActionIcon} from '@/components/ui/admin-action-icon';
import {FormLabel,FormSelect} from '@/components/ui/form-controls';
import {useListPagination} from '@/components/ui/list-pagination';
import {adminAuthFetch} from '@/lib/admin-auth-fetch';
import {downloadImportBlob,formatImportErrorsCsv,importFileErrors,importReason,importStatuses,IMPORTS_PATH,parseImportDetails,
  parseImportHeaderIssues,parseImportPreview,previewStatuses,XLSX_LIMIT,type DemoImportFormats,type ImportHeaderIssues,
  type ImportPreview,type ImportRow} from '@/lib/demo-order-imports';
import {channelLabels,type ExternalChannel} from '@/lib/sales-operations';
import {ImportFormatHelp} from './import-format-help';

const fields = {channel:'demo-import-channel',seller:'demo-import-seller',file:'demo-import-file'};
const failures = {
  ...importFileErrors,
  invalid_input:'판매 계정과 파일을 확인해 주세요.',
  denied:'개인 총괄 계정으로 다시 로그인해 주세요.',
  import_request_conflict:'같은 요청으로 다른 파일을 처리할 수 없습니다. 파일을 다시 선택해 주세요.',
  import_conflict:'이미 가져온 품목의 코드와 다릅니다. 원본을 확인한 뒤 다시 가져와 주세요.',
  import_preview_changed:'예상 결과가 달라졌습니다. 다시 미리보기로 확인해 주세요.',
  preview_unavailable:'미리보기를 불러오지 못했습니다. 같은 파일로 다시 시도해 주세요.',
  unconfirmed:'가져오기 결과를 확인하지 못했습니다. 같은 파일로 다시 확인할 수 있습니다.',
} as const;
type Failure = keyof typeof failures;
type ImportIssue = {code:Failure;headerIssues?:ImportHeaderIssues|null};
type Action = 'preview'|'save';

export function ImportUpload({initialChannel,initialSeller,formats}:{
  initialChannel:ExternalChannel;initialSeller:string;formats:DemoImportFormats|null;
}) {
  const [channel,setChannel] = useState(initialChannel);
  const [seller,setSeller] = useState(initialSeller);
  const [file,setFile] = useState<File|null>(null);
  const [issue,setIssue] = useState<ImportIssue|null>(null);
  const [busy,setBusy] = useState<Action|null>(null);
  const [preview,setPreview] = useState<ImportPreview|null>(null);
  const lock = useRef(false);
  const requestId = useRef<string|null>(null);
  const alert = useRef<HTMLDivElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const router = useRouter();
  useEffect(()=>{if(issue) alert.current?.focus();},[issue]);
  useEffect(()=>{if(preview) previewHeading.current?.focus();},[preview]);

  function resetRequest() {requestId.current=null;setIssue(null);setPreview(null);}
  async function processFile(action:Action) {
    if (lock.current || (action === 'save' && !preview)) return;
    if (!file || !/^\S{1,160}$/.test(seller.trim())) {setIssue({code:'invalid_input'});return;}
    if (!file.name.toLowerCase().endsWith('.xlsx')) {setIssue({code:'invalid_xlsx'});return;}
    if (file.size>XLSX_LIMIT) {setIssue({code:'xlsx_too_large'});return;}
    lock.current = true;
    setBusy(action);
    setIssue(null);
    if (action === 'preview') setPreview(null);
    const fallback = action === 'preview' ? 'preview_unavailable' : 'unconfirmed';
    try {
      const query = new URLSearchParams({channel,seller_account_id:seller.trim()});
      if (action === 'save' && preview) {
        requestId.current ??= crypto.randomUUID();
        query.set('request_id',requestId.current);
        query.set('preview_token',preview.preview_token);
      } else {
        query.set('mode','preview');
      }
      const response = await adminAuthFetch(`/api/admin/demo-order-imports?${query}`,{
        method:'POST',credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(40000),
        headers:{'Content-Type':'application/octet-stream'},body:file,
      });
      const payload = await response.json();
      if (!response.ok) {
        const error = typeof payload?.error === 'string' && payload.error !== 'unconfirmed' &&
          Object.hasOwn(failures,payload.error) ? payload.error as Failure : fallback;
        if (error === 'import_preview_changed' || error === 'import_conflict') resetRequest();
        const headerIssues = error === 'invalid_headers' ? parseImportHeaderIssues(payload.header_issues) : null;
        const columns = formats?.[channel].columns;
        const matchesFormat = !headerIssues || !columns ||
          [...headerIssues.missing,...headerIssues.duplicate].every(name=>columns.includes(name));
        setIssue({code:error,headerIssues:matchesFormat ? headerIssues : null});
        return;
      }
      const result = action === 'preview' ? parseImportPreview(payload) : parseImportDetails(payload);
      if (result.channel !== channel || result.seller_account_id !== seller.trim()) throw Error('Unexpected import target');
      if ('preview_token' in result) {
        setPreview(result);
        return;
      }
      if (result.id !== requestId.current) throw Error('Unexpected import confirmation');
      router.replace(`${IMPORTS_PATH}/${result.id}?saved=1`);
    } catch {setIssue({code:fallback});}
    finally {lock.current=false;setBusy(null);}
  }

  function submitPreview(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (issue?.code !== 'unconfirmed') void processFile('preview');
  }

  return <><section className="catalog-panel demo-import-form" aria-labelledby="import-upload-heading">
    <h2 id="import-upload-heading">가져올 파일</h2>
    {issue && <div className="demo-import-alert" role="alert" ref={alert} tabIndex={-1}>
      {issue.headerIssues ? <>
        <p>{issue.headerIssues.row ? `엑셀 ${issue.headerIssues.row}행의 열 제목을 확인해 주세요.` :
          '선택한 판매 채널의 필수 열을 찾지 못했습니다.'}</p>
        <dl className="demo-import-header-issues">
          {issue.headerIssues.missing.length>0 && <div><dt>누락된 필수 열</dt><dd>{issue.headerIssues.missing.join(' · ')}</dd></div>}
          {issue.headerIssues.duplicate.length>0 && <div><dt>중복된 필수 열</dt><dd>{issue.headerIssues.duplicate.join(' · ')}</dd></div>}
        </dl>
        <p>합성 엑셀 양식과 열 이름을 비교한 뒤 수정한 파일로 다시 미리보세요.</p>
      </> : <p>{failures[issue.code]}</p>}
    </div>}
    <form className="ds-form" onSubmit={submitPreview}>
      <fieldset disabled={busy!==null}>
        <div className="demo-import-fields">
          <div className="catalog-field"><FormLabel htmlFor={fields.channel}>판매 채널</FormLabel>
            <FormSelect id={fields.channel} value={channel} disabled={busy!==null}
              options={(['smartstore','coupang'] as const).map(value=>({value,label:channelLabels[value]}))}
              onChange={value=>{if (value === 'smartstore' || value === 'coupang') {setChannel(value);resetRequest();}}}/></div>
          <div className="catalog-field"><FormLabel htmlFor={fields.seller} required>판매 계정 ID</FormLabel>
            <input id={fields.seller} value={seller} onChange={event=>{setSeller(event.target.value);resetRequest();}}
              maxLength={160} required autoComplete="off" placeholder="예: qa-smartstore"/></div>
        </div>
        <ImportFormatHelp channel={channel} format={formats?.[channel]??null}/>
        <div className="catalog-field"><FormLabel htmlFor={fields.file} required>엑셀 파일</FormLabel>
          <input className="demo-import-file" id={fields.file} type="file" accept=".xlsx" aria-labelledby={`${fields.file}-label`}
            aria-describedby="demo-import-file-help"
            onChange={event=>{setFile(event.target.files?.[0]??null);resetRequest();}} required/>
          <p className="catalog-note" id="demo-import-file-help">합성 XLSX · 8MB, 5,000행 이하<br/>
            주문번호와 품목번호는 문자 셀로 입력하세요.</p>
        </div>
        <div className="catalog-actions">
          <Link className="catalog-link-button sales-action" href={IMPORTS_PATH}><AdminActionIcon action="back"/>내역으로</Link>
          <button type="submit" className={`catalog-link-button sales-action${preview ? '' : ' catalog-primary'}`}
            disabled={busy!==null || issue?.code==='unconfirmed'}>
            <AdminActionIcon action="search"/>{busy === 'preview' ? '미리보는 중' : '미리보기'}
          </button>
        </div>
      </fieldset>
    </form>
  </section>
    {preview && <>
      <section className="catalog-panel demo-import-preview" aria-labelledby="import-preview-heading">
        <div className="demo-import-section-heading">
          <div><h2 id="import-preview-heading" ref={previewHeading} tabIndex={-1}>저장 전 미리보기</h2>
            <p className="catalog-note">가져오기를 확정하면 주문에 반영됩니다.</p></div>
          <button type="button" className="catalog-link-button catalog-primary sales-action" disabled={busy!==null}
            onClick={()=>void processFile('save')}>
            <AdminActionIcon action="save"/>
            {busy === 'save' ? '가져오는 중' : issue?.code === 'unconfirmed' ? '같은 파일로 다시 확인' : '가져오기 확정'}
          </button>
        </div>
        <dl className="demo-import-metrics">
          <div><dt>예상 신규</dt><dd>{preview.summary.inserted}개</dd></div>
          <div><dt>예상 중복</dt><dd>{preview.summary.duplicate}개</dd></div>
          <div><dt>오류</dt><dd>{preview.summary.invalid}개</dd></div>
        </dl>
        {(preview.summary.updated>0 || preview.summary.stale>0 || preview.summary.conflict>0) && <p className="catalog-note">
          예상 갱신 {preview.summary.updated}개 · 이전 자료 {preview.summary.stale}개 · 충돌 보류 {preview.summary.conflict}개
        </p>}
      </section>
      <ImportRows rows={preview.rows} preview/>
    </>}
  </>;
}

export function RetryImportRead({message}:{message:string}) {
  const router = useRouter();
  return <div className="demo-import-retry" role="alert"><p>{message}</p>
    <button className="catalog-link-button sales-action" onClick={()=>router.refresh()}><AdminActionIcon action="refresh"/>다시 조회</button></div>;
}

export function ImportRows({rows,preview=false}:{rows:ImportRow[];preview?:boolean}) {
  const [status,setStatus] = useState('all');
  const visible = status === 'all' ? rows : rows.filter(row=>row.status === status);
  const pages = useListPagination(visible,status,'행');
  const statuses = preview ? previewStatuses : importStatuses;
  const canDownload = preview && rows.some(row=>row.status === 'invalid');

  function downloadErrors() {
    const csv = formatImportErrorsCsv(rows);
    if (csv === null) return;
    downloadImportBlob(new Blob([csv],{type:'text/csv;charset=utf-8'}),'주문-가져오기-오류.csv');
  }

  return <section className="catalog-panel demo-import-rows" aria-labelledby="import-rows-heading">
    <div className="demo-import-section-heading">
      <h2 id="import-rows-heading">{preview ? '행별 예상 결과' : '행별 처리 결과'}</h2>
      {rows.length>0 && <div className="demo-import-row-tools">
        <div className="ds-form demo-import-filter">
          <FormLabel htmlFor="import-row-status">처리 상태</FormLabel>
          <FormSelect id="import-row-status" value={status} onChange={setStatus}
            options={[{value:'all',label:'전체 상태'},...Object.entries(statuses).map(([value,label])=>({value,label}))]}/>
        </div>
        {canDownload && <button type="button" className="catalog-link-button sales-action" onClick={downloadErrors}>
          <AdminActionIcon action="download"/>오류 행 CSV 다운로드
        </button>}
      </div>}
    </div>
    {visible.length ? <>
      {visible.length>20 && pages.summary}
      <table className="sales-rows demo-import-table" role="table">
        <thead role="rowgroup"><tr role="row"><th scope="col">엑셀 행</th><th scope="col">처리 상태</th><th scope="col">사유</th></tr></thead>
        <tbody role="rowgroup">{pages.items.map(row=><tr role="row" key={row.row}>
          <th scope="row" role="rowheader">{row.row}행</th>
          <td role="cell"><span className="demo-import-badge" data-status={row.status}>{statuses[row.status]}</span></td>
          <td role="cell" className="demo-import-reason">{importReason(row,preview)}</td>
        </tr>)}</tbody>
      </table>
      {pages.range.pages>1 && pages.navigation}
    </> : <p>{rows.length ? '선택한 상태의 행이 없습니다.' : '이 파일에는 검사할 행이 없습니다.'}</p>}
  </section>;
}
