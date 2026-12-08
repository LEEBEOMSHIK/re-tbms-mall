import assert from 'node:assert/strict';
import test from 'node:test';
import {parseFulfillmentResult,parseFulfillmentState} from '../src/lib/sales-fulfillment.ts';

const order = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const preparing = {order_id:order,number:'QA-001',item_count:2,version:1,fulfillment_status:'preparing',
  shipment:null,actions:['register'],is_demo:true};

test('fulfillment data binds the order, allowed actions, and state',()=>{
  assert.deepEqual(parseFulfillmentState(preparing,order).actions,['register']);
  for (const change of [{order_id:'other'},{actions:['register','register']},{actions:['force']},{fulfillment_status:'done'}]) {
    assert.throws(()=>parseFulfillmentState({...preparing,...change},order));
  }
});

test('save results must confirm the expected action and request version',()=>{
  assert.equal(parseFulfillmentResult(preparing,order,'prepare',0).version,1);
  assert.throws(()=>parseFulfillmentResult(preparing,order,'dispatch',0));
  assert.throws(()=>parseFulfillmentResult(preparing,order,'prepare',1));
});

test('shipment confirms stock deduction instead of an undelivered allocation',()=>{
  const allocation={status:'allocated',quantity:2};
  assert.deepEqual(parseFulfillmentState({...preparing,stock_allocation:allocation},order).stock_allocation,allocation);
  assert.throws(()=>parseFulfillmentState({...preparing,stock_allocation:{...allocation,quantity:9}},order));
  const shipped={...preparing,fulfillment_status:'shipped',version:2,stock_allocation:{status:'deducted',quantity:2}};
  assert.equal(parseFulfillmentResult(shipped,order,'dispatch',1).stock_allocation?.status,'deducted');
  assert.throws(()=>parseFulfillmentResult({...shipped,stock_allocation:allocation},order,'dispatch',1));
});
