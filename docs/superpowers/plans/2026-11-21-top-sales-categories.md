# WB256 / R114 최상위 판매 카테고리
Goal: 관리자가 최상위 판매 분류를 먼저 설정하고 고객 메뉴/홈/목록과 관리자 홈 실제 재고가 같은 설정을 사용한다.
Architecture: 기존 categories 2단계/상품/SKU ID는 세부 분류로 보존. sales_categories 별도 테이블과 root_category_ids 연결을 둔다. 명칭/순서/활성/버전은 서버 관리. 초기 자동 생성 없이 설정 안내 제공. 기존 상품 공개/직접 조회는 유지하여 기존 데이터와 접근을 보존한다.
관리자: /admin/catalog/sales-categories 목록, /new 및 /[id]/edit 분리. 기존 categories 메뉴를 세부 카테고리 관리로 명확히 표기. 활성 최상위 없을 때 홈에서 초기설정 안내. 같은 세부 root는 한 최상위에만 연결. 서로 다른 입력유형 root의 혼합은 허용(메뉴 분류와 입력정책 별개). 중지는 메뉴에서 숨김, 상품 삭제 없음.
계약: GET/POST /api/v1/admin/sales-categories, PUT /{id}. 응답 {items:[{id,name,sort_order,is_active,version,root_category_ids:[]}]}; 단일 응답 위 객체. create {name,sort_order,is_active,root_category_ids}, update +version. GET /api/v1/sales-categories 공개 활성 항목 같은 필드(민감자료 없음). GET admin/inventory/overview?sales_category=id 기존 category와 AND, 없는ID422. 공개 메뉴는 상품없는 활성 분류도 표시한다.
범위 담당: backend agent services/api 및 서버테스트; root web/BFF/docs/보드. 독립 검토 별도. 커밋/푸시 없음. 기존 dirty 보존.
검증: 임의이름/정렬/활성/연결충돌/버전충돌/인증/합계/빈분류/마이그레이션데이터보존; UI 성공/실패입력유지/목록복귀, PC/mobile; 가이드 catalog/start/inventory 동기화.
복구: 마이그레이션 전 백업, 추가테이블만 사용하여 기존 데이터를 재작성하지 않음. 쓰기 후 자료 보존 후 대응소스/DB 복구. 완료는 독립+통합검증 후.
