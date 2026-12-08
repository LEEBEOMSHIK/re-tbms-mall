import assert from 'node:assert/strict';
import test from 'node:test';
import { canOpenAdminPath, homeForAdmin } from '../src/lib/admin-permissions.ts';

test('limited roles get independent landing pages and only assigned routes', () => {
  assert.equal(homeForAdmin('catalog'), '/admin/catalog');
  assert.equal(homeForAdmin('support'), '/admin/orders');
  assert.equal(canOpenAdminPath('support', '/admin/orders/claims/a/edit'), true);
  assert.equal(canOpenAdminPath('support', '/admin/inquiries'), true);
  assert.equal(canOpenAdminPath('support', '/admin/orders-extra'), false);
  assert.equal(canOpenAdminPath('support', '/admin/catalog'), false);
  assert.equal(canOpenAdminPath('catalog', '/admin/catalog/inventory/new'), true);
  assert.equal(canOpenAdminPath('catalog', '/admin/catalog/123/factory'), false);
  assert.equal(canOpenAdminPath('catalog', '/admin/catalog/suppliers'), false);
  assert.equal(canOpenAdminPath('catalog', '/admin/%63atalog/suppliers'), false);
  assert.equal(canOpenAdminPath('catalog', '/admin/orders'), false);
  assert.equal(canOpenAdminPath('catalog', '/admin/accounts'), false);
  assert.equal(canOpenAdminPath('owner', '/admin/accounts'), true);
});
