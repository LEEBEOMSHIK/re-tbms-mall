export const roleLabels = {owner:'총괄', catalog:'상품·재고', support:'주문·CS'} as const;
export type AdminRole = keyof typeof roleLabels;
export type AdminIdentity = {id:string|null; name:string; role:AdminRole; must_change_password:boolean};
export type AdminAccount = AdminIdentity & {id:string; username:string; active:boolean; version:number};

export const ADMIN_PATH_HEADER = 'x-internal-admin-path';
export const PASSWORD_PATH = '/admin/change-password';
export const DENIED_PATH = '/admin/access-denied';

export function homeForAdmin(role:AdminRole) {
  return role === 'catalog' ? '/admin/catalog' : role === 'support' ? '/admin/orders' : '/admin';
}

const supportPaths = ['/admin/orders', '/admin/reviews', '/admin/faq', '/admin/inquiries'];
const catalogPaths = ['/admin/categories', '/admin/catalog/categories', '/admin/catalog/inventory',
  '/admin/catalog/option-values', '/admin/catalog/options', '/admin/catalog/sales-categories'];
const inSection = (path:string, sections:string[]) => sections.some(section => path === section || path.startsWith(`${section}/`));

export function canOpenAdminPath(role:AdminRole, rawPath:string) {
  const path = rawPath.replace(/\/$/, '');
  if (role === 'owner' || path === PASSWORD_PATH || path === DENIED_PATH) return true;
  if (role === 'support') return inSection(path, supportPaths);
  return inSection(path, catalogPaths) || path === '/admin/catalog' || path === '/admin/catalog/new' ||
    /^\/admin\/catalog\/[\da-f-]{36}(?:\/(?:edit|price|publication\/edit|images\/new))?$/.test(path);
}
