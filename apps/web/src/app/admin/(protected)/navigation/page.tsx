import {requireAdminSession} from '@/lib/admin-session';
import { AdminMenuManager } from './menu-manager';
export default async function MenuStatus() {await requireAdminSession();return <AdminMenuManager mode="status"/>;}
