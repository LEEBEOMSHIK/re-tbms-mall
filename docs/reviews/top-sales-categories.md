# WB256 최상위 판매 카테고리 검증 — 2026-11-21
## 변경/수용
기존 categories와 product_type을 보존하고 sales_categories 및 root 연결을 별도 저장. 관리자 목록·등록·수정 URL, 초기 설정 안내, 고객 PC헤더/모바일메뉴/홈/목록·관리자 홈 동일 활성설정. 기존 세부 관리/상품 폼의 대분류 명칭을 세부 분류 그룹으로 정정.
## 실행 근거
- backend 담당: API/DB 집중 회귀99 passed, 양수합계 추가 이후 sales category18 passed. 권한·이름/연결/버전충돌·혼합유형·빈설정·양수재고합계·v21백업/롤백/기존행보존.
- root: 웹 전체286/286 (.local/wb256-web-final.log), 문서/가이드/보드8/8. 타입 검사 실행. 기본 overview URL 회귀를 발견해 수정, top+detail query 인코딩 테스트 추가.
- 독립 reviewer: 집중18/18·타입·변경파일lint 통과. root/child 및 상품/SKU/원장/준비상태 scope·원본 불변 직접 확인. 지적3건(조회실패와빈목록구분, 관리자세부필터범위, 기본URL) 수정 후 추가 차단 없음.
## 실제 화면 미완료
Chrome 연결 ID변경 후 새 탭/기존 탭이 Debugger unattached. native창 AX 읽기는 됐으나 클릭은 coordinate input geometry unavailable. 따라서 PC/mobile 화면·저장성공/실패 포커스·캡처 검증을 완료로 기록하지 않는다. 실화면 캡처 생성하지 못함. 브라우저 연결 복구 후 실제 저장→완료→목록 및 사용자 메뉴/홈집계, 모바일 줄바꿈을 확인해야 한다.
## 가이드/복구
start/catalog/inventory 원문과 relatedPaths 갱신. catalog 새 단계는 기존 캡처 인덱스 보존 위해 끝에 추가. 가이드 실제 캡처/표식 교체 및 신규 단계 캡처는 미완료. 기존 캡처를 신규기능 증거로 사용하지 않는다.
v21은 기존상품 재작성 없음. v20→21 이전 .pre-v21-UUID.bak 백업. 롤백 시 이후 쓰기 자료 보존 후 대응소스와 백업 복원. 기존 작업 dirty 보존, 커밋/푸시 없음. 통합 완료 아님.

최종 추가 확인: root 타입 검사 exit0, 가이드/작업보드/최상위 계약10/10 및 git diff --check 통과. 변경파일 ESLint는 독립검증 통과, 저장소 전체 lint 실행은 결과 미확보로 구분.

## WB257 후속 확인
- localhost 로컬 DB에 의류·키링·액세서리·DIY 키트를 순서대로 등록. 등록 전 .local/catalog.pre-wb257.sqlite3.bak 확보. 세부 분류 26행, 상품 20행, SKU 39행, 원장 34행 전후 동일. 의류 78개/33옵션, 키링 12개/1옵션, DIY 53개/5옵션.
- 실제 Chrome PC 관리자 홈 DIY 53개 및 재고 목록 선택 유지. PC 고객 헤더의 세 분류 및 DIY 선택 상품 확인. 모바일 390px 재고 목록/고객 상품 목록 가로 넘침 없음. 모바일 메뉴에 동일 세 분류, 키링 상품 한 건. 세부 목록 DIY만 두 행, 진열 후보 키링 한 건.
- 캡처 .local/wb257/admin-desktop.jpg, admin-detail-categories.jpg, customer-mobile-confirmed.jpg. PC 고객과 모바일 재고 목록은 브라우저 캡처 시간 초과, 조회와 레이아웃 수치는 확인. 가이드 start:0 및 catalog:6 캡처와 클릭 표식 연결. merchandising:1은 저장 영역 위치를 보여주며 저장 동선은 동일.
- 가이드 start/catalog/inventory/merchandising 확인. 이전 작업에서 미검증한 최상위 분류 등록 폼의 UI 저장 실패/포커스 검증은 이 작업의 로컬 데이터 등록과 별개로 남아 있다.
- WB257 웹 286개, 타입/대상 lint, 가이드 캡처 및 보드 테스트 통과. 독립 집중 19개 및 로컬 원본 행 직접 비교. 이전 유형 URL이 목록에 숨은 한정과 잘못된 세부 분류 경로를 만드는 문제까지 수정하고 재검토.
