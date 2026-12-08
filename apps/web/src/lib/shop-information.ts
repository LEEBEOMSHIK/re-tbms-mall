export const policyLabels = {
  terms: '이용약관', privacy: '개인정보처리방침', shipping: '배송 안내', returns: '교환·반품 안내',
} as const;
export const informationLabels = {company:'사업자·고객센터 정보', ...policyLabels} as const;
export type PolicyKey = keyof typeof policyLabels;
export type InformationKey = keyof typeof informationLabels;
export const informationKeys = Object.keys(informationLabels) as InformationKey[];
export const policyKeys = Object.keys(policyLabels) as PolicyKey[];

export const companyFields = {
  business_name: {label:'상호', max:120}, representative: {label:'대표자', max:80},
  registration_number: {label:'사업자등록번호', max:40}, commerce_number: {label:'통신판매업 신고번호', max:80},
  address: {label:'사업장 주소', max:400}, privacy_contact: {label:'개인정보 보호 담당자', max:120},
  phone: {label:'고객센터 전화', max:40}, email: {label:'이메일', max:254}, hours: {label:'상담 시간', max:160},
} as const;
export type CompanyField = keyof typeof companyFields;
export type Company = Record<CompanyField,string>;
export const businessFields: CompanyField[] = ['business_name','representative','registration_number','commerce_number','address','privacy_contact'];
export const contactFields: CompanyField[] = ['phone','email','hours'];
const companyKeys = [...businessFields, ...contactFields];
export const emptyCompany = () => Object.fromEntries(companyKeys.map(name=>[name,''])) as Company;
export const POLICY_LIMIT = 12000;
export const INFORMATION_ADMIN = '/admin/site/shop-information';
export type Content<K extends InformationKey = InformationKey> = K extends 'company' ? Company : {body:string};
export type PublishedInformation<K extends InformationKey> = {content:Content<K>|null; published_at:string|null};
export type CheckoutPolicyNotice = {key:PolicyKey; revision:number; published_at:string; body:string};
export type InformationState<K extends InformationKey = InformationKey> = {
  key:K; revision:number; draft:Content<K>; published:Content<K>|null; published_revision:number|null; published_at:string|null;
};

export function isInformationKey(value: string): value is InformationKey { return Object.hasOwn(informationLabels,value); }
export function isPolicyKey(value: string): value is PolicyKey { return Object.hasOwn(policyLabels,value); }

function object(value:unknown,keys:readonly string[]) {
  if (!value || typeof value!=='object' || Array.isArray(value)) throw Error('Invalid information object');
  const v=value as Record<string,unknown>;
  if (Object.keys(v).length!==keys.length || keys.some(key=>!Object.hasOwn(v,key))) throw Error('Invalid information fields');
  return v;
}

function content<K extends InformationKey>(key:K,value:unknown):Content<K> {
  const keys=key==='company'?companyKeys:['body'];
  const v=object(value,keys);
  for (const name of keys) {
    const text=v[name];
    const limit=key==='company'?companyFields[name as CompanyField].max:POLICY_LIMIT;
    if (typeof text!=='string' || [...text].length>limit) throw Error('Invalid information text');
  }
  return v as Content<K>;
}

function date(value:unknown) {
  if (value===null) return null;
  if (typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}T/.test(value) || !Number.isFinite(Date.parse(value))) throw Error('Invalid date');
  return value;
}

function revision(value:unknown) {
  if (typeof value!=='number' || !Number.isSafeInteger(value) || value<0) throw Error('Invalid revision');
  return value;
}

export function parsePublishedInformation<K extends InformationKey>(key:K,value:unknown):PublishedInformation<K> {
  const v=object(value,['content','published_at']);
  const published_at=date(v.published_at);
  if ((published_at===null)!==(v.content===null)) throw Error('Incomplete publication');
  return {content:v.content===null?null:content(key,v.content),published_at};
}

export function parseInformationState<K extends InformationKey>(key:K,value:unknown):InformationState<K> {
  const v=object(value,['key','revision','draft','published','published_revision','published_at']);
  if (key!==v.key) throw Error('Invalid information key');
  const current=revision(v.revision);
  const published_revision=v.published_revision===null?null:revision(v.published_revision);
  const publication=parsePublishedInformation(key,{content:v.published,published_at:v.published_at});
  if ((published_revision===null)!==(publication.content===null) || (published_revision!==null && (published_revision<1 || published_revision>current))) throw Error('Inconsistent publication revision');
  return {key,revision:current,draft:content(key,v.draft),published:publication.content,published_at:publication.published_at,published_revision};
}

export function parseInformationList(value:unknown) {
  const {items}=object(value,['items']);
  if (!Array.isArray(items) || items.length!==informationKeys.length) throw Error('Invalid information list');
  return informationKeys.map(key=>parseInformationState(key,items.find(item=>item?.key===key)));
}

export function parseCheckoutPolicyNotices(value:unknown): CheckoutPolicyNotice[] {
  const {items}=object(value,['items']);
  if (!Array.isArray(items) || items.length>policyKeys.length) throw Error('Invalid checkout notices');
  const seen=new Set<PolicyKey>();
  return items.map(item=>{
    const v=object(item,['key','revision','published_at','body']);
    if (typeof v.key!=='string' || !isPolicyKey(v.key) || seen.has(v.key)) throw Error('Invalid checkout notice key');
    const published_at=date(v.published_at);
    const id=revision(v.revision);
    const {body}=content(v.key,{body:v.body});
    if (id<1 || !published_at || !body.trim()) throw Error('Incomplete checkout notice');
    seen.add(v.key);
    return {key:v.key,revision:id,published_at,body};
  });
}

export const informationDate=(value:string)=>new Intl.DateTimeFormat('ko-KR',{dateStyle:'medium',timeZone:'Asia/Seoul'}).format(new Date(value));
