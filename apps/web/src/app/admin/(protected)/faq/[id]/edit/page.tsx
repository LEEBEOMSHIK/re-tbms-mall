import {requireAdminSession} from '@/lib/admin-session';
import {FaqEditor} from '@/components/faq';
export default async function Page({params}:{params:Promise<{id:string}>}) {await requireAdminSession();const {id}=await params;return <main id="main" className="admin-page"><FaqEditor id={id}/></main>;}
