# WB229 / R111 반품·교환 API 계약

기준: `docs/superpowers/specs/2026-11-07-claims-design.md`. 개인정보는 인증된 상세·컨텍스트에서만 제공한다. 모든 응답은 `Cache-Control: no-store`. 고객 Bearer와 관리자 Bearer는 서로 대체할 수 없다.

## 경로

| 역할 | 메서드·경로 | 결과 |
|---|---|---|
| 고객 | GET `/api/v1/customer/claim-context/{order_id}` | Context |
| 고객 | GET/POST `/api/v1/customer/claims` | 목록 / 신규 Detail(201) |
| 고객 | GET/POST `/api/v1/customer/claims/{id}` | Detail / 행동 결과 Detail |
| 관리자 | GET `/api/v1/admin/claims` | 목록 |
| 관리자 | GET/POST `/api/v1/admin/claims/{id}` | Detail / 행동 결과 Detail |

목록 query: `order_id?`, `status?`, `limit=20`(1..50), `cursor?`. 결과 `{claims:Summary[],next_cursor:string|null}`. 필터 변경 시 커서는 재사용할 수 없다. 최신 created_at/id 순서이며 고객 범위 조건을 먼저 적용한다.

## DTO

Summary: `id,order_id,order_number,line_id,kind,status,quantity,reason,product_name,color,size,version,created_at,updated_at`. UUID·날짜·문자열은 string, quantity/version은 정수. kind는 `return|exchange`; version은 1부터 시작한다.

Detail: Summary + `description,received_date,shipping,target_sku_id:string|null,target_color:string|null,target_size:string|null,conversion_from:'reviewing'|'received'|'inspected'|null,photos:string[],events,customer_actions:string[],admin_actions:string[]`. 교환 대상 색상·사이즈는 접수 시점 사본이며 반품 전환 때 null로 변경한다. conversion_from은 전환 동의 대기 이전 처리 단계다.
shipping은 기존 checkout Shipping 계약(recipient,phone,postal_code,address,address_detail,memo). photos는 재인코딩한 PNG dataURL이며 별도 공개 URL은 없다. events는 `{id,action,status,note,actor:'customer'|'admin',at}[]`, 시간순이다. 최초 action은 `submit`이다.

Context: `{order:OrderDetail,eligible:boolean,ineligibility_reason:string|null,lines:[{line_id,remaining_quantity,exchange_options:[{sku_id,color,size,available_quantity}]}]}`. OrderDetail은 기존 sales-orders 계약을 그대로 사용한다. 교환 재고는 조회값이며 확보·출고가 아니다.

신규 body: `{request_id,order_id,line_id,kind,quantity,reason,description,received_date,shipping,target_sku_id?,photos?}`. request_id/order_id/line_id는 UUID. reason은 `change_mind|size_color|defective|wrong_item`; description trim 후 10..2000자. quantity 정수1..1000000, bool 금지. received_date는 YYYY-MM-DD, 주문일(한국시간)부터 현재 한국 날짜까지. 교환에만 target_sku_id 필요, 같은 상품의 실제 SKU만 허용. photos 기본[], 최대3개, PNG/JPEG 각 원본·재인코딩2MiB 이하, 4096px/1600만픽셀 이하 단일프레임. Pillow로 새 픽셀이미지를 생성해 EXIF/텍스트/ICC 제거. API 전체 요청9MiB 제한.

행동 body: `{request_id,version,action,note?}`. note 최대2000자, 관리자는 trim 후 필수. 고객 기본 빈 문자열. 응답은 서버 확정 Detail.

## 상태·권한

| 현재 상태 | 관리자 행동 → 상태 | 고객 행동 → 상태 |
|---|---|---|
| requested | review → reviewing | withdraw → withdrawn |
| reviewing | approve_collection → collection_pending; reject → rejected; 교환만 request_conversion → conversion_requested | withdraw → withdrawn |
| collection_pending | receive → received | 없음 |
| received | inspect → inspected; 교환 request_conversion → conversion_requested | 없음 |
| inspected | 반품 queue_refund → refund_pending; 교환 queue_exchange → exchange_pending; 교환 request_conversion → conversion_requested | 없음 |
| conversion_requested | 없음 | conversion_from이 reviewing일 때만 withdraw → withdrawn; convert_return → conversion_from 원래 단계 |
| refund_pending | 확정 대조 가능 건과 PG 연결 시 check_refund → refunded 또는 대기 유지 | 없음 |
| exchange_pending | WB303 교환 재고 확보·배송비 확인·운송장 등록·택배사 인계 | 없음 |
| refunded/exchange_shipped/rejected/withdrawn | 없음 | 없음 |

