import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {ShopHeader,ShopFooter} from '@/components/shop-shell';
import {purchaseGuidance,purchaseGuidanceNotice} from '@/lib/purchase-guidance';
import {informationDate,isPolicyKey,policyLabels} from '@/lib/shop-information';
import {readPublishedInformation} from '@/lib/shop-information-server';

type Props={params:Promise<{slug:string}>};

export async function generateMetadata({params}:Props):Promise<Metadata> {
  const {slug}=await params;
  return {title:isPolicyKey(slug)?`${policyLabels[slug]} | RE:TAG`:'안내를 찾을 수 없습니다'};
}

export default async function PolicyPage({params}:Props) {
  const {slug}=await params;
  if (!isPolicyKey(slug)) notFound();
  const published=await readPublishedInformation(slug);
  const guidance=slug==='shipping'||slug==='returns'?purchaseGuidance[slug]:null;
  return <><ShopHeader/><main id="main" className="policy-page"><h1>{policyLabels[slug]}</h1>
    {published?.content&&published.published_at ? <><p className="policy-date">게시일 <time dateTime={published.published_at}>{informationDate(published.published_at)}</time></p><section className="policy-body"><p>{published.content.body}</p></section></>
      : !published ? <p className="policy-notice" role="status">안내를 잠시 불러오지 못했어요. 잠시 후 다시 확인해 주세요.</p>
      : <><p className="policy-notice">{guidance?purchaseGuidanceNotice:'안내를 준비 중입니다.'}</p>
        {guidance?.sections.map(([title,body])=><section key={title}><h2>{title}</h2><p>{body}</p></section>)}</>}
  </main><ShopFooter/></>;
}
