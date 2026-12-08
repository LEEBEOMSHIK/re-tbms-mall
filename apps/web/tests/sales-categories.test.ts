import assert from 'node:assert/strict';
import test from 'node:test';
import {parseSalesCategories,inSalesCategory,automaticSalesIcon} from '../src/lib/sales-categories.ts';
test('merchant-defined top category preserves arbitrary labels, order and membership',()=>{const group={icon:'gift' as const,resolved_icon:'gift' as const,id:'custom',name:'직접 정한 선물',sort_order:7,is_active:true,version:0,root_category_ids:['tops','craft']};assert.deepEqual(parseSalesCategories({items:[group]}).items,[group]);const categories=[{id:'tee',name:'티셔츠',parent_id:'tops'},{id:'beads',name:'비즈',parent_id:'craft'},{id:'pants',name:'바지',parent_id:'bottoms'}];assert.equal(inSalesCategory(categories,group,'tee'),true);assert.equal(inSalesCategory(categories,group,'beads'),true);assert.equal(inSalesCategory(categories,group,'pants'),false);assert.equal(inSalesCategory(categories,undefined,'tee'),false);});
test('top category response rejects invalid collections and duplicated root bindings',()=>{assert.throws(()=>parseSalesCategories({items:[{id:'x',name:'test',sort_order:0,is_active:true,version:0,root_category_ids:['x','x']}]}));assert.throws(()=>parseSalesCategories({items:null}));assert.deepEqual(parseSalesCategories({items:[]}),{items:[]});});

test('category icons keep a stored choice and validate the resolved icon', () => {
 const group = {id:'g', name:'그룹', sort_order:0, version:0, is_active:true, root_category_ids:[]};
 assert.equal(parseSalesCategories({items:[group]}).items[0].resolved_icon,'grid');
 assert.equal(parseSalesCategories({items:[{...group,icon:'auto',resolved_icon:'diy_kit'}]}).items[0].resolved_icon,'diy_kit');
 assert.throws(()=>parseSalesCategories({items:[{...group,icon:'script',resolved_icon:'grid'}]}));
 assert.throws(()=>parseSalesCategories({items:[{...group,icon:'apparel',resolved_icon:'auto'}]}));
 assert.throws(()=>parseSalesCategories({items:[{...group,icon:'gift',resolved_icon:'grid'}]}));
 assert.equal(automaticSalesIcon(['accessory','accessory']),'accessory');
 assert.equal(automaticSalesIcon(['apparel','diy_kit']),'grid');
 assert.equal(automaticSalesIcon([]),'grid');
});
