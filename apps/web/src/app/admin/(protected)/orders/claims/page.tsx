import {OrderClaims} from '@/components/order-claims';
import {requireAdminSession} from '@/lib/admin-session';
import {reviewFilters,type ReviewFilter} from '@/lib/return-review-work';
export const metadata={title:'반품·교환 | RE:TAG',robots:{index:false,follow:false}};
export default async function Page({searchParams}:{searchParams:Promise<{order_id?:string;review?:string}>}){
 await requireAdminSession();
 const {order_id,review}=await searchParams;
 const initialReview=review&&Object.hasOwn(reviewFilters,review)?review as ReviewFilter:'';
 return <main id="main"><OrderClaims admin mode="list" orderId={order_id} initialReview={initialReview}/></main>;
}
