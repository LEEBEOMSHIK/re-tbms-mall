# WB254 유형별 탐색·관리 분리

Goal: R114 의류·완성품 액세서리·DIY 키트를 고객과 관리자에서 명확히 나눠 탐색한다.
Architecture: 기존 product_type 계약을 사용하며 전체 보기와 유형별 선택을 상시 제공한다. 목록 범위 변경은 URL에 보존하고 SKU·원장 합계도 같은 범위로 제한한다. 기존 저장 API/DB와 입력 데이터는 변경하지 않는다.
Tech Stack: Next.js/React/TypeScript, 기존 CSS 토큰. 담당 root, 별도 검증자.

- [x] 공통 유형 선택과 범위 함수/경계 테스트: lib/product-type-scope.ts, components/product-type-nav.*
- [x] 고객 상품 탐색 상단 선택·종속 필터, 홈/모바일 메뉴 진입: shop-products, storefront-view, shop-shell.
- [x] 관리자 상품/재고/카테고리/기준정보 목록 및 등록 유형 이어가기: catalog-manager, catalog-forms, option-value-manager.
- [ ] 유형 분리·회귀·타입 검사 및 실제 PC/모바일. guide catalog/inventory 원문과 캡처 영향 확인.
- [ ] 독립 검토, 디자인 시스템·작업 보드·검증 기록 갱신.

수용: 유형별 상품/분류/옵션과 SKU 재고가 섞이지 않음. 전체 보기는 명시적으로 제공. 유형 변경 시 하위필터/페이지 초기화. 등록/수정 별도 URL 유지. 저장/실패 흐름은 기존 동작 유지. 복구: 이번 변경만 역적용; DB 변경 없음. 의존성 WB253, PG·택배·BOM 제외.

검증/독립 검토는 docs/reviews/product-type-navigation.md에 기록. 구현/자동검증은 통과, 관리자 캡처·최종 시각검증/가이드표식은 도구 시간초과로 남아 있어 전체 완료는 보류한다.
