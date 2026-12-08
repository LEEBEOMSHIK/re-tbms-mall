'use client';
import {productTypes, productTypeLabels} from '@/lib/catalog';
import type {TypeSelection} from '@/lib/product-type-scope';
import './product-type-nav.css';

export function ProductTypeNav({value, onChange, all = true}: {
  value: TypeSelection; onChange: (value: TypeSelection) => void; all?: boolean;
}) {
  const items: Array<{value: TypeSelection; label: string}> = [
    ...(all ? [{value: '' as const, label: '전체'}] : []),
    ...productTypes.map(value => ({value, label: productTypeLabels[value]})),
  ];
  return <div className="product-type-selector"><p className="small-label">상품 유형</p><div className="product-type-nav" role="group" aria-label="상품 유형 선택">
    {items.map(item => <button key={item.value} type="button" aria-pressed={value === item.value}
      onClick={() => onChange(item.value)}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{item.value==='apparel'?<path d="m8 3-5 4 3 5 2-1v10h8V11l2 1 3-5-5-4c0 4-8 4-8 0Z"/>:item.value==='accessory'?<><circle cx="9" cy="7" r="4"/><path d="m12 10 8 8-3 3-8-8m7 1 2-2"/></>:item.value==='diy_kit'?<><path d="m3 7 9-4 9 4-9 4-9-4Zm0 0v10l9 4 9-4V7M12 11v10M8 5l9 4"/></>:<><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>}</svg><span>{item.label}</span></button>)}
  </div></div>;
}