convert_return만 교환을 반품으로 바꾸고 target_sku_id와 conversion_from을 비운다. 회수품이 도착한 received/inspected 이후는 전환 대기 중에도 고객 철회 불가. 도착 확인과 검수 완료는 별도 단계이며 검수 이전 환불·교환 대기로 이동 불가. 환불·교환 대기는 주문 금액과 배송 사본을 유지한다. 검수 재입고와 환불 확정은 WB302를 따른다.

WB296에서 확인한 `refunded` 읽기 상태는 반품 상세에 `refund_amount`(0 이상 원화 정수)를 포함한다. 상세에서 확정 금액과 완료 이력을 제공하며 이 상태에서 실행할 관리자·고객 행동은 없다. 운영 요청 모델에는 수동 완료 명령이 없다. 합성 리허설은 격리된 외부 응답을 사용하고 상품금액 일부의 반품을 확인한다. 실제 배송비·부분 환불 금액 정책과 적용 기준은 PG 연동 시 검증한다.

## 원자성·실패

CatalogStore BEGIN IMMEDIATE 안에서 소유권·동일주문 품목·누적수량·version을 검사하고 접수/이력/멱등 결과를 함께 기록한다. rejected/withdrawn 이외의 기존 수량을 모두 차감하여 대기건을 중복 접수할 수 없다. paid succeeded + confirmed/closed + partially_shipped/shipped/delivered 주문만 접수. 수령일은 고객 진술이며 법정 기간·불량 여부를 자동 거절하지 않는다.

actor/customer 단위 request_id는 전체 접수/행동에서 유일하다. 같은 키·같은 정규화 body 재시도는 당시 응답을 반환하며 이후 상태변경이 있어도 동일하다. 다른 내용 재사용·수량초과·version충돌·잘못된 현재상태 행동은409, 입력오류422, 미인증401, 타인·없는 주문/접수/품목404, 요청크기413. admin note 누락422.

접수와 요청 키는 `order_claims`, `order_claim_requests`를 사용하고 확정 환불 원장은 WB302에 기록한다. 기존 sales-order 확장의 백업 정책 유지. 개인정보가 있는 DB와 백업은 기존 비공개 DB 접근 정책으로 운영한다. 사진 보존기간/삭제와 실 PG·택배·출고 연동은 후속 정책이다.

## WB302 · 반품 재입고와 환불 원장

- `inspect`의 반품 검수에서 `saleable_quantity`는 0 이상 접수 수량 이하의 정수다. 활성 원 SKU 및 WB298 출고 차감을 확인한 뒤 판매 가능 수량만 기존 재고 변동 계약에 기록한다. 출고 차감에서 생성한 원장과 원래 옵션을 찾을 수 없는 과거 주문은 재입고 없이 처리한다. 재고 변동, `inspection`의 검수·재입고 수량, 접수 상태와 요청 영수증은 단일 쓰기 트랜잭션에서 기록한다.
- 상품 불량·오배송의 합성 부분 반품은 원 주문 품목 단가와 접수 수량으로 환불 예정 상품 금액을 계산한다. 기존 확정 환불과 현재 대기를 합쳐 승인 거래 한도를 검사한다. 결제한 최초 배송비 또는 고객 부담 운임을 별도 정산해야 하는 건은 담당자가 확인할 대기로 남긴다.
- `sales_order_return_refunds`는 접수별 확정 예정액과 결제 참조·재시도 키를 기록한다. 개인 총괄·주문 CS의 `check_refund`는 결제사를 조회하며 공급자 결과의 주문·거래·원화·금액·요청 키가 일치할 때만 저장한다. 확정 환불 참조는 한 접수에서만 사용할 수 있다. 통신 대기는 동일 키로 재확인하고, 충돌한 동시 결과는 409다. 글이나 금액을 입력해 임의로 환불을 확정하는 경로는 없다.
- `refund_expected_amount`는 예정, `refund_amount`는 확정 원장 금액이다. 주문 상세의 `return_refunded_amount`에는 확인된 반품 환불 누계를 제공한다. 결제 참조·재시도 키는 응답에서 제외한다. 실 PG 연결 전에 조회 동작은 비활성이다.
- 되돌릴 때는 반품으로 변경한 재고 이동 기록 및 확정·대기 환불 원장을 대조하고, 원장을 읽는 지원 버전을 사용한다.

