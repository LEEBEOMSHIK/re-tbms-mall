import {parseProductType,type ProductType} from './catalog.ts';
import {parseAdminReview,type PublicReview} from './reviews.ts';
export type OwnedReview=PublicReview&{version:number;hidden:boolean;deleted:boolean};
export type ReviewLine={product_type?:ProductType;line_id:string;product_id:string|null;product_name:string;color:string;size:string;eligible:boolean;reason:string|null;review:OwnedReview|null};
export type OrderReviews={order_id:string;lines:ReviewLine[]};
const obj=(v:unknown):Record<string,unknown>=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Invalid review context');return v as Record<string,unknown>};
const str=(v:unknown)=>{if(typeof v!=='string')throw Error('Invalid text');return v};
const uuid=(v:unknown)=>{const s=str(v);if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s))throw Error('Invalid identifier');return s};
export function parseOrderReviews(raw:unknown):OrderReviews{
 const v=obj(raw);if(!Array.isArray(v.lines)||v.lines.length>500)throw Error('Invalid lines');
 const lines=v.lines.map(raw=>{const l=obj(raw);if(typeof l.eligible!=='boolean'||(l.reason!==null&&typeof l.reason!=='string'))throw Error('Invalid eligibility');
  let review:OwnedReview|null=null;
  if(l.review!==null){const r=obj(l.review),parsed=parseAdminReview({...r,product_id:'',product_name:'',history:[]});review={id:uuid(parsed.id),rating:parsed.rating,body:parsed.body,author_label:parsed.author_label,created_at:parsed.created_at,updated_at:parsed.updated_at,reply:parsed.reply,version:parsed.version,hidden:parsed.hidden,deleted:parsed.deleted};if(review.deleted)throw Error('Deleted review');}
  return{product_type:parseProductType(l.product_type),line_id:uuid(l.line_id),product_id:l.product_id===null?null:str(l.product_id),product_name:str(l.product_name),color:str(l.color),size:str(l.size),eligible:l.eligible,reason:l.reason as string|null,review};
 });if(new Set(lines.map(l=>l.line_id)).size!==lines.length)throw Error('Duplicate lines');
 return{order_id:uuid(v.order_id),lines};
}

export type MyReviewItem={product_type?:ProductType;order_id:string|null;line_id:string|null;product_id:string;product_name:string;color:string;size:string;review:OwnedReview|null};
export function parseMyReviews(raw:unknown){const v=obj(raw);if(!['written','available'].includes(String(v.kind))||!Number.isSafeInteger(v.total)||Number(v.total)<0||!Number.isSafeInteger(v.page)||Number(v.page)<1||v.page_size!==20||!Array.isArray(v.items)||v.items.length>20)throw Error('Invalid my reviews');const items=v.items.map(x=>{const r=obj(x);const order_id=r.order_id===null?null:uuid(r.order_id),line_id=r.line_id===null?null:uuid(r.line_id);if((order_id===null)!==(line_id===null))throw Error('Invalid review target');let review:OwnedReview|null=null;if(r.review!==null){const p=parseAdminReview({...obj(r.review),product_id:'',product_name:'',history:[]});if(p.deleted)throw Error('Deleted review');review=p;}if(v.kind==='available'&&(!order_id||review)||v.kind==='written'&&!review)throw Error('Invalid review kind');return{product_type:parseProductType(r.product_type),order_id,line_id,product_id:uuid(r.product_id),product_name:str(r.product_name),color:str(r.color),size:str(r.size),review}});return{items,page_size:20,total:Number(v.total),page:Number(v.page),kind:v.kind as 'written'|'available'}}
