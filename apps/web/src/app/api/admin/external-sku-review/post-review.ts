import {catalogProxy} from '@/lib/catalog-proxy';
import {parseReviewApprovals,parseReviewRows,reviewApiPath} from '@/lib/external-sku-review';

export function postReview(request:Request,channel:string|null,seller:string|null,action:string|null) {
  if ((channel !== 'smartstore' && channel !== 'coupang') || !seller || !/^\S{1,160}$/.test(seller) ||
      (action !== 'preview' && action !== 'approvals')) {
    return Response.json({error:'요청 경로를 확인해 주세요.'},{status:404});
  }
  const path = reviewApiPath({channel,seller_account_id:seller},action).slice(1);
  return catalogProxy(request,path,'POST',action === 'preview' ? parseReviewRows : parseReviewApprovals,65536);
}
