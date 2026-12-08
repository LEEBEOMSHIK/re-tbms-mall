import test from 'node:test';
import assert from 'node:assert/strict';
import {clearReviewReceipt,rememberReviewReceipt,readReviewReceipt,subscribeReviewReceipt} from '../src/lib/review-receipt.ts';
test('review return receipt publishes confirmed result, replaces old result and clears without persistence',()=>{
 clearReviewReceipt();let calls=0;const stop=subscribeReviewReceipt(()=>calls++);
 const result={orderId:'order',lineId:'line',productName:'합성 상품',rating:4,hidden:false};
 rememberReviewReceipt(result);assert.deepEqual(readReviewReceipt(),result);
 rememberReviewReceipt({...result,rating:5,hidden:true});assert.equal(readReviewReceipt()?.rating,5);assert.equal(readReviewReceipt()?.hidden,true);
 clearReviewReceipt();assert.equal(readReviewReceipt(),null);assert.equal(calls,3);stop();clearReviewReceipt();assert.equal(calls,3);
});
