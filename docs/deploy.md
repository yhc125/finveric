# 배포

2026-12-02 · [공개 시연](https://finveric.vercel.app/)의 배포 구성, 설정 및 재현 절차.

## 구성

| 대상 | 위치 | 설명 |
| --- | --- | --- |
| 웹 | Vercel `/`, `/client/`, `/channel/`, `/auditor/` | 진입 화면, 판매사 콘솔, 증권사 앱 예시, 감독기관 화면. Vite 앱 하나의 페이지 네 개다 |
| API | Vercel 함수 `/api` | Fastify 앱 하나를 함수 하나로 실행한다 |
| 판매 기록 | Upstash Redis | 여러 함수 인스턴스가 같은 기록과 잠금을 쓴다 |
| 원장 | Sepolia | v6 원장과 Groth16Verifier로 새 거래를 처리한다. 기존 v5 원장은 조회에 사용한다 |

웹과 API는 같은 도메인을 쓴다. 로컬 Anvil과 파일 저장소 실행은 [실행과 시연](runbook.md#실행)을 따른다. 구성 결정은 [ADR 0002](adr/0002-vercel-functions-and-upstash.md)와 [ADR 0003](adr/0003-sepolia-ledger.md)에 있다.

## Sepolia 계약과 재현

Sepolia 체인 ID는 11155111이다. [현재 배포 설정](../deploy/sepolia/deployment.json)은 거래를 보내는 원장과 Verifier의 주소, 시작 블록, 배포 코드와 증명 키의 해시를 담는다. [v5 배포 설정](../deploy/sepolia/deployment-v5.json)은 이전 기록의 대조에 사용한다.

### 현재 v6 계약

| 계약 | 주소 | 소스와 배포 거래 |
| --- | --- | --- |
| FundLedger v6 | [`0x3ca2b305aa13c2fa018915bc4b6b4fd0697ba4b2`](https://sepolia.etherscan.io/address/0x3ca2b305aa13c2fa018915bc4b6b4fd0697ba4b2#code) | [원장 소스](../contracts/src/FundLedger.sol) · [배포 거래](https://sepolia.etherscan.io/tx/0x38f479d6ed04ddc43e51bbb3176294fa3ce273031a1f3878aa383bace5cec378) |
| Groth16Verifier | [`0x18dd12f1d5ce7de67b5290c0bde735cb5d6c593f`](https://sepolia.etherscan.io/address/0x18dd12f1d5ce7de67b5290c0bde735cb5d6c593f#code) | [증명 키](../deploy/sepolia/suitability.zkey) · [배포 거래](https://sepolia.etherscan.io/tx/0xc7a6f328b85296e6a5a86213192de82af429596ea8adfc0f6dbd529989a9e751) |

[v6 배포 후 검증](qa/2026-12-02.md#원장-v6-배포-후-확인)에서 실제 가입 거래와 대조 결과를 확인할 수 있다.

### 이전 v5 계약

아래 주소는 v5 시연 기록이 남은 계약이다. v5 원장 소스와 배포 거래는 같은 버전의 코드로 대조한다.

| 계약 | 주소 | 소스와 배포 거래 |
| --- | --- | --- |
| FundLedger v5 | [`0x2911aac787a7a4bfabcfd50be30a888591850258`](https://sepolia.etherscan.io/address/0x2911aac787a7a4bfabcfd50be30a888591850258#code) | [v5 원장 소스](https://github.com/yhc125/finveric/blob/5da6e79/contracts/src/FundLedger.sol) · [배포 거래](https://sepolia.etherscan.io/tx/0x8bc83ad50a5a44b083325c392eb22e0a6d6a6a60646de0bcb421d76dd413cfec) |
| Groth16Verifier | [`0x18dd12f1d5ce7de67b5290c0bde735cb5d6c593f`](https://sepolia.etherscan.io/address/0x18dd12f1d5ce7de67b5290c0bde735cb5d6c593f#code) | [배포 거래](https://sepolia.etherscan.io/tx/0xc7a6f328b85296e6a5a86213192de82af429596ea8adfc0f6dbd529989a9e751) |

v5를 실행해 확인한 결과는 [제출 전 통합 검증](qa/2026-11-29.md#제출-전-통합-검증)에 있다.

### 배포 코드 대조

별도 체크아웃에서 [배포 증명 키](../deploy/sepolia/suitability.zkey)로 Verifier 소스를 생성한다. `npm run zk:setup`으로 새로 만든 키는 기존 배포와 짝이 맞지 않는다. [Foundry 설정](../foundry.toml)은 Solidity 0.8.30, 최적화 200회, via IR을 쓴다.

```bash
npm ci
npx --no-install snarkjs zkey export solidityverifier deploy/sepolia/suitability.zkey contracts/src/Groth16Verifier.sol
npm run contracts:build
```

1. 로컬 빌드 산출물의 생성 바이트코드를 증명 계약의 배포 거래 입력과 비교한다.
2. 원장 산출물에는 Verifier 주소, 판매사·승인·고객·인프라 주소, 숙려 시간 순으로 생성자 인자를 ABI 인코딩해 붙인다. 값은 공개 배포 설정, 순서는 [배포 코드](../scripts/deploy.ts)를 따른다. 결과를 원장 배포 거래 입력과 비교한다.
3. Sepolia RPC로 읽은 두 계약의 바이트코드에 Keccak-256을 적용한다. 결과를 공개 배포 설정의 `ledgerCodeHash`, `verifierCodeHash`와 각각 비교한다.

## 배포 순서

### 1. Sepolia 원장

기존 원장을 쓰는 웹·API 배포는 다음 단계부터 진행한다. 원장을 새로 배포할 때만 아래 절차를 쓴다. 새 체크아웃이라면 먼저 `npm ci`를 실행한다.

```bash
npm run sepolia:prepare
```

`sepolia:prepare`는 `.env.sepolia`의 기존 역할 키를 유지하고 빠진 키만 더한다. 기본 배포를 하려면 배포자 주소에 약 0.03 Sepolia ETH를 충전한다. 스크립트가 잔액 0.025 ETH 이상을 확인한다. 배포 뒤 판매사에 0.006 ETH, v5 승인용·고객·인프라 주소에 각각 0.003 ETH를 보낸다.

v5에서 전환할 때는 현재 배포 설정을 먼저 보존한다.

```bash
npm run release:sepolia -- --archive-v5
```

기존 Verifier를 재사용할 때는 새 체크아웃에서 배포본의 증명 키와 WASM을 아래 위치에 복사한다. `FINVERIC_ZK_DIR`을 설정했다면 `circuits/build` 대신 그 디렉터리를 쓴다. [배포 코드 대조](#배포-코드-대조)의 명령으로 같은 키의 Verifier 소스를 만든다. 기존 증명 키와 Sepolia Verifier 코드의 해시가 맞으면 스크립트가 기존 Verifier를 사용한다.

```bash
mkdir -p circuits/build/suitability_js
cp deploy/sepolia/suitability.zkey circuits/build/suitability.zkey
cp deploy/sepolia/suitability.wasm circuits/build/suitability_js/suitability.wasm
```

새 증명 키가 필요하면 빈 키 디렉터리에서 `npm run zk:setup`을 실행하고 해당 키의 Verifier를 배포한다. 키와 Verifier 소스를 준비한 뒤 다음 명령을 실행한다.

```bash
npm run contracts:build
npm run deploy:sepolia
npm run release:sepolia
```

배포자와 역할 주소에 필요한 테스트 ETH가 이미 있으면 `npm run deploy:sepolia -- --dry-run --skip-funding`으로 먼저 확인한다. 배포할 때는 위 `deploy:sepolia` 명령에 `-- --skip-funding`을 붙인다. 이 옵션은 기본 잔액 검사와 역할 주소 충전을 생략한다.

`release:sepolia`는 `deploy/sepolia/`에 v6 배포 설정, 증명 키와 회로 WASM을 쓴다. 배포 설정과 증명 키의 해시가 일치해야 배포본을 만든다. Vercel 빌드는 Git에 커밋한 배포본을 사용한다. 웹은 현재 설정을 `/deployment.json`, 이전 설정을 `/deployment-v5.json`으로 제공한다. 개인키와 고객 원본은 별도 보관한다.

### 2. Vercel 프로젝트

공개 시연은 `main`을 체크아웃한 뒤 Vercel CLI로 배포한다. CLI에서 프로젝트를 연결한 뒤 [Redis](#3-upstash-redis)와 [환경 변수](#4-환경-변수)를 설정한다. 그다음 아래 명령을 실행한다.

```bash
vercel build --prod
vercel deploy --prebuilt --prod
```

빌드 설정은 `vercel.json`이 정한다. 설치는 `npm ci`를 쓴다. Node.js 버전은 22.x를 쓴다.

`build:vercel`은 웹 페이지 네 개를 빌드한다. 이어서 `.vercel/output`을 [Build Output API v3](https://vercel.com/docs/build-output-api) 형식으로 만든다. API는 esbuild로 한 파일에 묶는다. 증명 키, WASM, 배포 설정을 함수 디렉터리에 함께 넣는다. Sepolia 빌드에는 v6 배포본과 체인 ID 11155111의 v5 보관 설정이 필요하다. 필요한 파일이 없거나 증명 키가 배포 설정과 다르면 빌드를 멈춘다.

### 3. Upstash Redis

Vercel Marketplace에서 Upstash Redis를 프로젝트에 연결한다. API는 아래 이름 중 하나를 읽는다.

- `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`
- `KV_REST_API_URL`, `KV_REST_API_TOKEN`

Vercel에서 이 값이 없으면 API가 시작을 거절한다. 함수의 파일은 다음 호출까지 남는다는 보장이 없기 때문이다.

### 4. 환경 변수

Production과 Preview에 같은 값을 넣는다.

| 이름 | 값 |
| --- | --- |
| `NETWORK` | `sepolia` |
| `RPC_URL` | Sepolia RPC 주소. 없으면 `https://ethereum-sepolia-rpc.publicnode.com`을 쓴다 |
| `WEB_ORIGIN` | 웹과 API를 다른 도메인에 둘 때 허용할 웹 주소. 여러 주소는 쉼표로 구분한다 |
| `FINVERIC_PUBLIC_CHANNEL` | 공개 시연에서는 `1`. 증권사 앱 예시는 브라우저 탭마다 가입 세션을 만든다 |
| `DEMO_TOKEN` | 선택. 공개 시연에서는 비워 둔다. 콘솔에 접근 코드를 적용하려면 32자 이상으로 정한다 |
| `DEPLOYER_PRIVATE_KEY` 외 역할 키 4개 | `.env.sepolia`의 값. `SELLER`, `APPROVER`, `CUSTOMER`, `INFRASTRUCTURE`. `APPROVER`는 v5 배포 형식 호환에 사용한다 |
| `CUSTOMER_REF_SECRET` | 선택. 고객 가명 ID를 만드는 비밀값(0x로 시작하는 hex). 없으면 판매사 키에서 만든다 |

`PUBLIC_RPC_URL`은 원장을 새로 배포할 때만 지정한다. 브라우저가 이 주소를 공개 배포 설정에서 읽는다. 주소에 사용자 이름, 비밀번호, 쿼리 문자열을 쓰면 배포 스크립트가 거절한다.

개인키는 채팅이나 저장소에 올리지 않는다. Vercel CLI를 쓰면 값을 화면에 출력하지 않고 넣을 수 있다.

```bash
for role in DEPLOYER SELLER APPROVER CUSTOMER INFRASTRUCTURE; do
  key="${role}_PRIVATE_KEY"
  for target in production preview; do
    grep "^${key}=" .env.sepolia | cut -d= -f2- | vercel env add "$key" "$target"
  done
done
```

공개 시연 설정에서는 판매사 콘솔을 접근 코드 없이 열 수 있다. 원장 기록을 만드는 요청은 테스트 ETH와 Vercel·Upstash 한도를 쓴다. 역할 지갑 잔액이 줄면 다시 채운다. 증권사 앱 예시와 감독기관에서 조회할 수 있는 자료는 [데이터 경계](prd.md#실제-데이터-경계와-증명-범위)를 따른다.

### 5. 배포 뒤 확인

1. `/api/health`가 200, `ok: true`, 체인 ID 11155111을 돌려주는지 확인한다. `checks`의 `rpc`, `ledger`, `store`가 모두 `ok: true`여야 한다. 하나라도 실패하면 503과 실패 이유를 돌려준다.
2. `/deployment.json`의 원장 버전과 주소가 v6 배포와 일치하는지 확인한다. `/deployment-v5.json`의 원장 버전과 주소는 [이전 배포 설정](../deploy/sepolia/deployment-v5.json)과 맞아야 한다.
3. 새 원장이 비어 있으면 [발표 순서](runbook.md#발표-순서)의 1단계에 따라 기준과 상품을 등록한다. 증권사 앱 예시(`/channel/`)에서 등록한 상품을 확인한다.
4. 감독기관 화면(`/auditor/`)에서 현재 원장의 판매 건을 대조한다. [기존 v5 판매 건](qa/2026-12-02.md#원장-v6-배포-후-확인)도 판매 ID나 기존 증명서로 대조한다.
5. `/api/docs`에서 접근 코드 없이 연동 API 목록이 열리는지 확인한다. 새 원장으로 전환하면 판매사 콘솔에서 연동 키를 새로 발급한다. 기존 키는 v5 원장 주소의 저장소에 남는다.

새 진단·가입을 기록하는 점검은 [발표 순서](runbook.md#발표-순서)를 따른다. 관찰한 결과는 [QA 기록](qa/README.md#날짜별-기록)에 남긴다.

## 동작 방식

- **저장.** 판매 기록은 Redis의 JSON 문서 하나다. 키는 `finveric:<체인 ID>:<원장 주소>`로 시작한다.
- **잠금.** 기록을 바꾸는 요청은 Redis 잠금을 잡는다. 최신 기록을 읽은 뒤 실행한다. 잠금은 310초 뒤 만료된다. 함수 최대 실행 시간 300초보다 길다. 다른 요청이 잠금을 잡고 있으면 최대 120초 기다린다.
- **저장 조건.** 잠금 소유자만 기록을 쓴다. 잠금이 만료된 뒤에는 쓰기를 거절한다.
- **조회.** 조회 요청은 잠금 없이 최신 기록을 읽는다. 조회 중 영수증 대조 결과는 저장하지 않는다.
- **시작 검사.** 인스턴스마다 처음 한 번 원장 버전, 증명 키 지문, 체인 ID, 원장 코드를 검사한다. 중단된 기록 복구는 잠금 안에서만 한다.

## 한도

| 항목 | 한도 | 출처 |
| --- | --- | --- |
| Vercel 함수 실행 시간 | 최대 300초 | [Vercel 함수 한도](https://vercel.com/docs/functions/limitations) |
| Vercel Hobby 함수 기본 메모리·CPU | 2 GB / 1 vCPU | [함수 메모리·CPU 설정](https://vercel.com/docs/functions/configuring-functions/memory) |
| Vercel 월 Active CPU | 4시간 | [Hobby 플랜](https://vercel.com/docs/plans/hobby) |
| Vercel 사용 조건 | 비상업적 개인 사용만 허용 | [공정 사용 지침](https://vercel.com/docs/limits/fair-use-guidelines) |
| Upstash 무료 | 월 50만 명령, 데이터 250 MB, 요청 10 MB | [Upstash 요금](https://upstash.com/pricing/redis) |

Sepolia 블록은 약 12초마다 생긴다. 가입 확정 요청은 영수증을 기다리므로 수십 초 걸릴 수 있다.

## 아직 확인하지 않은 것

- Git이 시작한 Vercel 자동 배포의 결과는 확인 기록이 없다. 공개 배포는 위 Vercel CLI 명령을 사용했다.
- Vercel 함수에서 증명을 생성하는 데 걸리는 시간은 확인하지 않았다. 로컬 M 시리즈에서 관찰한 약 0.6초는 공개 환경의 측정값이 아니다.
