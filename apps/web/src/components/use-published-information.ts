'use client';

import {useEffect,useState} from 'react';
import {parsePublishedInformation,type InformationKey,type PublishedInformation} from '@/lib/shop-information';

export function usePublishedInformation<K extends InformationKey>(key:K) {
  const [result,setResult]=useState<{key:K; data:PublishedInformation<K>|null}|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    fetch(`/api/shop-information/${key}`,{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(7000)])})
      .then(async response=>{
        if (!response.ok) throw Error('Unavailable information');
        const data=parsePublishedInformation(key,await response.json());
        if (!controller.signal.aborted)setResult({key,data});
      }).catch(()=>{if (!controller.signal.aborted)setResult({key,data:null});});
    return ()=>controller.abort();
  },[key]);
  return result?.key===key?result.data:undefined;
}
