import {productOptionLabels,type ProductType} from '@/lib/catalog';
import {productColorLabel} from '@/lib/product-option-labels';
import {productSizeLabel} from '@/lib/product-option-labels';
import {ColorChip} from './ui/color-chip';
import styles from './shopping-option.module.css';

export function ShoppingOption({color, size, productType='apparel'}: {color: string; size: string; productType?:ProductType}) {
  const labels=productOptionLabels(productType);
  return <span className={styles.option}>
    {productType==='apparel'&&<span aria-hidden="true"><ColorChip name={color} iconOnly/></span>}
    <span><span className="sr-only">{labels.color} </span>{productColorLabel(color,productType)}</span>
    <span className={styles.size}><span className="sr-only">{labels.size} </span>{productSizeLabel(size,productType)}</span>
  </span>;
}
