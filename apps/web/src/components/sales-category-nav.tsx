"use client";
import {useEffect,useState} from 'react';
import {catalogRequest} from '@/lib/catalog';
import {parseSalesCategories,type SalesCategory} from '@/lib/sales-categories';
import { SalesCategoryIcon } from './sales-category-icon';
import './product-type-nav.css';
export function useSalesCategories(admin=false){const [attempt,setAttempt]=useState(0);const [items,setItems]=useState<SalesCategory[]>([]),[state,setState]=useState<'loading'|'ready'|'error'>('loading');useEffect(()=>{const c=new AbortController();void catalogRequest(admin?'/api/admin/sales-categories':'/api/shop/sales-categories',parseSalesCategories,{signal:c.signal}).then(r=>{if(c.signal.aborted)return;if(r.ok){setItems(r.data.items);setState('ready');}else setState('error');});return()=>c.abort();},[admin,attempt]);return {items,state,retry:()=>{setState('loading');setAttempt(n=>n+1);}};}
export function SalesCategoryNav({ items, value, onChange }: {
  items: SalesCategory[]; value: string; onChange: (id: string) => void;
}) {
  if (!items.length && !value) return null;
  return (
    <div className="product-type-selector">
      <p className="small-label">최상위 카테고리</p>
      <div className="product-type-nav" role="group" aria-label="최상위 카테고리 선택">
        <button type="button" aria-pressed={value === ''} onClick={() => onChange('')}>
          <SalesCategoryIcon icon="grid"/><span>전체</span>
        </button>
        {items.map(item => (
          <button key={item.id} type="button" aria-pressed={value === item.id} onClick={() => onChange(item.id)}>
            <SalesCategoryIcon icon={item.resolved_icon}/><span>{item.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
