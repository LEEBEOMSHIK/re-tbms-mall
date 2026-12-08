import test from 'node:test';
import assert from 'node:assert/strict';
import {productImageLabels,categoryProductType,parseCategory,parseCatalog,parseProduct,parseOptionValue,productOptionLabels,internalNamePreview} from '../src/lib/catalog.ts';
import {parseProductDetails} from '../src/lib/product-details.ts';
const product={id:'p',name:'상품',internal_name:'A-1',category_id:'cat',category:'분류',seasons:[],description:'',version:0};
const option={id:'o',kind:'color',name:'별 모양',code:'STAR',is_active:true,sort_order:0,version:0};
test('legacy products and options default to apparel while new types preserve raw options',()=>{
 assert.equal(parseProduct(product).product_type,'apparel');assert.equal(parseOptionValue(option).product_type,'apparel');
 for(const type of ['accessory','diy_kit']) {assert.equal(parseProduct({...product,product_type:type}).product_type,type);assert.equal(parseOptionValue({...option,product_type:type}).name,'별 모양');}
 for(const type of [null,'other',4]) {assert.throws(()=>parseProduct({...product,product_type:type}));assert.throws(()=>parseOptionValue({...option,product_type:type}));}
});
test('type-specific axis labels and non-apparel naming do not require season',()=>{
 assert.deepEqual(productOptionLabels(),{color:'색상',size:'사이즈'});assert.deepEqual(productOptionLabels('accessory'),{color:'디자인',size:'규격'});assert.deepEqual(productOptionLabels('diy_kit'),{color:'디자인',size:'구성'});
 const categories=[{id:'r',name:'키트',code:'KIT',parent_id:null,is_active:true,sort_order:0,version:0},{id:'c',name:'일반',code:'GEN',parent_id:'r',is_active:true,sort_order:0,version:0}];
 assert.equal(internalNamePreview(categories,'c',[],'diy_kit'),'KIT-GEN-자동 생성');
});
test('kit details validate field lengths and difficulty while preserving old measurement constraints',()=>{
 const details=parseProductDetails({included_items:'고리, 비즈',required_tools:'가위',difficulty:'beginner'});
 assert.equal(details.included_items,'고리, 비즈');assert.equal(details.required_tools,'가위');assert.equal(details.difficulty,'beginner');
 for(const value of [{included_items:'x'.repeat(2001)},{required_tools:'x'.repeat(1001)},{difficulty:'easy'},{difficulty:null}])assert.throws(()=>parseProductDetails(value));
 assert.equal(parseProductDetails({included_items:'x'.repeat(2000),required_tools:'x'.repeat(1000)}).included_items?.length,2000);
});

test('catalog rejects a cross-type SKU option relation',()=>{
 const catalog={mode:'local',categories:[{id:'cat',name:'분류',code:'CAT',parent_id:null,is_active:true,sort_order:0,version:0}],season_options:[{code:'SP',label:'봄'},{code:'SU',label:'여름'},{code:'FA',label:'가을'},{code:'WI',label:'겨울'},{code:'ALL',label:'사계절'}],products:[{...product,product_type:'accessory'}],option_values:[{...option,product_type:'accessory'},{...option,id:'s',kind:'size',code:'ONE',name:'단일',product_type:'accessory'}],skus:[{id:'sku',product_id:'p',code:'SKU',color_id:'o',size_id:'s',color:'별 모양',size:'단일',is_active:true,reorder_point:0,on_hand:0,version:0}],movements:[]};
 assert.equal(parseCatalog(catalog).skus.length,1);
 assert.throws(()=>parseCatalog({...catalog,option_values:[{...catalog.option_values[0],product_type:'apparel'},catalog.option_values[1]]}));
});

test('root category type is selected explicitly and child inherits its active parent',()=>{
 const root={id:'r',name:'키트',code:'KIT',parent_id:null,is_active:true,sort_order:0,version:0,product_type:'diy_kit' as const};
 assert.equal(categoryProductType([],null,'accessory'),'accessory');
 assert.equal(categoryProductType([root],'r','apparel'),'diy_kit');
 assert.equal(parseCategory(root).product_type,'diy_kit');
 assert.throws(()=>categoryProductType([root],'missing','apparel'));
 assert.throws(()=>categoryProductType([{...root,is_active:false}],'r','apparel'));
 assert.throws(()=>categoryProductType([{...root,parent_id:'parent'}],'r','apparel'));
});

test('non-apparel image labels keep existing image kinds with product wording',()=>{
 assert.deepEqual(productImageLabels(),{design:'내부 시안',model:'모델 착용 이미지',garment:'의류 단독 이미지'});
 for(const type of ['accessory','diy_kit'] as const)assert.deepEqual(productImageLabels(type),{design:'내부 시안',model:'연출 이미지',garment:'상품 이미지'});
});
