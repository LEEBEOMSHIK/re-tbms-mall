import assert from 'node:assert/strict';
import test from 'node:test';
import {formatImportErrorsCsv,importInputHref,importReason,importSampleFilename,parseDemoImportFormats,parseImportDetails,
  parseImportHeaderIssues,parseImportPreview} from '../src/lib/demo-order-imports.ts';

const run = {id:'11111111-0000-0000-0000-000000000001',channel:'smartstore',seller_account_id:'qa&seller',
  created_at:'2026-11-26T00:00:00Z',summary:{total:3,inserted:1,updated:0,duplicate:1,invalid:1,conflict:0,stale:0},
  rows:[{row:2,status:'inserted',reason:null},{row:3,status:'duplicate',reason:null},
    {row:4,status:'invalid',reason:'invalid_amount'}]};

test('an import report preserves its row positions, duplicate count and fixed error text',()=>{
  const result = parseImportDetails(run);
  assert.equal(result.summary.duplicate,1);
  assert.match(importReason(result.rows[2]),/상품금액/);
  assert.match(importReason(result.rows[1]),/이미 반영/);
  const retry = new URL(importInputHref(result),'http://localhost');
  assert.equal(retry.searchParams.get('seller'),'qa&seller');
  assert.equal(retry.searchParams.get('channel'),'smartstore');
});

test('reports with duplicate row positions or counts that disagree fail validation',()=>{
  assert.throws(()=>parseImportDetails({...run,rows:[run.rows[0],run.rows[0],run.rows[2]]}),/Invalid import row totals/);
  assert.throws(()=>parseImportDetails({...run,rows:[run.rows[0],{...run.rows[1],status:'invalid'},run.rows[2]]}),/Invalid import row totals/);
});

test('a preview has the same row validation without a saved report ID',()=>{
  const payload = {channel:run.channel,seller_account_id:run.seller_account_id,
    summary:run.summary,rows:run.rows,preview_token:'a'.repeat(64)};
  const result = parseImportPreview(payload);
  assert.equal(result.summary.inserted,1);
  assert.equal(result.rows[2].row,4);
  assert.equal('id' in result,false);
  assert.throws(()=>parseImportPreview({...payload,preview_token:run.id}),/Invalid import preview/);
  assert.throws(()=>parseImportPreview({...payload,rows:[run.rows[0],run.rows[0],run.rows[2]]}),/Invalid import row totals/);
  assert.match(importReason(result.rows[0],true),/저장할/);
  assert.match(importReason(result.rows[1],true),/이 파일/);
});

test('error download includes all invalid row positions and only fixed reasons',()=>{
  const {rows} = parseImportDetails(run);
  const moreRows = [
    ...rows,
    ...Array.from({length:25},(_,index)=>({...rows[0],row:index+5})),
    {row:30,status:'conflict',reason:'conflicting_codes'} as const,
    {row:31,status:'invalid',reason:'=UNTRUSTED()'} as const,
  ];
  const csv = formatImportErrorsCsv(moreRows);
  assert.equal(csv, '\uFEFF엑셀 행 번호,사유\r\n' +
    `4,"${importReason(rows[2],true)}"\r\n31,"이 행의 입력을 확인해 주세요."\r\n`);
  assert.equal(formatImportErrorsCsv(moreRows.filter(row=>row.status !== 'invalid')),null);
});

test('sample help preserves channel-specific columns and rejects mismatched format metadata',()=>{
  const smartstore = {columns:['주문번호','옵션관리코드'],text_columns:['주문번호','옵션관리코드'],
    optional_values:['옵션관리코드'],header_rows:2,statuses:['신규주문']};
  const coupang = {columns:['orderId','shipmentBoxId'],text_columns:['orderId','shipmentBoxId'],
    optional_values:[],header_rows:1,statuses:['ACCEPT']};
  assert.deepEqual(parseDemoImportFormats({smartstore,coupang}),{smartstore,coupang});
  assert.equal(importSampleFilename('coupang'),'synthetic-coupang-orders.xlsx');
  assert.throws(()=>parseDemoImportFormats({smartstore,coupang:{...coupang,text_columns:['주문번호']}}),/Invalid import format/);
});

test('header diagnostics keep the candidate row and distinct missing and duplicate column names',()=>{
  const issues = {row:2,missing:['주문일시'],duplicate:['주문번호']};
  assert.deepEqual(parseImportHeaderIssues({...issues,raw_cell:'synthetic'}),issues);
  assert.deepEqual(parseImportHeaderIssues({row:null,missing:['orderId'],duplicate:[]}),
    {row:null,missing:['orderId'],duplicate:[]});
  assert.equal(parseImportHeaderIssues({...issues,row:3}),null);
  assert.equal(parseImportHeaderIssues({...issues,duplicate:['주문일시']}),null);
  assert.equal(parseImportHeaderIssues({...issues,missing:[],duplicate:[]}),null);
  assert.equal(parseImportHeaderIssues(null),null);
});

test('saved report supports an order window alongside reports created before date metadata',()=>{
  const order_period = {date_from:'2025-11-26',date_to:'2025-11-27'};
  assert.deepEqual(parseImportDetails({...run,order_period}).order_period,order_period);
  assert.equal(parseImportDetails(run).order_period,undefined);
  assert.throws(()=>parseImportDetails({...run,order_period:{...order_period,date_to:'2025-11-25'}}),/Invalid import order period/);
});
