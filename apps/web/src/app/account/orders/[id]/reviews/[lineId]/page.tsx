import {OrderReviewEditor} from '@/components/order-reviews';
import {ShopHeader,ShopFooter} from '@/components/shop-shell';
export const metadata={title:'구매 리뷰 | RE:TAG',robots:{index:false,follow:false}};
export default async function Page({params,searchParams}:{params:Promise<{id:string;lineId:string}>;searchParams:Promise<{from?:string}>}){const {id,lineId}=await params;const fromReviews=(await searchParams).from==='reviews';return <><ShopHeader/><main id="main"><OrderReviewEditor key={id+lineId} orderId={id} lineId={lineId} fromReviews={fromReviews}/></main><ShopFooter/></>}
