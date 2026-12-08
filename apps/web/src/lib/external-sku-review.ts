import type {ExternalChannel} from './sales-operations';

export const SKU_REVIEW_PATH = '/admin/sales-channels/review';
export const SKU_REVIEW_API = '/external-sku-review/demo';
export const SKU_REVIEW_PAGE_SIZE = 20;
export const reviewStatuses = {
  ready:'승인 가능', multiple_candidates:'후보 충돌', no_candidate:'후보 없음', missing_sku:'내부 SKU 없음',
  conflict:'기존 연결 충돌', already_linked:'연결 완료', missing_order:'품목 없음', no_evidence:'근거 없음',
} as const;

export type ReviewSeller = {channel:ExternalChannel; seller_account_id:string; item_count:number};
export type ReviewItemKey = {order_id:string; item_key:string};
export type ReviewEvidence = {id:number; version:number; external_product_id:string; external_option_id:string;
  candidate_ids:string[]; source:'synthetic_file'|'synthetic_api'; source_ref:string; recorded_at:string};
export type ReviewRow = ReviewItemKey & {status:keyof typeof reviewStatuses; evidence:ReviewEvidence|null;
  linked_sku_id:string|null; external_product_id:string|null; external_option_id:string|null};
export type Approval = ReviewItemKey & {id:number; evidence_id:number; manager_id:string; before_sku_id:string|null;
  after_sku_id:string; approved_at:string};
export type SkuLabels = Record<string, {product_name:string; sku_code:string}>;
export type ReviewRows = {items:ReviewRow[]; sku_labels:SkuLabels};

function object(value:unknown):Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid review response');
  return value as Record<string, unknown>;
}
function string(value:unknown):string {
  if (typeof value !== 'string') throw Error('Invalid review text');
  return value;
}
function integer(value:unknown, min=1):number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) throw Error('Invalid review number');
  return value;
}
function date(value:unknown) {
  const result = string(value);
  if (!Number.isFinite(Date.parse(result))) throw Error('Invalid review date');
  return result;
}
const nullableString = (value:unknown) => value === null ? null : string(value);
function array<T>(value:unknown, parse:(item:unknown)=>T) {
  if (!Array.isArray(value)) throw Error('Invalid review list');
  return value.map(parse);
}

export function parseReviewSellers(data:unknown) {
  return array(object(data).items, (value):ReviewSeller => {
    const row = object(value);
    if (row.channel !== 'smartstore' && row.channel !== 'coupang') throw Error('Invalid seller channel');
    return {channel:row.channel, seller_account_id:string(row.seller_account_id), item_count:integer(row.item_count)};
  });
}
function parseEvidence(value:unknown):ReviewEvidence {
  const row = object(value);
  if (row.source !== 'synthetic_file' && row.source !== 'synthetic_api') throw Error('Invalid evidence source');
  return {id:integer(row.id), version:integer(row.version), external_product_id:string(row.external_product_id),
    external_option_id:string(row.external_option_id), candidate_ids:array(row.candidate_ids,string),
    source:row.source, source_ref:string(row.source_ref), recorded_at:date(row.recorded_at)};
}
function parseRow(value:unknown):ReviewRow {
  const row = object(value);
  if (typeof row.status !== 'string' || !Object.hasOwn(reviewStatuses,row.status)) throw Error('Invalid review status');
  const status = row.status as ReviewRow['status'];
  const evidence = row.evidence === null ? null : parseEvidence(row.evidence);
  if (status === 'ready' && evidence?.candidate_ids.length !== 1) throw Error('Missing approval evidence');
  return {status, evidence, order_id:string(row.order_id), item_key:string(row.item_key),
    external_product_id:nullableString(row.external_product_id), external_option_id:nullableString(row.external_option_id),
    linked_sku_id:nullableString(row.linked_sku_id)};
}
function parseApproval(value:unknown):Approval {
  const row = object(value);
  return {id:integer(row.id), order_id:string(row.order_id), item_key:string(row.item_key),
    evidence_id:integer(row.evidence_id), manager_id:string(row.manager_id),
    before_sku_id:nullableString(row.before_sku_id), after_sku_id:string(row.after_sku_id), approved_at:date(row.approved_at)};
}
function parseSkuLabels(value:unknown):SkuLabels {
  return Object.fromEntries(Object.entries(object(value)).map(([id, raw]) => {
    const info = object(raw);
    return [id,{product_name:string(info.product_name), sku_code:string(info.sku_code)}];
  }));
}
export function parseReviewRows(value:unknown):ReviewRows {
  const data = object(value);
  const items = array(data.items,parseRow);
  if (new Set(items.map(reviewItemKey)).size !== items.length) throw Error('Duplicate review items');
  return {items, sku_labels:parseSkuLabels(data.sku_labels)};
}
export function parseReviewPage(value:unknown) {
  return {...parseReviewRows(value), total:integer(object(value).total,0)};
}
export function parseReviewApprovals(value:unknown) {
  return {approvals:array(object(value).approvals,parseApproval)};
}
export function parseReviewHistory(value:unknown) {
  const data = object(value);
  return {...parseReviewApprovals(data), candidate_changes:array(data.candidate_changes,parseEvidence),
    sku_labels:parseSkuLabels(data.sku_labels)};
}

export const reviewItemKey = (item:ReviewItemKey) => JSON.stringify([item.order_id,item.item_key]);
export const reviewSellerKey = (seller:ReviewSeller) => JSON.stringify([seller.channel,seller.seller_account_id]);
export const reviewItemInput = ({order_id,item_key}:ReviewItemKey) => ({order_id,item_key});
export function reviewHref(seller?:Pick<ReviewSeller,'channel'|'seller_account_id'>|ReviewSeller,
  action:'approve'|'history'|''='', offset=0) {
  const path = SKU_REVIEW_PATH + (action ? `/${action}` : '');
  if (!seller) return path;
  const query = new URLSearchParams({channel:seller.channel, seller:seller.seller_account_id});
  if (offset) query.set('offset',String(offset));
  return `${path}?${query}`;
}
export function reviewApiPath(seller:Pick<ReviewSeller,'channel'|'seller_account_id'>,
  action:'items'|'history'|'preview'|'approvals',query?:URLSearchParams) {
  const params = new URLSearchParams(query);
  params.set('seller_account_id',seller.seller_account_id);
  return `${SKU_REVIEW_API}/by-account/${seller.channel}/${action}?${params}`;
}
export const approvalInput = (items:ReviewRow[], selected:Set<string>) =>
  items.flatMap(item => selected.has(reviewItemKey(item)) && item.status === 'ready' && item.evidence ?
    [{...reviewItemInput(item), evidence_id:item.evidence.id}] : []);
