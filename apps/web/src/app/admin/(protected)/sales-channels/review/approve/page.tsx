import {SkuReviewPage, type ReviewSearch} from '../review-page';

export default function Page({searchParams}:{searchParams:Promise<ReviewSearch>}) {
  return <SkuReviewPage searchParams={searchParams} mode="approve"/>;
}
