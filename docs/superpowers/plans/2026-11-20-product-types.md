# 상품 유형 확장 명세 및 구현 계획 — WB253 / R114

> 실행: superpowers:subagent-driven-development. 사용자 요청 범위를 현재 checkout에서 기존 미커밋 변경을 보존하며 수행한다. 게시/푸시는 포함하지 않는다.

목적: 의류 데이터를 유지하며 완성품 액세서리·DIY 키트의 등록, 유형별 옵션, SKU 재고, 고객 구매표시를 지원한다.
기술: 기존 Next.js/TypeScript/FastAPI/SQLite, 신규 패키지 없음.

## 계약 / 설계 결정
- product_type: apparel | accessory | diy_kit. 기존/누락은 apparel로 호환. 유형명 의류 / 키링·액세서리 / DIY 키트.
- 두 옵션 축은 기존 SKU color_id/size_id 및 color/size 저장 구조를 유지한다. 표시 의미는 apparel 색상/사이즈, accessory 디자인/규격, diy_kit 디자인/구성. 옵션 없는 상품도 기본/단일 조합 한 SKU로 관리한다. 최대2축/200조합 한도 유지. 고객 입력 각인·주문제작·부자재/BOM 재고 제외.
- option_values에 product_type을 추가해 종류별 선택값 격리. 기존 옵션/상품/SKU/재고/주문ID와 원본 옵션 문자열 보존. SKU 생성시 상품과 옵션 유형 일치 서버검증.
- 계절은 의류만, 비의류는 빈 목록. 상세 공통 소재/관리방법/치수 유지하며 구성품, 준비도구, 난이도 추가. 후자는 DIY에 맞는 UI 제공. 상세 필드: included_items:string, required_tools:string, difficulty:''|beginner|intermediate|advanced.
- 기존 SKU 있는 상품 유형 변경은 금지(의미변경 방지). 새로운 상품은 유형별 적합한 카테고리 선택, 기존 내부관리명 재생성 없음.
- 공개 상품 DTO에 product_type 추가. 신규 주문/장바구니/리뷰는 SKU 원본 옵션값이 그대로 표시되며 비의류에 색상칩/사이즈정규화를 강제하지 않는다. 주문 스냅샷 기존 문자열 유지. 역할 권한/가격 계산/재고원장 불변.
- 마이그레이션은 백업·원자적 실행·재실행/보존/실패검증. 운영DB 변경·기존데이터 삭제 금지.

## 담당/파일 소유
- backend 구현자: services/api/app 및 services/api/tests, API/DB/검증 책임. root와 공유계약 먼저 조율.
- admin 구현자: apps/web/src/app/admin/(protected)/catalog 및 apps/web/src/lib/catalog.ts, product-details.ts, 관리자 관련 테스트. admin-guide 원문/캡처영향도 보고. 공유파일 동시편집 금지.
- root: 고객 컴포넌트/고객 DTO·BFF, docs/AGENTS/workboard, 통합검증/실제 PC모바일 캡처.
- 별도 독립검증: 구현 후 변경/실행결과 검토.

## 작업
- [x] 서버 유형/옵션/상세 계약·호환 마이그레이션 및 테스트
- [x] 관리자 등록/수정/옵션조합/재고 유형 UI 및 테스트
- [x] 고객 상품/카트/주문/리뷰 표시와 BFF 계약 통합
- [x] 기존 의류·액세서리·키트 합성자료 API회귀, 가격/재고/권한/상태경계
- [ ] PC/모바일 및 테마 실제 화면, 저장성공/실패입력/완료복귀, 캡처
- [ ] 디자인시스템·요구사항·결정·API·관리자가이드·보드 갱신, 독립검증

## 수용/검증
기존ID/옵션/재고/주문 변경없음, 다른유형옵션 거절, 단일SKU 및 두축 조합, 의류 계절 유지, 비의류 의류필드불필요, 재고증감/구매한도 서버검증, 고객 옵션원문 유지, 저장충돌/실패입력보존, 모바일 넘침없음. 실제미실행은 미완료로 기록.
복구: 실행전 DB백업과 대응소스를 함께 복원. 이후 쓰기자료는 별도보존. 상세 마이그레이션 방안은 서버 구현 결과에 기록.

실행 근거와 남은 실제 브라우저 검증: docs/reviews/product-types.md. 보드는 잔여 시각 검증으로 in-progress 유지.
