'use client';

import Link from 'next/link';
import {useEffect, useRef, useState} from 'react';
import {fulfillmentStatuses, stockAllocationLabels} from '@/lib/sales-orders';
import {parseFulfillmentResult, parseFulfillmentState, type FulfillmentState, type ShipmentAction} from '@/lib/sales-fulfillment';
import {AdminActionIcon} from './ui/admin-action-icon';
import {FormLabel} from './ui/form-controls';
import {SaveResult} from './ui/save-result';
import {useFeedbackFocus} from './ui/use-feedback-focus';
import './sales-orders.css';
import './admin-sales-fulfillment.css';

type Command = {request_id:string; version:number; action:ShipmentAction; carrier?:string; tracking_number?:string; evidence?:string};
const resultTitles = {prepare:'출고 준비를 시작했어요.', register:'운송장을 저장했어요.',
  dispatch:'택배사 인계를 기록했어요.', deliver:'배송 완료를 기록했어요.'};

async function readState(path:string, id:string, signal?:AbortSignal) {
  const timed = AbortSignal.timeout(15000);
  const response = await fetch(path,{cache:'no-store',signal:signal?AbortSignal.any([signal,timed]):timed});
  if (!response.ok) throw Error(response.status===404?'주문을 찾지 못했어요.':response.status===403?'출고 업무 권한이 필요해요.':'배송 정보를 불러오지 못했어요.');
  return parseFulfillmentState(await response.json(),id);
}

