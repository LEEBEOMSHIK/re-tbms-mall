import {requireAdminSession} from '@/lib/admin-session';
import {BrandLibraryManager} from '@/components/brand-library-manager';
export const metadata={title:'브랜드 자료실 | RE:TAG',robots:{index:false,follow:false}};
export default async function Page() {await requireAdminSession();return <BrandLibraryManager mode="status"/>;}
