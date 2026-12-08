export const reviewFilters={open:'검토 대기',mine:'내 담당',unassigned:'미배정'} as const;
export type ReviewFilter=keyof typeof reviewFilters;
export type Reviewer={id:string;name:string;role:'owner'|'support'};
export type ReviewSummary={kind:'freight'|'refund'|null;reason:string|null;assignee:Reviewer|null;group_size:number};
export type ReviewEvent={id:string;action:'assign'|'evidence';note:string;actor_name:string;assignee_name:string|null;recorded_at:string};
export type ReviewWork=ReviewSummary&{claim_id:string;case_id:string;version:number;claim_version:number;order_number:string;product_name:string;reviewers:Reviewer[];events:ReviewEvent[]};

function object(value:unknown):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid return review');
 return value as Record<string,unknown>;
}
function string(value:unknown,max:number){
 if(typeof value!=='string'||value.length>max)throw Error('Invalid return review text');
 return value;
}
function identifier(value:unknown){
 const id=string(value,36);
 if(!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id))throw Error('Invalid return review ID');
 return id;
}
function reviewer(value:unknown):Reviewer{
 const v=object(value);
 if(v.role!=='owner'&&v.role!=='support')throw Error('Invalid reviewer role');
 return {id:identifier(v.id),name:string(v.name,100),role:v.role};
}
export function parseReviewSummary(raw:unknown):ReviewSummary{
 const v=object(raw);
 if(v.kind!==null&&v.kind!=='freight'&&v.kind!=='refund')throw Error('Invalid review type');
 const reason=v.reason===null?null:string(v.reason,48);
 if(Boolean(reason)!==Boolean(v.kind)||reason&&!/^[a-z_]+$/.test(reason))throw Error('Invalid review reason');
 const group_size=v.group_size??1;
 if(!validVersion(group_size,1)||group_size>50)throw Error('Invalid review group size');
 return {kind:v.kind,reason,assignee:v.assignee===null?null:reviewer(v.assignee),group_size};
}
export function parseReviewWork(raw:unknown):ReviewWork{
 const v=object(raw),version=v.version,claim_version=v.claim_version;
 if(!validVersion(version,0)||!validVersion(claim_version,1)||!Array.isArray(v.reviewers))throw Error('Invalid review');
 return {...parseReviewSummary(v),claim_id:identifier(v.claim_id),case_id:identifier(v.case_id),version,claim_version,
  order_number:string(v.order_number,100),product_name:string(v.product_name,300),reviewers:v.reviewers.map(reviewer),events:parseReviewEvents(v.events)};
}
function validVersion(value:unknown,min:number):value is number{
 return typeof value==='number'&&Number.isSafeInteger(value)&&value>=min;
}
export function parseReviewEvents(value:unknown):ReviewEvent[]{
 if(!Array.isArray(value)||value.length>20)throw Error('Invalid review history');
 return value.map(raw=>{
   const event=object(raw),recorded_at=string(event.recorded_at,64);
   if((event.action!=='assign'&&event.action!=='evidence')||!Number.isFinite(Date.parse(recorded_at)))throw Error('Invalid review event');
   return {id:identifier(event.id),action:event.action,note:string(event.note,500),actor_name:string(event.actor_name,100),assignee_name:event.assignee_name===null?null:string(event.assignee_name,100),recorded_at};
  });
}
