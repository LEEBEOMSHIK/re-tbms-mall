import type {ExternalChannel} from './sales-operations';

export const IMPORTS_PATH = '/admin/sales-channels/imports';
export const IMPORTS_API = '/demo-order-imports';
export const XLSX_LIMIT = 8 * 1024 * 1024;
export const XLSX_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const importSampleFilename = (channel:ExternalChannel) => `synthetic-${channel}-orders.xlsx`;
export const importStatuses = {inserted:'신규 반영',updated:'갱신',duplicate:'중복',invalid:'오류 제외',conflict:'충돌 보류',stale:'이전 자료'} as const;
export const previewStatuses = {...importStatuses,inserted:'신규 예정',updated:'갱신 예정',invalid:'오류'} as const;
export type ImportStatus = keyof typeof importStatuses;
export const idPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
export const previewTokenPattern = /^[a-f0-9]{64}$/;

const reasons:Record<string,string> = {
  invalid_identifier:'주문번호·품목번호·상품·옵션 코드는 문자 셀로 입력해 주세요.',
  invalid_amount:'원화 상품금액을 0 이상의 정수로 입력해 주세요. 천 단위 쉼표도 확인해 주세요.',
  invalid_quantity:'수량을 1 이상의 정수로 입력해 주세요.',
  invalid_order_time:'주문일시를 확인해 주세요.',
  unsupported_status:'합성 양식에서 지원하는 주문 상태를 입력해 주세요.',
  formula_cell:'수식을 계산된 값으로 바꿔 주세요.',
  conflicting_codes:'같은 주문 품목에 서로 다른 상품·옵션 코드가 있습니다.',
  conflicting_snapshot:'같은 주문 품목의 수량·금액 또는 상태가 다릅니다.',
  older_snapshot:'이미 받은 자료보다 이전 시점의 품목입니다.',
  invalid_row:'이 행의 필수 입력을 확인해 주세요.',
};

export const importFileErrors = {
  invalid_xlsx:'읽을 수 있는 .xlsx 파일을 선택해 주세요.',
  invalid_headers:'필수 열이 없거나 중복되어 있습니다. 선택한 판매 채널의 합성 엑셀 양식을 확인해 주세요.',
  unsupported_xlsx:'암호를 해제하고 .xlsx 형식으로 다시 저장해 주세요.',
  xlsx_too_large:'8MB 이하의 합성 엑셀 파일을 선택해 주세요.',
  too_many_rows:'파일 한 개당 5,000행까지 가져올 수 있습니다.',
} as const;

const defaultReasons:Record<ImportStatus,string> = {
  inserted:'새 합성 품목을 저장했습니다.',updated:'기존 합성 품목을 갱신했습니다.',duplicate:'같은 내용이 이미 반영되어 있습니다.',
  invalid:'이 행의 입력을 확인해 주세요.',conflict:'기존 값과 달라 반영을 보류했습니다.',stale:'이전 상태의 자료입니다.',
};

export type ImportRow = {row:number;status:ImportStatus;reason:string|null};
type ImportOutcome = {channel:ExternalChannel;seller_account_id:string;
  summary:Record<ImportStatus|'total',number>};
export type ImportRun = ImportOutcome & {id:string;created_at:string};
export type ImportRunDetails = ImportRun & {rows:ImportRow[];order_period?:{date_from:string;date_to:string}};
export type ImportPreview = ImportOutcome & {preview_token:string;rows:ImportRow[]};
export type DemoImportFormat = {columns:string[];text_columns:string[];optional_values:string[];header_rows:1|2;statuses:string[]};
export type DemoImportFormats = Record<ExternalChannel,DemoImportFormat>;
export type ImportHeaderIssues = {row:1|2|null;missing:string[];duplicate:string[]};

function object(value:unknown):Record<string,unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid import response');
  return value as Record<string,unknown>;
}
function count(value:unknown, min=0) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) throw Error('Invalid import count');
  return value;
}

export function parseImportHeaderIssues(value:unknown):ImportHeaderIssues|null {
  if (!value || typeof value !== 'object') return null;
  const {row,missing,duplicate} = value as Record<string,unknown>;
  const isColumnList = (list:unknown):list is string[] => Array.isArray(list) && list.length<=64 &&
    list.every(name=>typeof name === 'string' && name.trim() && name.length<=120) && new Set(list).size===list.length;
  if ((row !== null && row !== 1 && row !== 2) || !isColumnList(missing) || !isColumnList(duplicate) ||
      (!missing.length && !duplicate.length) || (row === null && duplicate.length>0) ||
      missing.some(name=>duplicate.includes(name))) return null;
  return {row,missing,duplicate};
}

