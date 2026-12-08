import {requireAdminSession} from '@/lib/admin-session';
import {productionDeployment} from '@/lib/deployment';
import {ChannelMappingsView} from './channel-mappings-view';

export default async function SalesChannelsPage() {
  const {identity} = await requireAdminSession();
  return <ChannelMappingsView canReviewOrders={identity.id !== null && !productionDeployment()}/>;
}
