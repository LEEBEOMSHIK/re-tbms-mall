import {requireAdminSession} from '@/lib/admin-session';
import {BrandLibraryManager} from '@/components/brand-library-manager';
export default async function Page() {await requireAdminSession();return <BrandLibraryManager mode="preview"/>;}
