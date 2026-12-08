# WB112 / R109 관리자 메뉴 그룹 계약

사용자 승인: 관리자 GNB 그룹화, 그룹 이름/순서·메뉴 배치/순서·그룹/메뉴 표시/숨김 관리. 범위 관리자만, 숨김은 권한 차단 아님. 그룹 접기/펼치기는 사이드바 로컬 UI 상태. 새 권한체계/고객 메뉴/외부 URL 없음.

## 단일 계약
GET/PUT /api/v1/admin/navigation (기존 require_admin). 응답/PUT은 {revision: integer 0..9_007_199_254_740_990, groups: Group[1..8]}. Group={id: 영숫자_- 1..64, label: trim된 비공백 1..40, visible:boolean, items:Item[0..15]}. Item={id:MenuId,visible:boolean}. 모든 필드 strict, 추가필드 거부. group id 중복 금지, 15개 MenuId는 전체에 정확히 한번씩. 메뉴 삭제는 숨김으로 하고 그룹 삭제는 비어있는 그룹만 가능. revision 낙관잠금409, 성공+1, 쓰기 원자적, no-store. 요청 최대32KiB 서버/BFF 양쪽. 저장소는 별도 .local/admin-navigation.sqlite3이다. create_app에서 admin_navigation_path를 주입할 수 있고 catalog_path가 있으면 그 부모에 별도 파일을 둔다. 기본값은 Python/TS에 동일한 4그룹. 영속화 이전 기본 revision0.

MenuId→label→href:
- home / 관리자 홈 / /admin
- catalog / 상품 관리 / /admin/catalog
- categories / 카테고리 관리 / /admin/categories
- inventory / 재고 관리 / /admin/catalog/inventory
- orders / 주문 관리 / /admin/orders
- sales-analysis / 판매 분석 / /admin/sales-analysis
- sales-channels / 판매 채널 관리 / /admin/sales-channels
- factories / 공장 협업 / /admin/factories
- designs / 의류 디자인 / /admin/designs
- site / 사이트 관리 / /admin/site
- reviews / 리뷰 관리 / /admin/reviews
- payment-preparation / PG 도입 준비 / /admin/payment-preparation
- carrier-preparation / 택배사 선정 준비 / /admin/carrier-preparation
- workboard / 작업 보드 / /admin/workboard
- design-system / 디자인 시스템 / /admin/design-system

기본 그룹은 operations/운영 [home,catalog,categories,inventory,orders,sales-analysis,sales-channels], production/제작·협업 [factories,designs], site-customer/사이트·고객 [site,reviews], project/프로젝트 [workboard,design-system,payment-preparation,carrier-preparation]이며 모두 visible=true다.

## 프런트 계약 및 화면
lib/admin-menu.ts: MenuId 및 상수 MENU_ITEMS(배열 {id,label,href}), DEFAULT_ADMIN_MENU={revision:0,groups}, parseAdminMenu(value) 엄격 검증, 타입 AdminMenuState, AdminMenuGroup, AdminMenuItem. 모듈 소유 frontend. Next BFF GET/PUT /api/admin/navigation: 기존 session/Origin 보호, 인증 토큰 클라이언트 노출 없음. 오류 401/409/413/422/503 구분.

/admin/navigation 상태(읽기 전용 현재 저장 설정) → /admin/navigation/edit 편집 → SaveResult → 상태. 별도 추가 목록 없음: 단일설정 문서에 그룹/메뉴 편집 대상만 표시하는 예외. 그룹 이름 수정, 추가/빈 그룹 삭제, 그룹/메뉴 위아래, 메뉴 그룹 이동(select), 그룹/메뉴 visible checkbox. 저장된 revision과 그룹수/보이는 메뉴수 확정값, 완료 포커스. 실패 입력 보존. 충돌/결과불확실이면 입력 유지 및 저장 잠금, 최신조회→명시적 현재입력 유지/새 버전기준 재저장 제공. 조회 실패와 저장 성공 구분. UI 미저장 기본복원 가능, 저장 전 적용되지 않음.

저장 성공 시 window.dispatchEvent(new CustomEvent('admin-navigation-updated', {detail: 확정 AdminMenuState})); root 소유 sidebar는 수신해 갱신. 초기GET 실패는 기본 메뉴+명시적 조회실패/재시도, 저장된 설정인 척하지 않음. route 변화시 조회해 다른 탭 수정도 반영, 취소 요청/오래된 응답 방지. 보이는 자식 없는 그룹 제외. 현재 메뉴 그룹 초기 펼침, aria-current 기존 adminSection 재사용. /admin/navigation(/edit)는 고정 '메뉴 관리' 진입 활성; 이 링크는 표시 설정 대상 아님. 로그인/설정/로그아웃도 숨기지 않음. 모바일 전체 메뉴 토글 유지. 숨긴 route도 기존 인증으로 직접 접근.

