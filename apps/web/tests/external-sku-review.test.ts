import assert from 'node:assert/strict';
import test from 'node:test';
import {approvalInput, parseReviewRows, reviewApiPath, reviewHref, reviewItemKey} from '../src/lib/external-sku-review.ts';

const evidence = {id:1,version:1,external_product_id:'0001',external_option_id:'0007',candidate_ids:['sku-one'],
  source:'synthetic_file',source_ref:'qa-orders',recorded_at:'2026-11-26T00:00:00Z'};
const row = {order_id:'00123',item_key:'01',status:'ready',evidence,external_product_id:'0001',
  external_option_id:'0007',linked_sku_id:null};
const parse = (...items:unknown[]) => parseReviewRows({items,sku_labels:{}}).items;

test('review navigation and API preserve opaque seller IDs without path normalization',()=>{
  const seller = {channel:'coupang',seller_account_id:'team/../branch?demo#1'} as const;
  const page = new URL(reviewHref(seller),'http://localhost');
  assert.equal(page.searchParams.get('seller'),seller.seller_account_id);
  const endpoint = new URL(reviewApiPath(seller,'items',new URLSearchParams({limit:'20'})),'http://localhost');
  assert.equal(endpoint.pathname,'/external-sku-review/demo/by-account/coupang/items');
  assert.equal(endpoint.searchParams.get('seller_account_id'),seller.seller_account_id);
  assert.equal(endpoint.searchParams.get('limit'),'20');
});

test('selection follows the stable item key and approval uses the latest evidence only', () => {
  const original = parse(row);
  const selected = new Set([reviewItemKey(original[0])]);
  const updated = parse({...row,evidence:{...evidence,id:2,version:2}}, {...row,item_key:'02'});
  assert.deepEqual(approvalInput(updated,selected),[{order_id:'00123',item_key:'01',evidence_id:2}]);
  assert.deepEqual(approvalInput(parse({...row,status:'conflict'}),selected),[]);
  assert.equal(selected.size,1);
});

test('invalid ready evidence and duplicate items cannot be approved', () => {
  assert.throws(()=>parse({...row,evidence:null}),/approval evidence/);
  assert.throws(()=>parse({...row,evidence:{...evidence,candidate_ids:['one','two']}}),/approval evidence/);
  assert.throws(()=>parse(row,row),/Duplicate/);
});

test('approval links preserve the selected seller and page without exposing evidence', () => {
  const url = new URL(reviewHref({channel:'smartstore',seller_account_id:'qa&seller',item_count:45},'approve',20),'http://localhost');
  assert.equal(url.pathname,'/admin/sales-channels/review/approve');
  assert.equal(url.searchParams.get('seller'),'qa&seller');
  assert.equal(url.searchParams.get('offset'),'20');
});
