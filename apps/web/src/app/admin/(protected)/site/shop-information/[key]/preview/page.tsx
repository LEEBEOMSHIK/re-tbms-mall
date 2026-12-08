import {notFound} from 'next/navigation';
import {INFORMATION_ADMIN,informationLabels,isInformationKey,parseInformationState} from '@/lib/shop-information';
import {InformationHeader,InformationLoadFailure,readAdminInformation} from '../../shared';
import {InformationEditor} from '../../information-editor';

export default async function Page({params}:{params:Promise<{key:string}>}) {
  const {key}=await params;
  if (!isInformationKey(key))notFound();
  const state=await readAdminInformation('/'+key,value=>parseInformationState(key,value));
  return <main id="main" className="admin-page shop-information">
    <InformationHeader title={`${informationLabels[key]} 게시 검토`} description="저장된 초안과 현재 공개본을 확인하고 게시합니다."/>
    {state?<InformationEditor initial={state} mode="preview"/>:<InformationLoadFailure href={`${INFORMATION_ADMIN}/${key}/preview`}/>}
  </main>;
}
