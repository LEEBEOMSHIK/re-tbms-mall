# 운영 이미지와 데이터 복구

두 운영용 Dockerfile은 저장소 루트를 빌드 컨텍스트로 사용한다. CI 또는 검증용 Docker 엔진에서 실행한다. 이미지에는 서비스를 실행하는 소스와 자산만 포함하고, 운영 DB·업로드·환경 설정은 호스트가 제공한다.

```sh
docker build -f deploy/api.Dockerfile -t re-tbms-api:<release> .
docker build -f deploy/web.Dockerfile -t re-tbms-web:<release> .
```

## 초기 기동

1. API 사용자 UID/GID `10001:10001`에 쓰기를 허용한 빈 전용 볼륨을 준비한다. 그 볼륨을 `/data`에 마운트한 운영 API 이미지에서 `python -m app.production_storage initialize /data`를 실행한다. 기존 운영 백업을 쓰면 아래 절차에 따라 새 볼륨으로 복원하고 `check`를 실행한다.
2. 같은 볼륨을 마운트한 API 이미지에서 `python -m app.admin_accounts bootstrap <owner-id> --database /data/admin-accounts.sqlite3`로 최초 총괄을 만든다. 비밀번호는 터미널에서 입력한다.
3. API와 웹은 같은 사설 네트워크에서 실행한다. API의 8100 포트는 내부 웹 서버에서 사용한다. 웹에 `ADMIN_API_BASE_URL`을 API의 내부 주소로 설정하고, 다른 주소가 필요할 때만 `CUSTOMER_API_BASE_URL`이나 `FACTORY_API_BASE_URL`을 지정한다.
4. 외부 HTTPS 주소를 API와 웹의 `CUSTOMER_WEB_ORIGIN`에 지정한다. API의 `CORS_ORIGINS` 및 Google·Kakao 설정과 등록한 복귀 주소를 대조한다. 자격정보는 API 런타임에 제공한다. 웹의 3100은 HTTPS 프록시에 연결하고 호스트와 프로토콜 전달을 실제 도메인에서 확인한다.
5. API `/api/v1/health`와 웹 `/login`을 확인한다. 실제 도메인에서 총괄의 최초 로그인·비밀번호 변경, 고객 로그인, 공개 상품, 비인증 차단과 가이드 이미지 권한을 확인한다. 최종 호스트에서 PG·택배 연동을 별도로 검증한다.

API에는 한 개의 쓰기 프로세스를 둔다. 홈 진열 JSON은 프로세스 내부에서 저장을 직렬화한다. 웹 한 개의 프로세스는 관리자·공장 로그인 세션을 메모리에 보관하므로 재시작 후 재로그인한다. 다중 인스턴스로 확대할 때 공유 세션과 저장 방식을 결정한다.

## 고객 안내 게시 검수

1. 총괄이 대상 HTTPS 도메인을 확인하고 **사이트 관리 → 고객 안내 관리**를 연다. 회사·고객센터 정보와 이용약관, 개인정보처리방침, 배송 안내, 교환·반품 안내의 현재 공개본을 운영자가 승인한 원문과 대조한다.
2. 수정할 항목의 **편집**에서 승인된 값을 저장한 뒤 **게시 검토**에서 현재 공개본과 저장된 초안을 비교한다. **공개할 내용을 확인했습니다.**를 체크한 뒤 **고객에게 게시**를 누른다. 게시 전에는 기존 공개본이 보인다. 작성 전이나 저장된 초안 상태는 아직 공개본이 없음을 뜻한다. 게시 응답을 확인하지 못하면 **최신 상태 확인**으로 현재 공개본을 확인한다.
3. 비로그인 PC·모바일에서 고객 푸터의 사업자·고객센터 정보와 푸터에서 연결되는 네 정책의 본문·게시일을 확인한다. 허용된 테스트 계정으로 로그인해 판매 중인 상품을 담고 장바구니 주문 요약에서 배송 안내와 교환·반품 안내를 대조한다. 주문서의 **주문 전 안내**를 펼쳐 네 정책에 같은 본문이 표시되는지 확인한다. 이 단계는 결제 없이 검수할 수 있다.
4. 결과에는 항목별 게시 상태·게시일과 고객 화면에서 대조한 결과를 남긴다. 내용이 어긋나면 어떤 게시본이 보이는지 먼저 확인하고, 총괄이 승인된 원문을 다시 저장해 게시한다. 기존 주문의 안내 사본은 당시 버전을 유지한다.

