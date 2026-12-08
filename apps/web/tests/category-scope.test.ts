import test from 'node:test';
import assert from 'node:assert/strict';
import {categoryOptions,categoryMatches,scopeCatalogCategory} from '../src/lib/category-scope.ts';
import type {Catalog} from '../src/lib/catalog.ts';
test('managed names and hierarchy are data-driven, including renamed and inactive categories',()=>{
 const categories=[{id:'root-123',name:'나만의 공예'},{id:'child-456',name:'비즈 만들기',parent_id:'root-123',is_active:false}];
 assert.equal(categoryOptions(categories)[2].label,'나만의 공예 > 비즈 만들기 (사용 중지)');
 assert.ok(categoryMatches(categories,'root-123','child-456'));assert.ok(!categoryMatches(categories,'missing','child-456'));
});
test('category scope filters products, SKU and ledger together without discarding category metadata',()=>{
 const data={categories:[{id:'r'},{id:'c',parent_id:'r'}],products:[{id:'p',category_id:'c'},{id:'other',category_id:'other'}],skus:[{id:'s',product_id:'p'},{id:'other-s',product_id:'other'}],movements:[{sku_id:'s'},{sku_id:'other-s'}]} as unknown as Catalog;
 const scoped=scopeCatalogCategory(data,'r');assert.equal(scoped.products.length,1);assert.equal(scoped.skus.length,1);assert.equal(scoped.movements.length,1);assert.equal(scoped.categories,data.categories);
 assert.equal(scopeCatalogCategory(data,'missing').skus.length,0);assert.equal(scopeCatalogCategory(data,''),data);
});
