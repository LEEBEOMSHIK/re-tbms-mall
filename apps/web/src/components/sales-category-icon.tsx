import type { SalesIcon } from '@/lib/sales-categories';
import './sales-category-icon.css';

export function SalesCategoryIcon({ icon }: { icon?: SalesIcon }) {
  const isDefault = icon !== 'apparel' && icon !== 'accessory' && icon !== 'diy_kit' && icon !== 'gift';
  return (
    <svg className="sales-category-icon" width="22" height="22" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false">
      {icon === 'apparel' && <path d="m8 3-5 4 3 5 2-1v10h8V11l2 1 3-5-5-4c0 4-8 4-8 0Z"/>}
      {icon === 'accessory' && <>
        <circle cx="12" cy="6" r="3.5"/>
        <path d="M12 9.5v3m0 0 1.5 2.8 3.2.5-2.4 2.2.6 3.2-2.9-1.5-2.9 1.5.6-3.2-2.4-2.2 3.2-.5L12 12.5Z"/>
      </>}
      {icon === 'diy_kit' && <path d="M3 7.5 12 3l9 4.5V17l-9 4-9-4V7.5Zm0 0 9 4.5 9-4.5M12 12v9M7.5 5.25l9 4.5"/>}
      {icon === 'gift' && <path d="M4 11v10h16V11M3 7h18v4H3zm9 0v14m0-14H8a2 2 0 1 1 2-3l2 3Zm0 0h4a2 2 0 1 0-2-3l-2 3Z"/>}
      {isDefault && <>
        <rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/>
        <rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>
      </>}
    </svg>
  );
}
