import {isInformationKey} from '@/lib/shop-information';
import {readPublishedInformation} from '@/lib/shop-information-server';

export async function GET(_request:Request,{params}:{params:Promise<{key:string}>}) {
  const {key}=await params;
  const headers={'Cache-Control':'no-store'};
  if (!isInformationKey(key)) return Response.json({error:'not_found'},{status:404,headers});
  const data=await readPublishedInformation(key);
  return data ? Response.json(data,{headers}) : Response.json({error:'unavailable'},{status:503,headers});
}