관리자 조작은 사이트의 **사용 가이드 → 사업자 정보와 구매 안내 게시**를 따른다. [고객 안내 계약](../docs/contracts/shop-information.md) · [주문 전 안내 계약](../docs/contracts/customer-checkout.md#wb310--주문-전-안내-확인)

## 운영 볼륨 및 백업

운영 볼륨은 `catalog`, `customers`, `admin-accounts`, `admin-navigation`, `designs`, `brand-about`, `brand-library`, `faq`, `inquiries`, `shop-information`의 SQLite 10개와 `storefront.json`을 사용한다. 고객 안내 초안과 게시본은 `shop-information.sqlite3`에 함께 저장한다. 해당 기능의 최초 사용 전이나 이전 백업에는 이 파일이 없을 수 있으며 이때 고객 안내는 미게시로 시작한다. 상품·브랜드·시안 이미지와 접수 사진은 DB가 원본이다. 공개 서체·정적 디자인 파일·인증 가이드 이미지는 이미지 빌드 자산에 포함된다.

아래 명령은 운영 API 이미지의 `/recovery`에 보호된 상위 경로를 마운트하고, 그 안에 `current` 볼륨이 있다고 가정한다. 전체 DB와 진열 JSON의 시점을 맞추기 위해 **API를 정상 종료하고 모든 쓰기가 멈춘 뒤** 실행한다. `/recovery` 상위 경로에는 운영 계정만 쓰기를 허용한다.

```sh
python -m app.production_storage check /recovery/current
python -m app.production_storage backup /recovery/current /recovery/snapshot-<release>
python -m app.production_storage restore /recovery/snapshot-<release> /recovery/restored-<release>
python -m app.production_storage check /recovery/restored-<release>
```

`check`는 운영 볼륨 표식·홈 진열 설정·알려진 합성 자료와 함께, 현재 볼륨에 있는 등록 SQLite DB 전체를 읽기 전용으로 검사한다. 기능을 아직 사용하지 않아 DB가 없는 초기·이전 볼륨은 검사할 수 있다. DB 파일이 있는데 0바이트로 비어 있거나 무결성 검사가 실패하면 `Database integrity check failed: <파일명>`으로 종료한다. 실패한 볼륨의 전환을 보류하고, 확인된 백업을 다른 새 경로에 복원해 다시 검사한다.

백업은 SQLite 백업 API, 등록된 파일 목록, 무결성 검사와 SHA-256 목록을 사용한다. 복원은 기존 경로, 손상 파일, 알 수 없는 파일명이 기재된 매니페스트를 거절한다. 운영과 관계없는 자료가 포함됐는지는 별도 검토한다. 운영 시작 검사는 알려진 개발 주문·리뷰·가져오기·상품·공장 계정 표식을 거절한다. 식별 표식이 없는 수기 합성 데이터까지 분류할 수 없으므로 개발용 DB 전체를 운영에 이관하지 않는다.

복원본의 고객·관리자·공장 세션과 고객 OAuth 진행 상태는 삭제된다. 계정, 주문, 권한, 공식 자산은 복원 후 확인한다. 오류가 발생하면 기존 볼륨을 보존한 상태에서 새 대상 경로를 사용해 다시 복원한다. 체크섬은 손상 탐지에 사용하고 백업 저장소의 접근 통제와 암호화는 운영에서 구성한다. 보관 기간과 폐기 기준도 운영 정책으로 정한다.

## 전환과 복귀

복원본으로 사설 API를 먼저 실행해 대표 상품 이미지 바이트, 주문번호·금액, 재고, 진열 설정, 로그인·접근 권한을 확인한다. 그동안 기존 서비스에 새 쓰기가 있었다면 전환 전에 다시 백업한다. 전환 후 신규 주문이 기록된 경우 기존 볼륨으로 되돌리기 전에 변경 주문과 재고·결제 원장을 대조한다. 정상 종료와 검증된 복원 지점을 기록한 뒤 트래픽을 전환한다.
