import {requireAdminSession} from '@/lib/admin-session';
import { BrandAdmin } from '../brand-admin';
export default async function Page() {await requireAdminSession();return <BrandAdmin mode="preview"/>;}
