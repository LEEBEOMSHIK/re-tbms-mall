'use client';

import {useRef,useState,type FormEvent} from 'react';
import Link from 'next/link';
import {AdminActionIcon} from '@/components/ui/admin-action-icon';
import {FormLabel} from '@/components/ui/form-controls';
import {SaveResult} from '@/components/ui/save-result';
import {useFeedbackFocus} from '@/components/ui/use-feedback-focus';
import {adminAuthFetch} from '@/lib/admin-auth-fetch';
import {
  INFORMATION_ADMIN,POLICY_LIMIT,businessFields,companyFields,contactFields,informationDate,informationLabels,
  parseInformationState,type Company,type CompanyField,type Content,type InformationState,
} from '@/lib/shop-information';

function TextContent({content}:{content:Content|null}) {
  if (!content||!Object.values(content).some(value=>value.trim()))return <p className="information-note">표시할 내용이 없습니다.</p>;
  if ('body' in content)return <p className="information-body">{content.body}</p>;
  return <dl className="information-details">{[...businessFields,...contactFields].filter(key=>content[key]).map(key=>
    <div key={key}><dt>{companyFields[key].label}</dt><dd>{content[key]}</dd></div>)}</dl>;
}

function CompanyInputs({company,update}:{company:Company;update:(company:Company)=>void}) {
  const fields=(keys:CompanyField[])=>keys.map(key=>{
    const {label,max}=companyFields[key];
    const inputMode=key==='phone'?'tel':key==='email'?'email':undefined;
    return <div key={key} className={key==='address'?'information-wide':undefined}>
      <FormLabel htmlFor={key}>{label}</FormLabel><input id={key} inputMode={inputMode} value={company[key]} maxLength={max}
        onChange={event=>update({...company,[key]:event.target.value})}/></div>;
  });
  return <><h2>사업자 정보</h2><div className="information-inputs">{fields(businessFields)}</div>
    <h2>고객센터</h2><div className="information-inputs">{fields(contactFields)}</div></>;
}

function sameDraft(input:Content,saved:Content) {
  const current=saved as Record<string,string>;
  return Object.entries(input).every(([key,value])=>current[key]===value.trim());
}

