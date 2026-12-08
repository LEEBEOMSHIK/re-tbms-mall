import {postReview} from '../../../post-review';

type Context = {params:Promise<{channel:string;seller:string;action:string}>};

export async function POST(request:Request, {params}:Context) {
  const {channel,seller,action} = await params;
  return postReview(request,channel,seller,action);
}
