import type { Metadata } from 'next';
import { requireAdminSession } from '@/lib/admin-session';
import { productionDeployment } from '@/lib/deployment';
import { AdminGuideView } from './guide-view';
export const metadata: Metadata = {title:'관리자 사용 가이드 | RE:TAG',robots:{index:false,follow:false}};
export default async function Page(){await requireAdminSession();return <AdminGuideView production={productionDeployment()}/>;}
