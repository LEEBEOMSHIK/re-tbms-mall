# WB279 쿠팡 판매자배송 주문 API 읽기 검증

- R115 / WB277·WB278 후속이다. 사용자 지시에 따라 쿠팡 WING 엑셀 형식 확인에 앞서 공식 주문 조회 API를 검증한다. 담당은 요청 검증과 독립 재검증이다.
- 범위는 국내 판매자배송 발주서 일단위 목록 GET, 합성 응답, 로컬 읽기 검증 스크립트다. 변경 파일은 이 기록, 공통 데이터 설계, 작업 보드, `.local/wb279` 검증 파일이다. 관리자 업무·화면·운영 API 변경이 없어 가이드 영향 없음으로 기록한다.
- 별도 쿠팡 테스트 환경이 없으므로 합성 응답 검증과 실제 판매 계정의 인증·권한 검증을 구분한다. 실제 확인에는 WING 업체코드, 자체개발 OpenAPI Access Key와 Secret Key, 해당 연동의 호출 허용 IP 설정이 필요하다. 키·주문 원문은 작업 기록에 남기지 않는다. [키 발급 안내](https://developers.coupang.com/ko/getting-started/issue-open-api-keynew) · [테스트 환경 안내](https://developers.coupang.com/ko/faq/is-a-test-account-or-test-environment-provided-for-api)

## 요청과 판정 기준

- HTTPS `GET /v2/providers/openapi/apis/api/v5/vendors/{vendorId}/ordersheets`를 사용한다. 한국 시간 날짜 범위와 발주서 상태를 지정하고, 응답의 `nextToken`을 다음 요청에 사용한다. 여기서는 검증 목적의 페이지 크기를 10개, 실조회 상한을 두 페이지로 두고 다음 페이지가 있으면 결과에 표시한다. [발주서 일단위 조회](https://developers.coupang.com/ko/api/shipments/po-list-query-paging-by-day)
- UTC 시각과 요청 메서드·경로·인코딩된 쿼리로 HMAC 서명을 생성한다. `Authorization`과 `X-Requested-By`를 보내며 인증정보가 다른 위치로 전달되지 않도록 리디렉션에서 중단한다. [HMAC 서명](https://developers.coupang.com/ko/getting-started/creating-hmac-signature) · [쿠팡 호출 가이드](https://developers.coupang.com/en/getting-started/open-api-test-guide)
- 검증용 품목 키 후보는 조회 계정 안에서 `orderId + shipmentBoxId + sequenceNo`다. SKU 연결 후보는 `sellerProductId + vendorItemId`다. 분리 배송은 구분하고 같은 키의 동일 내용은 중복 처리한다. 같은 키의 값이 달라 충돌하면 집계 검증 후보에서 제외한다. 배송 및 교환으로 키가 재발행되는 경우의 정책은 운영 전 확인한다. [발주서 응답 명세](https://developers.coupang.com/ko/api/shipments/po-list-query-paging-by-day)
- 원본 `shippingCount`와 `orderPrice`는 정수로 확인한다. 이 검증의 `orderPrice`는 문서상 단가와 주문 수량의 곱이며 할인·취소·정산을 반영한 최종 판매액으로 사용하지 않는다. 결제완료 단계의 취소는 별도 조회가 필요하다. [발주서 금액·수량 명세](https://developers.coupang.com/ko/api/shipments/po-list-query-paging-by-day?market=KR) · [취소 안내](https://developers.coupang.com/ko/faq/can-i-check-the-information-of-the-order-canceled-at-the-stage-of-payment-comple)
- 응답은 메모리에서 필요한 품목 필드만 읽고 페이지·주문·품목·중복·오류의 건수만 출력한다. 입력 필드나 응답 본문이 포함된 오류는 일반 메시지로 바꾼다. 예외 응답 본문과 주문자·수령인 정보를 저장하지 않는다.

## 실행 결과

- `.local/wb279`에서 `../../services/api/.venv/Scripts/python.exe -B -m unittest -v test_coupang_orders_read`로 합성 테스트 6개를 통과했다. HMAC 값은 Node의 암호화 함수로 별도 산출한 고정 결과와 일치했다.
- 합성 두 페이지에서 같은 주문의 분리 배송 두 품목과 중복 한 건을 분리했다. 18자리 배송번호와 품목 순번의 앞자리 0을 보존했다. 빈 목록, 비정상·반복 페이지 토큰, HTTP 403, 날짜 역전, 품목 충돌·잘못된 통화 및 개인정보 표식 제외를 확인했다.
- 독립 검증 담당자가 합성 테스트 6개를 다시 실행하고 서명, 공식 조회 경로, 페이지 넘김, 민감정보 미출력을 대조했다. 실제 조회에서 성공 응답이 비어 있으면 인증·조회 성공 범위만 기록한다. 필드 오류·충돌이나 미조회 페이지가 있으면 주문 자료 검증 범위에 함께 표시한다.
- 프로젝트 환경과 로컬 실행 설정에서 쿠팡 키 이름의 설정 유무만 확인했다. 실조회 명령은 연결 정보가 없어 요청 전에 종료했다. 실제 API 인증 성공, 계정 권한, 쿠팡 응답 형식과 실주문 수는 아직 검증 대상이다.
- 복구 시 이 작업의 로컬 스크립트와 문서·작업 보드만 되돌리면 된다. DB·재고·외부 주문 상태 변경은 없다.

다음은 WING 판매자 계정의 읽기 시험에 사용할 연동 정보를 안전하게 로컬에 연결한 뒤, 짧은 날짜의 두 페이지 이내 실조회로 인증과 주문 품목 건수를 확인하는 것이다. 판매 이력을 보려면 별도 취소 조회와 후속 상태의 포함 기준을 검증한다.

## WB280 로컬 설정과 실행 경로

- 사용자 요청에 따라 검증용 조회 코드를 `services/api/app/coupang_orders.py`의 모듈 실행 경로로 옮겼다. `services/api/.env.example`과 Git에서 제외된 현재 로컬 `.env`에 쿠팡 설정 세 항목을 추가했다. 기존 환경 파일의 값은 보존했다. Python 가상환경과 기존 dotenv 의존성을 재사용한다.
- `services/api`에서 `./.venv/Scripts/python.exe -m app.coupang_orders --check-only`로 설정만 확인한다. 같은 명령에서 `--live`를 지정하면 한국 시간 최근 7일의 결제완료 발주서를 최대로 두 페이지 조회한다. 날짜와 상태를 선택할 수 있다. 설정값은 서버 환경 파일에서 읽고 프로세스 환경 변수가 있으면 우선한다. 입력 예시와 실행 방법은 [README](../../README.md#쿠팡-주문-연결-확인)에 있다.
- 키가 비어 있으면 누락된 설정 이름만 표시하고 요청 전에 종료한다. 설정이 채워져도 `--live`를 직접 실행할 때만 쿠팡을 호출한다. 관리자 화면, FastAPI 서버 시작, 작업 스케줄러에는 연결하지 않았다. 관련 UI 흐름 변경이 없어 관리자 가이드 영향은 없다.
- 검증은 모듈에 옮긴 서명·응답 테스트와 `.env` 읽기, 프로세스 환경 값 우선, 설정 전용 모드, 누락 종료, 한국 시간 기본 조회 기간을 포괄한다. 실제 계정의 키는 비어 있으므로 인증·권한 검증은 WB279에 남긴다. 복구 범위는 모듈·테스트·문서와 이번에 추가한 빈 로컬 설정 줄이다. 기존 설정과 데이터는 보존한다.
- `services/api`에서 `.venv/Scripts/python.exe -B -m pytest -q tests/test_coupang_orders.py`를 실행해 10개를 통과했고 독립 재실행도 일치했다. CLI로 합성 설정의 `--check-only` 성공과 빈 로컬 설정의 `--live` 호출 전 종료를 확인했다. 실제 `.env`는 Git 제외 상태이며 키·주문 데이터 출력은 없었다.
