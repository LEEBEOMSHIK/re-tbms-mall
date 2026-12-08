# WB255 / R114 관리자가 정의하는 카테고리
목적: 고정 상품 유형을 카테고리로 오인하지 않게 구분하고 DB 카테고리로 실제 조회한다. 담당 root, 독립 검증 별도.
범위: ProductTypeNav 아이콘/명칭, 공통 CategoryFilter, 고객 상품 목록/관리자 상품·재고 목록, 관리자 홈 InventoryOverviewPanel.
계약: GET inventory/overview?category=<ID>; 대분류는 하위 분류 포함, 없는 ID는422, 빈값은전체. 집계는 서버. 고객은 공개 분류만, 관리자는 중지분류도 표시해 기존 재고 조회 허용. 카테고리명/순서/계층은 API에서 읽는다. 유형3종은 옵션/입력 정책이며 카테고리 관리와 별개.
수정 파일: inventory.py/main.py, overview BFF/lib, category-filter.tsx, category-scope.ts, catalog-manager, shop-products, inventory-overview, product-type-nav, tests/docs/guide.
수용/검증: 사용자 정의 이름·ID와 부모/자식, 빈분류/잘못된ID/재고경계/권한, 링크필터 일치, 아이콘+문구/모바일줄바꿈/선택상태. 관리자 홈 분류선택은 실제 재고영역에만 적용, 다른 발송·샘플업무에는 적용된 것으로 오인시키지 않는다.
저장 API/DB 변경 없음. 복구는 본작업소스만 역적용. 기존 미커밋 변경 보존. 가이드 start/inventory/catalog 영향 확인·캡처 재확인 필요.
