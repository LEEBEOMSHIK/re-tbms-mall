import {requireAdminSession} from '@/lib/admin-session';
import { AdminMenuManager } from '../menu-manager';
export default async function MenuEdit() {await requireAdminSession();return <AdminMenuManager mode="edit"/>;}
