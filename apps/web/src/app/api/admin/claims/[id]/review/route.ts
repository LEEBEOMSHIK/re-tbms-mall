import {catalogProxy} from '@/lib/catalog-proxy';
import {claimUuid} from '@/lib/order-claims';
import {parseReviewWork} from '@/lib/return-review-work';

export const dynamic='force-dynamic';
async function review(request:Request,{params}:{params:Promise<{id:string}>}){
 const {id}=await params;
 if(!claimUuid.test(id))return Response.json({error:'접수를 찾을 수 없습니다.'},{status:404});
 return catalogProxy(request,'claims/'+id+'/review',request.method as 'GET'|'POST',raw=>{
  const result=parseReviewWork(raw);
  if(result.claim_id!==id)throw Error('Invalid review');
  return result;
 },8000);
}
export {review as GET,review as POST};
