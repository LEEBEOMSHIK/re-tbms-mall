import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePublicProduct,filterProducts} from '../src/lib/storefront.ts';
import {productColorLabel,productSizeLabel} from '../src/lib/product-option-labels.ts';
import {parseCart} from '../src/lib/customer-shopping.ts';
const product={id:'p1',name:'합성 키링',category_id:'accessory',price:1000,discount_price:null,effective_price:1000,discount_rate:null,image:'',color:'Red',description:'',sold_out:false,options:[{id:'s1',color:'Red',size:'미디움',available:true}],images:[],review_summary:{average_rating:null,review_count:0}};
test('product types preserve original non-apparel option values and legacy apparel labels',()=>{
 assert.equal(parsePublicProduct(product).product_type,'apparel');
 for(const type of ['accessory','diy_kit'] as const){const p=parsePublicProduct({...product,product_type:type});assert.equal(p.product_type,type);assert.equal(productColorLabel(p.options[0].color,type),'Red');assert.equal(productSizeLabel(p.options[0].size,type),'미디움');}
 assert.equal(productSizeLabel('미디움'),'M');assert.throws(()=>parsePublicProduct({...product,product_type:'unknown'}));
});
test('type and raw option filters distinguish products without changing apparel matching',()=>{
 const apparel=parsePublicProduct({...product,id:'a'}),kit=parsePublicProduct({...product,id:'k',product_type:'diy_kit'});
 const filters={q:'',category:'',color:'',size:'',stock:'',sort:''};
 assert.deepEqual(filterProducts([apparel,kit],[],{...filters,product_type:'diy_kit'}).map(p=>p.id),['k']);
 assert.deepEqual(filterProducts([kit],[],{...filters,size:'미디움',color:'Red'}).map(p=>p.id),['k']);
 assert.equal(filterProducts([kit],[],{...filters,size:'M'}).length,0);
 assert.equal(filterProducts([apparel],[],{...filters,size:'M'}).length,1);
});
test('cart adapter retains type alongside exact SKU options and monetary invariants',()=>{
 const cart={version:1,items:[{sku_id:'s1',product_id:'p1',product_type:'diy_kit',name:'합성 키트',color:'꽃',size:'미디움',quantity:2,price:1000,discount_price:null,effective_price:1000,image:null,available_quantity:3,available:true,unavailable_reason:null,line_total:2000}],item_count:2,total:2000,has_unavailable:false};
 assert.equal(parseCart(cart).items[0].product_type,'diy_kit');assert.equal(parseCart(cart).items[0].size,'미디움');
 assert.throws(()=>parseCart({...cart,total:1000}));
});
