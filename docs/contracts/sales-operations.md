# 판매 분석과 판매 채널 관리

- R115 / WB263. 관리자만 조회·등록·수정한다. 기존 상품·SKU·주문과 재고 원장을 보존한다. 실제 외부 접속·파일 가져오기·송장 전송·재고 차감·정산은 별도 단계다.
- `GET /api/v1/admin/sales-analysis`는 `date_from`, `date_to` (한국 시간 주문일, 양끝 포함, 최대 93일), `channel` (all/storefront/smartstore/coupang), `scope` (live/demo), `dimension` (category/product/sku/channel), `category_id` (선택, unassigned 지원)를 받는다.
- 집계는 결제 상태 succeeded이면서 confirmed 또는 closed인 주문의 확정 주문 사본을 사용한다. 결제 대기·실패·취소·만료 주문은 제외한다. 기본 live는 합성 주문을 제외하고 demo는 합성 주문만 포함한다. 기간은 주문일이며 결제일과 다를 수 있다. 상품금액은 주문 당시 할인 반영 품목금액으로 배송비 및 환불을 차감하기 전 값이다. 배송비는 전체 주문 기준 요약만 표시하며 카테고리로 좁히면 미표시한다. 반품 접수 수량은 해당 주문 품목의 유효한 반품 신청 수량이며 거절·철회 및 교환은 제외한다. 환불 확정 금액과 정산은 확인 가능한 원장이 생긴 뒤 적용한다.
- 응답은 `available, summary, rows, days, categories`다. 요약은 `order_count,sold_units,goods_total,shipping_total,return_requested_units`이며 배송비는 null 가능하다. 행은 `id,label,detail,order_count,sold_units,goods_total,return_requested_units,on_hand`이며 on_hand는 SKU 현재고에 한해 표시한다. 일별은 `date,sold_units,goods_total`, 카테고리는 `id,name`이다. 분류는 현재 내부 SKU의 연결 기준이며 삭제·미연결 SKU는 미분류로 남긴다. 실제 자료 범위의 전체는 자사몰을 집계하며 실제 외부 채널은 available=false, summary=null, 빈 rows/days를 반환한다.
- WB282 합성 자료는 자사몰과 별도 합성 외부 주문 테이블의 판매 품목을 함께 집계한다. 합성 품목이 저장된 외부 채널은 기간에 주문이 없더라도 정상 빈 결과를 반환한다. 주문 건수는 판매처·계정·주문 번호를 묶어 구분하고, 상품과 SKU는 같은 내부 ID끼리 합산한다. 외부 품목을 내부 SKU에서 찾을 수 없으면 상품·SKU 집계의 `external-unmapped` 행과 카테고리 미분류에 남는다.
- WB283에서 확인된 SKU를 기존 합성 품목에 연결하면 다음 조회에서 상품·SKU·카테고리 소속이 바뀐다. 동일한 기간과 채널의 전체 주문 건수·수량·금액과 금액 미확인 품목 수는 연결 전후 일치한다. 여러 품목이 한 주문에서 동일 상품으로 모이면 상품별 주문 건수는 같은 외부 주문을 한 번 센다.
- 외부 품목 수량과 상품금액에는 확정 취소를 반영하며 완전히 취소된 품목을 제외한다. 취소금액이 미확인인 품목의 수량과 주문은 집계한다. 확인된 금액을 합산하고 요약·행·일별에 `missing_goods_count`를 제공한다. 품목이 있으나 금액을 전부 확인할 수 없으면 `goods_total`은 null이다. 실제 0원과 조회 결과 없음은 각각 숫자 0으로 유지하며 주문·품목 수로 구분한다. 외부 조회 범위는 요약에 `includes_external: true`를 제공한다. 외부 배송비는 제공 범위 밖이며, 외부 주문만 있는 상세 행의 반품 접수는 null로 제공한다. 전체 조회의 배송비는 선택 범위에 외부 품목이 실제 포함될 때만 숨긴다.
- `GET/POST /api/v1/admin/channel-mappings`, `GET/PUT /api/v1/admin/channel-mappings/{id}`를 사용한다. 목록은 `{items:[...]}`다. 입력은 `channel` (smartstore/coupang), `external_product_id`, `external_option_id` (단일 상품은 빈 문자열 가능), `sku_id`, `request_id` (POST의 UUID), `version` (PUT의 현재 버전)이다. 채널과 외부 상품·옵션 코드 조합의 중복은 409다. 등록 요청 재시도는 같은 요청 ID로 기존 결과를 확인할 수 있고 수정은 버전 충돌을 검사한다.
- 연결 응답은 `id,channel,external_product_id,external_option_id,sku_id,sku_code,product_name,option_label,version,updated_at`이다. 연결은 외부 코드와 내부 상품 옵션의 관계만 저장하며 채널 연결 상태나 재고에 영향을 주지 않는다.
- 웹 경로는 `/admin/sales-analysis`, `/admin/sales-channels`, `/admin/sales-channels/new`, `/admin/sales-channels/[id]/edit`다. 목록과 입력은 별도이며 저장 완료 화면에서 서버 확정 매핑을 표시한다.

