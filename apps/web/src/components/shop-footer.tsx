'use client';

import Link from 'next/link';
import {BrandLogo} from '@/components/brand-logo';
import {businessFields,companyFields,contactFields,policyKeys,policyLabels,type Company,type CompanyField} from '@/lib/shop-information';
import {usePublishedInformation} from './use-published-information';

function CompanyList({company,fields,className}:{company:Company|null;fields:CompanyField[];className?:string}) {
  const visible=company?fields.filter(key=>company[key]):[];
  return visible.length>0&&<dl className={className}>{visible.map(key=><div key={key}><dt>{companyFields[key].label}</dt><dd>{company?.[key]}</dd></div>)}</dl>;
}

export function ShopFooter() {
  const publication=usePublishedInformation('company');
  const company=publication?.content??null;
  const fallback=publication===null?'사업자 정보를 잠시 불러오지 못했어요.':publication?'사업자 정보를 준비 중입니다.':null;
  const hasBusiness=company&&businessFields.some(field=>company[field]);
  return <footer id="site-footer" className="site-footer commerce-footer customer-footer"><div className="customer-footer-desktop"><div className="footer-columns">
    <section className="footer-brand" aria-labelledby="footer-company"><h2 id="footer-company"><BrandLogo/></h2><p>취향을 담은 일상</p>
      {hasBusiness?<CompanyList company={company} fields={businessFields} className="company-details"/>:fallback&&<p>{fallback}</p>}</section>
    <nav aria-label="하단 쇼핑 메뉴"><h2>Explore</h2><Link href="/products">전체 상품</Link><Link href="/about">브랜드 소개</Link><Link href="/faq">자주 묻는 질문</Link></nav>
    <nav aria-label="정책 및 이용 안내"><h2>Information</h2>{policyKeys.map(key=><Link key={key} href={`/policies/${key}`}>{policyLabels[key]}</Link>)}</nav>
    <section aria-labelledby="footer-contact"><h2 id="footer-contact">Customer care</h2><CompanyList company={company} fields={contactFields} className="company-details"/><Link href="/account/inquiries">1:1 문의하기</Link></section>
  </div><div className="footer-bottom"><span>© RE:TAG</span><p>RE:TAG · 취향을 담은 일상</p></div></div>
  <div className="customer-footer-mobile">
    <div className="mobile-footer-brand"><Link href="/" aria-label="RE:TAG 홈"><BrandLogo/></Link><p>취향을 담은 일상</p></div>
    <nav className="mobile-footer-links" aria-label="하단 쇼핑 및 이용 안내">
      <Link href="/products">전체 상품</Link><Link href="/about">브랜드 소개</Link><Link href="/faq">자주 묻는 질문</Link>
      {(['shipping','returns','terms','privacy'] as const).map(key=><Link key={key} className={key==='privacy'?'mobile-footer-privacy':undefined} href={`/policies/${key}`}>{policyLabels[key]}</Link>)}
    </nav>
    <section className="mobile-footer-help" aria-label="고객센터"><p>고객센터</p><CompanyList company={company} fields={contactFields} className="company-details"/><Link href="/account/inquiries">1:1 문의하기</Link></section>
    <details className="mobile-footer-company"><summary>사업자 정보<span aria-hidden="true">+</span></summary>
      {hasBusiness?<CompanyList company={company} fields={businessFields}/>:fallback&&<p>{fallback}</p>}</details>
    <p className="mobile-footer-copyright">© RE:TAG</p>
  </div></footer>;
}
