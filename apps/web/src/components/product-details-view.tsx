import type {ProductType} from '@/lib/catalog';
import type {ProductDetails} from '@/lib/product-details';
import './product-details-view.css';

export function ProductDetailsView({details,productType='apparel'}:{details?:ProductDetails;productType?:ProductType}) {
 if(!details||(!details.material_info&&!details.care_instructions&&!details.measurement_note&&!details.measurements.length&&!details.included_items&&!details.required_tools&&!details.difficulty))return null;
 const labels=[...new Set(details.measurements.map(m=>m.label))];
 const sizes=[...new Set(details.measurements.map(m=>m.size))];
 return <section className="product-details-view" aria-label="상품 상세 정보">
  {details.material_info&&<section><h2>{productType==='apparel'?'소재·혼용률':'소재'}</h2><p>{details.material_info}</p></section>}
  {(details.measurements.length>0||details.measurement_note)&&<section><h2>{productType==='apparel'?'사이즈·실측 안내':'크기·규격 안내'}</h2>{details.measurements.length>0&&<><p className="product-measurement-unit">단위: cm</p><div className="product-measurement-scroll" role="region" aria-label={productType==='apparel'?'사이즈별 실측표':'규격별 실측표'} tabIndex={0}><table><caption className="sr-only">사이즈별 측정 부위 실측값 (cm)</caption><thead><tr><th scope="col">{productType==='apparel'?'사이즈':'규격·구성'}</th>{labels.map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{sizes.map(size=><tr key={size}><th scope="row">{size}</th>{labels.map(label=><td key={label}>{details.measurements.find(m=>m.size===size&&m.label===label)?.value_cm??'—'}</td>)}</tr>)}</tbody></table></div></>}{details.measurement_note&&<p>{details.measurement_note}</p>}</section>}
  {details.care_instructions&&<section><h2>{productType==='apparel'?'세탁·관리 안내':'사용·관리 안내'}</h2><p>{details.care_instructions}</p></section>}
  {details.included_items&&<section><h2>구성품</h2><p>{details.included_items}</p></section>}
  {productType==='diy_kit'&&details.required_tools&&<section><h2>별도로 준비할 도구</h2><p>{details.required_tools}</p></section>}
  {productType==='diy_kit'&&details.difficulty&&<section><h2>제작 난이도</h2><p>{{beginner:'초급',intermediate:'중급',advanced:'고급'}[details.difficulty]}</p></section>}
 </section>;
}