export function parseDemoImportFormats(value:unknown):DemoImportFormats {
  const values = object(value);
  const parse = (input:unknown):DemoImportFormat=>{
    const raw = object(input);
    const strings = (list:unknown):string[]=>{
      if (!Array.isArray(list) || list.some(item=>typeof item !== 'string' || !item.trim()) ||
          new Set(list).size !== list.length) throw Error('Invalid import format');
      return list;
    };
    const columns = strings(raw.columns);
    const text_columns = strings(raw.text_columns);
    const optional_values = strings(raw.optional_values);
    const statuses = strings(raw.statuses);
    const {header_rows} = raw;
    if (!columns.length || !statuses.length || (header_rows !== 1 && header_rows !== 2) ||
        [...text_columns,...optional_values].some(column=>!columns.includes(column))) throw Error('Invalid import format');
    return {columns,text_columns,optional_values,header_rows,statuses};
  };
  return {smartstore:parse(values.smartstore),coupang:parse(values.coupang)};
}
function parseImportOutcome(raw:Record<string,unknown>):ImportOutcome {
  const {channel,seller_account_id} = raw;
  if ((channel !== 'smartstore' && channel !== 'coupang') ||
      typeof seller_account_id !== 'string' || !/^\S{1,160}$/.test(seller_account_id)) throw Error('Invalid import details');
  const totals = object(raw.summary);
  const counts = Object.entries(importStatuses).map(([key])=>[key,count(totals[key])] as const);
  const total = count(totals.total);
  if (counts.reduce((sum,[,number])=>sum+number,0) !== total) throw Error('Invalid import totals');
  const summary = {total,...Object.fromEntries(counts)} as ImportOutcome['summary'];
  return {channel,seller_account_id,summary};
}

export function parseImportRun(value:unknown):ImportRun {
  const raw = object(value);
  const {id,created_at} = raw;
  if (typeof id !== 'string' || !idPattern.test(id) ||
      typeof created_at !== 'string' || !Number.isFinite(Date.parse(created_at))) throw Error('Invalid import details');
  return {...parseImportOutcome(raw),id,created_at};
}

export function parseImportList(value:unknown) {
  const raw = object(value);
  if (!Array.isArray(raw.items)) throw Error('Invalid import list');
  return {items:raw.items.map(parseImportRun),total:count(raw.total)};
}

function parseRows(value:unknown,summary:ImportOutcome['summary']):ImportRow[] {
  if (!Array.isArray(value) || value.length !== summary.total) throw Error('Invalid import rows');
  const rows = value.map((value):ImportRow=>{
    const {row,status,reason} = object(value);
    if (typeof status !== 'string' || !Object.hasOwn(importStatuses,status) ||
        (reason !== null && typeof reason !== 'string')) throw Error('Invalid row status');
    return {row:count(row,1),status:status as ImportStatus,reason};
  });
  const byStatus = rows.reduce((counts,row)=>counts.set(row.status,(counts.get(row.status)??0)+1),new Map<ImportStatus,number>());
  if (new Set(rows.map(row=>row.row)).size !== rows.length ||
      Object.keys(importStatuses).some(status=>summary[status as ImportStatus] !== (byStatus.get(status as ImportStatus)??0))) {
    throw Error('Invalid import row totals');
  }
  return rows;
}

export function parseImportDetails(value:unknown):ImportRunDetails {
  const raw = object(value);
  const run = parseImportRun(raw);
  const rows = parseRows(raw.rows,run.summary);
  if (raw.order_period === undefined) return {...run,rows};
  const {date_from,date_to} = object(raw.order_period);
  if (typeof date_from !== 'string' || typeof date_to !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date_from) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date_to) || date_from>date_to) throw Error('Invalid import order period');
  return {...run,rows,order_period:{date_from,date_to}};
}

export function parseImportPreview(value:unknown):ImportPreview {
  const raw = object(value);
  const {preview_token} = raw;
  if (typeof preview_token !== 'string' || !previewTokenPattern.test(preview_token)) throw Error('Invalid import preview');
  const outcome = parseImportOutcome(raw);
  return {...outcome,preview_token,rows:parseRows(raw.rows,outcome.summary)};
}

export function importReason(row:ImportRow,preview=false) {
  if (row.reason && Object.hasOwn(reasons,row.reason)) return reasons[row.reason];
  if (preview) {
    if (row.status === 'inserted') return '새로 저장할 합성 품목입니다.';
    if (row.status === 'updated') return '저장하면 기존 합성 품목을 갱신합니다.';
    if (row.status === 'duplicate') return '기존 내역 또는 이 파일에 동일한 내용이 있습니다.';
  }
  return defaultReasons[row.status];
}

export function formatImportErrorsCsv(rows:readonly ImportRow[]):string|null {
  const errors = rows.filter(row=>row.status === 'invalid');
  if (!errors.length) return null;
  const lines = errors.map(row=>`${row.row},"${importReason(row,true).replaceAll('"','""')}"`);
  return `\uFEFF엑셀 행 번호,사유\r\n${lines.join('\r\n')}\r\n`;
}

export function downloadImportBlob(blob:Blob,filename:string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  // Give the browser time to consume the download URL.
  window.setTimeout(()=>URL.revokeObjectURL(url),60_000);
}

export function importInputHref(run:Pick<ImportRun,'channel'|'seller_account_id'>) {
  return `${IMPORTS_PATH}/new?${new URLSearchParams({channel:run.channel,seller:run.seller_account_id})}`;
}
