import {requireAdminSession} from '@/lib/admin-session';
import {Inquiries} from '@/components/inquiries';
export default async function Page({params}:{params:Promise<{id:string}>}) {await requireAdminSession();const {id}=await params;return <main id="main" className="admin-page"><Inquiries admin mode="detail" id={id}/></main>;}
