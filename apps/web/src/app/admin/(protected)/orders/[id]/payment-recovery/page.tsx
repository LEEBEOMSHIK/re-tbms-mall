import {notFound,redirect} from 'next/navigation';
import {AdminPaymentRecovery} from '@/components/admin-payment-recovery';
import {requireAdminSession} from '@/lib/admin-session';
import {orderIdentifier} from '@/lib/sales-fulfillment';

export const metadata={title:'결제 결과 확인 | RE:TAG',robots:{index:false,follow:false}};

export default async function Page({params}:{params:Promise<{id:string}>}){
  const {identity}=await requireAdminSession();
  if(!identity.id||(identity.role!=='owner'&&identity.role!=='support')) redirect('/admin/access-denied');
  const {id}=await params;
  if(!orderIdentifier.test(id)) notFound();
  return <main id="main"><AdminPaymentRecovery id={id}/></main>;
}
