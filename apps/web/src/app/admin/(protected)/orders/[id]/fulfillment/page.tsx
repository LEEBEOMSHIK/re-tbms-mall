import {notFound, redirect} from 'next/navigation';
import {AdminSalesFulfillment} from '@/components/admin-sales-fulfillment';
import {requireAdminSession} from '@/lib/admin-session';
import {orderIdentifier} from '@/lib/sales-fulfillment';

export const metadata = {title:'출고·배송 관리 | RE:TAG',robots:{index:false,follow:false}};

export default async function Page({params}:{params:Promise<{id:string}>}) {
  const {identity} = await requireAdminSession();
  if (!identity.id || (identity.role !== 'owner' && identity.role !== 'support')) redirect('/admin/access-denied');
  const {id} = await params;
  if (!orderIdentifier.test(id)) notFound();
  return <main id="main"><AdminSalesFulfillment key={id} id={id}/></main>;
}
