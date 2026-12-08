import {requireAdminSession} from '@/lib/admin-session';
import {ChannelMappingEditor} from '../../channel-mapping-editor';

export default async function EditChannelMappingPage({params}: {params: Promise<{id: string}>}) {
  await requireAdminSession();
  return <ChannelMappingEditor id={(await params).id}/>;
}