## 서버 합성 SKU 검토 API

기준 경로는 `/api/v1/admin/external-sku-review/demo/{channel}/{seller_account_id}`다. 채널은 `smartstore` 또는 `coupang`이다. 기존 개인 총괄 계정이 필요하다. 인증 실패는 401, 권한 부족은 403이다. 성공 응답은 `Cache-Control: no-store`를 반환한다.

관리자 웹은 같은 계약을 `/demo/by-account/{channel}/{동작}?seller_account_id=...`로 호출한다. 판매 계정 ID에 슬래시나 URL 구분 문자가 있을 때도 같은 계정의 조회·승인·이력을 유지한다.

| 경로 | 입력 | 결과 |
| --- | --- | --- |
| `GET /api/v1/admin/external-sku-review/demo/sellers` | 없음 | 합성 판매 채널·계정·품목 수 |
| `GET /items` | `offset`, `limit` | 계정의 검토 품목·전체 수·화면용 `sku_labels` |
| `POST /preview` | `items`에 `order_id`, `item_key` | `items`에 품목 코드·연결 상태·현재 후보 근거와 `evidence.id` |
| `POST /approvals` | `items`에 `order_id`, `item_key`, `evidence_id` | `approvals`에 계정·품목 키·전후 SKU·승인 관리자 ID·시각·근거 ID |
| `GET /history` | 선택 인수 `evidence_before`, `approval_before`, `limit` | `candidate_changes`와 `approvals`, 각각 최신 ID부터 반환 |

미리보기·승인 대상은 요청당 최대 100개이며 이력의 `limit` 기본값은 50, 최대는 100이다. 이전 페이지는 각각 마지막으로 받은 근거 ID 및 승인 ID보다 작은 범위를 조회한다. 후보 근거 등록은 서버의 합성 자료 가져오기 함수에서 처리한다.

관리자 웹은 `/admin/sales-channels/review`에서 계정을 조회하고 `/review/approve`에서 선택 승인, `/review/history`에서 이력을 확인한다. `sku_labels`는 현재 카탈로그에서 확인한 상품 이름과 SKU 코드의 보조 표시값이다. 승인에는 품목 키와 현재 근거 ID를 전송한다. 409에서 그대로 보존한 선택은 최신 미리보기 후 명시적으로 재승인한다.

