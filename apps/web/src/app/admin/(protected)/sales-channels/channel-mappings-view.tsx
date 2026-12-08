'use client';

import Link from 'next/link';
import {useEffect, useState} from 'react';
import {FormLabel, FormSelect} from '@/components/ui/form-controls';
import {useListPagination} from '@/components/ui/list-pagination';
import {catalogRequest} from '@/lib/catalog';
import {channelLabels, parseChannelMappings, type ChannelMapping} from '@/lib/sales-operations';
import {SKU_REVIEW_PATH} from '@/lib/external-sku-review';
import {IMPORTS_PATH} from '@/lib/demo-order-imports';
import {CatalogActionIcon} from '../catalog/catalog-action-icon';
import '../catalog/catalog.css';
import '../sales-operations.css';

export function ChannelMappingsView({canReviewOrders}:{canReviewOrders:boolean}) {
  const [channel, setChannel] = useState('all');
  const [items, setItems] = useState<ChannelMapping[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const visible = items?.filter(item => channel === 'all' || item.channel === channel) ?? [];
  const pages = useListPagination(visible, channel, 'SKU 연결');

  useEffect(() => {
    const controller = new AbortController();
    void catalogRequest('/api/admin/channel-mappings', parseChannelMappings, {signal: controller.signal}).then(result => {
      if (!controller.signal.aborted) {
        if (result.ok) setItems(result.data.items);
        else setFailed(true);
      }
    });
    return () => controller.abort();
  }, [attempt]);

  return <main id="main" className="catalog-manager sales-operations">
    <header className="catalog-heading">
      <div><h1>판매 채널 관리</h1><p>스마트스토어·쿠팡 상품 옵션을 내부 재고 옵션(SKU)에 연결합니다.</p></div>
      <div className="catalog-actions">
        {canReviewOrders && <Link href={IMPORTS_PATH} className="catalog-link-button sales-action">
          <CatalogActionIcon action="history"/>합성 주문 가져오기
        </Link>}
        {canReviewOrders && <Link href={SKU_REVIEW_PATH} className="catalog-link-button sales-action">
          <CatalogActionIcon action="search"/>합성 주문 SKU 검토
        </Link>}
        <Link href="/admin/sales-channels/new" className="catalog-link-button catalog-primary sales-action">
          <CatalogActionIcon action="add"/>SKU 연결 등록
        </Link>
      </div>
    </header>
    <section className="sales-channel-status" aria-label="채널 주문 연동 상태">
      {(['smartstore', 'coupang'] as const).map(key => <div key={key}>
        <strong>{channelLabels[key]}</strong><span>주문 연동 준비 중</span>
      </div>)}
    </section>
    <section className="catalog-panel" aria-labelledby="mapping-list-heading">
      <div className="sales-section-heading">
        <h2 id="mapping-list-heading">상품 옵션 연결</h2>
        <div className="sales-channel-filter ds-form">
          <FormLabel htmlFor="channel-mappings-channel">판매 채널</FormLabel>
          <FormSelect id="channel-mappings-channel" value={channel} onChange={setChannel}
            options={[{value: 'all', label: '전체 채널'}, {value: 'smartstore', label: channelLabels.smartstore}, {value: 'coupang', label: channelLabels.coupang}]}/>
        </div>
      </div>
      {!items && !failed && <p role="status">SKU 연결을 불러오는 중입니다.</p>}
      {failed && <div role="alert" className="sales-state"><p>SKU 연결을 불러오지 못했습니다.</p>
        <button onClick={() => {setFailed(false); retry(n => n + 1);}}>다시 조회</button></div>}
      {items && visible.length === 0 && <div className="sales-state">
        <p>{channel === 'all' ? '등록된 SKU 연결이 없습니다.' : '이 채널에 등록된 SKU 연결이 없습니다.'}</p>
      </div>}
      {visible.length > 0 && <>
        {pages.summary}
        <table className="sales-rows channel-rows" role="table">
          <thead role="rowgroup"><tr role="row">
            <th scope="col">채널</th><th scope="col">외부 상품 · 옵션 코드</th><th scope="col">내부 상품 · SKU</th><th scope="col">관리</th>
          </tr></thead>
          <tbody role="rowgroup">{pages.items.map(item => <tr role="row" key={item.id}>
            <th scope="row" role="rowheader">{channelLabels[item.channel]}</th>
            <td role="cell"><span className="sales-mobile-label" aria-hidden="true">외부 상품 · 옵션 코드</span>
              <strong>{item.external_product_id}</strong><small>{item.external_option_id || '단일 상품'}</small></td>
            <td role="cell"><span className="sales-mobile-label" aria-hidden="true">내부 상품 · SKU</span>
              <strong>{item.product_name}</strong><small>{item.sku_code}{item.option_label && ' · ' + item.option_label}</small></td>
            <td role="cell" className="channel-edit"><Link href={`/admin/sales-channels/${encodeURIComponent(item.id)}/edit`}
              aria-label={`${channelLabels[item.channel]} ${item.external_product_id}${item.external_option_id && ' ' + item.external_option_id} 연결 수정`}
              className="catalog-row-action"><CatalogActionIcon action="edit"/>수정</Link></td>
          </tr>)}</tbody>
        </table>
        {pages.range.pages > 1 && pages.navigation}
      </>}
    </section>
  </main>;
}
