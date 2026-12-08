import { requireAdminSession } from '@/lib/admin-session';
import { productionDeployment } from '@/lib/deployment';
import { DashboardView } from './dashboard-view';
export default async function AdminHome(){
  await requireAdminSession();
  return <DashboardView showSamples={!productionDeployment()}/>;
}
