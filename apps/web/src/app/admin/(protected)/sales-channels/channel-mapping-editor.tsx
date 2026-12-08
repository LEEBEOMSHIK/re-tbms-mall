'use client';

import Link from 'next/link';
import {useEffect, useRef, useState, type FormEvent} from 'react';
import {FormLabel, FormRequiredHint, FormSelect} from '@/components/ui/form-controls';
import {SaveResult} from '@/components/ui/save-result';
import {catalogRequest, parseCatalog, type Catalog, type CatalogFailure} from '@/lib/catalog';
import {channelLabels, parseChannelMapping, type ChannelMapping, type ExternalChannel} from '@/lib/sales-operations';
import '../catalog/catalog.css';
import '../sales-operations.css';

const base = '/api/admin/channel-mappings';
const list = '/admin/sales-channels';
const channelOptions = (['smartstore', 'coupang'] as const).map(value => ({value, label: channelLabels[value]}));
type MappingFields = Pick<ChannelMapping, 'channel' | 'external_product_id' | 'external_option_id' | 'sku_id' | 'version'>;
const blank: MappingFields = {channel: 'smartstore', external_product_id: '', external_option_id: '', sku_id: '', version: 0};

export function ChannelMappingEditor({id}: {id?: string}) {
  const [form, setForm] = useState(blank);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [product, setProduct] = useState('');
  const [loadFailure, setLoadFailure] = useState<CatalogFailure | null>(null);
  const [attempt, retry] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<ChannelMapping | null>(null);
  const busyRef = useRef(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const request = useRef<{signature: string; id: string} | null>(null);
  const path = id ? base + '/' + encodeURIComponent(id) : base;

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    void Promise.all([catalogRequest('/api/admin/catalog', parseCatalog, {signal}),
      id ? catalogRequest(path, parseChannelMapping, {signal}) : null]).then(([stock, existing]) => {
      if (signal.aborted) return;
      if (!stock.ok || (existing && !existing.ok)) {
        setLoadFailure(!stock.ok ? stock.reason : existing && !existing.ok ? existing.reason : 'unavailable');
        return;
      }
      if (existing?.ok) {
        setForm(existing.data);
        setProduct(stock.data.skus.find(sku => sku.id === existing.data.sku_id)?.product_id ?? '');
      }
      setCatalog(stock.data);
    });
    return () => controller.abort();
  }, [id, path, attempt]);

  useEffect(() => {
    if (error) {
      errorRef.current?.focus();
      errorRef.current?.scrollIntoView({block: 'center'});
    }
  }, [error]);

  const skuOptions = catalog?.skus.filter(sku => sku.product_id === product) ?? [];
  const availableProducts = new Set(catalog?.skus.map(sku => sku.product_id));
  const productOptions = (catalog?.products ?? []).filter(item => availableProducts.has(item.id))
    .map(item => ({value: item.id, label: item.name + ' · ' + item.internal_name}));

  function change<K extends keyof MappingFields>(field: K, value: MappingFields[K]) {
    setForm(previous => ({...previous, [field]: value}));
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyRef.current) return;
    setError('');
    const {channel, sku_id, version} = form;
    const external_product_id = form.external_product_id.trim();
    const external_option_id = form.external_option_id.trim();
    if (!external_product_id || !sku_id || !skuOptions.some(sku => sku.id === sku_id)) {
      setError('외부 상품 코드와 연결할 내부 재고 옵션을 확인해 주세요.');
      return;
    }
    const fields = {channel, sku_id, external_product_id, external_option_id};
    const signature = JSON.stringify(fields);
    if (!id && request.current?.signature !== signature) request.current = {signature, id: crypto.randomUUID()};
    const body = id ? {...fields, version} : {...fields, request_id: request.current!.id};
    busyRef.current = true;
    setBusy(true);
    const result = await catalogRequest(path, parseChannelMapping, {method: id ? 'PUT' : 'POST', body});
    busyRef.current = false;
    setBusy(false);
    if (result.ok) setSaved(result.data);
    else if (result.reason === 'conflict') setError(id
      ? '기존 연결과 중복되거나 다른 관리자가 수정했습니다. 입력을 유지했으니 목록에서 현재 연결을 확인해 주세요.'
      : '같은 채널에 이미 연결된 상품·옵션 코드입니다. 입력을 유지했으니 목록에서 기존 연결을 확인해 주세요.');
    else if (result.reason === 'validation' || result.reason === 'missing') setError('외부 코드와 내부 SKU를 다시 확인해 주세요. 입력은 유지했습니다.');
    else setError('저장 결과를 확인하지 못했습니다. 입력을 유지했으니 같은 내용으로 다시 시도하거나 목록에서 저장 여부를 확인해 주세요.');
  }

  return <main id="main" className="catalog-manager sales-operations">
    <header className="catalog-heading">
      <div><h1>SKU 연결 {id ? '수정' : '등록'}</h1><p>판매 채널에서 사용하는 코드와 내부 재고 옵션을 확인합니다.</p></div>
      <Link href={list} className="catalog-link-button">판매 채널 관리로</Link>
    </header>
    {saved ? <SaveResult title="SKU 연결을 저장했습니다" actions={<Link href={list} className="catalog-link-button catalog-primary">SKU 연결 목록으로</Link>}>
      <dl className="sales-receipt">
        <div><dt>판매 채널</dt><dd>{channelLabels[saved.channel]}</dd></div>
        <div><dt>외부 상품 · 옵션 코드</dt><dd>{saved.external_product_id} · {saved.external_option_id || '단일 상품'}</dd></div>
        <div><dt>내부 상품 · SKU</dt><dd>{saved.product_name}<small>{saved.sku_code}{saved.option_label && ' · ' + saved.option_label}</small></dd></div>
      </dl>
    </SaveResult> : loadFailure ? <div className="catalog-panel sales-state" role="alert">
      <p>{loadFailure === 'missing' ? '해당 SKU 연결을 찾을 수 없습니다.' : 'SKU 연결에 필요한 자료를 불러오지 못했습니다.'}</p>
      {loadFailure !== 'missing' && <button onClick={() => {setLoadFailure(null); retry(value => value + 1);}}>다시 조회</button>}
    </div> : !catalog ? <p role="status">상품 옵션을 불러오는 중입니다.</p> : <form className="catalog-panel sales-editor ds-form" onSubmit={submit}>
      <FormRequiredHint/>
      <fieldset disabled={busy}>
        <legend>판매 채널 상품</legend>
        <div><FormLabel htmlFor="mapping-channel" required>판매 채널</FormLabel>
          <FormSelect id="mapping-channel" value={form.channel} options={channelOptions} required onChange={value => change('channel', value as ExternalChannel)}/></div>
        <div><FormLabel htmlFor="mapping-external-product" required>외부 상품 코드</FormLabel>
          <input id="mapping-external-product" value={form.external_product_id} required maxLength={120} onChange={e => change('external_product_id', e.target.value)}/></div>
        <div><FormLabel htmlFor="mapping-external-option">외부 옵션 코드</FormLabel>
          <input id="mapping-external-option" value={form.external_option_id} maxLength={120} aria-describedby="mapping-option-hint" onChange={e => change('external_option_id', e.target.value)}/>
          <p className="catalog-note" id="mapping-option-hint">외부 채널에서 옵션이 없는 단일 상품이면 비워 두세요.</p></div>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>내부 상품 옵션</legend>
        <div><FormLabel htmlFor="mapping-product" required>상품</FormLabel>
          <FormSelect id="mapping-product" value={product} options={productOptions} required
            onChange={value => {setProduct(value); change('sku_id', '');}} placeholder="내부 상품 선택"/></div>
        <div><FormLabel htmlFor="mapping-sku" required>재고 옵션 (SKU)</FormLabel>
          <FormSelect id="mapping-sku" value={form.sku_id} options={skuOptions.map(sku => ({
            value: sku.id, label: [sku.code, sku.color, sku.size, !sku.is_active ? '사용 중지' : ''].filter(Boolean).join(' · '),
          }))} required disabled={!product} onChange={value => change('sku_id', value)} placeholder={product ? '재고 옵션 선택' : '상품을 먼저 선택하세요'}/></div>
        {productOptions.length === 0 && <p className="catalog-note">연결할 상품 옵션이 없습니다. <Link href="/admin/catalog/options/new">옵션 등록</Link>에서 먼저 추가해 주세요.</p>}
      </fieldset>
      {error && <p className="sales-error" ref={errorRef} tabIndex={-1} role="alert">{error}</p>}
      <div className="sales-save">
        <button type="submit" disabled={busy || !productOptions.length} className="catalog-primary">{busy ? '저장 중…' : 'SKU 연결 저장'}</button>
        <Link href={list} className="catalog-link-button">취소</Link>
      </div>
    </form>}
  </main>;
}
