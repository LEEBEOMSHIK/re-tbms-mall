import {postReview} from './post-review';

export function POST(request:Request) {
  const query = new URL(request.url).searchParams;
  return postReview(request,query.get('channel'),query.get('seller'),query.get('action'));
}