정규화된 합성 주문을 서버로 가져오면 판매 계정별 후보 근거가 위 검토 경로에 표시된다. 선택 승인 전의 품목은 판매 분석의 `SKU 미연결`에 남으며 승인된 품목만 내부 상품·SKU로 옮겨 집계한다. [합성 가져오기 계약](external-sales-normalization.md#합성-주문-가져오기와-후보-자동-생성)

## 관리자 합성 엑셀 가져오기 결과

- 개인 총괄만 `/api/v1/admin/demo-order-imports`의 `POST`(합성 XLSX 바이트, `channel`, `seller_account_id`, `request_id` UUID) 및 `GET`(내역, `offset`, `limit`)을 사용한다. `GET /{id}`에서 저장한 결과의 `summary`와 `rows`를 조회한다. 파일은 `application/octet-stream`으로 전송한다. 상세 행에는 엑셀 행 번호와 처리 상태, 고정 사유 코드만 저장한다.
- 개인 관리자·판매 채널·판매 계정·파일이 같으면 동일 요청 ID로 확정 결과를 돌려준다. 같은 ID로 다른 입력을 보내면 409다. 원본을 수정해서 가져올 때는 새 요청 ID를 발급한다. 유효한 행의 저장과 보고서 기록은 같은 트랜잭션으로 처리한다.
- `/admin/sales-channels/imports`는 내역, `/new`는 입력, `/{id}`는 결과 상세다. 원본 파일과 파일명은 서버에 보관하지 않는다. 실제 판매처 파일·계정 연동은 별도로 검토한다. [검증 기록](../reviews/demo-order-import-ui.md)
- 개인 총괄은 `POST /api/v1/admin/demo-order-imports/preview`에 같은 방식으로 파일·채널·계정을 보낸다. 응답은 `summary`, `rows`, 입력과 판정의 `preview_token`이다. 읽기 전용 스냅샷에서 파일 내부·기존 주문 중복을 판정한다. 보고서 ID나 저장 시각은 생성하지 않는다.
- 관리자 프록시를 통한 저장은 미리보기 토큰을 보낸다. 실제 판정이 토큰과 달라지면 전체 롤백 후 `409 import_preview_changed`를 반환한다. 동일 저장 요청 재확인은 기록된 확정 결과를 우선 반환한다. 백엔드의 기존 직접 가져오기에서는 토큰을 생략할 수 있다. [검증 기록](../reviews/demo-order-import-preview.md)
- 오류 CSV는 기존 미리보기 응답의 `invalid` 행으로 브라우저에서 생성한다. UTF-8 BOM을 사용하고 ‘엑셀 행 번호’, ‘사유’ 두 열에 원본 행 번호와 고정 안내를 담는다. 원본 데이터, 파일명·판매 계정·주문 정보는 포함하지 않는다. [검증 기록](../reviews/demo-order-import-error-download.md)
- 개인 총괄의 `GET /api/v1/admin/demo-order-imports/formats`는 채널별 필수 열·문자 열·값 생략 가능 열·열 제목 위치·지원 상태를 반환한다. `GET /sample?channel=smartstore|coupang`은 같은 규칙의 합성 2행 XLSX를 내려받는다. 두 읽기 동작에는 계정 식별자나 주문 데이터 변경이 없다. [검증 기록](../reviews/demo-order-import-samples.md)
- 파일 제목이 유효하지 않으면 기존 422와 `detail: "invalid_headers"`에 `header_issues: {row, missing, duplicate}`를 제공한다. 이름은 선택 채널의 고정 필수 열 목록에서만 선택한다. 유효 후보가 없는 경우 허용된 제목 위치에서 일치하는 열 이름이 가장 많은 행을 진단 대상으로 쓰고 동률이면 앞 행을 사용한다. 일치하는 이름이 없으면 `row: null`로 반환한다. [검증 기록](../reviews/demo-order-import-header-diagnostics.md)
- 새 확정 결과의 선택 필드 `order_period`는 신규·갱신·중복 품목의 한국 시간 주문일 범위를 담는다. 이전 보고서와 내역의 기존 요약 필드는 호환된다. 보고서 상세에서 해당 계정의 SKU 검토와 해당 채널의 합성·상품별 분석을 연다. 판매 분석은 채널 전체 기준이며 주문일 범위가 93일을 넘으면 마지막 주문일까지 최근 93일을 먼저 조회한다. [검증 기록](../reviews/demo-order-import-reconciliation.md)
- 외부 주문 수집과 판매 계정별 식별을 위한 후속 기준은 [외부 판매처 공통 데이터 설계](external-sales-normalization.md)에 기록한다.
