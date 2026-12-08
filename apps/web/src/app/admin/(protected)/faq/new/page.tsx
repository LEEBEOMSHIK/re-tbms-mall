import {requireAdminSession} from '@/lib/admin-session';
import {FaqEditor} from '@/components/faq';
export default async function Page() {await requireAdminSession();return <main id="main" className="admin-page"><FaqEditor/></main>;}