## 소유권
backend: services/api/app/admin_navigation.py, tests/test_admin_navigation.py, main.py 최소 등록/경로인자. frontend: lib/admin-menu.ts, tests/admin-menu.test.ts, app/api/admin/navigation/route.ts, app/admin/(protected)/navigation/**. root: admin-navigation.tsx, admin.css, lib/admin-navigation.ts, site/page.tsx, 문서/보드/통합. DB/실사용 설정을 테스트로 변경하지 않고 합성서버/DB 사용.

WB114: 고정 복구 영역에 /admin/guide 사용 가이드 링크 추가. 그룹/표시 설정 대상8개는 그대로 유지하며 기존 저장데이터 마이그레이션 없음.

## WB119 확장
payment-preparation / PG 도입 준비 / /admin/payment-preparation을 기본 프로젝트 그룹에 추가. 기존 정확한8개 legacy 문서는 구조검증 후 workboard소속 그룹에 visible true로 추가하여 읽으며 그룹숨김/순서/버전/DB원문을 보존한다. 조회만으로 DB를 수정하지 않는다. 신규 저장은9개 전체가 필수이며 구8개 PUT는422로 거부하여 최신조회 필요. 화면은 관리자 인증이 필요한 읽기전용 안내이며 작업 상태는 작업보드 링크로 확인한다.

## WB174 홈 진열 관리 진입 경로

홈 진열 목록·등록·수정은 사이트 관리에서 진입하고 사이드바는 사이트 관리를 활성화한다. 독립 메뉴 ID `merchandising`을 포함했던 WB171의 12개 저장 설정은 전체 구조와 ID 집합을 검증한 뒤 해당 항목만 제외해 조회한다. 다른 메뉴의 표시·순서, 그룹 순서·이름·숨김, 빈 그룹과 revision을 보존한다. 조회로 저장 원문을 변경하지 않는다. WB174 당시 명시적 저장 형식은 11개였다. 예전 12개 형식 PUT는 422이며 최신 조회 후 다시 저장한다. 기존 8·9·10개 설정의 읽기 호환도 유지한다.

## WB176 디자인 시스템

기본 프로젝트 그룹의 작업 보드 다음에 `design-system`을 표시한다. 이전 설정에서 작업 보드가 다른 그룹으로 이동했으면 그 위치 바로 뒤에 디자인 시스템을 추가한다. 새 메뉴의 기본 표시는 켜짐이고, 그룹 숨김과 기존 모든 항목의 순서·표시 설정은 보존한다. WB171의 12개 설정은 구형 홈 진열 ID를 제거한 후 새 ID를 넣으며, WB176의 12개 설정과는 전체 ID 집합으로 구별한다. 8~11개 설정도 호환한다. GET은 원문과 revision을 유지한다. WB176 당시 PUT에는 12개 ID가 각각 한 번씩 필요했다.

## WB260 카테고리 관리
categories는 /admin/categories에 연결한다. 기본 운영 그룹의 catalog 다음에 둔다. 등록·수정 등 기존 /admin/catalog/categories 및 /admin/catalog/sales-categories의 하위 URL도 categories를 활성화한다. 정확한 이전 12개 형식과 기존 레거시 입력은 GET에서 catalog 소속 그룹에서 바로 뒤에 새 visible 메뉴를 추가한다. 원문과 revision은 그대로 유지한다. WB260 당시 PUT은 13개 전체를 각각 한 번씩 요구했다.

## WB263 판매 분석과 판매 채널 관리

기본 운영 그룹에서 `orders` 바로 뒤에 `sales-analysis`, `sales-channels`를 차례로 표시한다. /admin/sales-analysis는 판매 분석 메뉴를 활성화한다. /admin/sales-channels와 그 등록·수정 URL은 판매 채널 관리 메뉴를 활성화한다.

WB260의 정확한 13개 저장 형식과 기존 지원 형식은 GET에서 `orders`가 속한 그룹에 두 메뉴를 해당 순서로 추가한다. 새 항목은 둘 다 visible=true이며 기존 그룹·항목의 순서와 표시 설정, revision, 저장 원문을 보존한다. PUT은 현재 15개 ID가 각각 한 번씩 있어야 하며 이전 형식이나 신규 메뉴 중 하나만 포함한 요청은 422로 거부한다.
