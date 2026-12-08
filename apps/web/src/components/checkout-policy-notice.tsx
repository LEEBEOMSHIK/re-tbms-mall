'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {customerRequest} from '@/lib/customer-shopping';
import {informationDate,parseCheckoutPolicyNotices,policyLabels,type CheckoutPolicyNotice} from '@/lib/shop-information';
import {AdminActionIcon} from './ui/admin-action-icon';

function revisionKey(items:CheckoutPolicyNotice[]) {
 return items.map(item=>item.key+':'+item.revision).sort().join(',');
}

export function CheckoutPolicyNotice({id,sessionGuard}:{id:string;sessionGuard:string}) {
 const [notices,setNotices]=useState<CheckoutPolicyNotice[]|null>(null);
 const [confirmed,setConfirmed]=useState<string|null>(null);
 const [checking,setChecking]=useState(false);
 const [failed,setFailed]=useState(false);
 const [changed,setChanged]=useState(false);
 const lifecycle=useRef({active:false,busy:false});
 const latest=useRef<string|null>(null);

 const check=useCallback(async (confirm=false)=>{
  const current=lifecycle.current;
  if (!current.active || current.busy) return;
  current.busy=true;
  setChecking(true);
  const response=await customerRequest('/checkouts/'+encodeURIComponent(id)+'/policy-notice',value=>{
   if (!value || typeof value!=='object' || !('items' in value) || !('session_guard' in value) || value.session_guard!==sessionGuard) {
    throw Error('Invalid checkout session');
   }
   return parseCheckoutPolicyNotices({items:value.items});
  });
  if (!current.active) return;
  current.busy=false;
  setChecking(false);
  setFailed(!response.ok);
  if (!response.ok) return;
  const next=revisionKey(response.data);
  if (latest.current!==null && latest.current!==next) {
   setChanged(true);
   setConfirmed(null);
  } else if (confirm) {
   setConfirmed(next);
   setChanged(false);
  }
  latest.current=next;
  setNotices(response.data);
 },[id,sessionGuard]);

 useEffect(()=>{
  const current={active:true,busy:false};
  lifecycle.current=current;
  queueMicrotask(()=>{if (current.active) void check();});
  const onFocus=()=>void check();
  window.addEventListener('focus',onFocus);
  return ()=>{
   current.active=false;
   window.removeEventListener('focus',onFocus);
  };
 },[check]);

 const isConfirmed=notices!==null && confirmed===revisionKey(notices);
 return <section className="checkout-section checkout-information" aria-labelledby="checkout-info-title">
  <h2 id="checkout-info-title">주문 전 안내</h2>
  {failed ? <p className="checkout-notice-error" role="alert">주문 전 안내를 불러오지 못했어요. 배송지 입력은 유지됩니다.</p>
   : <p className="checkout-notice-status" role="status">{changed ? '안내가 변경됐어요. 새 내용을 확인해 주세요.'
    : isConfirmed ? '주문 전 안내를 확인했어요.'
    : notices===null ? '안내를 불러오는 중이에요.'
    : notices.length===0 ? '현재 게시된 주문 전 안내가 없어요.'
    : '각 항목을 펼쳐 내용을 확인해 주세요.'}</p>}
  {notices && notices.length>0 && <div className="checkout-notice-list">
   {notices.map(notice=><details key={notice.key+':'+notice.revision}>
    <summary>{policyLabels[notice.key]}</summary>
    <div className="checkout-notice-content">
     <p className="checkout-notice-version">게시 {informationDate(notice.published_at)} · 버전 {notice.revision}</p>
     <p className="checkout-notice-body">{notice.body}</p>
    </div>
   </details>)}
  </div>}
  {(failed || !!notices?.length) && <button type="button" className="checkout-notice-action"
   aria-disabled={checking || (!failed && isConfirmed)} onClick={()=>{
    if (!checking && (failed || !isConfirmed)) void check(!failed);
   }}>
   <AdminActionIcon action={failed?'refresh':'save'}/>
   {checking ? '안내 확인 중…' : failed ? '안내 다시 불러오기' : isConfirmed ? '안내 확인 완료' : '안내를 확인했어요'}
  </button>}
 </section>;
}
