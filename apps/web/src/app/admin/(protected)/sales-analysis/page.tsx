import {requireAdminSession} from '@/lib/admin-session';
import {productionDeployment} from '@/lib/deployment';
import {analysisEntryFilters} from '@/lib/sales-operations';
import {SalesAnalysisView} from './sales-analysis-view';

export default async function SalesAnalysisPage({searchParams}:{
  searchParams:Promise<Record<string,string|string[]|undefined>>;
}) {
  await requireAdminSession();
  const initial = analysisEntryFilters(await searchParams);
  const allowDemo = !productionDeployment();
  if (!allowDemo) initial.scope = 'live';
  return <SalesAnalysisView key={JSON.stringify(initial)} initial={initial} allowDemo={allowDemo}/>;
}
