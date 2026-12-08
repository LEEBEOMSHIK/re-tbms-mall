# R114 상품 유형 API·DB 계약

- `product_type`: `apparel | accessory | diy_kit`. 이전 응답/행 누락은 `apparel`로 읽는다. 알 수 없는 값은 거절한다.
- 상품 POST/PUT, 상품/카테고리/옵션 조회, 공개 상품·장바구니·주문·리뷰·반품교환 표시 DTO에 유형을 전달한다. 관리자 BFF는 인증 후 본문을 전달하며 고객 BFF는 허용된 DTO 필드만 투영한다.
- 옵션 기준값 `kind=color|size`와 SKU `color_id/size_id`를 유지한다. 의류 색상/사이즈, 액세서리 디자인/규격, 키트 디자인/구성으로 UI 의미를 구분한다. 서버는 두 기준값이 상품 유형과 일치해야 SKU를 생성한다.
- 옵션 코드의 기존 kind/code 고유성은 유형 간에도 유지한다. 기존코드를 재사용하지 않으며 원본 이름은 그대로 보존한다. 유형별 동일 표시 이름은 허용한다.
- 비의류 `seasons=[]`; 의류 계절 규칙은 유지한다. SKU가 존재하면 상품 유형을 바꿀 수 없다. 대분류 유형을 하위 분류가 상속한다.
- 상세 `included_items` 최대2000자, `required_tools` 최대1000자, `difficulty` 빈값/beginner/intermediate/advanced. 공통 상세·금액·재고 검증은 유지한다.
- schema v20은 새 필드와 기본 분류를 추가한다. 기존 상품·옵션·SKU·원장·주문 ID와 원본 옵션 문자열을 재작성하지 않는다. 갱신 전 SQLite 백업, 트랜잭션 실패 시 롤백, 재시도/보존 검증을 수행한다.
- 복구는 서버를 중지한 뒤 작업 후 쓰기 자료를 별도 보존하고 갱신 전 DB와 대응 소스를 함께 복원한다. v20 DB에 구버전 코드를 임의로 실행하지 않는다.
- 부자재/BOM 재고, 각인·주문제작 입력, 가변 N축 옵션, 실제 PG·택배 연동은 제외한다.

WB254: 공개 카테고리 DTO에도 product_type을 전달하며 누락은 apparel로 읽는다. 목록 유형 URL은 product_type이며 유형 변경 시 category/color/size/page/product_id/sku_id/saved 조건을 제거한다. 조회 범위만 변경하고 서버 쓰기 검증·재고 원장은 변경하지 않는다.

## WB255 카테고리 조회 계약
상품 유형 enum과 관리자가 정의하는 categories를 구별한다. GET /inventory/overview?category=<id>는 빈 값이면 전체, 대분류면 직접 하위 분류까지 포함한다. 알 수 없는 ID는 422이며 관리자 인증은 유지된다. 집계와 부족 옵션 미리보기는 동일 조건을 사용한다. BFF /api/admin/inventory/overview도 category를 전달한다. 선택 범위는 재고 목록 URL에 유지된다.

## WB256 최상위 판매 카테고리
sales_categories는 product_type 및 기존 categories와 독립이다. GET/POST admin/sales-categories, PUT admin/sales-categories/{id}; 공개 GET sales-categories는 활성만 순서대로 반환한다. DTO는 id/name/sort_order/is_active/version/root_category_ids; 목록은 items 배열. 등록은 version 제외, 수정은 version 필수. root 존재/유일 소유·이름중복·버전충돌 서버 검증. 관리자 inventory/overview의 sales_category는 기존 category와 AND이며 연결root 및 직계child 포함, 알 수 없는ID422. 중지분류도 관리자 직접조회 허용.
SQLite v21은 추가테이블만 생성하며 v20 변경 전 .pre-v21-UUID.bak 백업, 실패 트랜잭션 롤백. 최초 최상위 설정은 빈 배열이며 기존 상품/분류/원장 행을 재작성하지 않는다. 복구는 작업 후 DB를 보존한 뒤 백업과 대응소스를 함께 복원한다. 공개상품 전체조회는 기존 호환성 유지하며 메뉴 미설정으로 기존 공개상품을 자동 숨기지 않는다.

## WB259 아이콘
최상위 카테고리의 icon은 auto/grid/apparel/accessory/diy_kit/gift 중 하나다. 등록 시 생략은 auto, 수정 시 생략은 현재 선택을 보존한다. 공개 및 관리자 응답의 resolved_icon은 실제 모양이며 auto를 포함하지 않는다. v22는 아이콘 컬럼을 추가하고 기존 v21 DB를 사전 백업한다.
