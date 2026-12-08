'use client';

import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode} from 'react';
import {roleLabels, type AdminAccount, type AdminRole} from '@/lib/admin-permissions';
import {AdminActionIcon} from '@/components/ui/admin-action-icon';
import './accounts.css';

export const accountsPath = '/admin/accounts';
const api = '/api/admin/accounts';
type SaveReceipt = Pick<AdminAccount,'id'|'version'>;
const AccountSaveContext = createContext<{receipt:SaveReceipt|null; setReceipt:(receipt:SaveReceipt|null)=>void}>({receipt:null,setReceipt:()=>{}});

export function AccountSaveProvider({children}:{children:ReactNode}) {
  const [receipt,setReceipt] = useState<SaveReceipt|null>(null);
  return <AccountSaveContext.Provider value={{receipt,setReceipt}}>{children}</AccountSaveContext.Provider>;
}

async function loadAccountData<T>(suffix = '', options?: RequestInit): Promise<T> {
  const response = await fetch(api + suffix, {cache:'no-store', ...options});
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : '계정 요청을 처리하지 못했습니다.');
  return body as T;
}

export function AccountList() {
  const {receipt} = useContext(AccountSaveContext);
  const [rows,setRows] = useState<AdminAccount[]|null>(null);
  const [failure,setFailure] = useState('');
  const [attempt,setAttempt] = useState(0);
  const feedback = useRef<HTMLElement|null>(null);
  const savedRow = rows?.find(row=>row.id===receipt?.id && row.version>=receipt.version);
  const missingSavedRow = !!receipt && !!rows && !savedRow;
  function retry() {setRows(null);setFailure('');setAttempt(value=>value+1);}
  useEffect(() => {
    const controller = new AbortController();
    void loadAccountData<AdminAccount[]>('',{signal:controller.signal})
      .then(data=>{if (!controller.signal.aborted) setRows(data);})
      .catch(error=>{if (!controller.signal.aborted) setFailure(error.message);});
    return () => controller.abort();
  },[attempt]);
  useEffect(()=>{
    const target = feedback.current;
    if (!target || !(savedRow || (receipt && (failure || missingSavedRow)))) return;
    target.focus({preventScroll:true});
    (target.closest('li') ?? target).scrollIntoView({block:'center'});
  },[savedRow,receipt,failure,missingSavedRow]);

  return <main id="main" className="admin-page account-admin">
    <header className="account-admin-heading">
      <div><h1>관리자 계정 관리</h1><p>운영자마다 계정을 발급하고 담당 업무와 사용 상태를 설정합니다.</p></div>
      <Link className="button admin-action" href={`${accountsPath}/new`}><AdminActionIcon action="add"/>관리자 계정 등록</Link>
    </header>
    {failure || missingSavedRow ? <section className="account-panel">
      {receipt && <p role="status" tabIndex={-1} ref={element=>{feedback.current=element;}}>계정은 저장했습니다. 목록에서 최신 내용을 확인하지 못했어요.</p>}
      {failure && <p role="alert">{failure}</p>}
      <button className="button admin-action" onClick={retry}><AdminActionIcon action="refresh"/>다시 조회</button>
    </section> : null}
    {failure ? null
      : !rows ? <p role="status">계정을 불러오는 중입니다.</p>
      : rows.length ? <ul className="account-list" aria-label="관리자 계정 목록">
        {rows.map(row => <li key={row.id}>
          <div className="account-list-person">
            {savedRow?.id===row.id ? <h2 tabIndex={-1} ref={element=>{feedback.current=element;}} aria-describedby="account-saved-status">{row.name}</h2> : <h2>{row.name}</h2>}
            <p>{row.username}</p>
            {savedRow?.id===row.id && <p id="account-saved-status" className="account-saved-note" role="status">계정을 저장했습니다.</p>}
          </div>
          <div className="account-list-meta"><span className="account-role">{roleLabels[row.role]}</span><span>{row.active?'사용 중':'중지됨'}</span>{row.active && row.must_change_password && <span>비밀번호 변경 대기</span>}</div>
          <Link className="button account-secondary admin-action" href={`${accountsPath}/${row.id}/edit`} aria-label={`${row.name} 계정 수정`}><AdminActionIcon action="edit"/>수정</Link>
        </li>)}
      </ul> : <p className="account-panel">등록한 계정이 없습니다.</p>}
  </main>;
}

export function AccountEdit({id,currentAccountId}:{id:string; currentAccountId:string}) {
  const [account,setAccount] = useState<AdminAccount|null>(null);
  const [error,setError] = useState('');
  const [attempt,setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void loadAccountData<AdminAccount>(`/${id}`,{signal:controller.signal})
      .then(setAccount).catch(failure=>{if (!controller.signal.aborted) setError(failure.message);});
    return () => controller.abort();
  },[id,attempt]);
  if (account) return <AccountEditor account={account} currentAccountId={currentAccountId}/>;
  return <main id="main" className="admin-page account-admin"><h1>관리자 계정 수정</h1>
    {error ? <section className="account-panel" role="alert"><p>{error}</p><div className="account-form-actions"><button className="button admin-action" onClick={()=>{setError('');setAttempt(value=>value+1);}}><AdminActionIcon action="refresh"/>다시 조회</button><Link className="button account-secondary admin-action" href={accountsPath}><AdminActionIcon action="back"/>계정 목록으로</Link></div></section> : <p role="status">계정을 불러오는 중입니다.</p>}
  </main>;
}

