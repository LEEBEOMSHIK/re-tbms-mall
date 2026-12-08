export const channelLabels = {all: '전체 채널', storefront: '자사몰', smartstore: '네이버 스마트스토어', coupang: '쿠팡'} as const;
export type ChannelFilter = keyof typeof channelLabels;
export type ExternalChannel = 'smartstore' | 'coupang';
export const dimensions = {category: '카테고리', product: '상품', sku: '상품 옵션 (SKU)', channel: '판매 채널'} as const;
export type AnalysisFilters = {
  date_from: string; date_to: string; channel: ChannelFilter;
  scope: 'live' | 'demo'; dimension: keyof typeof dimensions; category_id: string;
};

const KOREA_DAY = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'});
export function analysisDates(now = new Date()) {
  const date_to = KOREA_DAY.format(now);
  const first = new Date(date_to + 'T00:00:00Z');
  first.setUTCDate(first.getUTCDate() - 29);
  return {date_from: first.toISOString().slice(0, 10), date_to};
}

export const SALES_ANALYSIS_PATH = '/admin/sales-analysis';

export function analysisEntryFilters(query:Record<string,string|string[]|undefined>,now = new Date()):AnalysisFilters {
  const {scope,channel,date_from,date_to} = query;
  const defaults = analysisDates(now);
  if (scope !== 'demo' || (channel !== 'smartstore' && channel !== 'coupang')) {
    return {...defaults,scope:'live',channel:'all',dimension:'category',category_id:''};
  }
  const filters:AnalysisFilters = {...defaults,scope,channel,dimension:'product',category_id:''};
  try {
    const first = date(date_from);
    const last = date(date_to);
    if (first > last) return filters;
    const earliest = new Date(last+'T00:00:00Z');
    earliest.setUTCDate(earliest.getUTCDate()-92);
    const earliestDay = earliest.toISOString().slice(0,10);
    return {...filters,date_from:first < earliestDay ? earliestDay : first,date_to:last};
  } catch {return filters;}
}

export function demoAnalysisHref(channel:ExternalChannel,period?:{date_from:string;date_to:string}) {
  return `${SALES_ANALYSIS_PATH}?${new URLSearchParams({scope:'demo',channel,...period})}`;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid response object');
  return value as Record<string, unknown>;
}
function label(value: unknown, allowEmpty = false): string {
  if (typeof value !== 'string' || (!allowEmpty && !value.trim())) throw Error('Invalid text');
  return value;
}
function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw Error('Invalid count or amount');
  return value;
}
const optionalCount = (value: unknown) => value === null ? null : count(value);
function date(value: unknown) {
  const text = label(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || new Date(text + 'T00:00:00Z').toISOString().slice(0, 10) !== text) throw Error('Invalid day');
  return text;
}
function list<T>(value: unknown, parse: (row: unknown) => T): T[] {
  if (!Array.isArray(value)) throw Error('Invalid list');
  return value.map(parse);
}
function uniques<T>(items: T[], key: (item: T) => string) {
  if (new Set(items.map(key)).size !== items.length) throw Error('Duplicate response identifiers');
  return items;
}
function salesValues(value: Record<string, unknown>) {
  return {order_count: count(value.order_count), sold_units: count(value.sold_units),
    goods_total: optionalCount(value.goods_total),
    return_requested_units: optionalCount(value.return_requested_units),
    missing_goods_count: value.missing_goods_count === undefined ? 0 : count(value.missing_goods_count)};
}

export function parseSalesAnalysis(raw: unknown) {
  const value = record(raw);
  const rows = uniques(list(value.rows, (rawRow) => {
    const row = record(rawRow);
    return {id: label(row.id), label: label(row.label), detail: row.detail === null ? '' : label(row.detail, true),
      ...salesValues(row), on_hand: row.on_hand === null ? null : count(row.on_hand)};
  }), row => row.id);
  const days = uniques(list(value.days, rawDay => {
    const day = record(rawDay);
    return {date: date(day.date), sold_units: count(day.sold_units), goods_total: optionalCount(day.goods_total),
      ...(day.missing_goods_count === undefined ? {} : {missing_goods_count: count(day.missing_goods_count)})};
  }), day => day.date);
  const categories = uniques(list(value.categories, rawCategory => {
    const category = record(rawCategory);
    return {id: label(category.id), name: label(category.name)};
  }), category => category.id);
  if (value.available === false && value.summary === null && !rows.length && !days.length) {
    return {available: false, summary: null, rows, days, categories};
  }
  if (value.available !== true) throw Error('Invalid channel availability');
  const summary = record(value.summary);
  if (summary.includes_external !== undefined && typeof summary.includes_external !== 'boolean') throw Error('Invalid external scope');
  return {available: true, summary: {...salesValues(summary),
    includes_external: summary.includes_external === true,
    shipping_total: summary.shipping_total === null ? null : count(summary.shipping_total)}, rows, days, categories};
}
export type SalesAnalysis = ReturnType<typeof parseSalesAnalysis>;

export function dailyGoodsTotals(dateFrom: string, dateTo: string, days: SalesAnalysis['days']) {
  const totals = new Map(days.map(day => [day.date, day]));
  const result: {date: string; goods_total: number | null; missing_goods_count?: number}[] = [];
  const current = new Date(dateFrom + 'T00:00:00Z');
  const end = new Date(dateTo + 'T00:00:00Z');
  while (current <= end && result.length < 93) {
    const key = current.toISOString().slice(0, 10);
    const day = totals.get(key);
    result.push({date: key, goods_total: day ? day.goods_total : 0,
      ...(day?.missing_goods_count ? {missing_goods_count: day.missing_goods_count} : {})});
    current.setUTCDate(current.getUTCDate() + 1);
  }
  return result;
}

export function parseChannelMapping(raw: unknown) {
  const value = record(raw);
  if (value.channel !== 'smartstore' && value.channel !== 'coupang') throw Error('Invalid channel');
  const channel: ExternalChannel = value.channel;
  const updated_at = label(value.updated_at);
  if (!Number.isFinite(Date.parse(updated_at))) throw Error('Invalid update time');
  return {id: label(value.id), channel, external_product_id: label(value.external_product_id),
    external_option_id: label(value.external_option_id, true), sku_id: label(value.sku_id),
    sku_code: label(value.sku_code), product_name: label(value.product_name),
    option_label: label(value.option_label, true), version: count(value.version), updated_at};
}
export function parseChannelMappings(raw: unknown) {
  const items = uniques(list(record(raw).items, parseChannelMapping), item => item.id);
  return {items: uniques(items, item => JSON.stringify([item.channel, item.external_product_id, item.external_option_id]))};
}
export type ChannelMapping = ReturnType<typeof parseChannelMapping>;
