'use client';

import {useEffect,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {AdminActionIcon} from '@/components/ui/admin-action-icon';
import {adminAuthFetch} from '@/lib/admin-auth-fetch';
import {downloadImportBlob,importSampleFilename,XLSX_MEDIA_TYPE,type DemoImportFormat} from '@/lib/demo-order-imports';
import {channelLabels,type ExternalChannel} from '@/lib/sales-operations';

function SampleDownload({channel}:{channel:ExternalChannel}) {
  const pending = useRef<AbortController|null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  useEffect(()=>()=>pending.current?.abort(),[]);

  async function download() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      const response = await adminAuthFetch(`/api/admin/demo-order-imports?channel=${channel}`,{
        cache:'no-store',signal:controller.signal,
      });
      if (response.status === 401 || response.status === 403) {
        setError('개인 총괄 계정으로 다시 로그인해 주세요.');
        return;
      }
      if (!response.ok || response.headers.get('content-type') !== XLSX_MEDIA_TYPE) throw Error('Sample unavailable');
      const file = await response.blob();
      if (!file.size) throw Error('Empty sample');
      if (!controller.signal.aborted) downloadImportBlob(file,importSampleFilename(channel));
    } catch {
      if (!controller.signal.aborted) setError('예시 엑셀을 내려받지 못했습니다. 다시 시도해 주세요.');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <div className="demo-import-sample">
    <button type="button" className="catalog-link-button sales-action" disabled={busy} onClick={()=>void download()}>
      <AdminActionIcon action="download"/>{busy ? '내려받는 중' : '합성 예시 엑셀 다운로드'}
    </button>
    {error && <p className="demo-import-alert" role="alert">{error}</p>}
  </div>;
}

export function ImportFormatHelp({channel,format}:{channel:ExternalChannel;format:DemoImportFormat|null}) {
  const router = useRouter();
  return <details className="demo-import-format">
    <summary>합성 엑셀 양식</summary>
    <div className="demo-import-format-body">
      {format ? <>
        <div className="demo-import-format-heading">
          <h3>{channelLabels[channel]} 필수 열</h3>
          <SampleDownload key={channel} channel={channel}/>
        </div>
        <p className="catalog-note">{format.header_rows === 2 ? '열 제목은 첫 행 또는 제목 다음 행에 넣으세요.' :
          '열 제목은 첫 행에 넣으세요.'} 예시 데이터는 테스트용입니다.</p>
        <ul className="demo-import-format-columns" aria-label="필수 열">
          {format.columns.map(column=><li key={column}>{column}</li>)}
        </ul>
        {format.optional_values.length>0 && <p className="catalog-note">
          {format.optional_values.join('·')} 열은 유지하고 값은 비워 둘 수 있어요.</p>}
        <p className="catalog-note">문자 셀로 입력 · {format.text_columns.join(', ')}</p>
        <p className="catalog-note">지원 주문 상태 · {format.statuses.join(', ')}</p>
      </> : <div className="demo-import-retry" role="alert">
        <p>엑셀 양식 안내를 불러오지 못했습니다.</p>
        <button type="button" className="catalog-link-button sales-action" onClick={()=>router.refresh()}>
          <AdminActionIcon action="refresh"/>다시 조회
        </button>
      </div>}
    </div>
  </details>;
}
