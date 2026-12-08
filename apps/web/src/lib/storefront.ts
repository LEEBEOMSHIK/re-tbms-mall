import {parseProductType,type ProductType} from './catalog.ts';
import {productColorLabel} from './product-option-labels.ts';
import {productSizeLabel} from './product-option-labels.ts';
import {parseProductDetails,type ProductDetails} from './product-details.ts';
import {adminAuthFetch} from './admin-auth-fetch.ts';
import {parsePricing,type Pricing} from './pricing.ts';
import {parseReviewSummary,type ReviewSummary} from './reviews.ts';
export type Category = { product_type?:ProductType; id:string; name:string; parent_id?:string|null };
export type Product = Pricing & {product_type?:ProductType;details?:ProductDetails;review_summary:ReviewSummary;id:string;name:string;category_id:string;price:number|null;image:string;color:string;description:string;sold_out:boolean;options:Array<{id:string;color:string;size:string;available:boolean}>;images:Array<{id:string;kind:'model'|'garment';name:string;alt:string;url:string}>;publication_status?:'draft'|'published'|'paused'};
export type Section={id:string;title:string;subtitle:string;kind:'category'|'collection';product_ids:string[];enabled:boolean};
export type HeroSlide={id:string;section_id:string;product_id:string;title:string;subtitle:string;enabled:boolean};
export type Storefront={revision:number;hero_enabled:boolean;hero_slides:HeroSlide[]|null;categories:Category[];products:Product[];sections:Section[]};
const record=(v:unknown):Record<string,unknown>=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Invalid object');return v as Record<string,unknown>;};
const text=(v:unknown)=>{if(typeof v!=='string')throw Error('Invalid text');return v;};
const unique=(ids:string[])=>new Set(ids).size===ids.length;
export function imagePath(path:string,productId:string){return path===''||new RegExp(`^/api/v1/products/${productId.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}/images/[a-zA-Z0-9_-]+$`).test(path);}
export function shopImage(path:string){return path.replace('/api/v1/products/','/api/shop/products/');}
export function parsePublicProduct(value:unknown):Product {
 const p=record(value),id=text(p.id);if(!/^[a-zA-Z0-9_-]+$/.test(id)||!Array.isArray(p.options)||!Array.isArray(p.images)||typeof p.sold_out!=='boolean'||!(p.price===null||(Number.isSafeInteger(p.price)&&Number(p.price)>=0)))throw Error('Invalid product');
 const image=text(p.image);if(!imagePath(image,id))throw Error('Invalid image');
 const options=p.options.map(v=>{const o=record(v);if(typeof o.available!=='boolean')throw Error('Invalid option');return{id:text(o.id),color:text(o.color),size:text(o.size),available:o.available};});
 const images=p.images.map(v=>{const i=record(v),url=text(i.url);if(!['model','garment'].includes(String(i.kind))||!url||!imagePath(url,id))throw Error('Invalid image');return{id:text(i.id),kind:i.kind as 'model'|'garment',name:text(i.name),alt:text(i.alt),url};});
 if(!unique(options.map(o=>o.id))||!unique(images.map(i=>i.id)))throw Error('Duplicate item');
 return{product_type:parseProductType(p.product_type),...parsePricing(p),details:parseProductDetails(p.details),review_summary:parseReviewSummary(p.review_summary),id,name:text(p.name),category_id:text(p.category_id),price:p.price as number|null,image,color:text(p.color),description:text(p.description),sold_out:p.sold_out,options,images,...(['draft','published','paused'].includes(String(p.publication_status))?{publication_status:p.publication_status as Product['publication_status']}:{})};
}
export function parsePublicCatalog(value:unknown){const r=record(value);if(!Array.isArray(r.categories)||!Array.isArray(r.products))throw Error('Invalid catalog');const categories=r.categories.map(v=>{const c=record(v);return{product_type:parseProductType(c.product_type),id:text(c.id),name:text(c.name),parent_id:c.parent_id==null?null:text(c.parent_id)};});const products=r.products.map(parsePublicProduct);if(!unique(categories.map(c=>c.id))||!unique(products.map(p=>p.id))||products.some(p=>!categories.some(c=>c.id===p.category_id)))throw Error('Invalid relations');return{categories,products};}
function parseHeroSlides(value:unknown):HeroSlide[]|null {
 if(value===undefined||value===null)return null;
 if(!Array.isArray(value)||value.length>20)throw Error('Invalid hero slides');
 const slides=value.map(item=>{
  const s=record(item), id=text(s.id), section_id=text(s.section_id), product_id=text(s.product_id), title=text(s.title), subtitle=text(s.subtitle);
  const validId=/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
  if(!validId.test(id)||!validId.test(section_id)||!product_id||Array.from(product_id).length>80||!title.trim()||Array.from(title).length>80||Array.from(subtitle).length>200||typeof s.enabled!=='boolean')throw Error('Invalid hero slide');
  return {id,section_id,product_id,title,subtitle,enabled:s.enabled};
 });
 if(!unique(slides.map(s=>s.id)))throw Error('Duplicate hero slide');
 return slides;
}
export function parseStorefront(value:unknown):Storefront{const r=record(value),catalog=parsePublicCatalog(r);if(!Number.isSafeInteger(r.revision)||Number(r.revision)<0||!Array.isArray(r.sections))throw Error('Invalid storefront');const heroEnabled=r.hero_enabled===undefined?true:r.hero_enabled;if(typeof heroEnabled!=='boolean')throw Error('Invalid hero visibility');const sections=r.sections.map(v=>{const s=record(v);if(!['category','collection'].includes(String(s.kind))||typeof s.enabled!=='boolean'||!Array.isArray(s.product_ids)||s.product_ids.some(id=>typeof id!=='string'||!catalog.products.some(p=>p.id===id))||!unique(s.product_ids))throw Error('Invalid section');return{id:text(s.id),title:text(s.title),subtitle:text(s.subtitle),kind:s.kind as Section['kind'],enabled:s.enabled,product_ids:s.product_ids as string[]};});if(!unique(sections.map(s=>s.id)))throw Error('Duplicate section');return{revision:Number(r.revision),hero_enabled:heroEnabled,hero_slides:parseHeroSlides(r.hero_slides),...catalog,sections};}
export function visibleSections(data:Storefront,category:string){return data.sections.filter(s=>s.enabled).map(s=>({...s,products:s.product_ids.map(id=>data.products.find(p=>p.id===id)!).filter(p=>p&&(category==='all'||p.category_id===category||data.categories.find(c=>c.id===p.category_id)?.parent_id===category))})).filter(s=>s.products.length);}
export function moveItem<T>(items:T[],index:number,direction:number):T[]{const target=index+direction;if(index<0||index>=items.length||target<0||target>=items.length)return [...items];const result=[...items];[result[index],result[target]]=[result[target],result[index]];return result;}
export type Failure='auth'|'conflict'|'validation'|'unavailable'|'invalid-response';
export async function requestStorefront(options:{admin?:boolean;save?:Pick<Storefront,'revision'|'sections'>&Partial<Pick<Storefront,'hero_enabled'|'hero_slides'>>;fetcher?:typeof fetch;signal?:AbortSignal}={}):Promise<{ok:true;data:Storefront}|{ok:false;reason:Failure}>{try{const response=await(options.fetcher||adminAuthFetch)(options.admin?'/api/admin/storefront':'/api/shop/storefront',{method:options.save?'PUT':'GET',cache:'no-store',credentials:'same-origin',signal:options.signal||AbortSignal.timeout(10000),headers:options.save?{'Content-Type':'application/json'}:{},...(options.save?{body:JSON.stringify(options.save)}:{})});if(!response.ok)return{ok:false,reason:response.status===401?'auth':response.status===409?'conflict':response.status===422?'validation':'unavailable'};try{return{ok:true,data:parseStorefront(await response.json())};}catch{return{ok:false,reason:'invalid-response'};}}catch{return{ok:false,reason:'unavailable'};}}
export const priceLabel=(price:number|null)=>price===null?'':`${price.toLocaleString('ko-KR')}원`;
export type ShopFilters={product_type?:string;q:string;category:string;color:string;size:string;stock:string;sort:string};
export function filterProducts(products:Product[],categories:Category[],filters:ShopFilters){return products.filter(p=>(!filters.product_type||(p.product_type??'apparel')===filters.product_type)&&(!filters.q||`${p.name} ${p.description}`.toLocaleLowerCase().includes(filters.q.trim().toLocaleLowerCase()))&&(!filters.category||p.category_id===filters.category||categories.find(c=>c.id===p.category_id)?.parent_id===filters.category)&&((!filters.color&&!filters.size&&filters.stock!=='available')||p.options.some(o=>(!filters.color||productColorLabel(o.color,p.product_type)===productColorLabel(filters.color,p.product_type))&&(!filters.size||productSizeLabel(o.size,p.product_type)===productSizeLabel(filters.size,p.product_type))&&(filters.stock!=='available'||o.available)))).sort((a,b)=>filters.sort==='name'?a.name.localeCompare(b.name,'ko'):0);}
