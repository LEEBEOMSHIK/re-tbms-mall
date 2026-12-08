import {ReturnReviewEditor} from '@/components/return-review-editor';
import {requireAdminSession} from '@/lib/admin-session';

export const metadata={title:'반품 검토 기록 | RE:TAG',robots:{index:false,follow:false}};
export default async function Page({params}:{params:Promise<{id:string}>}){
 await requireAdminSession();
 const {id}=await params;
 return <main id="main"><ReturnReviewEditor claimId={id}/></main>;
}