const roleDescriptions:Record<AdminRole,string> = {
  owner:'모든 운영 업무와 관리자 계정 관리',
  catalog:'상품·가격·카테고리·옵션·재고 관리',
  support:'주문 조회·반품·교환과 FAQ·1:1 문의·리뷰 관리',
};

export function AccountEditor({account,currentAccountId}:{account?:AdminAccount; currentAccountId?:string}) {
  const router = useRouter();
  const {setReceipt} = useContext(AccountSaveContext);
  const [username,setUsername] = useState(account?.username ?? '');
  const [name,setName] = useState(account?.name ?? '');
  const [role,setRole] = useState<AdminRole>(account?.role ?? 'catalog');
  const [active,setActive] = useState(account?.active ?? true);
  const [password,setPassword] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const errorTarget = useRef<HTMLDivElement>(null);
  useEffect(()=>{setReceipt(null);},[setReceipt]);
  useEffect(()=>{if (error) errorTarget.current?.focus();},[error]);

  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    const body = account ? {name,role,active,version:account.version,password:password || null} : {username,name,role,password};
    try {
      const result = await loadAccountData<AdminAccount>(account ? `/${account.id}` : '', {
        method:account?'PUT':'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(15000),
      });
      if (!result?.id || !Number.isSafeInteger(result.version) || (account && result.id!==account.id)) {
        setError('저장 결과를 확인하지 못했습니다. 계정 목록에서 먼저 확인해 주세요.');
        setBusy(false);
        return;
      }
      setPassword('');
      if (account && account.id===currentAccountId && (result.role!==account.role || result.active!==account.active || !!password)) {
        window.location.replace('/admin/login?reason=account-changed');
        return;
      }
      setReceipt({id:result.id,version:result.version});
      router.replace(accountsPath,{scroll:false});
    } catch (failure) {
      setError(failure instanceof Error && !['TimeoutError','TypeError'].includes(failure.name) ? failure.message : '저장 결과를 확인하지 못했습니다. 계정 목록에서 먼저 확인해 주세요.');
      setBusy(false);
    }
  }

  return <main id="main" className="admin-page account-admin ds-form">
    <header className="account-admin-heading"><div><h1>{account?'관리자 계정 수정':'관리자 계정 등록'}</h1><p>역할에 따라 사용할 수 있는 메뉴와 업무가 달라집니다.</p></div></header>
    <form onSubmit={save} className="account-panel account-form">
      {error && <div className="account-error" role="alert" tabIndex={-1} ref={errorTarget}><p>{error}</p><Link href={accountsPath} target="_blank" rel="noopener noreferrer">현재 계정 목록 새 창에서 확인</Link></div>}
      <fieldset disabled={busy}>
        <label>관리자 아이디<input value={username} onChange={event=>setUsername(event.target.value)} readOnly={Boolean(account)} required minLength={3} maxLength={64} pattern="[A-Za-z][A-Za-z0-9._\-]{2,63}" autoComplete="off" aria-describedby={account?undefined:'account-id-hint'}/></label>
        {!account && <small id="account-id-hint">영문으로 시작하고 영문·숫자·마침표·밑줄·하이픈을 사용할 수 있어요.</small>}
        <label>표시 이름<input value={name} onChange={event=>setName(event.target.value)} required maxLength={80}/></label>
        <label>역할<select value={role} onChange={event=>setRole(event.target.value as AdminRole)} aria-describedby="account-role-hint">{(Object.keys(roleLabels) as AdminRole[]).map(value=><option key={value} value={value}>{roleLabels[value]}</option>)}</select></label>
        <small id="account-role-hint">{roleDescriptions[role]}</small>
        {account && <label>계정 상태<select value={active?'active':'inactive'} onChange={event=>setActive(event.target.value==='active')}><option value="active">사용 중</option><option value="inactive">중지됨</option></select></label>}
        <label>{account?'임시 비밀번호 재발급':'임시 비밀번호'}<input type="password" value={password} onChange={event=>setPassword(event.target.value)} required={!account} minLength={12} maxLength={128} autoComplete="new-password" aria-describedby="account-password-hint"/></label>
        <small id="account-password-hint">{account?'현재 비밀번호를 유지하려면 비워 두세요. 재발급하면 기존 로그인이 종료됩니다.':'12자 이상 입력해 주세요. 운영자가 처음 로그인할 때 변경합니다.'}</small>
      </fieldset>
      <div className="account-form-actions"><button className="button admin-action" type="submit" disabled={busy}><AdminActionIcon action="save"/>{busy?'저장 중…':'계정 저장'}</button><Link className="button account-secondary admin-action" href={accountsPath}><AdminActionIcon action="back"/>목록으로</Link></div>
    </form>
  </main>;
}