export function InformationEditor({initial,mode}:{initial:InformationState;mode:'edit'|'preview'}) {
  const [state,setState]=useState(initial);
  const [input,setInput]=useState(initial.draft);
  const [busy,setBusy]=useState(false);
  const [acknowledged,setAcknowledged]=useState(false);
  const [result,setResult]=useState(false);
  const [blocked,setBlocked]=useState(false);
  const [latest,setLatest]=useState<InformationState|null>(null);
  const [error,setError]=useState('');
  const feedbackRef=useFeedbackFocus(error);
  const lock=useRef(false);
  const edit=mode==='edit';
  const base=`${INFORMATION_ADMIN}/${state.key}`;
  const endpoint=`/api/admin/shop-information/${state.key}`;
  const readyToPublish=state.revision!==state.published_revision&&Object.values(state.draft).some(text=>text.trim());
  const label=informationLabels[state.key];

  function completed(next:InformationState) {
    setState(next);setInput(next.draft);setBlocked(false);setLatest(null);setAcknowledged(false);setError('');setResult(true);
  }

  async function request(publish:boolean) {
    const response=await adminAuthFetch(endpoint+(publish?'/publish':''),{
      method:publish?'POST':'PUT',cache:'no-store',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({revision:state.revision,...publish?{}:{content:input}}),signal:AbortSignal.timeout(16000),
    });
    if (!response.ok)throw Error(String(response.status));
    return parseInformationState(state.key,await response.json());
  }

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current||blocked||(!edit&&(!acknowledged||!readyToPublish)))return;
    lock.current=true;setBusy(true);setError('');
    try {
      const next=await request(!edit);
      if (next.revision!==state.revision+1||!sameDraft(edit?input:state.draft,next.draft)||(!edit&&next.published_revision!==next.revision))throw Error('unexpected');
      completed(next);
    } catch (failure) {
      const code=(failure as Error).message;
      if (code==='422'||code==='413')setError('입력 내용과 길이를 확인해 주세요. 작성한 내용은 유지됩니다.');
      else if (code==='401'||code==='403')setError('관리자 로그인과 게시 권한을 확인해 주세요. 작성한 내용은 유지됩니다.');
      else {
        setBlocked(true);
        setError(code==='409'?'다른 곳에서 내용이 변경됐어요. 입력을 유지한 채 최신 상태를 확인해 주세요.':
          '저장 결과를 확인하지 못했어요. 입력은 유지됩니다. 다시 요청하기 전에 최신 상태를 확인해 주세요.');
      }
    } finally {lock.current=false;setBusy(false);}
  }

  async function recover() {
    if (lock.current)return;
    lock.current=true;setBusy(true);
    try {
      const response=await adminAuthFetch(endpoint,{cache:'no-store',signal:AbortSignal.timeout(10000)});
      if (!response.ok)throw Error('Could not load');
      const next=parseInformationState(state.key,await response.json());
      const confirmed=next.revision===state.revision+1&&sameDraft(edit?input:state.draft,next.draft)&&
        (edit?next.published_revision===state.published_revision:next.published_revision===next.revision);
      if (confirmed)completed(next);
      else if (edit){setLatest(next);setError('');}
      else {setState(next);setInput(next.draft);setBlocked(false);setAcknowledged(false);setError('');}
    } catch {setError('최신 상태를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');}
    finally {lock.current=false;setBusy(false);}
  }

  if (result)return <SaveResult title={edit?'초안을 저장했어요.':'고객 안내를 게시했어요.'} status={edit?'초안 저장 완료':'게시 완료'}
    actions={<><Link href={edit?`${base}/preview`:INFORMATION_ADMIN} className="button admin-action"><AdminActionIcon action={edit?'search':'back'}/>{edit?'게시 검토 열기':'고객 안내 목록'}</Link>
      {edit?<button type="button" onClick={()=>{setResult(false);requestAnimationFrame(()=>document.querySelector<HTMLElement>('.information-editor input, .information-editor textarea')?.focus());}}><AdminActionIcon action="edit"/>계속 편집</button>:
        <Link className="information-action" href={state.key==='company'?'/#site-footer':`/policies/${state.key}`}><AdminActionIcon action="next"/>고객 화면 보기</Link>}</>}>
    <p>{label}</p><p>{edit?'게시 검토에서 확인할 수 있어요.':'총괄이 확인한 내용이 고객 화면에 표시됩니다.'}</p>
  </SaveResult>;

  return <>
    {error&&<p ref={feedbackRef} tabIndex={-1} role="alert" className="information-panel information-error">{error}</p>}
    {blocked&&!latest&&<button className="information-action" type="button" disabled={busy} onClick={()=>void recover()}><AdminActionIcon action="refresh"/>최신 상태 확인</button>}
    {latest&&<section className="information-panel"><h2>최신 저장본을 확인하세요</h2><p>현재 입력은 아래에 유지되어 있어요.</p>
      <details><summary>최신 초안 보기</summary><TextContent content={latest.draft}/></details>
      <button className="information-action" type="button" onClick={()=>{setState(latest);setLatest(null);setBlocked(false);}}><AdminActionIcon action="edit"/>현재 입력으로 편집 계속</button></section>}
    {edit?<form className="information-editor ds-form" onSubmit={submit}>
      <fieldset className="information-panel" disabled={busy}>
        {'body' in input?<div><FormLabel htmlFor="policy-body">안내 본문</FormLabel><textarea id="policy-body" maxLength={POLICY_LIMIT} rows={12}
          value={input.body} onChange={event=>setInput({body:event.target.value})}/><p className="information-note">줄바꿈이 유지됩니다. 최대 12,000자</p></div>:
        <CompanyInputs company={input} update={setInput}/>}
      </fieldset>
      <div className="admin-save-bar information-actions"><button type="submit" className="button admin-action" disabled={busy||blocked}><AdminActionIcon action="save"/>{busy?'저장 중…':'초안 저장'}</button></div>
    </form>:<>
      <div className="information-comparison">
        <section className="information-panel"><h2>저장된 초안</h2><TextContent content={state.draft}/></section>
        <section className="information-panel"><h2>현재 공개본</h2>{state.published_at&&<p className="information-note">게시일 {informationDate(state.published_at)}</p>}<TextContent content={state.published}/></section>
      </div>
      {readyToPublish?<form className="information-panel information-confirm" onSubmit={submit}>
        <label><input type="checkbox" checked={acknowledged} onChange={event=>setAcknowledged(event.target.checked)} disabled={busy||blocked}/>공개할 내용을 확인했습니다.</label>
        <button className="button admin-action" type="submit" disabled={!acknowledged||busy||blocked}><AdminActionIcon action="save"/>{busy?'게시 중…':'고객에게 게시'}</button>
      </form>:<p className="information-note">{state.published_revision===state.revision?'최신 내용이 게시되어 있어요.':'게시할 내용을 먼저 저장해 주세요.'}</p>}
      <Link className="information-action" href={`${base}/edit`}><AdminActionIcon action="edit"/>초안 편집</Link>
    </>}
  </>;
}