## WB303 · 교환 재고 확보와 택배사 인계

- `queue_exchange`는 검수가 완료된 교환에서 원 주문 상품과 같은 활성 SKU, 접수 당시 옵션, 가용 재고를 확인하고 수량을 확보한다. 이전 버전의 `exchange_pending`에도 확보 기록이 없다면 재시도할 수 있다. 확보할 수 없으면 고객 동의를 받는 기존 반품 전환을 사용한다.
- `sales_order_exchange_allocations`가 접수별 확보·배송비·교환 운송장·인계 이력을 관리한다. 일반 판매·수동 차감은 교환 확보를 가용 재고에서 제외한다. 확보 상태에서는 요청 대상 SKU를 비활성으로 바꿀 수 없다.
- 판매자 귀책은 고객 부담 0원이다. 고객 사유는 회수지와 원 배송지의 일반 지역 운임을 확정할 수 있는 단독 접수에서 6,000원이다. 결제 조회나 지역 확인이 구성되지 않았거나 특수 지역·여러 접수의 운임이 불명확하면 금액 확인 대기로 둔다. 결제사 API는 기존 승인 결과를 조회하며 교환 접수·원 주문·원화·금액·키가 맞는 영수증만 저장한다. 결제 참조는 응답에서 제외한다.
- 기존 관리자 처리 body의 `register_exchange_shipment`만 `carrier`, `tracking_number`를 요구한다. `check_exchange_fee`, `register_exchange_shipment`, `dispatch_exchange`는 관리자 노트 없이 실행할 수 있다. 새 확보·배송비·운송장·인계·해제 명령은 개인 총괄 또는 주문·CS 계정에서만 실행한다. 배송비를 청구하지 않았고 운송장이 없는 경우 `release_exchange`로 확보를 해제하고 검수 완료로 돌아갈 수 있다.
- 운송장은 배송비 확인 또는 고객 부담 없음 상태에서 등록하며 인계 전 정정한다. 인계에서 확보 수량만 `other_out` 차감하고 `exchange_shipped`로 전환한다. 차감·상태·멱등 응답을 같은 트랜잭션에 저장한다. 교환 출고는 원 주문 결제액·운송장·판매 출고 합계와 분리한다.
- 상세의 `exchange`는 `fee_amount`, `fee_status`(`review|not_required|awaiting|confirmed`), `carrier`, `tracking_number`, `shipped_at`을 제공한다. 고객에게는 인계 후 교환 운송장을 표시한다. 검수 후 확보 가능 여부 `exchange_stock_available`는 관리자 상세에서만 제공한다.

## WB304 · 일반 지역 반품 운임과 합회수

- 이름이 있는 총괄·주문 CS의 `settle_return_freight`는 검수 완료 또는 원장 미생성 환불 대기에서 `pickup_code`와 `related_claim_ids`를 받는다. `pickup_code`는 실제 회수 운송장 번호로 앞뒤 공백을 없애고 영문을 대문자로 정규화한다. 최초 접수는 자동 포함되고 추가 목록은 최대 49건이다. 같은 주문·회수지의 고객 귀책 반품만 묶으며 원 발송과 결제 증빙을 모두 검증한다. 같은 회수 번호는 다른 주문에서도 정산에 재사용할 수 없다.
- 합회수 상품 금액은 주문에 저장된 할인 후 품목 단가 × 반품 수량의 합이다. 회수비 3,000원은 운송장당 한 번이다. 처음 배송비를 낸 주문에서는 기존 배송비를 환불 대상에 넣지 않는다. 무료배송은 최초 할인 후 주문 상품액에서 누적 고객 귀책 반품 상품액을 뺀 값이 50,000원 미만일 때 최초 운임 3,000원을 주문당 한 번 차감한다. 판매자 귀책분은 이 기준을 낮추지 않는다.
- `sales_order_return_freight`에는 회수 단위의 운임, `sales_order_return_freight_items`에는 구성 접수와 상품액을 보존한다. 공용 환불 원장에는 대표 접수의 최종 예정액을 한 번 기록하고 모든 구성원은 같은 부분 환불 키를 사용한다. 결제 승인 한도와 공급자 영수증 참조 유일성은 기존 환불과 공유한다. 영수증 확인 시 모든 접수와 원장이 함께 확정된다. 고객 주문 상세 합계에는 이 환불을 한 번만 더한다.
- `return_freight`는 `goods_amount`, `pickup_fee`, `initial_shipping_fee`, `net_amount`, `claim_count`, `claim_goods_amount`를 제공한다. 이름이 있는 관리자에게만 `pickup_code`를 제공한다. 관리자 정산 입력에는 `return_freight_candidates`를 제공한다. 그룹 예정액·확정액은 각각 기존 환불 필드에서 같은 그룹의 전체 금액이다.
- 검증된 일반 지역 기준이 없거나 판매자 귀책과 섞인 회수, 다른 주문이 포함된 회수, 이전 고객 귀책 운임을 모르는 주문, 상품액이 운임 이하인 경우에는 자동 차감할 수 없다. 지역 확인 어댑터와 실제 결제사·택배 연동을 운영에 붙이는 것은 후속 작업이다.

