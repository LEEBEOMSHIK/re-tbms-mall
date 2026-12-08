'use client';
import {useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {customerRequest,parseCart,won,type Cart,type CartItem} from '@/lib/customer-shopping';
import {selectedCheckoutCart,checkoutEntryPath,type CheckoutEntry} from '@/lib/checkout-selection';
import {emptyShipping,parseCheckout,parseCheckouts,type Checkout,type Shipping} from '@/lib/customer-checkout';
import {parseAccount,type Account} from '@/lib/customer-account';
import {cartEstimate} from '@/lib/cart-selection';
import {CheckoutPolicyNotice} from './checkout-policy-notice';
import {ShoppingOption} from './shopping-option';
import {ShippingFields} from './customer-shipping-fields';
import './customer-account.css';
import {clearCheckoutInputs,readCheckoutInput,writeCheckoutInput} from '@/lib/checkout-input';
import '../app/checkout/preview/preview.css';
import './live-checkout.css';
import './ui/form-controls.css';

const errorText=(reason:string)=>reason==='auth'?'로그인이 필요해요.':reason==='conflict'?'상품·수량 또는 저장 내용이 변경됐어요. 입력은 유지됩니다. 최신 내용을 확인해 주세요.':reason==='invalid'?'입력 내용 또는 상품 상태를 확인해 주세요.':'결과를 확인하지 못했어요. 입력을 유지한 채 같은 요청으로 다시 확인할 수 있습니다.';

function CheckoutItems({items}: {items: CartItem[]}) {
 return <ul className="live-order-lines">{items.map(item =>
  <li key={item.sku_id} className="live-order-item">
   <div><h3>{item.name}</h3><div className="live-option-line"><ShoppingOption productType={item.product_type} color={item.color} size={item.size}/><span>{item.quantity}개</span></div></div>
   <strong>{item.line_total === null ? '확인 필요' : won(item.line_total)}</strong>
   {!item.available && <p className="checkout-warning">{item.unavailable_reason || '구매할 수 없는 상품이에요.'}</p>}
  </li>
 )}</ul>;
}

export function LiveCheckout({id,entry={kind:'cart'}}:{id?:string;entry?:CheckoutEntry}){
 const router=useRouter();const [draft,setDraft]=useState<Checkout|null>(null),[cart,setCart]=useState<Cart|null>(null),[shipping,setShipping]=useState<Shipping>({...emptyShipping}),[state,setState]=useState('loading'),[error,setError]=useState(''),[busy,setBusy]=useState(false),[conflict,setConflict]=useState(false),[account,setAccount]=useState<Account|null>(null),[accountError,setAccountError]=useState(false);
 const [pending,setPending]=useState<{body:unknown;guard?:string;method:string;path:string}|null>(null);const lock=useRef(false),epoch=useRef(0),shippingDirty=useRef(false);
 const direct=entry.kind==='direct';
 const selected=entry.kind==='selected';
 const checkoutCart=cart&&selected?selectedCheckoutCart(cart,entry):cart;
 const entryPath=checkoutEntryPath(entry);
 const returnTo=id?`/checkout/${id}`:entryPath.length<=1000?entryPath:'/cart';
 useEffect(()=>{let active=true;const gen=epoch.current;void(async()=>{if(id){const r=await customerRequest('/checkouts/'+encodeURIComponent(id),parseCheckout);if(!active||gen!==epoch.current)return;if(r.ok){setDraft(r.data);let restored:Shipping|null=null;try{restored=readCheckoutInput(window.sessionStorage,r.data.id,r.data.session_guard)}catch{}shippingDirty.current=!!restored;setShipping(restored??r.data.shipping??{...emptyShipping});setState('ready');void customerRequest('/account',parseAccount).then(a=>{if(!active||gen!==epoch.current)return;if(a.ok&&a.data.session_guard===r.data.session_guard){setAccount(a.data);if(!r.data.shipping&&!shippingDirty.current)setShipping(a.data.addresses.find(address=>address.is_default)?.shipping??{...emptyShipping,recipient:a.data.profile.name,phone:a.data.profile.phone})}else setAccountError(true)})}else{if(r.reason==='auth')try{clearCheckoutInputs(window.sessionStorage)}catch{}setState(r.reason==='auth'?'auth':'error');setError(errorText(r.reason))}}else{const r=await customerRequest('/cart',parseCart);if(!active||gen!==epoch.current)return;if(r.ok){setCart(r.data);setState('ready')}else{if(r.reason==='auth')try{clearCheckoutInputs(window.sessionStorage)}catch{}setState(r.reason==='auth'?'auth':'error');setError(errorText(r.reason))}}})();return()=>{active=false}},[id]);
 useEffect(()=>{const clear=()=>{try{clearCheckoutInputs(window.sessionStorage)}catch{}shippingDirty.current=false;epoch.current++;setState('auth');setAccount(null);setDraft(null);setCart(null);setPending(null);setShipping({...emptyShipping});setError('')};window.addEventListener('customer-session-changed',clear);return()=>window.removeEventListener('customer-session-changed',clear)},[]);
 async function refresh(){if(lock.current)return;lock.current=true;setBusy(true);const gen=epoch.current;const r=id?await customerRequest('/checkouts/'+encodeURIComponent(id),parseCheckout):await customerRequest('/cart',parseCart);if(gen!==epoch.current){lock.current=false;setBusy(false);return}if(r.ok){if(id){const d=r.data as Checkout;if(draft?.session_guard!==d.session_guard){try{clearCheckoutInputs(window.sessionStorage)}catch{}setShipping(d.shipping??{...emptyShipping});setPending(null);setAccount(null);setError('계정이 변경되어 입력 내용을 초기화했어요.')}else setError('최신 상품 정보를 확인했어요. 배송지 입력은 유지됩니다.');setDraft(d)}else setCart(r.data);setConflict(false);setState('ready')}else{setError(errorText(r.reason));if(r.reason==='auth'){try{clearCheckoutInputs(window.sessionStorage)}catch{}setState('auth');setShipping({...emptyShipping});setDraft(null);setPending(null)}}lock.current=false;setBusy(false)}
 function changeShipping(value:Shipping){shippingDirty.current=true;setShipping(value);if(draft)try{writeCheckoutInput(window.sessionStorage,draft.id,draft.session_guard,value)}catch{}}
 async function submit(){
  if(id||lock.current||conflict||!checkoutCart||entry.kind==='invalid'||(!direct&&(!checkoutCart.items.length||checkoutCart.has_unavailable)))return;
  let request=pending;
  if(!request){
   const source=entry.kind==='direct'?{source:'direct',sku_id:entry.sku,quantity:entry.quantity}:
    {source:'cart',cart_version:checkoutCart.version,...(entry.kind==='selected'?{sku_ids:entry.skuIds}:{})};
   request={body:{...source,request_id:crypto.randomUUID()},guard:checkoutCart.session_guard,method:'POST',path:'/checkouts'};
   setPending(request);
  }
  lock.current=true;setBusy(true);setError('');const gen=epoch.current;const r=await customerRequest(request.path,parseCheckout,{method:request.method,body:request.body,sessionGuard:request.guard});if(gen!==epoch.current){lock.current=false;setBusy(false);return}if(r.ok){setPending(null);router.push('/checkout/'+r.data.id)}else{setError(errorText(r.reason));if(r.reason!=='unknown')setPending(null);setConflict(r.reason==='conflict');if(r.reason==='auth'){try{clearCheckoutInputs(window.sessionStorage)}catch{}setState('auth');setShipping({...emptyShipping});setDraft(null)}}lock.current=false;setBusy(false)}
 const items=draft?.items??[];
 const estimate=checkoutCart ? cartEstimate(checkoutCart.items,checkoutCart.shipping_policy) : null;
 return <div className="ds-form checkout-preview live-checkout"><div className="checkout-heading"><div><p className="eyebrow">CHECKOUT</p><h1>주문서</h1><p>상품과 배송지를 확인해 주세요.</p></div><Link href="/orders">내 주문서</Link></div><p className="checkout-delivery">결제 서비스를 준비하고 있어요. 장바구니에 담거나 주문서를 작성하는 동안에는 재고를 확보하지 않습니다.</p>
 {state==='loading'&&<p role="status">주문서를 불러오고 있어요.</p>}{state==='auth'&&<Link className="checkout-action live-link" href={'/login?return_to='+encodeURIComponent(returnTo)}>{returnTo==='/cart'?'로그인하고 장바구니에서 다시 선택하기':'로그인하고 주문서로 돌아오기'}</Link>}{error&&<p role="alert" className="checkout-warning">{error}</p>}{(state==='error'||conflict)&&<button disabled={busy} onClick={()=>void refresh()}>최신 내용 확인</button>}
 {state==='ready'&&!id&&(entry.kind==='invalid'||!checkoutCart)&&<section className="checkout-section"><h2>주문할 상품을 다시 선택해 주세요</h2><p role="alert">선택 정보가 올바르지 않거나 장바구니가 변경되었어요.</p><Link href="/cart">장바구니로 돌아가기</Link></section>}
 {state==='ready'&&!id&&entry.kind!=='invalid'&&checkoutCart&&<section className="checkout-section">
  <h2>{direct?'선택한 상품으로 주문하기':selected?'선택한 장바구니 상품으로 주문하기':'장바구니 상품으로 주문하기'}</h2>
  {entry.kind==='direct'?<p>선택한 옵션 {entry.quantity}개를 서버에서 확인한 후 주문서를 엽니다.</p>:<><CheckoutItems items={checkoutCart.items}/><p className="live-entry-total">현재 상품 합계 <strong>{won(checkoutCart.total)}</strong></p>{estimate?.estimated!=null && <p className="checkout-subtle">일반 지역 예상 배송비 {won(estimate.shipping!)} · 예상 결제금액 {won(estimate.estimated)}</p>}</>}
  <button className="checkout-action" disabled={busy||conflict||(!direct&&(!checkoutCart.items.length||checkoutCart.has_unavailable))} onClick={()=>void submit()}>{busy?'확인 중…':pending?'같은 요청 결과 확인':'배송지 입력하기'}</button>
  {!direct&&checkoutCart.has_unavailable&&<p>구매할 수 없는 상품을 장바구니에서 정리해 주세요.</p>}<Link href="/cart">장바구니로 돌아가기</Link>
 </section>}
 {state==='ready'&&draft&&<form onSubmit={e=>e.preventDefault()} className="checkout-grid"><div className="checkout-sections"><section className="checkout-section"><h2>주문 상품</h2><CheckoutItems items={items}/></section>
 <section className="checkout-section"><h2>배송지</h2>{accountError&&<p className="checkout-subtle">저장된 배송지를 불러오지 못했어요. 직접 입력하거나 페이지를 새로 열어 주세요.</p>}{account&&account.addresses.length>0&&<label className="account-label">저장된 배송지 선택<select disabled={busy||!!pending} defaultValue="" onChange={e=>{const a=account.addresses.find(a=>a.id===e.target.value);if(a){changeShipping({...a.shipping});}e.target.value=''}}><option value="">배송지를 선택해 주세요</option>{account.addresses.map(a=><option key={a.id} value={a.id}>{a.label}{a.is_default?' · 기본':''} · {a.shipping.recipient}</option>)}</select></label>}<ShippingFields value={shipping} onChange={changeShipping} disabled={busy||!!pending}/><p className="checkout-subtle">작성 내용은 이 탭에서 임시로 유지됩니다. 다음 주문에도 사용할 배송지는 <Link href="/account">배송 정보 관리</Link>에서 등록해 주세요.</p></section>
 {draft.session_guard && <CheckoutPolicyNotice key={draft.id+':'+draft.session_guard} id={draft.id} sessionGuard={draft.session_guard}/>}</div>
 <aside className="checkout-summary"><h2>주문금액</h2><dl><div><dt>현재 상품금액</dt><dd>{won(draft.total)}</dd></div><div><dt>일반 지역 기본 배송비</dt><dd>{draft.shipping_fee===null?'배송지 확인 후 안내':won(draft.shipping_fee)}</dd></div></dl><div className="checkout-grand"><span>최종 결제금액</span><strong>확인 필요</strong></div><p className="checkout-warning">제주·도서산간은 추가 운임 확정 전 결제가 제한됩니다. 최종 배송비와 배송 가능 지역은 결제 서비스 연결 후 확인됩니다.</p>
 <button type="button" disabled className="checkout-action live-payment-disabled">결제 준비 중</button><p className="checkout-subtle">결제를 시작하면 선택한 상품의 재고를 10분간 확보합니다. 결제가 승인되면 구매가 확정되고, 결제하지 않고 시간이 지나면 재고가 해제됩니다.</p></aside></form>}
 </div>;
}

export function CheckoutList(){const [items,setItems]=useState<Checkout[]>([]),[state,setState]=useState('loading');useEffect(()=>{let active=true;void customerRequest('/checkouts',parseCheckouts).then(r=>{if(!active)return;if(r.ok){setItems(r.data);setState('ready')}else setState(r.reason==='auth'?'auth':'error')});return()=>{active=false}},[]);return <section className="ds-form checkout-preview live-checkout"><div className="checkout-heading"><h1>내 주문서</h1><Link href="/cart">장바구니</Link></div><p>작성 중인 주문서입니다. 아직 결제되거나 구매가 확정된 주문이 아닙니다.</p>{state==='loading'&&<p role="status">불러오는 중…</p>}{state==='auth'&&<Link href="/login?return_to=%2Forders">로그인하기</Link>}{state==='error'&&<p role="alert">목록을 불러오지 못했어요. 새로고침해 주세요.</p>}{state==='ready'&&(!items.length?<p>작성 중인 주문서가 없습니다.</p>:<ul className="live-orders">{items.map(c=><li key={c.id}><Link href={'/checkout/'+c.id}><span>미결제 · {new Date(c.updated_at*1000).toLocaleDateString('ko-KR')}</span><h2>{c.items[0]?.name}{c.items.length>1?` 외 ${c.items.length-1}종`:''}</h2><p>{c.item_count}개 · 현재 상품금액 {won(c.total)}</p><span>주문서 이어서 작성 →</span></Link></li>)}</ul>)}</section>}
