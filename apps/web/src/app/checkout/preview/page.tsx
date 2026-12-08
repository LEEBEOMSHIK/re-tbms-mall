import {ShopHeader, ShopFooter} from '@/components/shop-shell';
import {notFound} from 'next/navigation';
import {CheckoutPreview} from './preview';

export const metadata = {title: '주문서 시안 | RE:TAG', robots: {index: false, follow: false}};
export default function Page() {
  if (process.env.NODE_ENV !== 'development') notFound();
  return <><ShopHeader/><main id="main"><CheckoutPreview/></main><ShopFooter/></>;
}
