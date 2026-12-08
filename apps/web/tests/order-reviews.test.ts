import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {customerRoute,safeCustomerReturn} from '../src/lib/customer-auth-core.ts';
import {parseOrderReviews,parseMyReviews} from '../src/lib/order-reviews.ts';
const oid='00000000-0000-0000-0000-000000000001',line='00000000-0000-0000-0000-000000000002',rid='00000000-0000-0000-0000-000000000003';
const review={id:rid,rating:5,body:'합성 리뷰',author_label:'구**',created_at:'2026-11-13',updated_at:'2026-11-13',reply:'',hidden:false,deleted:false,version:0};
const context={order_id:oid,lines:[{line_id:line,product_id:'product',product_name:'합성 티셔츠',color:'Blue',size:'M',eligible:true,reason:null,review}]};
const token='a'.repeat(40),origin='http://localhost:3100',guard=createHash('sha256').update('cart-session:'+token).digest('hex');
const headers={cookie:'tbms_customer_session='+token,origin,'Content-Type':'application/json','x-cart-session':guard};
const path=['sales-orders',oid,'reviews'],url=origin+'/api/customer/'+path.join('/');
test('review context strips private data and validates rating, version, lines and return URL',()=>{
 const parsed=parseOrderReviews({...context,customer_id:'secret',lines:[{...context.lines[0],review:{...review,purchase_reference:'private',history:['secret']}}]});
 assert.equal(JSON.stringify(parsed).includes('secret'),false);assert.equal(JSON.stringify(parsed).includes('purchase_reference'),false);
 for(const invalid of [{rating:6},{rating:0},{version:-1},{hidden:'yes'},{deleted:true}])assert.throws(()=>parseOrderReviews({...context,lines:[{...context.lines[0],review:{...review,...invalid}}]}));
 assert.throws(()=>parseOrderReviews({...context,lines:[context.lines[0],context.lines[0]]}));
 assert.equal(safeCustomerReturn(`/account/orders/${oid}/reviews/${line}`),`/account/orders/${oid}/reviews/${line}`);
});
test('review proxy authenticates, guards writes, binds response identifiers and sanitizes failures',async()=>{
 let calls=0,result:unknown=context,status=200;
 const options={origin,apiBase:'http://api.test',fetcher:async()=>{calls++;return Response.json(result,{status})}};
 assert.equal((await customerRoute(new Request(url),path,options)).status,401);assert.equal(calls,0);
 assert.equal((await customerRoute(new Request(url,{headers}),path,options)).status,200);
 const write=(h:Record<string,string>=headers)=>new Request(url+'/'+line,{method:'PUT',headers:h,body:JSON.stringify({id:rid,version:null,rating:5,body:'합성 리뷰'})});
 assert.equal((await customerRoute(write({...headers,origin:'https://evil.test'}),[...path,line],options)).status,403);
 assert.equal((await customerRoute(write({...headers,'x-cart-session':'bad'}),[...path,line],options)).status,409);
 assert.equal(calls,1);assert.equal((await customerRoute(write(),[...path,line],options)).status,200);
 result={...context,order_id:line};assert.equal((await customerRoute(write(),[...path,line],options)).status,503);
 result={...context,lines:[{...context.lines[0],review:{...review,id:oid}}]};assert.equal((await customerRoute(write(),[...path,line],options)).status,503);
 status=409;result={detail:'private database message'};const failed=await customerRoute(write(),[...path,line],options);assert.equal(failed.status,409);assert.equal((await failed.text()).includes('private database'),false);
});

test('my reviews return route is allowlisted',()=>{assert.equal(safeCustomerReturn('/account/reviews'),'/account/reviews');assert.equal(safeCustomerReturn(`/account/orders/${oid}/reviews/${line}?from=reviews`),`/account/orders/${oid}/reviews/${line}?from=reviews`);assert.equal(safeCustomerReturn(`/account/orders/${oid}/reviews/${line}?from=https://bad.test`),'/cart')});


test('my review list survives BFF parse and browser parse without private fields',()=>{const raw={kind:'written',total:1,page:1,page_size:20,items:[{order_id:oid,line_id:line,product_id:oid,product_name:'합성',color:'Blue',size:'M',review,customer_id:'private'}]};const parsed=parseMyReviews(raw);assert.deepEqual(parseMyReviews(parsed),parsed);assert.equal('customer_id' in parsed.items[0],false);assert.throws(()=>parseMyReviews({...raw,kind:'available'}));});