export function AdminSalesFulfillment({id}:{id:string}) {
  const detailUrl = `/admin/orders/${id}`;
  const endpoint = `/api/admin/sales-orders/${id}/fulfillment`;
  const [state,setState] = useState<FulfillmentState|null>(null);
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [needsRefresh,setNeedsRefresh] = useState(false);
  const [request,setRequest] = useState<Command|null>(null);
  const [receipt,setReceipt] = useState<{action:ShipmentAction; result:FulfillmentState}|null>(null);
  const [carrier,setCarrier] = useState('');
  const [tracking,setTracking] = useState('');
  const [evidence,setEvidence] = useState('');
  const guard = useRef(false);
  const errorFocus = useFeedbackFocus(error||null);

  useEffect(()=>{
    const controller = new AbortController();
    void readState(endpoint,id,controller.signal).then(current=>{
      if (controller.signal.aborted) return;
      setState(current);
      setCarrier(current.shipment?.carrier??'');
      setTracking(current.shipment?.tracking_number??'');
    }).catch((failure:unknown)=>{
      if (!controller.signal.aborted) setError(failure instanceof Error?failure.message:'배송 정보를 불러오지 못했어요.');
    }).finally(()=>{if (!controller.signal.aborted) setLoading(false);});
    return ()=>controller.abort();
  },[endpoint,id]);

  async function refresh() {
    if (guard.current || request) return;
    guard.current = true;
    setBusy(true);
    setError('');
    try {
      const current = await readState(endpoint,id);
      if (!state) {
        setCarrier(current.shipment?.carrier??'');
        setTracking(current.shipment?.tracking_number??'');
      }
      setState(current);
      setNeedsRefresh(false);
    } catch {
      setError(receipt?'저장 결과는 확인했어요. 최신 배송 상태를 다시 불러와 주세요.':'최신 배송 상태를 불러오지 못했어요. 입력은 유지됩니다.');
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }

  async function save(action:ShipmentAction) {
    if (!state || guard.current || needsRefresh || (!request&&!state.actions.includes(action))) return;
    const command: Command = request??{request_id:crypto.randomUUID(),version:state.version,action,
      ...(action==='register'?{carrier:carrier.trim(),tracking_number:tracking.trim()}:{}),
      ...(action==='deliver'?{evidence:evidence.trim()}:{}),
    };
    guard.current = true;
    setRequest(command);
    setBusy(true);
    setError('');
    try {
      const response = await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(command),signal:AbortSignal.timeout(18000)});
      if ([401,403,404,409,422].includes(response.status)) {
        setRequest(null);
        setNeedsRefresh(response.status!==422);
        setError(response.status===409?'배송 상태가 바뀌었거나 이미 반영된 내용이에요. 입력을 유지한 채 최신 정보를 확인해 주세요.':
          response.status===422?'운송장이나 확인 근거를 확인해 주세요. 입력은 유지됩니다.':'권한 또는 주문을 확인해 주세요. 입력은 유지됩니다.');
        return;
      }
      if (!response.ok) throw Error('Unconfirmed shipment');
      const result = parseFulfillmentResult(await response.json(),id,command.action,command.version);
      setReceipt({action:command.action,result});
      setState(result);
      setRequest(null);
      setEvidence('');
      try {
        const current = await readState(endpoint,id);
        setState(current);
        setCarrier(current.shipment?.carrier??'');
        setTracking(current.shipment?.tracking_number??'');
      } catch {
        setNeedsRefresh(true);
        setError('저장 결과는 확인했어요. 최신 배송 상태를 다시 불러와 주세요.');
      }
    } catch {
      setError('저장 결과를 확인하지 못했어요. 입력을 유지하고 같은 요청의 결과를 다시 확인할 수 있어요.');
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }

  const locked = busy||needsRefresh||!!request;
  const registrationChanged = carrier.trim()!==state?.shipment?.carrier||tracking.trim()!==state?.shipment?.tracking_number;
  return <section className="sales-orders sales-orders-admin shipment-editor ds-form">
    <header className="sales-orders-heading">
      <div><p className="eyebrow">ORDER MANAGEMENT</p><h1>출고·배송 관리</h1><p>택배사 인계와 배송 완료를 확인한 시점에 기록하세요.</p></div>
      <Link className="sales-action admin-action" href={detailUrl}><AdminActionIcon action="back"/>주문 상세</Link>
    </header>
    {error&&<div ref={errorFocus} role="alert" tabIndex={-1} className="sales-panel shipment-feedback">
      <p>{error}</p>
      {request?<button type="button" className="sales-action admin-action" disabled={busy} onClick={()=>void save(request.action)}><AdminActionIcon action="refresh"/>같은 요청 결과 확인</button>:
        (needsRefresh||!state)&&<button type="button" className="sales-action admin-action" disabled={busy} onClick={()=>void refresh()}><AdminActionIcon action="refresh"/>최신 배송 상태 확인</button>}
    </div>}
    {loading&&<p role="status">배송 정보를 불러오고 있어요.</p>}
    {receipt&&<SaveResult key={receipt.result.version} title={resultTitles[receipt.action]} actions={
      <Link className="sales-action admin-action" href={detailUrl}><AdminActionIcon action="back"/>주문 상세로 돌아가기</Link>}>
      <p>{receipt.result.number} · {fulfillmentStatuses[receipt.result.fulfillment_status]}</p>
      {receipt.result.shipment&&<p>{receipt.result.shipment.carrier} · {receipt.result.shipment.tracking_number}</p>}
      {receipt.action==='dispatch'&&receipt.result.stock_allocation&&<p><strong>출고 차감 {receipt.result.stock_allocation.quantity.toLocaleString()}개</strong></p>}
    </SaveResult>}
    {state&&<section className="sales-panel shipment-record">
      <h2>현재 배송 상태</h2>
      <dl className={`sales-facts${state.stock_allocation?' shipment-stock-facts':''}`}>
        <div><dt>주문번호</dt><dd>{state.number}</dd></div>
        <div><dt>배송 상태</dt><dd>{fulfillmentStatuses[state.fulfillment_status]}</dd></div>
        <div><dt>출고 수량</dt><dd>{state.item_count}개</dd></div>
        {state.stock_allocation&&<div><dt>재고 처리</dt><dd>{stockAllocationLabels[state.stock_allocation.status]} {state.stock_allocation.quantity.toLocaleString()}개</dd></div>}
      </dl>
      {state.is_demo&&<p className="sales-demo">테스트 주문 · 실제 결제·배송 없음</p>}
      {state.shipment&&<p className="sales-shipment">{state.shipment.carrier} · {state.shipment.tracking_number}</p>}
      {state.actions.length===0&&<p className="sales-muted">{state.fulfillment_status==='delivered'?'배송 완료 기록을 확인할 수 있어요.':'현재 상태에서 처리할 수 있는 배송 작업이 없어요.'}</p>}
    </section>}
    {state?.actions.includes('prepare')&&<section className="sales-panel">
      <h2>출고 준비</h2><p>배송할 상품을 준비할 때 시작하세요.</p>
      <button type="button" disabled={locked} className="button admin-action" onClick={()=>void save('prepare')}><AdminActionIcon action="stock"/>출고 준비 시작</button>
    </section>}
    {state?.actions.includes('register')&&<form className="sales-panel shipment-form" onSubmit={event=>{event.preventDefault();void save('register');}}>
      <h2>운송장 {state.shipment?'정정':'등록'}</h2><p>택배사와 운송장 번호는 인계 확인 후 고객에게 표시돼요.</p>
      <fieldset disabled={locked} className="shipment-fields">
        <div><FormLabel htmlFor="shipment-carrier" required>택배사</FormLabel>
          <input id="shipment-carrier" required maxLength={80} value={carrier} onChange={event=>setCarrier(event.target.value)}/></div>
        <div><FormLabel htmlFor="shipment-tracking" required>운송장 번호</FormLabel>
          <input id="shipment-tracking" required maxLength={60} pattern="[A-Za-z0-9][A-Za-z0-9\-]*" value={tracking} onChange={event=>setTracking(event.target.value)}/></div>
      </fieldset>
      <button type="submit" className="button admin-action" disabled={locked||!registrationChanged||!carrier.trim()||!tracking.trim()}><AdminActionIcon action="save"/>운송장 저장</button>
    </form>}
    {state?.actions.includes('dispatch')&&<section className="sales-panel">
      <h2>택배사 인계</h2><p>상품을 택배사에 넘긴 뒤 기록하세요. 고객 주문 상태가 배송 중으로 바뀝니다.</p>
      {state.stock_allocation?.status==='allocated'&&<p className="sales-muted">인계를 기록하면 배정된 {state.stock_allocation.quantity.toLocaleString()}개가 보유 재고에서 차감돼요.</p>}
      <button type="button" disabled={locked||registrationChanged} className="sales-action admin-action" onClick={()=>void save('dispatch')}><AdminActionIcon action="next"/>택배사 인계 확인</button>
    </section>}
    {state?.actions.includes('deliver')&&<form className="sales-panel shipment-form" onSubmit={event=>{event.preventDefault();void save('deliver');}}>
      <h2>배송 완료</h2><p>수령을 확인한 근거를 남겨 주세요. 고객에게는 상태만 표시돼요.</p>
      <FormLabel htmlFor="shipment-evidence" required>배송 완료 확인 근거</FormLabel>
      <input id="shipment-evidence" required minLength={2} maxLength={240} disabled={locked} value={evidence} onChange={event=>setEvidence(event.target.value)}/>
      <button type="submit" className="button admin-action" disabled={locked||evidence.trim().length<2}><AdminActionIcon action="save"/>배송 완료 기록</button>
    </form>}
  </section>;
}
