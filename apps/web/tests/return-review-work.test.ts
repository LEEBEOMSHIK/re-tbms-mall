import test from 'node:test';
import assert from 'node:assert/strict';
import {parseReviewWork} from '../src/lib/return-review-work.ts';

test('review work retains valid case versions and accepts only order staff projections',()=>{
 const id='11111111-1111-4111-8111-111111111111';
 const reviewer={id,name:'합성 주문 CS',role:'support',username:'private-login'};
 const view={claim_id:id,case_id:id,version:0,claim_version:6,kind:'refund',reason:'waiting',assignee:reviewer,
  order_number:'TEST-306',product_name:'합성 상품',reviewers:[reviewer],events:[]};
 const parsed=parseReviewWork(view);
 assert.equal(parsed.claim_version,6);
 assert.deepEqual(parsed.assignee,{id,name:reviewer.name,role:'support'});
 assert.equal('username' in parsed.reviewers[0],false);
 assert.throws(()=>parseReviewWork({...view,claim_version:0}));
 assert.throws(()=>parseReviewWork({...view,reviewers:[{...reviewer,role:'catalog'}]}));
});
