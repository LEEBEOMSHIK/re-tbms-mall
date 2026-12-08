import {requireAdminSession} from '@/lib/admin-session';
import {ChannelMappingEditor} from '../channel-mapping-editor';

export default async function NewChannelMappingPage() {
  await requireAdminSession();
  return <ChannelMappingEditor/>;
}
