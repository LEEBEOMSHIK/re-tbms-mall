import {test} from 'node:test';
import assert from 'node:assert/strict';

test('cancellation verifies immutable full refund and exposes no provider reference',async()=>{
  const {parseCancellation,parseCancellationNotice}=await import('../src/lib/pre-dispatch-cancellation.ts');
  const id='00000000-0000-4000-8000-000000000001';
  const eligible={order_id:id,number:'DEMO-001',is_demo:true,state:'eligible',amount:27000,refunded_amount:null,version:2,reason:null,can_act:true};
  assert.deepEqual(parseCancellation({...eligible,approval_ref:'private'},id),eligible);
  const saved={...eligible,state:'refund_pending',version:null,reason:'customer_request'};
  assert.deepEqual(parseCancellation(saved,id),saved);
  assert.throws(()=>parseCancellation({...saved,state:'refunded'},id));
  assert.throws(()=>parseCancellation({...saved,refunded_amount:27000},id));
  assert.throws(()=>parseCancellation({...saved,state:'refunded',refunded_amount:27000},id));
  assert.throws(()=>parseCancellationNotice({state:'refunded',amount:27000,refunded_amount:24000},27000));
  assert.deepEqual(parseCancellationNotice({state:'refunded',amount:27000,refunded_amount:27000,reason:'private'},27000),
    {state:'refunded',amount:27000,refunded_amount:27000});
});
