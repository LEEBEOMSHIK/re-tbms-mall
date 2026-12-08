export type GuideCapture = {file:string;width:number;height:number;alt:string;caption:string;markers:{x:number;y:number;width:number;height:number;label:string}[]};
export const PRODUCTION_GUIDE_CAPTURES: Record<string, GuideCapture | null> = {
  'sales-analysis:0': {file:'sales-analysis-production-pc.jpg',width:1440,height:1040,
    alt:'운영 판매 분석의 주문일과 채널·분류 필터, 오른쪽의 조회 버튼',caption:'주문일과 판매 조건을 선택해 실제 주문을 조회합니다.',
    markers:[{label:'조회',x:88.33,y:26.15,width:7.22,height:4.62}]},
  'sales-channels:0': {file:'sales-channels-production-pc.jpg',width:1440,height:1040,
    alt:'운영 판매 채널 관리의 SKU 연결 목록',caption:'운영에서는 SKU 연결을 등록하고 목록에서 확인합니다.',
    markers:[{label:'SKU 연결 등록',x:86.68,y:5.43,width:10.62,height:4.23}]},
  'sales-analysis:1': null,
};

export function guideCapture(key: string, production: boolean): GuideCapture | null | undefined {
  if (production && Object.hasOwn(PRODUCTION_GUIDE_CAPTURES, key)) return PRODUCTION_GUIDE_CAPTURES[key];
  return GUIDE_CAPTURES[key];
}

