import {adminApiBase} from '@/lib/admin-session';
import {parsePublishedInformation, type InformationKey} from '@/lib/shop-information';

export async function readPublishedInformation<K extends InformationKey>(key:K) {
  try {
    const response=await fetch(`${adminApiBase()}/api/v1/shop-information/${key}`,{cache:'no-store',signal:AbortSignal.timeout(5000)});
    if (!response.ok) return null;
    return parsePublishedInformation(key,await response.json());
  } catch {return null;}
}
