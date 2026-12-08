'use client';

import {useEffect, useRef, useState, type FormEvent} from 'react';
import {AdminActionIcon} from '@/components/ui/admin-action-icon';

export function ChangePasswordForm({temporary,home}:{temporary:boolean; home:string}) {
  const [current,setCurrent] = useState('');
  const [next,setNext] = useState('');
  const [confirm,setConfirm] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const errorTarget = useRef<HTMLDivElement>(null);
  useEffect(()=>{if (error) errorTarget.current?.focus();},[error]);

  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (next !== confirm) {setError('새 비밀번호와 확인 값이 다릅니다.');return;}
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/admin/session',{
        method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({current_password:current,new_password:next}),signal:AbortSignal.timeout(15000),
      });
      const result = await response.json();
      if (!response.ok) {setError(result.error ?? '비밀번호를 변경하지 못했습니다.');setBusy(false);return;}
      window.location.replace(home);
    } catch {setError('변경 결과를 확인하지 못했습니다. 이미 저장한 경우 새 비밀번호로 다시 로그인해 주세요.');setBusy(false);}
  }

  return <main id="main" className="admin-page account-admin ds-form">
    <header className="account-admin-heading"><div><h1>비밀번호 변경</h1><p>{temporary?'담당 업무를 시작하려면 먼저 임시 비밀번호를 변경해 주세요.':'새 비밀번호를 저장하면 이 화면을 제외한 기존 로그인은 종료됩니다.'}</p></div></header>
    <form className="account-panel account-form" onSubmit={save}>
        {error && <div className="account-error" role="alert" tabIndex={-1} ref={errorTarget}>{error}</div>}
        <fieldset disabled={busy}>
          <label>{temporary?'임시 비밀번호':'현재 비밀번호'}<input type="password" autoComplete="current-password" required maxLength={128} value={current} onChange={event=>setCurrent(event.target.value)}/></label>
          <label>새 비밀번호<input type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={next} onChange={event=>setNext(event.target.value)} aria-describedby="admin-password-hint"/></label>
          <small id="admin-password-hint">12자 이상 입력해 주세요.</small>
          <label>새 비밀번호 확인<input type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={confirm} onChange={event=>setConfirm(event.target.value)}/></label>
        </fieldset>
        <div className="account-form-actions"><button className="button admin-action" disabled={busy} type="submit"><AdminActionIcon action="lock"/>{busy?'저장 중…':'비밀번호 변경'}</button></div>
    </form>
  </main>;
}
