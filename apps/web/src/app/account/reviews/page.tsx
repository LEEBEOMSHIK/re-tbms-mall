import {ShopHeader,ShopFooter} from '@/components/shop-shell';
import {MyReviews} from '@/components/my-reviews';
export const metadata={title:'나의 리뷰 | RE:TAG',robots:{index:false,follow:false}};
export default function Page(){return <><ShopHeader/><main id="main"><MyReviews/></main><ShopFooter/></>}