export const GUIDE_CAPTURES: Record<string, GuideCapture> = {
  'shop-information:0': {file:'shop-information-entry-pc.jpg',width:1440,height:1000,
    alt:'사이트 관리의 고객 안내 관리 진입 링크',caption:'사이트 관리의 고객 안내에서 고객 안내 관리를 엽니다.',
    markers:[{label:'고객 안내 관리',x:58.65,y:35.68,width:38.65,height:7.35}]},
  'shop-information:1': {file:'shop-information-edit-pc.jpg',width:1440,height:1000,
    alt:'배송 안내 편집 화면의 본문 입력과 초안 저장 버튼',caption:'내용을 확인한 뒤 초안을 저장합니다.',
    markers:[{label:'초안 저장',x:18.33,y:60.04,width:9.4,height:5}]},
  'shop-information:2': {file:'shop-information-publish-pc.jpg',width:1440,height:1000,
    alt:'저장된 사업자 정보 초안과 현재 공개본을 비교하는 게시 검토 화면',caption:'확인 체크를 마친 뒤 고객에게 게시를 누릅니다.',
    markers:[{label:'고객에게 게시',x:84.79,y:46.29,width:11.32,height:5}]},
  'claims:10': {
    file:'claims-review-queue-pc.jpg',width:1440,height:1120,
    alt:'반품·교환 검토 대기 목록에서 합회수 환불과 운임 보류가 나뉘어 표시된 화면',
    caption:'검토 대기에서 접수의 보류 사유와 현재 담당을 확인합니다.',
    markers:[{label:'검토 대기',x:25.22,y:17.19,width:6.33,height:3.93}],
  },
  'claims:11': {
    file:'claims-review-assignment-pc.jpg',width:1440,height:1120,
    alt:'총괄이 주문·CS 담당자를 선택하고 합성 인계 메모를 입력한 검토 화면',
    caption:'주문·CS 담당자와 내부 확인 메모를 저장합니다.',
    markers:[{label:'담당 인계 저장',x:65.87,y:78.03,width:10.11,height:3.93}],
  },
  'claims:8': {
    file:'claims-freight-hold-pc.jpg',width:1440,height:1300,
    alt:'합성 접수의 운임 검토 보류 사유와 주문 증빙 확인 링크',
    caption:'보류 사유를 읽고 같은 주문의 증빙을 확인합니다.',
    markers:[{label:'주문 증빙 확인',x:20.35,y:32.22,width:10.02,height:3.38}],
  },
  'claims:9': {
    file:'claims-refund-recheck-pc.jpg',width:1440,height:1300,
    alt:'예정액 21,000원과 응답액 21,001원의 불일치, 전체 확인 이력 링크',
    caption:'최근 확인에서 불일치 금액을 대조하고 전체 확인 이력을 엽니다.',
    markers:[{label:'전체 확인 이력 보기',x:20.35,y:62.09,width:10.14,height:3.38}],
  },
  'claims:7': {
    file:'claims-return-freight-pc.jpg',width:1440,height:1300,
    alt:'합성 반품의 회수 운송장 번호, 함께 회수한 접수 선택, 반품 운임 정산 버튼',
    caption:'실제 회수 운송장을 기록하고 같은 운송장으로 회수한 접수를 선택합니다.',
    markers:[{label:'회수 운송장 번호',x:20.35,y:49.66,width:45.66,height:3.69},
      {label:'같이 회수한 접수',x:20.35,y:62.7,width:1.39,height:1.54},
      {label:'반품 운임 정산',x:54.44,y:86.33,width:10.11,height:3.38}],
  },
  'claims:5': {
    file:'claims-exchange-fee-pc.jpg',width:1440,height:1250,
    alt:'교환 SKU 1개 확보와 배송비 결제 확인 대기 6,000원, 교환 배송비 확인 버튼',
    caption:'결제사의 배송비 확인 결과를 조회한 뒤 교환 운송장을 등록할 수 있습니다.',
    markers:[{label:'교환 배송비 확인',x:53.58,y:93.84,width:10.97,height:3.52}],
  },
  'claims:6': {
    file:'claims-exchange-handoff-pc.jpg',width:1440,height:1250,
    alt:'교환 운송장 등록 후 확인한 교환 배송비 6,000원과 택배사 인계 확인 버튼',
    caption:'등록된 교환 운송장을 확인하고, 상품을 택배사에 넘긴 뒤 인계를 기록합니다.',
    markers:[{label:'택배사 인계 확인',x:53.58,y:85.73,width:10.97,height:3.52}],
  },
  'claims:3': {
    file:'claims-return-inspection-pc.jpg',width:1440,height:1250,
    alt:'합성 반품 2개에서 판매 가능 수량 1개를 입력한 검수 화면',
    caption:'원래 상품과 옵션을 대조한 후 판매 가능 수량을 저장합니다.',
    markers:[{label:'판매 가능 수량',x:20.35,y:88.12,width:45.66,height:3.84},
      {label:'처리 내용 저장',x:56.25,y:93.84,width:8.3,height:3.52}],
  },
  'claims:4': {
    file:'claims-return-refund-pc.jpg',width:1440,height:1250,
    alt:'합성 반품 환불 예정 상품 금액 24,000원과 환불 결과 확인 버튼',
    caption:'예정 상품 금액을 확인하고 결제사 결과를 대조합니다.',
    markers:[{label:'환불 결과 확인',x:56.25,y:93.22,width:8.3,height:3.52}],
  },
  'sales-orders:4': {
    file:'order-fulfillment-entry-pc.jpg',width:1440,height:980,
    alt:'결제 완료된 합성 주문 상세의 출고·배송 관리 버튼과 출고 배정 2개',
    caption:'결제 완료 주문 상세에서 출고 배정 수량을 확인하고 출고·배송 관리를 엽니다.',
    markers:[{label:'출고·배송 관리',x:20.07,y:42.14,width:10.58,height:4.59}],
  },
  'sales-orders:5': {
    file:'order-fulfillment-editor-pc.jpg',width:1440,height:980,
    alt:'출고 배정 2개가 표시된 합성 주문의 운송장 입력과 저장 버튼',
    caption:'택배사와 운송장 번호를 저장한 뒤 실제 인계를 기록하면 보유에서 배정 수량이 차감됩니다.',
    markers:[{label:'운송장 번호',x:58.37,y:79.55,width:25.49,height:4.9},
      {label:'운송장 저장',x:31.77,y:87.72,width:10.36,height:5.1}],
  },
  'sales-orders:7': {
    file:'order-payment-recovery-pc.jpg',width:1440,height:980,
    alt:'합성 주문의 결제 확인 중 상태와 결제 결과 조회 버튼',
    caption:'주문번호와 금액을 확인하고 결제 결과 조회를 누릅니다.',
    markers:[{label:'결제 결과 조회',x:31.77,y:41.05,width:9.7,height:4.49}],
  },
  'sales-orders:8': {
    file:'order-pre-dispatch-cancellation-pc.jpg',width:1440,height:980,
    alt:'합성 주문의 전체 취소 범위·환불 예정액·사유 선택과 등록 동작',
    caption:'결제금액과 취소 범위를 확인한 뒤 사유를 선택하고 취소 등록 및 환불 요청을 누릅니다.',
    markers:[{label:'취소 사유',x:31.77,y:40.73,width:25,height:4.49},
      {label:'취소 등록 및 환불 요청',x:31.77,y:46.65,width:12.71,height:4.49}],
  },
  'sales-orders:9': {
    file:'customer-cancel-review-pc.jpg',width:1440,height:980,
    alt:'고객 취소 요청 확인 화면의 취소 승인과 출고 계속 버튼',
    caption:'인계는 보류 중입니다. 취소 승인 또는 출고 계속을 기록합니다.',
    markers:[{label:'취소 승인 및 환불 요청',x:31.77,y:41.01,width:12.71,height:4.49},
      {label:'출고 계속',x:45.03,y:41.01,width:7.77,height:4.49}],
  },
  'admin-accounts:0': {
    file:'admin-accounts-desktop.jpg', width:1265, height:490,
    alt:'합성 관리자 목록의 더하기 등록 버튼과 연필 수정 버튼',
    caption:'더하기가 있는 등록 버튼으로 새 계정을 추가하고 각 행의 연필 버튼으로 기존 계정을 수정합니다.',
    markers:[
      {label:'관리자 계정 등록', x:84.08, y:9.8, width:14.02, height:9.8},
      {label:'계정 수정', x:87.96, y:34.29, width:8.17, height:10.2},
    ],
  },
  'admin-accounts:1': {
    file:'admin-account-return-desktop.jpg', width:1265, height:600,
    alt:'등록 후 돌아온 관리자 계정 목록의 저장한 계정과 인라인 확인 문구',
    caption:'계정이 저장되면 목록의 해당 행에서 표시 이름, 역할과 저장 결과를 확인합니다.',
    markers:[{label:'저장한 계정과 안내 문구',x:22.5,y:27.5,width:13,height:14}],
  },
  "sales-analysis:0": {file:"sales-analysis-desktop.jpg",width:1600,height:886,alt:"판매 분석 조회 조건 오른쪽에 돋보기가 있는 보라색 버튼",caption:"날짜와 조건을 선택하고 돋보기가 있는 조회 버튼으로 적용합니다.",markers:[{label:"주문일 범위",x:18.9,y:21.1,width:34,height:5.5},{label:"조회",x:89.4,y:30.7,width:6.5,height:5.5}]},
  "sales-analysis:1": {file:"sales-analysis-results-desktop.jpg",width:1440,height:900,alt:"합성 주문 판매 요약과 상품별 실적에 나타난 SKU 미연결 행",caption:"확인된 상품금액과 SKU 미연결 품목의 실적을 함께 확인합니다.",markers:[{label:"확인된 상품금액",x:18.33,y:32.44,width:19.11,height:10.06},{label:"SKU 미연결과 확인 금액",x:20.07,y:82.67,width:39.87,height:8.25}]},
  "sales-channels:0": {file:"sales-channels-desktop.jpg",width:1440,height:1000,alt:"판매 채널 관리의 SKU 연결 목록과 합성 주문 가져오기 버튼",caption:"채널 상품 옵션 연결을 등록·수정하고 합성 주문 가져오기와 SKU 검토를 엽니다.",markers:[{label:"SKU 연결 등록",x:86.68,y:5.65,width:10.62,height:4.40},{label:"수정",x:84.15,y:46.01,width:5.39,height:4.40},{label:"합성 주문 SKU 검토",x:73.06,y:5.65,width:12.78,height:4.40},{label:"합성 주문 가져오기",x:59.93,y:5.65,width:12.30,height:4.40}]},
  "sales-channels:1": {file:"sales-channel-editor-desktop.jpg",width:1920,height:1063,alt:"합성 외부 상품 코드가 입력된 SKU 연결 등록 폼",caption:"외부 코드를 입력하고 내부 SKU를 고른 후 저장합니다.",markers:[{label:"외부 상품 코드",x:19.5,y:32.8,width:37,height:4.6},{label:"재고 옵션",x:19.5,y:63.1,width:37,height:4.6},{label:"SKU 연결 저장",x:20.1,y:71,width:6.7,height:4.6}]},
  "external-sku-review:0": {file:"sku-review-list-pc.jpg",width:1440,height:900,alt:"판매 계정 선택과 승인 가능 및 후보 충돌을 표시한 합성 주문 SKU 목록",caption:"판매 계정을 고른 뒤 후보와 기존 연결을 확인하고 선택 승인을 엽니다.",markers:[{label:"판매 계정 선택",x:20.07,y:26.56,width:27.78,height:5.33},{label:"선택 승인",x:87.32,y:26.56,width:8.23,height:5.33}]},
  "external-sku-review:1": {file:"sku-review-approval-guide.jpg",width:1440,height:900,alt:"첫 합성 주문 품목만 체크한 선택 승인 화면",caption:"승인할 품목을 체크하고 선택 품목 승인을 누릅니다.",markers:[{label:"품목 선택",x:84.49,y:47.64,width:5.53,height:4.89},{label:"선택 품목 승인",x:85.07,y:86.94,width:10.49,height:5.33}]},
  "external-sku-review:2": {file:"sku-review-history-pc.jpg",width:1440,height:900,alt:"합성 판매 계정의 후보 근거 변경과 품목 승인 내역",caption:"변경 이력에서 후보의 근거 버전과 품목별 승인 내역을 확인합니다.",markers:[{label:"후보 근거 변경",x:20.07,y:40.11,width:7.44,height:3.33},{label:"품목 승인 내역",x:20.07,y:88.67,width:7.44,height:3.33}]},
  "demo-order-imports:0": {file:"demo-import-list-pc.jpg",width:1440,height:1000,alt:"합성 주문 가져오기 이력과 결과 보기 버튼",caption:"이전 결과를 열거나 새 엑셀 가져오기를 시작합니다.",markers:[{label:"엑셀 가져오기",x:85.43,y:21.65,width:10.13,height:4.40},{label:"결과 보기",x:79.63,y:48.15,width:7.42,height:4.40}]},
  "demo-order-imports:1": {file:"demo-import-upload-pc.jpg",width:1440,height:1460,alt:"스마트스토어 필수 열이 펼쳐진 양식 안내와 예시 엑셀 다운로드",caption:"판매 채널의 필수 열을 확인하고 예시를 내려받거나 준비한 엑셀로 미리보기를 실행합니다.",markers:[{label:"판매 채널",x:20.07,y:19.52,width:24.1,height:3.29},{label:"합성 엑셀 양식",x:20.14,y:23.97,width:49.17,height:3.36},{label:"필수 열",x:21.25,y:35.21,width:46.94,height:4.73},{label:"합성 예시 엑셀 다운로드",x:53.59,y:28.42,width:14.61,height:3.29},{label:"엑셀 파일",x:20.07,y:52.19,width:49.31,height:4.14},{label:"미리보기",x:28.87,y:63.31,width:8.01,height:3.29}]},
  "demo-order-imports:2": {file:"demo-import-header-errors.jpg",width:1440,height:980,alt:"스마트스토어 합성 엑셀 2행의 누락과 중복 필수 열 안내",caption:"안내한 제목 행의 누락·중복 열을 고치고 수정한 파일로 다시 미리봅니다.",markers:[{label:"확인할 엑셀 행",x:20.97,y:27.45,width:47.5,height:2.45},{label:"누락된 필수 열",x:20.97,y:32.86,width:47.5,height:2.45},{label:"중복된 필수 열",x:20.97,y:36.12,width:47.5,height:2.45},{label:"수정 파일 선택",x:20.07,y:66.12,width:49.31,height:6.16},{label:"미리보기",x:28.87,y:82.69,width:8.01,height:4.9}]},
  "demo-order-imports:3": {file:"demo-import-preview-pc.jpg",width:1440,height:1460,alt:"예상 신규·중복과 오류 두 행, 상태 필터 옆 오류 행 CSV 다운로드 버튼",caption:"오류 행 CSV를 내려받아 원본을 고친 뒤, 다시 미리보고 가져오기를 확정합니다.",markers:[{label:"저장 전 미리보기",x:20.07,y:49.89,width:16.12,height:2.05},{label:"예상 신규·중복·오류",x:20.07,y:55.44,width:75.49,height:7.74},{label:"가져오기 확정",x:85.35,y:50.47,width:10.21,height:3.29},{label:"처리 상태 필터",x:64.17,y:70.78,width:16.67,height:3.29},{label:"오류 행 CSV 다운로드",x:81.67,y:70.78,width:13.89,height:3.29},{label:"4행 오류와 사유",x:20.07,y:86.12,width:75.49,height:3.84}]},
  "demo-order-imports:4": {file:"demo-import-first-pc.jpg",width:1440,height:1070,alt:"가져오기 결과의 주문일과 SKU 검토, 채널 판매 분석, 재가져오기 링크",caption:"확정 결과와 주문일을 확인하고 해당 계정 SKU 검토 또는 채널 판매 분석을 엽니다.",markers:[{label:"처리 요약",x:20.07,y:33.41,width:75.49,height:10.56},{label:"판매 계정 SKU 검토",x:20.07,y:50.23,width:12.78,height:4.11},{label:"채널 판매 분석",x:33.69,y:50.23,width:10.4,height:4.11},{label:"수정한 엑셀 다시 가져오기",x:44.92,y:50.23,width:15.41,height:4.11},{label:"처리 상태",x:78.89,y:63.97,width:16.67,height:4.49}]},
  "catalog:0": {file:"category-workspace-products.jpg",width:1583,height:815,alt:"최상위 카테고리 버튼 아래에 상품 검색과 게시 상태가 표시된 전체 상품 목록",caption:"상단에서 최상위 카테고리를 선택하고 상품 검색과 게시 상태를 설정합니다.",markers:[{label:"최상위 카테고리",x:19.7,y:30.1,width:31.8,height:5.9},{label:"상품 검색",x:19.7,y:44.5,width:39.8,height:5.9},{label:"게시 상태",x:60.4,y:44.5,width:29.4,height:5.9},{label:"상품 등록",x:19.7,y:53.3,width:5.8,height:5.4}]},
  "catalog:5": {file:"category-workspace-editor.jpg",width:1583,height:876,alt:"키링·액세서리 최상위 카테고리 수정 화면의 아이콘과 저장",caption:"아이콘 선택 옆에서 모양을 확인하고 하단에서 저장합니다.",markers:[{label:"카테고리 아이콘 선택",x:18.9,y:32.4,width:35.3,height:5.5},{label:"최상위 카테고리 저장",x:19.9,y:91.3,width:10.4,height:5.5}]},
  "catalog:6": {file:"category-workspace-detail.jpg",width:1583,height:876,alt:"세부 카테고리 목록과 최상위 카테고리 필터",caption:"세부 카테고리에서 최상위 분류를 골라 목록을 좁힙니다.",markers:[{label:"세부 카테고리 화면",x:26.85,y:10.1,width:8.3,height:5},{label:"최상위 카테고리 필터",x:17.3,y:26.9,width:31.9,height:5.6}]},
  "faq:1": {file:"faq-editor.jpg",width:1583,height:815,alt:"합성 FAQ의 카테고리·질문·답변 편집과 하단 저장 버튼",caption:"질문과 답변을 작성하고 공개 여부를 정한 뒤 질문 저장을 누릅니다.",markers:[{label:"질문 저장",x:81.3,y:89.9,width:5.7,height:5.8}]},
  "claims:1": {"width": 1137, "height": 1088, "markers": [{"label": "접수 처리", "x": 83.04199648197009, "y": 18.51420504, "width": 7.951297273526825, "height": 4.04249061}], "file": "order-claims-detail.jpg", "alt": "합성 반품 접수의 고객 원문·회수주소·처리 이력과 접수 처리 버튼", "caption": "신청 내용과 진행 내역을 확인하고 접수 처리에서 다음 단계를 기록합니다. 합성 검증 화면입니다."},
  "carrier-preparation:1": {"file": "carrier-inquiry.jpg", "width": 1089, "height": 473, "alt": "택배사 계약 견적 문의문과 복사 버튼", "caption": "문의문 복사를 누른 뒤 출고지와 예상 물량을 입력해 후보 업체에 보내세요.", "markers": [{"label": "문의문 복사", "x": 0, "y": 79.63, "width": 10.88, "height": 9.55}]},
  "pg-preparation:1": {
    "file": "pg-preparation.jpg",
    "width": 1425,
    "height": 990,
    "alt": "PG 도입 준비에서 문의문을 복사하고 업체별 추가 문장을 확인합니다.",
    "caption": "문의문 복사를 누른 뒤 외부 문서에 붙여넣어 빈칸을 채웁니다.",
    "markers": [
      {
        "label": "문의문 복사",
        "x": 20,
        "y": 47.7265625,
        "width": 8.22536892361111,
        "height": 4.51953125
      }
    ]
  },
  "design-system:0": {
    "file": "design-system.jpg",
    "width": 1137,
    "height": 1056,
    "alt": "입력·선택 분류에서 기본·오류·선택 버튼과 스위치·체크박스·라디오 상태를 직접 비교합니다.",
    "caption": "입력·선택 분류에서 기본·오류·선택 버튼과 스위치·체크박스·라디오 상태를 직접 비교합니다.",
    "markers": [
      {
        "label": "입력·선택",
        "x": 17.925461741424805,
        "y": 0.78125,
        "width": 7.886708443271767,
        "height": 4.166666666666666
      }
    ]
  },
  "start:1": {file:"category-workspace.jpg",width:1600,height:886,alt:"운영 사이드바에서 바로 열리는 최상위 카테고리 목록",caption:"카테고리 관리에서 최상위 목록이 바로 열립니다. 위쪽 링크를 눌러 세부 목록으로 전환합니다.",markers:[{label:"카테고리 관리",x:2.3,y:41.7,width:12.7,height:5},{label:"세부 카테고리",x:26.9,y:10.1,width:8.2,height:5},{label:"최상위 카테고리 등록",x:85.6,y:18.4,width:11.9,height:5}]},
  "catalog:1": {"file": "catalog-detail-types.jpg", "width": 1137, "height": 1000, "markers": [{"label": "기본정보", "x": 2.550571679859279, "y": 49.13984375, "width": 7.375494722955145, "height": 4.65}, {"label": "디자인·구성", "x": 18.32742414248021, "y": 49.13984375, "width": 8.863099164467897, "height": 4.65}, {"label": "상품 유형", "x": 4.397537379067722, "y": 77.58984375, "width": 44.898856640281444, "height": 4.8}], "alt": "DIY 키트 기본정보와 유형별 옵션 탭입니다. SKU 등록 후 상품 유형은 잠기며 기존 옵션·재고를 유지합니다.", "caption": "DIY 키트 기본정보와 유형별 옵션 탭입니다. SKU 등록 후 상품 유형은 잠기며 기존 옵션·재고를 유지합니다."},
  "catalog:3": {"file": "catalog-options-types.jpg", "width": 1137, "height": 1540, "markers": [{"label": "처음 등록할 재고", "height": 3.116883116883117, "width": 14.445223175021988, "x": 55.29010004397537, "y": 75.38301542207792}], "alt": "신규 조합의 처음 등록할 재고를 입력하고 하단 등록 버튼으로 확정합니다.", "caption": "신규 조합의 처음 등록할 재고를 입력하고 하단 등록 버튼으로 확정합니다."},
  "catalog:4": {
    "file": "catalog-price.jpg",
    "width": 1087,
    "height": 1187,
    "alt": "할인 기준을 선택하고 해당 금액 또는 할인율을 입력한 뒤 최종 판매가를 확인하고 저장합니다.",
    "caption": "할인 기준을 선택하고 해당 금액 또는 할인율을 입력한 뒤 최종 판매가를 확인하고 저장합니다.",
    "markers": [
      {
        "label": "상품 운영 상태",
        "x": 2.2999080036798527,
        "y": 23.663911120471777,
        "width": 46.59613615455382,
        "height": 4.043807919123841
      },
      {
        "label": "할인 적용 스위치",
        "x": 93.28426862925483,
        "y": 37.48025484414491,
        "width": 4.415823367065317,
        "height": 3.7068239258635214
      },
      {
        "label": "할인 기준",
        "x": 2.2999080036798527,
        "y": 46.57882266217355,
        "width": 55.19779208831647,
        "height": 4.043807919123841
      },
      {
        "label": "할인율 입력",
        "x": 2.2999080036798527,
        "y": 55.08766849199663,
        "width": 55.19779208831647,
        "height": 4.043807919123841
      },
      {
        "label": "가격·공개 설정 저장",
        "x": 2.2999080036798527,
        "y": 92.34019587194608,
        "width": 15.889489420423184,
        "height": 4.212299915754001
      }
    ]
  },
  "inventory:0": {
    file: "inventory-stock-overview.jpg",
    width: 1440,
    height: 1450,
    alt: "의류를 선택한 합성 재고 목록의 판매 가능 수량, 보유·결제 확보·출고 배정과 누계 보기",
    caption: "최상위 카테고리를 선택하고 옵션별 판매 가능 수량과 보유·결제 확보·출고 배정을 확인합니다. 누계 보기에서 입출고 누계를 확인합니다.",
    markers: [
      { label: "최상위 카테고리", x: 25.81, y: 13.86, width: 6.92, height: 3.31 },
      { label: "현재 보유 재고", x: 20.07, y: 33.48, width: 18.04, height: 8.72 },
      { label: "보유·결제 확보·출고 배정", x: 52.88, y: 77.2, width: 15.66, height: 5.52 },
      { label: "누계 보기", x: 81.55, y: 80.65, width: 6.53, height: 3.03 },
    ],
  },
  "inventory:1": {
    "file": "inventory-form.jpg",
    "width": 1137,
    "height": 909,
    "alt": "총괄 관리자 입고 화면의 공장·공급처, 옵션 선택, 입고 수량, 입고 기록 버튼",
    "caption": "총괄 관리자의 입고 화면입니다. 입고처·옵션·수량을 입력하고 하단의 입고 기록을 누릅니다.",
    "markers": [
      {
        "label": "공장·공급처",
        "x": 2.198768689533861,
        "y": 45.5995599559956,
        "width": 95.60246262093229,
        "height": 5.2805280528052805
      },
      {
        "label": "옵션 선택",
        "x": 2.198768689533861,
        "y": 63.09130913091309,
        "width": 47.0976253298153,
        "height": 5.2805280528052805
      },
      {
        "label": "입고 수량",
        "x": 50.703605980650835,
        "y": 63.09130913091309,
        "width": 47.0976253298153,
        "height": 5.2805280528052805
      },
      {
        "label": "하단 입고 기록",
        "x": 2.198768689533861,
        "y": 89.93399339933993,
        "width": 8.208278364116095,
        "height": 5.500550055005501
      }
    ]
  },
  "design:0": {
    "file": "design-list.jpg",
    "alt": "새 디자인 만들기로 시작하고, 저장된 시안 카드를 눌러 이어서 작업합니다.",
    "caption": "새 디자인 만들기로 시작하고, 저장된 시안 카드를 눌러 이어서 작업합니다.",
    "markers": [
      {
        "x": 81.18140243902438,
        "y": 6.8235294117647065,
        "width": 16.477134146341463,
        "height": 5.647058823529412,
        "label": "새 디자인 만들기"
      },
      {
        "x": 2.341463414634146,
        "y": 40.88235294117647,
        "width": 30.211128048780488,
        "height": 53.01930147058823,
        "label": "저장된 디자인 보기"
      }
    ],
    "width": 1025,
    "height": 850
  },
  "factory:0": {
    "file": "factory-list.jpg",
    "alt": "상품의 시안 상세에서 담당 공장과 이력을 확인합니다. 제작 요청과 수령·검수는 상단 메뉴로 이동합니다.",
    "caption": "상품의 시안 상세에서 담당 공장과 이력을 확인합니다. 제작 요청과 수령·검수는 상단 메뉴로 이동합니다.",
    "markers": [
      {
        "x": 78.27896341463415,
        "y": 69.39338235294117,
        "width": 9.577743902439025,
        "height": 5.176470588235294,
        "label": "가이드 그래픽 티셔츠 상세·이력"
      },
      {
        "x": 13.506859756097562,
        "y": 17.529411764705884,
        "width": 13.550304878048781,
        "height": 5.176470588235294,
        "label": "제작 요청 목록"
      },
      {
        "x": 42.94893292682927,
        "y": 17.529411764705884,
        "width": 13.636432926829267,
        "height": 5.176470588235294,
        "label": "수령·검수 관리"
      }
    ],
    "width": 1025,
    "height": 850
  },
  "merchandising:0": {
    "file": "merchandising-list.jpg",
    "height": 932,
    "width": 1152,
    "alt": "홈 진열 관리의 상품 진열 화면과 상단 광고 메뉴",
    "caption": "상품 진열에서 섹션을 등록·수정하고 상단 광고를 눌러 광고 설정으로 전환합니다.",
    "markers": [
      {
        "label": "상단 광고",
        "x": 8.20583767361111,
        "y": 15.343347639484978,
        "width": 7.51953125,
        "height": 4.721030042918455
      },
      {
        "label": "진열 섹션 등록",
        "x": 88.04389105902779,
        "y": 7.618025751072961,
        "width": 11.95610894097221,
        "height": 5.150214592274678
      },
      {
        "label": "기존 섹션 수정",
        "x": 89.50466579861111,
        "y": 70.88418723175965,
        "width": 2.223036024305556,
        "height": 4.721030042918455
      }
    ]
  },
  "merchandising:2": {
    "file": "merchandising-hero.jpg",
    "width": 1440,
    "height": 1000,
    "alt": "관리자 입력 화면의 하단 저장 영역",
    "caption": "입력 내용을 확인하고 하단 저장 영역에서 저장합니다. 저장 후 완료 안내를 확인하세요.",
    "markers": [
      {
        "label": "저장 영역",
        "x": 18.333333333333332,
        "y": 91.7,
        "width": 78.95833333333333,
        "height": 8.3
      }
    ]
  },
  "brand:1": {"width": 1137, "height": 278, "markers": [{"label": "계속 편집", "x": 15.02858399296394, "y": 73.69369369369369, "width": 8.208278364116095, "height": 17.2972972972973}], "file": "brand-save-result.jpg", "alt": "합성 브랜드 초안 저장 완료와 계속 편집 버튼", "caption": "저장 완료에서 관리 화면으로 이동하거나 계속 편집합니다. 초안 저장만으로 고객 화면은 변경되지 않습니다."},
  "brand:4": {
    "file": "brand-library.jpg",
    "width": 1425,
    "height": 1742,
    "alt": "관리자 로고 자료실의 등록·교체와 게시 버튼",
    "caption": "등록·교체에서 초안을 저장하고 미리보기를 확인한 다음, 이 화면에서 게시합니다.",
    "markers": [
      {
        "x": 20.280701754385966,
        "y": 9.953537600459242,
        "width": 10.791118421052632,
        "height": 2.755453501722158,
        "label": "자료 등록·교체"
      },
      {
        "x": 43.17324561403509,
        "y": 9.953537600459242,
        "width": 7.189144736842105,
        "height": 2.755453501722158,
        "label": "초안 게시"
      }
    ]
  },
  "brand:0": {
    "file": "brand-overview.jpg",
    "width": 1440,
    "height": 900,
    "alt": "브랜드 소개 초안과 게시 상태",
    "caption": "게시 상태를 확인한 뒤 초안 편집을 누릅니다.",
    "markers": [
      {
        "label": "초안 편집",
        "x": 20.069444444444446,
        "y": 40.27777777777778,
        "width": 7.398003472222222,
        "height": 5.333333333333334
      }
    ]
  },
  "navigation:0": {
    "file": "menu-overview.jpg",
    "width": 1152,
    "height": 785,
    "alt": "저장된 관리자 메뉴 설정과 편집 진입 링크",
    "caption": "저장된 그룹과 표시 상태를 확인한 뒤 메뉴 구성 편집을 누릅니다.",
    "markers": [
      {
        "label": "메뉴 구성 편집",
        "x": 87.29654947916666,
        "y": 25.73248407643312,
        "width": 12.703450520833334,
        "height": 5.923566878980892
      }
    ]
  },
  "navigation:1": {
    "file": "menu-edit.jpg",
    "width": 1440,
    "height": 1000,
    "alt": "관리자 입력 화면의 하단 저장 영역",
    "caption": "입력 내용을 확인하고 하단 저장 영역에서 저장합니다. 저장 후 완료 안내를 확인하세요.",
    "markers": [
      {
        "label": "저장 영역",
        "x": 18.333333333333332,
        "y": 65.7890625,
        "width": 78.95833333333333,
        "height": 8.15
      }
    ]
  },
  "reviews:0": {
    "file": "reviews-list.jpg",
    "width": 1440,
    "height": 1000,
    "alt": "고객 원문을 강조한 리뷰 관리",
    "caption": "고객 리뷰 내용을 확인한 뒤 답변과 공개 상태를 관리합니다.",
    "markers": [
      {
        "label": "고객 리뷰 내용",
        "x": 23.40277777777778,
        "y": 62.546875,
        "width": 33.29861111111111,
        "height": 5.4375
      }
    ]
  },
  "reviews:1": {
    "file": "review-edit.jpg",
    "width": 1440,
    "height": 1000,
    "alt": "고객 원문을 강조한 리뷰 관리",
    "caption": "고객 리뷰 내용을 확인한 뒤 답변과 공개 상태를 관리합니다.",
    "markers": [
      {
        "label": "고객 리뷰 원문",
        "x": 22.291666666666668,
        "y": 22.2,
        "width": 71.04166666666667,
        "height": 11.71875
      }
    ]
  },
  "recovery:0": {
    "file": "save-result.jpg",
    "alt": "저장 완료 문구에서 확정된 상태를 확인합니다. 상세 보기에서 저장된 결과와 이력을 확인할 수 있습니다.",
    "caption": "저장 완료 문구에서 확정된 상태를 확인합니다. 상세 보기에서 저장된 결과와 이력을 확인할 수 있습니다.",
    "markers": [
      {
        "x": 5.463414634146342,
        "y": 14.941176470588236,
        "width": 90.53658536585367,
        "height": 15.294117647058824,
        "label": "서버가 확정한 저장 결과"
      },
      {
        "x": 81.59298780487805,
        "y": 73.95220588235294,
        "width": 9.994664634146341,
        "height": 5.411764705882352,
        "label": "저장된 상세 내용 확인"
      }
    ],
    "width": 1025,
    "height": 850
  },
  "reviews:2": {
    "file": "review-thread.jpg",
    "width": 1440,
    "height": 1000,
    "alt": "고객 리뷰와 연결된 RE:TAG 답변",
    "caption": "원문 아래 연결된 RE:TAG 답변과 공개 상태를 확인합니다. 관리 기록은 별도로 펼칠 수 있습니다.",
    "markers": [
      {
        "label": "RE:TAG 답변",
        "x": 24.791666666666668,
        "y": 36.31875,
        "width": 68.54166666666667,
        "height": 10.3796875
      }
    ]
  },
  "merchandising:1": {
    "file": "merchandising-edit.jpg",
    "width": 1440,
    "height": 1000,
    "alt": "관리자 입력 화면의 하단 저장 영역",
    "caption": "입력 내용을 확인하고 하단 저장 영역에서 저장합니다. 저장 후 완료 안내를 확인하세요.",
    "markers": [
      {
        "label": "저장 영역",
        "x": 18.333333333333332,
        "y": 91.85,
        "width": 78.95833333333333,
        "height": 8.15
      }
    ]
  },
  "factory:2": {
    "file": "shipments-list.jpg",
    "alt": "처리 상태로 수령할 건을 찾고 상품 이름을 눌러 수령 화면으로 이동합니다.",
    "caption": "처리 상태로 수령할 건을 찾고 상품 이름을 눌러 수령 화면으로 이동합니다.",
    "markers": [
      {
        "x": 74.48780487804878,
        "y": 20.705882352941178,
        "width": 22.195121951219512,
        "height": 6.11764705882353,
        "label": "처리 상태"
      },
      {
        "x": 5.951219512195122,
        "y": 60.23529411764705,
        "width": 16.21646341463415,
        "height": 5.176470588235294,
        "label": "가이드 그래픽 티셔츠"
      }
    ],
    "width": 1025,
    "height": 850
  },
  "catalog:2": {"file": "catalog-options-types.jpg", "width": 1137, "height": 1540, "markers": [{"label": "디자인 선택", "x": 2.198768689533861, "y": 43.96103896103896, "width": 47.0976253298153, "height": 10.61028814935065}, {"label": "구성 선택", "x": 50.703605980650835, "y": 43.96103896103896, "width": 47.0976253298153, "height": 10.61028814935065}], "alt": "DIY 키트는 디자인·구성을 선택합니다. 해당 유형의 기준값만 표시됩니다.", "caption": "DIY 키트는 디자인·구성을 선택합니다. 해당 유형의 기준값만 표시됩니다."},
  "sales-orders:0": {
    "file": "customer-cancel-order-list-pc.jpg",
    "width": 1440,
    "height": 980,
    "alt": "합성 취소 확인 대기 주문과 대기만 보기 필터",
    "caption": "상태 문구와 아이콘을 확인합니다. 취소 확인 대기만 보기로 고객 요청을 찾을 수 있습니다.",
    "markers": [
      { "label": "취소 확인 대기만 보기", "x": 18.33, "y": 30.69, "width": 12.42, "height": 4.49 },
      { "label": "확인 대기 주문", "x": 87.62, "y": 41.79, "width": 7.94, "height": 3.28 }
    ]
  },
  "sales-orders:1": {
    "file": "customer-cancel-order-search-pc.jpg",
    "width": 1440,
    "height": 980,
    "alt": "주문 검색과 상세 필터, 합성 주문 결과",
    "caption": "상세 필터 아이콘으로 조건을 펼칩니다. 조회 중에도 검색과 초기화를 사용할 수 있습니다.",
    "markers": [
      {
        "label": "상세 필터",
        "x": 83.17,
        "y": 23.24,
        "width": 3.06,
        "height": 4.49
      }
    ]
  },
  "sales-orders:3": {"file": "sales-order-release.jpg", "width": 977, "height": 476, "alt": "합성 주문 상세의 고객 직접 취소 사유와 목록으로 버튼", "caption": "주문·결제 상태 아래에서 재고 해제 사유를 확인하세요.", "markers": [{"x": 2.45, "y": 82.1, "width": 12.4, "height": 11.5, "label": "재고 해제 사유"}]},
  "sales-orders:2": {
    "file": "sales-orders-detail.jpg",
    "width": 1265,
    "height": 1043,
    "alt": "주문 당시 상품·금액·배송 정보와 진행 내역을 확인합니다. 합성 검증 화면입니다.",
    "caption": "주문 당시 상품·금액·배송 정보와 진행 내역을 확인합니다. 합성 검증 화면입니다.",
    "markers": [
      {
        "height": 4.218600191754554,
        "label": "목록으로",
        "width": 7.03125,
        "x": 89.921875,
        "y": 1.1505273250239694
      }
    ]
  },
  "inquiries:2": {"file":"inquiry-detail.jpg","width":1599,"height":823,"alt":"합성 고객 문의와 관리자 답변 수정 버튼","caption":"고객 내용을 확인하고 답변 작성 또는 답변 수정을 누릅니다.","markers":[{"x":83.9,"y":68.8,"width":5.7,"height":5.7,"label":"답변 수정"}]}
};
