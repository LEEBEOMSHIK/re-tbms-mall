import {notFound} from 'next/navigation';
import {INFORMATION_ADMIN,informationLabels,isInformationKey,parseInformationState} from '@/lib/shop-information';
import {InformationHeader,InformationLoadFailure,readAdminInformation} from '../../shared';
import {InformationEditor} from '../../information-editor';

export default async function Page({params}:{params:Promise<{key:string}>}) {
  const {key}=await params;
  if (!isInformationKey(key))notFound();
  const state=await readAdminInformation('/'+key,value=>parseInformationState(key,value));
  return <main id="main" className="admin-page shop-information">
    <InformationHeader title={`${informationLabels[key]} 편집`} description="초안을 저장한 뒤 게시 검토에서 고객이 볼 내용을 확인하세요."/>
    {state?<InformationEditor initial={state} mode="edit"/>:<InformationLoadFailure href={`${INFORMATION_ADMIN}/${key}/edit`}/>}
  </main>;
}
