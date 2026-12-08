'use client';
import {LoginNavigation} from '@/components/ui/login-navigation';
import {AdminActionIcon} from '@/components/ui/admin-action-icon';
import {useRouter} from 'next/navigation';
import {useState} from 'react';

export function LoginForm({allowTestLogin,namedAccounts}:{allowTestLogin:boolean; namedAccounts:boolean}) {
  const router = useRouter();
  const [username,setUsername] = useState('');
  const [secret,setSecret] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');

  async function login(mode:'account'|'key'|'test'|'factory') {
    setBusy(true);
    setError('');
    try {
      const body = mode==='account' ? {mode,username,password:secret} : mode==='key' ? {mode,key:secret} : {mode:'test'};
      const response = await fetch(mode==='factory'?'/api/factory/session':'/api/admin/session',{
        method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',
        body:JSON.stringify(body),signal:AbortSignal.timeout(15000),
      });
      const result = await response.json().catch(()=>null);
      if (!response.ok) { setError(result?.error ?? '로그인할 수 없습니다. 잠시 후 다시 시도해 주세요.'); return; }
      setSecret('');
      router.replace(mode==='factory'?'/factory':result?.next ?? '/admin');
      router.refresh();
    } catch { setError('로그인할 수 없습니다. 잠시 후 다시 시도해 주세요.'); }
    finally { setBusy(false); }
  }

  return <>
    <form className="admin-login-form ds-login-form" onSubmit={event=>{event.preventDefault();void login(namedAccounts?'account':'key');}}>
      {namedAccounts && <><label htmlFor="admin-username">관리자 아이디</label><input id="admin-username" autoComplete="username" required maxLength={64} value={username} onChange={event=>setUsername(event.target.value)} disabled={busy}/></>}
      <label htmlFor="admin-key">{namedAccounts?'비밀번호':'관리자 접근 키'}</label>
      <input id="admin-key" type="password" required autoComplete={namedAccounts?'current-password':'off'} value={secret} onChange={event=>setSecret(event.target.value)} disabled={busy}/>
      {!namedAccounts && <p className="small-label">개인 계정을 설정하기 전에는 로컬 관리자 키로 로그인합니다.</p>}
      {error && <p role="alert" className="admin-session-error">{error}</p>}
      <button className="button admin-action" disabled={busy||!secret||(namedAccounts&&!username.trim())}><AdminActionIcon action="login"/>{busy?'로그인 중…':'관리자 로그인'}</button>
    </form>
    {allowTestLogin && <div className="admin-test-login ds-login-test"><h2>로컬 개발 테스트</h2>
      {!namedAccounts && <button className="admin-action" disabled={busy} onClick={()=>void login('test')}><AdminActionIcon action="login"/><span>관리자 테스트 계정으로 바로 로그인</span></button>}
      <button className="admin-action" disabled={busy} onClick={()=>void login('factory')}><AdminActionIcon action="login"/><span>공장 테스트 계정으로 바로 로그인</span></button>
    </div>}
    <LoginNavigation role="admin"/>
  </>;
}
