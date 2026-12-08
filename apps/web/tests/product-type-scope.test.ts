import test from 'node:test';
import assert from 'node:assert/strict';
import {scopeCatalogType, scopeType, typeSelection, typeNavigationUrl} from '../src/lib/product-type-scope.ts';
import type {Catalog} from '../src/lib/catalog.ts';
test('type scope preserves legacy apparel and isolates SKU ledger and categories',()=>{
 const data={products:[{id:'a'},{id:'k',product_type:'diy_kit'}],categories:[{id:'c'},{id:'kc',product_type:'diy_kit'}],skus:[{id:'s',product_id:'a'},{id:'ks',product_id:'k'}],movements:[{id:'m',sku_id:'s'},{id:'km',sku_id:'ks'}],option_values:[{id:'o'},{id:'ko',product_type:'diy_kit'}],product_readiness:[{product_id:'a'},{product_id:'k'}]} as unknown as Catalog;
 const result=scopeCatalogType(data,'diy_kit');
 assert.deepEqual(result.products.map(x=>x.id),['k']);assert.deepEqual(result.skus.map(x=>x.id),['ks']);assert.deepEqual(result.movements.map(x=>x.id),['km']);assert.deepEqual(result.categories.map(x=>x.id),['kc']);assert.deepEqual(result.option_values?.map(x=>x.id),['ko']);assert.equal(result.product_readiness?.length,1);
 assert.equal(scopeCatalogType(data,''),data);assert.equal(data.products.length,2);assert.deepEqual(scopeType(data.products,'apparel').map(x=>x.id),['a']);
});
test('navigation clears dependent selection but retains search and collection',()=>{
 const result=new URL(typeNavigationUrl('/products','q=star&collection=x&category=c&color=red&size=M&page=3&product_id=p&sku_id=s','diy_kit'),'http://localhost');
 assert.equal(result.searchParams.get('product_type'),'diy_kit');assert.equal(result.searchParams.get('q'),'star');assert.equal(result.searchParams.get('collection'),'x');for(const key of ['category','color','size','page','product_id','sku_id'])assert.equal(result.searchParams.has(key),false);
 assert.equal(typeSelection('bad'),'');assert.equal(typeSelection(null),'');assert.equal(typeSelection('accessory'),'accessory');
});

import {parsePublicCatalog} from '../src/lib/storefront.ts';
test('public categories retain type and legacy categories remain apparel',()=>{
 const result=parsePublicCatalog({products:[],categories:[{id:'a',name:'Legacy'},{id:'k',name:'Kit',product_type:'diy_kit'}]});
 assert.deepEqual(scopeType(result.categories,'diy_kit').map(c=>c.id),['k']);assert.equal(result.categories[0].product_type,'apparel');
 assert.throws(()=>parsePublicCatalog({products:[],categories:[{id:'x',name:'x',product_type:'unknown'}]}));
});
