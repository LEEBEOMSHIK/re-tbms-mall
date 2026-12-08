import {CustomerCategoryLinks} from './customer-category-links';
import {BrandLogo} from '@/components/brand-logo';
import { SiteSettingsButton } from './site-settings';
import { SiteSettingsContent } from './site-settings-content';
import Link from 'next/link';
import {CustomerNavLink} from './customer-nav-link';
import {CustomerSession} from './customer-session';
import './customer-help-nav.css';
import './footer.css';
import './shop.css';
import './customer-mobile.css';
import './customer-typography.css';
import './customer-motion.css';
import {CustomerMobileNav} from './customer-mobile-nav';
export {ShopFooter} from './shop-footer';
export function ShopHeader() { return <><a className="skip-link" href="#main">본문으로 건너뛰기</a><header className="site-header customer-header"><Link className="wordmark" href="/" aria-label="RE:TAG 홈"><BrandLogo eager/></Link><nav className="customer-desktop-nav" aria-label="주요 메뉴"><CustomerNavLink menu="shop"/><CustomerNavLink menu="about"/><CustomerNavLink menu="faq"/><CustomerNavLink menu="inquiries"/><CustomerSession/><SiteSettingsButton customer><SiteSettingsContent /></SiteSettingsButton></nav><CustomerMobileNav><section className="customer-help-group" aria-labelledby="mobile-product-types"><h2 id="mobile-product-types">상품 둘러보기</h2><Link href="/products">전체 상품</Link><CustomerCategoryLinks/></section><Link href="/about">브랜드 소개</Link><section className="customer-help-group" aria-labelledby="mobile-customer-help"><h2 id="mobile-customer-help">고객 안내</h2><Link href="/faq">자주 묻는 질문<span aria-hidden="true">›</span></Link><Link href="/account/inquiries">1:1 문의<span aria-hidden="true">›</span></Link></section><div className="customer-mobile-settings"><span>화면 설정</span><SiteSettingsButton customer><SiteSettingsContent /></SiteSettingsButton></div></CustomerMobileNav></header><nav className="customer-sales-menu" aria-label="판매 카테고리"><CustomerCategoryLinks/></nav></>; }

