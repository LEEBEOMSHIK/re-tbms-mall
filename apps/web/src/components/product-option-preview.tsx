import {productOptionLabels,type ProductType} from '@/lib/catalog';
import {ColorChip} from './ui/color-chip';
import {productColorLabel} from '@/lib/product-option-labels';
import {productSizeLabel} from '@/lib/product-option-labels';
export function ProductOptionPreview({options,productType='apparel'}:{productType?:ProductType;options:{color:string;size:string}[]}){
 const colors=[...new Set(options.map(o=>o.color))],sizes=[...new Set(options.map(o=>productSizeLabel(o.size,productType)))];
 const labels=productOptionLabels(productType);
 if(!options.length)return null;
 return <div className="product-option-preview"><div className="product-option-colors" aria-label={labels.color}>{colors.map(color=><span className="product-color-sample" key={color}>{productType==='apparel'&&<ColorChip name={color} iconOnly/>}<span className="product-color-name">{productColorLabel(color,productType)}</span></span>)}</div><div className="product-option-sizes" aria-label={labels.size}>{sizes.map(size=><span className="product-size-badge" key={size}>{size}</span>)}</div></div>;
}
