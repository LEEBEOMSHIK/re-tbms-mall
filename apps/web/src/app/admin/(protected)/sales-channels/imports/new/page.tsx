import {IMPORTS_API,IMPORTS_PATH,parseDemoImportFormats} from '@/lib/demo-order-imports';
import {ImportHeading,loadImports,requireImportAdmin} from '../import-server';
import {ImportUpload} from '../import-client';

export default async function Page({searchParams}:{searchParams:Promise<{channel?:string|string[];seller?:string|string[]}>}) {
  const {token} = await requireImportAdmin();
  const [{channel,seller},formats] = await Promise.all([
    searchParams,loadImports(`${IMPORTS_API}/formats`,token,parseDemoImportFormats),
  ]);
  return <main id="main" className="catalog-manager sales-operations demo-import">
    <ImportHeading title="합성 주문 엑셀 가져오기" description="판매 계정과 합성 XLSX 파일을 선택하고 반영할 내용을 미리 확인하세요."
      back={IMPORTS_PATH} backLabel="가져오기 내역"/>
    <ImportUpload initialChannel={channel === 'coupang' ? 'coupang' : 'smartstore'}
      initialSeller={typeof seller === 'string' && /^\S{1,160}$/.test(seller) ? seller : ''}
      formats={formats.state === 'ready' ? formats.data : null}/>
  </main>;
}
