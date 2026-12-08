# 사업자 정보와 구매 안내 API

R111 · WB309. 고객 안내는 `company`, `terms`, `privacy`, `shipping`, `returns`의 다섯 항목이다. 각 항목은 독립적으로 편집하고 게시한다.

- `GET /api/v1/shop-information/{key}`는 `content`와 `published_at`만 응답한다. 최초 미게시 상태는 두 값이 `null`이다. 조회 실패는 서비스 오류 상태이며 미게시 응답과 구분한다.
- `GET /api/v1/admin/shop-information`은 다섯 항목을 반환한다. `GET /api/v1/admin/shop-information/{key}`는 단건을 반환한다. 관리자 응답은 `key`, `revision`, `draft`, `published`, `published_revision`, `published_at`이다. 개인 총괄만 사용할 수 있다.
- `PUT /api/v1/admin/shop-information/{key}`에 `revision`과 `content`를 보내 초안을 저장한다. `POST /api/v1/admin/shop-information/{key}/publish`에는 `revision`만 보내 동일 버전의 저장된 초안을 게시한다. 이전 버전과 이미 게시된 버전의 재게시 요청은 409, 공백만 있는 내용의 게시는 422다.
- 회사 항목은 상호, 대표자, 사업자번호, 통신판매업 신고번호, 사업장 주소, 개인정보 보호 담당자, 전화, 이메일, 상담 시간 문자열을 사용한다. 준비된 항목부터 게시할 수 있다. 정책 본문 `body`는 최대 12,000자 일반 텍스트이며 줄바꿈을 유지한다.
- 고객 푸터는 고정 `/policies/{slug}` 주소를 사용한다. 고객 주문서는 [주문 전 안내 계약](customer-checkout.md#wb310--주문-전-안내-확인)으로 같은 게시본을 읽는다. 장바구니의 배송·반품 설명도 같은 게시 원문을 조회한다. 배송비·재고·결제 상태는 기존 주문 계약에서 계산한다.
- `shop-information.sqlite3`는 운영 백업 대상이다. 이 파일이 없는 이전 백업도 복원할 수 있다.
