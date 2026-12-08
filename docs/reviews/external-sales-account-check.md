# WB278 판매 계정 식별과 기존 SKU 연결 이관 검증

- R115·WB277 후속이다. 담당은 공식 자료 대조, 합성 이관 검증, 작업 보드 갱신 및 독립 검증이다. 결과는 이 문서와 [공통 데이터 설계](../contracts/external-sales-normalization.md)에 기록한다.
- 관리자 가이드 영향 없음. 기존 SKU 연결 API, 편집 화면, 데이터베이스와 운영 절차를 변경하지 않고 로컬 메모리 DB에서 이관 규칙만 검증한다.

## 확인한 원천과 남은 자료

| 판매처 | 확인한 계정 식별자 | 주문 파일 및 품목에 남은 확인 |
| --- | --- | --- |
| 스마트스토어 | 판매자 조회는 `accountUid`를 반환한다. 계정 아래 채널 조회의 `channelNo`는 스토어 범위 확인에 사용한다. | 공식 주문 목록 안내는 다운로드와 주요 조회 항목을 제공한다. 실제 주문 엑셀의 필수 열과 스토어 귀속 표시는 여전히 확인이 필요하다. API의 `productOrderId`를 파일 상품주문번호와 대조할 수 있다. |
| 쿠팡 | WING의 업체코드 `vendorId`가 주문 조회의 판매자 식별자다. | API에서 묶음배송번호와 품목 일련번호를 확인했다. WING 파일에서 같은 품목을 식별할 열 제공 여부는 확인되지 않았다. |

출처는 [네이버 계정 조회](https://apicenter.commerce.naver.com/docs/commerce-api/current/get-account-info-by-account-no-sellers), [네이버 채널 조회](https://apicenter.commerce.naver.com/docs/commerce-api/current/get-channels-by-account-no-sellers), [네이버 주문 다운로드](https://help.sell.smartstore.naver.com/faq/content.help?faqId=3615), [쿠팡 업체코드 안내](https://developers.coupang.com/ko/faq/where-can-i-find-vendorid-vendors-id-and-vendoruseridwing-users-id), [쿠팡 주문 조회](https://developers.coupang.com/ko/api/shipments/single-po-query-using-orderid)다. 공개 문서의 식별자 명세를 확인했으며 판매 계정과 실제 주문 파일에 접속하지 않았다.

## 실행 결과

- 저장소 루트에서 `services/api/.venv/Scripts/python.exe -B .local/wb276/check_account_mappings.py`를 실행했다. 메모리 SQLite 합성 데이터로 두 검증 묶음이 통과했다.
- 원본 레거시 연결 3개 중 계정을 확인한 2개만 새 계정별 연결로 생성했다. 재시도에도 연결 수가 유지됐다. 같은 스마트스토어 상품·옵션 코드를 쓰는 다른 계정은 이미 확인된 별도 SKU를 계속 사용했다. 원래 연결 ID·SKU·버전을 포함한 3개 원본 행은 모두 동일했다.
- 미확인 계정, 다른 판매처의 계정, 기존 연결 충돌과 오래된 검토 버전을 거절했다. 배치 중 두 번째 연결에 문제가 생겼을 때 첫 번째 연결도 저장되지 않았다. 이관되지 않은 SKU 연결은 원본에 남아 있으며 새 계정의 주문 조회에서 사용되지 않았다.
- 독립 검증에서 두 묶음을 재실행했다. 이미 계정을 확정한 원본 연결을 같은 판매처의 다른 계정에 다시 귀속시키려 해도 최초 연결이 유지되는 것을 별도로 확인했다.
- 운영 도입 전에는 기존 매핑의 편집권과 전환 시점을 정하고 실계정 식별자와 파일 열 이름을 대조한다. 실제 DB 스키마, API 요청 인증과 동시성, 관리자 UI는 이 검증에 포함하지 않았다. 되돌릴 때는 이번 문서·작업 보드·로컬 검증 파일을 대상으로 한다.
