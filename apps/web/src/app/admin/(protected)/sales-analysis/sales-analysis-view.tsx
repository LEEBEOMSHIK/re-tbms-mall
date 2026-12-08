'use client';

import {useEffect, useState, type FormEvent} from 'react';
import {FormLabel, FormSelect} from '@/components/ui/form-controls';
import {useListPagination} from '@/components/ui/list-pagination';
import {catalogRequest} from '@/lib/catalog';
import {channelLabels, dailyGoodsTotals, dimensions, parseSalesAnalysis, type AnalysisFilters, type SalesAnalysis} from '@/lib/sales-operations';
import {CatalogActionIcon} from '../catalog/catalog-action-icon';
import '@/components/ui/admin-query-submit.css';
import '../catalog/catalog.css';
import '../sales-operations.css';

const scopeLabels = {live: '실제 주문', demo: '합성 주문'};
const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({value, label}));
const number = new Intl.NumberFormat('ko-KR');
const money = (amount: number | null) => amount === null ? '확인 불가' : number.format(amount) + '원';

export function SalesAnalysisView({initial, allowDemo}: {initial: AnalysisFilters; allowDemo:boolean}) {
  const [filters, setFilters] = useState(initial);
  const [query, setQuery] = useState(initial);
  const [report, setReport] = useState<SalesAnalysis | null>(null);
  const [categories, setCategories] = useState<SalesAnalysis['categories']>([]);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  const search = new URLSearchParams(query).toString();
  const pages = useListPagination(report?.rows ?? [], search, '판매 분석');

  useEffect(() => {
    const controller = new AbortController();
    void catalogRequest('/api/admin/sales-analysis?' + search, parseSalesAnalysis, {signal: controller.signal}).then(result => {
      if (controller.signal.aborted) return;
      setPending(false);
      if (!result.ok) {
        setError(result.reason === 'validation' ? '조회 기간과 분류를 확인해 주세요. 한 번에 최대 93일을 볼 수 있어요.' : '판매 자료를 불러오지 못했습니다.');
        return;
      }
      setReport(result.data);
      setCategories(result.data.categories);
    });
    return () => controller.abort();
  }, [search, attempt]);

  function update<K extends keyof AnalysisFilters>(key: K, value: AnalysisFilters[K]) {
    setFilters(previous => ({...previous, [key]: value}));
  }
  function load(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError('');
    setReport(null);
    setQuery({...filters});
    retry(value => value + 1);
  }

  const summary = report?.summary;
  const amountHeading = summary?.missing_goods_count ? '확인된 상품금액' : '상품금액';
  const returnHeading = summary?.includes_external && query.channel === 'all' ? '자사몰 반품 접수' : '반품 접수';
  const trend = report?.available ? dailyGoodsTotals(query.date_from, query.date_to, report.days) : [];
  const peak = Math.max(1, ...trend.map(day => day.goods_total ?? 0));
  const categoryOptions = [{value: '', label: '전체 카테고리'},
    ...categories.map(category => ({value: category.id, label: category.name}))];
  return <main id="main" className="catalog-manager sales-operations">
    <header className="catalog-heading"><div>
      <h1>판매 분석</h1>
      <p>기간과 채널을 골라 상품별 판매 실적을 확인합니다.</p>
    </div></header>
    <form className={`catalog-panel sales-filters ds-form${allowDemo?'':' sales-filters-live'}`} aria-label="판매 분석 조회 조건" onSubmit={load}>
      <div className="sales-filter-period" role="group" aria-label="조회 기간" aria-describedby="sales-period-help">
        <div><FormLabel htmlFor="sales-from">주문일 시작</FormLabel>
          <input id="sales-from" type="date" required value={filters.date_from} max={filters.date_to || undefined} onChange={e => update('date_from', e.target.value)}/></div>
        <div><FormLabel htmlFor="sales-to">주문일 종료</FormLabel>
          <input id="sales-to" type="date" required value={filters.date_to} min={filters.date_from || undefined} onChange={e => update('date_to', e.target.value)}/></div>
        <p className="catalog-note" id="sales-period-help">한국 시간 주문일 기준 · 최대 93일</p>
      </div>
      <div><FormLabel htmlFor="sales-channel">판매 채널</FormLabel>
        <FormSelect id="sales-channel" value={filters.channel} onChange={value => update('channel', value as AnalysisFilters['channel'])} options={options(channelLabels)}/></div>
      {allowDemo&&<div><FormLabel htmlFor="sales-scope">주문 자료</FormLabel>
        <FormSelect id="sales-scope" value={filters.scope} onChange={value => update('scope', value as AnalysisFilters['scope'])} options={options(scopeLabels)}/></div>}
      <div><FormLabel htmlFor="sales-category">최상위 카테고리</FormLabel>
        <FormSelect id="sales-category" value={filters.category_id} onChange={value => update('category_id', value)} options={categoryOptions}/></div>
      <div><FormLabel htmlFor="sales-dimension">집계 기준</FormLabel>
        <FormSelect id="sales-dimension" value={filters.dimension} onChange={value => update('dimension', value as AnalysisFilters['dimension'])} options={options(dimensions)}/></div>
      <button className="sales-search-submit sales-filter-submit" type="submit">
        <CatalogActionIcon action="search"/>조회
      </button>
    </form>
    {pending && <p role="status">판매 자료를 불러오는 중입니다.</p>}
    {error && <div role="alert" className="catalog-panel sales-state"><p>{error}</p>
      <p className="catalog-note">조건을 확인하고 조회를 다시 눌러 주세요.</p></div>}
    {report && !report.available && <section className="catalog-panel sales-state" aria-live="polite">
      <h2>{query.scope === 'demo' ? `${channelLabels[query.channel]} 합성 주문 자료가 없습니다.`
        : `${channelLabels[query.channel]} 주문 자료가 아직 연결되지 않았습니다.`}</h2>
      <p className="catalog-note">조회할 수 있는 주문 자료가 생기면 여기에 실적을 표시합니다.</p>
    </section>}
    {summary && <>
      <section aria-labelledby="sales-summary-heading">
        <div className="sales-section-heading">
          <h2 id="sales-summary-heading">판매 요약</h2>
          <p className="catalog-note">{query.date_from} ~ {query.date_to} · {query.channel === 'all' && !summary.includes_external ? '자사몰 집계' : channelLabels[query.channel]} · {scopeLabels[query.scope]}</p>
        </div>
        <dl className="sales-metrics">
          <div><dt>{amountHeading}</dt><dd>{money(summary.goods_total)}</dd></div>
          <div><dt>결제 완료 주문</dt><dd>{number.format(summary.order_count)}건</dd></div>
          <div><dt>판매 수량</dt><dd>{number.format(summary.sold_units)}개</dd></div>
          <div><dt>{returnHeading} 수량</dt><dd>{summary.return_requested_units === null ? '확인 불가' : `${number.format(summary.return_requested_units)}개`}</dd></div>
        </dl>
        <p className="catalog-note sales-metric-note">상품금액은 주문 당시 할인 반영 금액입니다. 환불·수수료 차감 전이며 정산액과 다릅니다.
          {summary.shipping_total !== null && <> 배송비 {money(summary.shipping_total)}은 별도입니다.</>}</p>
        {summary.includes_external && <p className="catalog-note sales-metric-note">
          외부 주문은 확정 취소를 반영합니다. 외부 배송비와 반품 접수는 별도 연동 후 표시합니다.
          {summary.missing_goods_count > 0 && <> 금액 미확인 품목 {number.format(summary.missing_goods_count)}건의 주문과 수량은 집계에 포함됩니다.</>}
        </p>}
      </section>
      {!summary.order_count && <section className="catalog-panel sales-state"><h2>조회 조건에 맞는 결제 완료 주문이 없습니다.</h2>
        <p className="catalog-note">{allowDemo?'기간이나 주문 자료를 바꿔 다시 조회할 수 있어요.':'기간이나 판매 채널을 바꿔 다시 조회할 수 있어요.'}</p></section>}
      {!!summary.order_count && report && <>
        {trend.length > 1 && <section className="catalog-panel sales-trend" aria-labelledby="sales-days-heading">
          <h2 id="sales-days-heading">일별 {amountHeading}</h2>
          <div className="sales-bars" role="list" aria-label={`일별 ${amountHeading}`}>
            {trend.map(day => {
              const description = `${day.date} · ${money(day.goods_total)}${day.missing_goods_count ? ` · 미확인 ${day.missing_goods_count}건` : ''}`;
              return <div role="listitem" key={day.date} title={description}>
                <span className="sr-only">{description}</span>
                <span aria-hidden="true" style={{height: ((day.goods_total ?? 0) / peak) * 100 + '%'}}/>
              </div>;
            })}
          </div>
          <div className="sales-trend-axis" aria-hidden="true"><span>{trend[0].date}</span><span>{trend.at(-1)?.date}</span></div>
        </section>}
        <section className="catalog-panel" aria-labelledby="sales-rows-heading">
          <h2 id="sales-rows-heading">{dimensions[query.dimension]}별 실적</h2>
          {pages.summary}
          <table className="sales-rows" role="table">
            <thead role="rowgroup"><tr role="row">
              <th scope="col">{dimensions[query.dimension]}</th><th scope="col">{amountHeading}</th><th scope="col">주문</th>
              <th scope="col">판매 수량</th><th scope="col">{returnHeading}</th>
              {query.dimension === 'sku' && <th scope="col">현재고</th>}
            </tr></thead>
            <tbody role="rowgroup">{pages.items.map(row => <tr role="row" key={row.id}>
              <th scope="row" role="rowheader"><strong>{row.label}</strong>{row.detail && <small>{row.detail}</small>}</th>
              <td role="cell"><span className="sales-mobile-label" aria-hidden="true">{amountHeading}</span><strong>{money(row.goods_total)}</strong>
                {row.missing_goods_count > 0 && <small>미확인 {number.format(row.missing_goods_count)}건</small>}</td>
              <td role="cell"><span className="sales-mobile-label" aria-hidden="true">주문</span>{number.format(row.order_count)}건</td>
              <td role="cell"><span className="sales-mobile-label" aria-hidden="true">판매</span>{number.format(row.sold_units)}개</td>
              <td role="cell"><span className="sales-mobile-label" aria-hidden="true">{returnHeading}</span>{row.return_requested_units === null ? '확인 불가' : `${number.format(row.return_requested_units)}개`}</td>
              {query.dimension === 'sku' && <td role="cell"><span className="sales-mobile-label" aria-hidden="true">현재고</span>{row.on_hand === null ? '확인 불가' : number.format(row.on_hand) + '개'}</td>}
            </tr>)}</tbody>
          </table>
          {pages.range.pages > 1 && pages.navigation}
        </section>
      </>}
    </>}
  </main>;
}
