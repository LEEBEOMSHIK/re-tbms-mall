import {requireAdminSession} from '@/lib/admin-session';
import {Inquiries} from '@/components/inquiries';
export default async function Page() {await requireAdminSession();return <main id="main" className="admin-page"><Inquiries admin mode="list" /></main>;}
