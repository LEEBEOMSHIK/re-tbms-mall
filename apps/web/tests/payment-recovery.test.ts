import {test} from 'node:test';
import assert from 'node:assert/strict';

test('payment recovery constrains retryable states and strips provider details',async()=>{
  const {parsePaymentRecovery}=await import('../src/lib/payment-recovery.ts');
  const id='00000000-0000-4000-8000-000000000001';
  const base={order_id:id,number:'DEMO-001',amount:27000,state:'cancel_pending',updated_at:'2026-11-27T10:00:00Z',can_check:true,is_demo:true};
  assert.deepEqual(parsePaymentRecovery({...base,provider_reference:'private',retry:'cancel'},id),{...base,retry:'cancel'});
  assert.throws(()=>parsePaymentRecovery({...base,amount:27.5},id));
  assert.throws(()=>parsePaymentRecovery({...base,state:'cancelled'},id));
  assert.throws(()=>parsePaymentRecovery({...base,retry:'lookup'},id));
  assert.throws(()=>parsePaymentRecovery(base,'00000000-0000-4000-8000-000000000002'));
});