## WB305 · 운임 검토 보류와 환불 확인 이력

- 지역 운임·원 출고나 결제 증빙 미확인은 조회 때 판정한다. 합회수 범위, 사용한 운송장, 이전 차감, 승인액 상한, 운임 이하 상품액은 정산 시도에서 사유를 기록하고 실패한 계산과 원장 쓰기를 되돌린다. 이전 상태·버전·예정액은 유지한다. 정상 정산 시 보류 사유를 해제한다.
- 명명 관리자 상세의 `return_freight_hold`는 정산 보류 사유 코드다. 고객 `refund_review_pending`은 진행 안내만 제공한다. 공유 키에는 관리자 전용 사유와 이력을 제공하지 않는다. 기존 주문 상세와 접수 처리 화면에서 증빙을 검토한다.
- 명명 총괄·주문 CS의 `check_refund`는 확인 요청별로 결제사 응답 대기·금액 불일치·거래 정보 불일치·금액 일치를 기록한다. 결제사 응답액은 주문·승인·통화·요청 키와 영수증 범위가 맞는 경우만 기록한다. 금액 또는 거래 불일치는 409이며 예정액·확정 원장은 유지된다. 정상 확정과 성공 기록은 같은 쓰기 트랜잭션에서 남긴다.
- 합회수 구성원은 대표 환불 원장의 이력을 공유한다. 동일 요청 키를 같은 접수·관리자·버전으로 재전송하면 새 이력이 생기지 않는다. 별도 확인은 별도 기록이다. `refund_checks`는 관리자 상세에 최근 20회로 제공하며 요청 ID·결과·예정액·응답액·확인 시각만 포함한다. 결제 참조나 원문 응답은 저장 이력에 복사하지 않는다.

## WB306 · 검토 대기와 담당 인계

- 관리자 목록 `review=open|mine|unassigned`는 각각 검토 대기·현재 계정 담당·미배정 목록이다. 기존 주문·처리 상태 필터와 함께 적용한다. 현재 관리자와 조건을 커서에 결속한다. 합회수 환불은 대표 접수 한 건으로 제공한다. `review_enabled`는 개인 총괄·주문 CS에만 기능을 열기 위한 목록 표시 값이다.
- 관리자 GET/POST `/api/v1/admin/claims/{id}/review`는 이름이 있는 총괄·주문 CS로 제한한다. 담당 후보는 비밀번호 변경을 마친 활성 총괄·주문 CS이며 ID·표시 이름·역할만 응답한다. 비활성 담당자는 대기 목록에서 미배정으로 취급한다.
- POST는 `request_id`, `case_id`, 업무 `version`, 접수 `claim_version`, `action:assign|evidence`, `note`(2~500자)를 받는다. 인계에는 `assignee_id`를 지정하고 미배정으로 전환할 때는 null을 사용한다. 버전·접수 결속·종료 상태를 확인하며 동일 요청의 재전송은 기록을 추가하지 않는다. 검토 저장은 주문·재고·환불 원장과 고객 공지를 바꾸지 않는다.
- `sales_return_review_work`와 `sales_return_review_work_events`에 담당과 활동을 저장한다. 합회수 결속 전 구성원의 인계·증빙은 결속 뒤 대표 이력에서도 조회한다. 검토가 끝나면 활성 목록에서 빠지고 관리자 상세 이력을 유지한다. 이력 응답은 최근 20개이며 고객 조회에 포함하지 않는다.

## 검증 책임

API 테스트 `services/api/tests/test_order_claims.py`: 권한, 소유권, 다른주문 품목, 멱등, 누적·동시수량, version·행동, 고객 전환동의, 사진, 요청크기, 페이지·필터. 임시 DB/합성 데이터만 사용. 웹 DTO/BFF는 웹 담당, 가이드 `claims`/`sales-orders` 및 실제 PC·모바일 UI 검증은 조정 담당이 통합한다.
