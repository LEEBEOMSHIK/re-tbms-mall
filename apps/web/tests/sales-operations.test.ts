import test from 'node:test';
import assert from 'node:assert/strict';
import {analysisDates, analysisEntryFilters, dailyGoodsTotals, parseSalesAnalysis, parseChannelMappings} from '../src/lib/sales-operations.ts';

test('analysis defaults to 30 Korean calendar days including today', () => {
  assert.deepEqual(analysisDates(new Date('2026-11-22T15:00:00Z')), {
    date_from: '2026-10-25', date_to: '2026-11-23',
  });
});

test('external import analysis uses the saved order dates and caps the initial period at 93 days',()=>{
  const now = new Date('2026-11-27T00:00:00Z');
  const fallback = {...analysisDates(now),channel:'all',scope:'live',dimension:'category',category_id:''};
  assert.deepEqual(analysisEntryFilters({scope:'demo',channel:'coupang',date_from:'2025-01-01',date_to:'2025-04-04'},now),
    {date_from:'2025-01-02',date_to:'2025-04-04',channel:'coupang',scope:'demo',dimension:'product',category_id:''});
  assert.deepEqual(analysisEntryFilters({scope:'demo',channel:'smartstore',date_from:'2025-02-30',date_to:'2025-02-27'},now),
    {...fallback,scope:'demo',channel:'smartstore',dimension:'product'});
  assert.deepEqual(analysisEntryFilters({scope:'demo',channel:['coupang','smartstore']},now),fallback);
});

test('daily totals preserve calendar gaps without inventing sales', () => {
  assert.deepEqual(dailyGoodsTotals('2026-10-31', '2026-11-02', [
    {date: '2026-11-01', goods_total: 29000, sold_units: 1},
  ]), [
    {date: '2026-10-31', goods_total: 0}, {date: '2026-11-01', goods_total: 29000}, {date: '2026-11-02', goods_total: 0},
  ]);
});

test('unavailable channels cannot be displayed as zero recorded sales', () => {
  const unavailable = {available: false, summary: null, rows: [], days: [], categories: []};
  assert.deepEqual(parseSalesAnalysis(unavailable), unavailable);
  assert.throws(() => parseSalesAnalysis({...unavailable, summary: {
    order_count: 0, sold_units: 0, goods_total: 0, shipping_total: 0, return_requested_units: 0,
  }}));
  assert.throws(() => parseSalesAnalysis({...unavailable, available: true}));
});

test('external demo results preserve unmatched rows, partial money and unavailable returns', () => {
  const values = {order_count: 2, sold_units: 3, goods_total: 6000, return_requested_units: null, missing_goods_count: 1};
  const raw = {available: true, summary: {...values, shipping_total: null, includes_external: true},
    rows: [{id: 'external-unmapped', label: 'SKU 미연결', detail: null, on_hand: null, ...values}],
    days: [{date: '2026-11-02', sold_units: 3, goods_total: 6000, missing_goods_count: 1}], categories: []};
  const report = parseSalesAnalysis(raw);
  assert.equal(report.summary?.includes_external, true);
  assert.equal(report.summary?.return_requested_units, null);
  assert.equal(report.rows[0].label, 'SKU 미연결');
  assert.equal(report.rows[0].missing_goods_count, 1);
  assert.deepEqual(dailyGoodsTotals('2026-11-02', '2026-11-02', report.days), [
    {date: '2026-11-02', goods_total: 6000, missing_goods_count: 1},
  ]);
  const unknown = parseSalesAnalysis({...raw, days: [{...raw.days[0], goods_total: null}]});
  assert.deepEqual(dailyGoodsTotals('2026-11-02', '2026-11-03', unknown.days), [
    {date: '2026-11-02', goods_total: null, missing_goods_count: 1}, {date: '2026-11-03', goods_total: 0},
  ]);
});

test('mapping parser preserves opaque external IDs and rejects duplicate external options', () => {
  const mapping = {id: 'mapping-id', channel: 'smartstore', external_product_id: '0000123',
    external_option_id: '', sku_id: 'sku-id', sku_code: 'SKU-01', product_name: '키링',
    option_label: '기본', version: 1, updated_at: '2026-11-23T00:00:00+00:00'};
  assert.deepEqual(parseChannelMappings({items: [{...mapping, private_field: 'ignored'}]}), {items: [mapping]});
  assert.throws(() => parseChannelMappings({items: [mapping, {...mapping, id: 'other'}]}));
});
