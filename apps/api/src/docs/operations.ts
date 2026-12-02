// API 문서의 경로별 설명. 경로·경로 값·요청 본문은 Fastify에 등록한 경로에서 만든다.
// 여기에는 경로가 알 수 없는 값(operationId, 분류, 설명, 성공 응답, 요청 예시)만 둔다.
// 키는 `<METHOD> <Fastify 경로>`다. 경로를 추가하면 여기에도 추가한다. 빠지면 문서 생성이 실패한다.
import {
  DEMO_CUSTOMER_NO,
  DEMO_PRODUCTS,
  DEMO_RULE,
  recordingHash,
  type LedgerError,
} from "@finveric/core";
import { LEDGER_ERROR_CODES, type ErrorCode } from "@finveric/core/errors";
import {
  apiKeySchema,
  configResponseSchema,
  customerSchema,
  diagnosisSchema,
  healthResponseSchema,
  issuedApiKeySchema,
  originalSchema,
  productEntrySchema,
  receiptSchema,
  registerResponseSchema,
  ruleEntrySchema,
  saleSchema,
  signalSchema,
  tamperResponseSchema,
  traceSchema,
  type DiagnoseRequest,
  type ApproveRequest,
  type HealthResponse,
  type IssueApiKeyRequest,
  type OpenSaleRequest,
  type SaleDto,
  type SaleStatus,
  type SubscribeRequest,
  type TamperRequest,
  type TraceDto,
} from "@finveric/core/api";

export const TAGS = [
  {
    name: "판매 채널 연동",
    description:
      "판매 채널이 기준과 상품을 조회하고, 고객의 투자성향 진단과 청약을 기록합니다. 가입을 확정하거나 철회하고 고객 증명서를 내려받을 수 있습니다.",
  },
  {
    name: "판매사 콘솔",
    description:
      "판매사 직원이 진단 기준과 상품을 관리하고 판매 건과 처리 기록을 확인합니다.",
  },
  {
    name: "시스템",
    description: "상태 확인과 API 문서입니다.",
  },
] as const;
export type Tag = (typeof TAGS)[number]["name"];
/** API 키로 부를 수 있는 분류. 키의 범위(`channel`)와 같다. */
export const CHANNEL_TAG: Tag = "판매 채널 연동";

/** 성공 응답 하나. `schema`가 없으면 본문을 설명하지 않는다. */
export type SuccessResponse = {
  description: string;
  contentType?: string;
  schema?: object;
  /** 응답 예시. 없으면 문서 화면이 스키마에서 예시를 만든다. */
  example?: unknown;
};
export type Operation = {
  operationId: string;
  tag: Tag;
  summary: string;
  description: string;
  deprecated?: boolean;
  /** 성공(2xx)과 그 경로만의 응답. 오류 응답은 `errors`와 공통 오류로 문서 생성이 만든다. */
  responses: Record<number, SuccessResponse>;
  /**
   * 이 경로만의 오류 `code`. 공통 오류(인증, 요청 한도, 형식, 저장소, INTERNAL_ERROR)는 문서 생성이 더한다.
   * 상태마다 처음 나오는 `code`가 그 상태의 응답 예시다.
   */
  errors?: readonly ErrorCode[];
  /** 요청 본문 예시. */
  example?: unknown;
};

const arrayOf = (items: object) => ({ type: "array", items });
const [els] = DEMO_PRODUCTS;

// ── 판매 건 응답 예시 ───────────────────────────────────────
// 경로마다 그 결과 상태의 예시를 둔다. 없으면 문서 화면이 스키마의 첫 값으로 예시를 만들어서 모든 응답이 status: draft로 보인다.
// 고객이 3회차 진단을 받고 고난도 ELS에 가입하는 예시다. 부적합이며 녹취·숙려 대상이다.
// 숙려 시간은 시연 값 60초다. 원장 거래 기록의 `detail`(거래 영수증)은 길어서 예시에서 뺀다.
const SALE_ID =
  "4271985206413397846153087021933850614795261143808975106625139452705981023416";
const CUSTOMER_REF =
  "0x22ef294e95072e3238b53449794664bb8486aa7ab7f0da7ffe0a389c59bdba5a";
/** 신청 시각(2026-11-13T05:00:00Z, 초). 다른 시각은 여기서 센다. */
const OPENED_AT = 1_794_546_000;
const SUBSCRIBED_AT = OPENED_AT + 120;
const CONFIRMED_AT = SUBSCRIBED_AT + 90;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

const approvalTrace: TraceDto = {
  id: "0f6b2c1e-4d7a-4e3b-9c58-1a2d3e4f5a01",
  at: iso(OPENED_AT + 60),
  saleId: SALE_ID,
  customerRef: CUSTOMER_REF,
  source: "approver",
  action: "관리자 승인 서명",
  status: "confirmed",
  detail: { attempt: 3 },
};
/** 원장 거래 기록. `n`은 기록 순서다. 거래 해시는 예시 값이다. */
const ledgerTrace = (
  n: number,
  source: string,
  action: string,
  event: string,
  at: number,
): TraceDto => ({
  id: `0f6b2c1e-4d7a-4e3b-9c58-1a2d3e4f5a0${n}`,
  at: iso(at),
  source,
  action,
  status: "confirmed",
  saleId: SALE_ID,
  customerRef: CUSTOMER_REF,
  txHash: recordingHash(`예시 거래 ${action}`),
  blockNumber: String(20 + n),
  event,
});
const subscribeTrace = ledgerTrace(
  2,
  "customer",
  "subscribe",
  "SaleSubscribed",
  SUBSCRIBED_AT,
);
const confirmTrace = ledgerTrace(
  3,
  "customer",
  "confirm",
  "EnrollmentConfirmed",
  CONFIRMED_AT,
);
/** 원장 getSale 결과. status는 1 청약, 2 확정, 3 철회다. */
const chainSale = (
  legacyApproval: boolean,
  status: 1 | 2 | 3,
  at: { confirmedAt?: number; withdrawnAt?: number; settledAt?: number } = {},
): NonNullable<SaleDto["chain"]> => ({
  customerRef: BigInt(CUSTOMER_REF).toString(),
  productId: els.id,
  recordingHash: recordingHash("예시 녹취록"),
  amount: "10000000",
  productVersion: els.document.version,
  attempt: 3,
  explanationSeconds: 180,
  suitable: false,
  protectedSale: true,
  higherRiskConfirmed: true,
  approved: legacyApproval,
  status,
  subscribedAt: String(SUBSCRIBED_AT),
  confirmedAt: String(at.confirmedAt ?? 0),
  withdrawnAt: String(at.withdrawnAt ?? 0),
  settledAt: String(at.settledAt ?? 0),
});
/** 판매 건 예시. 필드 순서는 실제 응답(`apps/api/src/modules/records.ts`)과 같다. */
const saleExample = (
  legacyApproval: boolean,
  status: SaleStatus,
  traces: TraceDto[],
  chain?: NonNullable<SaleDto["chain"]>,
): SaleDto => ({
  id: SALE_ID,
  customerRef: CUSTOMER_REF,
  productId: els.id,
  productVersion: els.document.version,
  amount: 10_000_000,
  createdAt: iso(OPENED_AT),
  status,
  latestAttempt: 3,
  approvalRequired: legacyApproval,
  ...(traces.includes(approvalTrace) ? { approvedAttempt: 3 } : {}),
  suitable: false,
  protectedSale: true,
  ...(chain ? { coolingEndsAt: SUBSCRIBED_AT + 60 } : {}),
  settled: chain ? chain.settledAt !== "0" : false,
  ...(chain ? { chain } : {}),
  submissionPending: false,
  traces,
});
function saleExamplesFor(legacyApproval: boolean) {
  const example = (
    status: SaleStatus,
    traces: TraceDto[],
    chain?: NonNullable<SaleDto["chain"]>,
  ) => saleExample(legacyApproval, status, traces, chain);
  const chain = (status: 1 | 2 | 3, at?: Parameters<typeof chainSale>[2]) =>
    chainSale(legacyApproval, status, at);
  const approval = legacyApproval ? [approvalTrace] : [];
  return {
    draft: {
      ...example("draft", []),
      ...(legacyApproval ? { approvalRequested: true } : {}),
    },
    approved: example("draft", approval),
    abandoned: example("abandoned", [
      {
        id: "0f6b2c1e-4d7a-4e3b-9c58-1a2d3e4f5a09",
        at: iso(OPENED_AT + 60),
        saleId: SALE_ID,
        customerRef: CUSTOMER_REF,
        source: "판매 채널",
        action: "가입 중단",
        status: "confirmed",
      },
    ]),
    subscribed: example("subscribed", [...approval, subscribeTrace], chain(1)),
    confirmed: example(
      "confirmed",
      [...approval, subscribeTrace, confirmTrace],
      chain(2, { confirmedAt: CONFIRMED_AT }),
    ),
    withdrawn: example(
      "withdrawn",
      [
        ...approval,
        subscribeTrace,
        ledgerTrace(3, "customer", "withdraw", "SaleWithdrawn", CONFIRMED_AT),
      ],
      chain(3, { withdrawnAt: CONFIRMED_AT }),
    ),
    settled: example(
      "confirmed",
      [
        ...approval,
        subscribeTrace,
        confirmTrace,
        ledgerTrace(
          4,
          "infrastructure",
          "recordSettlement",
          "SettlementRecorded",
          CONFIRMED_AT + 60,
        ),
      ],
      chain(2, { confirmedAt: CONFIRMED_AT, settledAt: CONFIRMED_AT + 60 }),
    ),
  } satisfies Record<string, SaleDto>;
}
const sale = (description: string, example: SaleDto) => ({
  200: { description, schema: saleSchema, example },
});
/**
 * 원장 거래를 보내는 경로의 오류. `ledger`는 그 원장 함수가 거절할 수 있는 오류 이름이다(contracts/src/FundLedger.sol).
 * 미확정 거래, 영수증 대기, 거래 제출 실패, 영수증의 이벤트 누락도 함께 생긴다.
 */
const sends = (...ledger: LedgerError[]): ErrorCode[] => [
  ...ledger.map((name) => LEDGER_ERROR_CODES[name]),
  "LEDGER_REJECTED",
  "TRANSACTION_PENDING",
  "RECEIPT_PENDING",
  "TRANSACTION_NOT_SUBMITTED",
  "RECEIPT_EVENT_MISSING",
];

/** 경로 값 예시. 이름이 같으면 모든 경로에 쓴다. */
export const PARAMETER_EXAMPLES: Record<string, string> = {
  id: SALE_ID,
  customerNo: DEMO_CUSTOMER_NO,
};
/** API 키 ID 예시. 경로 이름이 `id`라서 판매 ID 예시와 따로 둔다. */
export const API_KEY_ID_EXAMPLE = "key_3f9a1c2b7d4e";

const operationsFor = (
  legacyApproval: boolean,
  saleExamples = saleExamplesFor(legacyApproval),
): Record<string, Operation> => ({
  "GET /api/config": {
    operationId: "getConfig",
    tag: "시스템",
    summary: "검증 설정 조회",
    description:
      "원장 주소, 체인 ID, 역할 주소, 숙려 시간 같은 공개 검증 설정을 돌려줍니다. 접근 코드 사용 여부(`requiresToken`)와 기본 고객 번호도 함께 돌려줍니다. 접근 코드 없이 부를 수 있습니다.",
    responses: {
      200: { description: "검증 설정", schema: configResponseSchema },
    },
  },
  // ── 판매 채널 연동 ─────────────────────────────────────────
  "GET /api/rules": {
    operationId: "listRules",
    tag: "판매 채널 연동",
    summary: "진단 기준 조회",
    description:
      "원장에 등록한 진단 기준을 버전 순서로 돌려줍니다. 마지막 항목이 최신 기준입니다. 앱은 최신 기준의 문항과 선택지로 진단 화면을 만듭니다. 등록한 기준이 없으면 기본 기준 v1을 `registered: false`로 돌려줍니다.",
    responses: {
      200: { description: "기준 버전 목록", schema: arrayOf(ruleEntrySchema) },
    },
  },
  "GET /api/products": {
    operationId: "listProducts",
    tag: "판매 채널 연동",
    summary: "상품 조회",
    description:
      "상품마다 모든 설명서 버전을 돌려줍니다. `latest: true`인 버전으로 청약합니다. 원장에 등록하지 않은 기본 상품은 `registered: false`로 함께 돌려줍니다.",
    responses: {
      200: {
        description: "상품 버전 목록",
        schema: arrayOf(productEntrySchema),
      },
    },
  },
  "GET /api/customers/:customerNo": {
    operationId: "getCustomer",
    tag: "판매 채널 연동",
    summary: "고객 진단 회차 조회",
    description:
      "고객 번호로 고객 가명 ID와 원장의 모든 진단 회차를 돌려줍니다. 고객 번호는 판매사 시스템의 번호입니다. 원장에는 가명 ID만 기록합니다.",
    responses: {
      200: { description: "고객 가명 ID와 진단 회차", schema: customerSchema },
    },
  },
  "POST /api/customers/:customerNo/diagnose": {
    operationId: "diagnoseCustomer",
    tag: "판매 채널 연동",
    summary: "투자성향 진단 기록",
    description:
      "고객이 답변을 제출하면 최신 기준의 문항 순서대로 선택지 번호(0부터)를 보냅니다. FINVERIC이 영지식 증명을 만들고 다음 진단 회차를 원장에 기록합니다. 원장에는 결과, 커밋먼트, 가명 ID, 회차와 기준 해시가 들어갑니다. 답변과 임의값, 2회차부터 선택할 수 있는 reassessmentReason은 원장 밖에 보관합니다. 처리 결과를 받지 못하면 고객의 진단 회차를 먼저 조회합니다. 같은 답변으로 다시 요청해도 서버가 새 진단으로 처리합니다.",
    responses: {
      200: { description: "기록한 진단 회차", schema: diagnosisSchema },
    },
    errors: [
      "ANSWERS_NOT_MATCHING_RULE",
      "RULE_NOT_REGISTERED",
      "PROOF_GENERATION_FAILED",
      "STORED_RECORD_MISMATCH",
      ...sends(
        "InvalidAttempt",
        "InvalidProof",
        "InvalidVersion",
        "Unauthorized",
      ),
    ],
    example: { answers: [2, 1, 1, 0, 1, 1] } satisfies DiagnoseRequest,
  },
  "POST /api/sales": {
    operationId: "openSale",
    tag: "판매 채널 연동",
    summary: legacyApproval ? "청약 준비 또는 관리자 승인 요청" : "청약 준비",
    description: [
      legacyApproval
        ? "고객이 청약을 누르면 `intent`에 `subscribe`를 보냅니다. 고객이 관리자 승인을 요청하면 `requestApproval`을 보냅니다."
        : "고객이 청약을 제출하면 `intent`에 `subscribe`를 보내 판매 ID를 발급합니다.",
      "`expectedVersion`으로 고객이 확인한 설명서 버전을 보냅니다. 최신 버전과 다르면 요청을 거절합니다.",
      ...(legacyApproval
        ? [
            "승인 대상이면 판매사 담당자가 콘솔에서 처리합니다. `getSale`로 승인 상태를 확인합니다.",
          ]
        : []),
      "발급한 판매 ID로 `subscribeSale`을 호출하면 원장에 청약을 기록합니다.",
    ].join(" "),
    responses: sale(
      legacyApproval
        ? "판매 ID와 승인 요청 여부(status: draft)"
        : "판매 ID를 발급한 건(status: draft)",
      saleExamples.draft,
    ),
    errors: [
      "PRODUCT_NOT_REGISTERED",
      "PRODUCT_VERSION_CHANGED",
      "DIAGNOSIS_REQUIRED",
      ...(legacyApproval ? ["APPROVAL_NOT_NEEDED" as const] : []),
      "STORED_RECORD_MISMATCH",
    ],
    example: {
      productId: els.id,
      customerNo: DEMO_CUSTOMER_NO,
      expectedVersion: 1,
      intent: legacyApproval ? "requestApproval" : "subscribe",
    } satisfies OpenSaleRequest,
  },
  "GET /api/sales/:id": {
    operationId: "getSale",
    tag: "판매 채널 연동",
    summary: "판매 건 조회",
    description: legacyApproval
      ? "판매 건의 상태, 적합 여부, 승인 여부와 최종 확인 가능 시각을 돌려줍니다. 청약 뒤의 상태는 원장에서 읽습니다."
      : "판매 건의 상태, 적합 여부와 최종 확인 가능 시각을 돌려줍니다. 청약 뒤의 상태는 원장에서 읽습니다.",
    responses: sale(
      "판매 건. 예시는 숙려 중인 청약입니다(status: subscribed).",
      saleExamples.subscribed,
    ),
    errors: ["SALE_NOT_FOUND", "STORED_RECORD_MISMATCH"],
  },
  "POST /api/sales/:id/action/subscribe": {
    operationId: "subscribeSale",
    tag: "판매 채널 연동",
    summary: "청약",
    description: [
      "FINVERIC이 샌드박스의 고객 역할 키로 청약 거래를 보냅니다.",
      "부적합이면 `higherRiskConfirmed`에 true를 보냅니다. 녹취·숙려 대상이면 `recordingConsent`에 true를 보냅니다. 서버는 예시 녹취록의 지문을 기록합니다.",
      ...(legacyApproval
        ? [
            "최신 진단이 3회차 이상이면 판매사 담당자의 승인이 필요합니다. `getSale`로 승인 상태를 확인합니다.",
          ]
        : []),
      "조건이 빠지면 409와 `code`를 돌려줍니다. 같은 판매 ID가 이미 청약 상태이면 기존 상태를 돌려줍니다.",
    ].join(" "),
    responses: sale(
      "청약한 판매 건(status: subscribed)",
      saleExamples.subscribed,
    ),
    errors: [
      "SALE_NOT_FOUND",
      ...(legacyApproval ? ["APPROVAL_REQUIRED" as const] : []),
      "DIAGNOSIS_REQUIRED",
      "HIGHER_RISK_CONFIRMATION_REQUIRED",
      "RECORDING_CONSENT_REQUIRED",
      "PRODUCT_VERSION_CHANGED",
      "SALE_ABANDONED",
      "STORED_RECORD_MISMATCH",
      ...sends(
        "MissingRecords",
        "InvalidAttempt",
        "InvalidVersion",
        "InvalidState",
        "Unauthorized",
      ),
    ],
    example: {
      explanationSeconds: 180,
      higherRiskConfirmed: true,
      recordingConsent: true,
    } satisfies SubscribeRequest,
  },
  "POST /api/sales/:id/action/confirm": {
    operationId: "confirmSale",
    tag: "판매 채널 연동",
    summary: "최종 확인",
    description:
      "고객이 최종 의사를 확인하면 FINVERIC이 샌드박스의 고객 역할 키로 가입 확정을 기록합니다. 녹취·숙려 대상은 `coolingEndsAt`이 지나야 합니다. 그전에는 원장이 `TooEarly`로 거절합니다. 지난 직후에 부르면 블록 시각이 숙려 종료를 지날 때까지(최대 30초) 기다렸다가 보냅니다. 같은 판매 ID가 이미 확정 상태이면 기존 상태를 돌려줍니다.",
    responses: sale(
      "확정한 판매 건(status: confirmed)",
      saleExamples.confirmed,
    ),
    errors: [
      "SALE_NOT_FOUND",
      ...sends("TooEarly", "InvalidState", "Unauthorized"),
      "CONFIRM_NOT_ALLOWED",
    ],
  },
  "POST /api/sales/:id/action/withdraw": {
    operationId: "withdrawSale",
    tag: "판매 채널 연동",
    summary: "청약 철회",
    description:
      "고객이 최종 확인 전에 철회를 요청하면 FINVERIC이 샌드박스의 고객 역할 키로 철회를 기록합니다.",
    responses: sale(
      "철회한 판매 건(status: withdrawn)",
      saleExamples.withdrawn,
    ),
    errors: [
      "SALE_NOT_FOUND",
      "WITHDRAW_NOT_ALLOWED",
      ...sends("InvalidState", "Unauthorized"),
    ],
  },
  "POST /api/sales/:id/action/abandon": {
    operationId: "abandonSale",
    tag: "판매 채널 연동",
    summary: "청약 전 신청 취소",
    description: [
      "발급한 판매 ID를 청약 전에 취소합니다.",
      ...(legacyApproval ? ["진행 중인 관리자 승인 요청도 취소됩니다."] : []),
      "취소는 처리 기록에 남고, 완료한 진단 회차는 원장에 남습니다.",
    ].join(" "),
    responses: sale(
      "중단한 판매 건(status: abandoned)",
      saleExamples.abandoned,
    ),
    errors: [
      "SALE_NOT_FOUND",
      "SALE_ALREADY_SUBSCRIBED",
      "STORED_RECORD_MISMATCH",
    ],
  },
  "GET /api/sales/:id/export/receipt": {
    operationId: "exportSale",
    tag: "판매 채널 연동",
    summary: "고객 증명서 내려받기",
    description:
      "청약을 원장에 기록한 건의 증명서를 받습니다. 최종 확인을 마치면 증명서에 확정 거래 해시가 포함됩니다. 응답에는 파일 내려받기 헤더(`Content-Disposition`)가 붙습니다.",
    responses: {
      200: {
        description: "고객 증명서",
        schema: receiptSchema,
      },
    },
    errors: [
      "SALE_NOT_FOUND",
      "SUBSCRIPTION_TX_NOT_FOUND",
      "EXPORT_NOT_ALLOWED",
      "STORED_RECORD_MISMATCH",
    ],
  },

  // ── 판매사 콘솔 ───────────────────────────────────────────
  "GET /api/sales/:id/export/original": {
    operationId: "exportOriginal",
    tag: "판매사 콘솔",
    summary: "대조용 원본 내려받기",
    description:
      "청약한 건의 원본을 대조할 때 고객 답변, 임의값, 설명서, 녹취록을 받습니다.",
    responses: {
      200: { description: "대조용 원본 묶음", schema: originalSchema },
    },
    errors: ["SALE_NOT_FOUND", "EXPORT_NOT_ALLOWED", "STORED_RECORD_MISMATCH"],
  },
  "POST /api/rules": {
    operationId: "registerRule",
    tag: "판매사 콘솔",
    summary: "진단 기준 등록",
    description:
      "진단 기준을 검사하고 원장에 다음 버전으로 등록합니다. `version`은 서버가 다음 버전 번호로 바꿉니다. 응답의 원문과 해시가 등록한 값입니다.",
    responses: {
      200: { description: "등록한 기준 버전", schema: ruleEntrySchema },
    },
    errors: [
      "RULE_DOCUMENT_INVALID",
      "RULE_ALREADY_REGISTERED",
      ...sends("InvalidVersion", "Unauthorized"),
    ],
    example: { document: DEMO_RULE },
  },
  "POST /api/products": {
    operationId: "registerProduct",
    tag: "판매사 콘솔",
    summary: "상품 설명서 등록",
    description:
      "상품 설명서를 원장에 그 상품의 다음 버전으로 등록합니다. `version`은 서버가 정합니다. 수정 화면에서 읽은 버전을 `expectedVersion`에 보내면 최신 버전이 달라졌을 때 요청을 거절합니다.",
    responses: {
      200: { description: "등록한 상품 버전", schema: productEntrySchema },
    },
    errors: [
      "PRODUCT_DOCUMENT_INVALID",
      "PRODUCT_EDIT_VERSION_CHANGED",
      ...sends("InvalidVersion", "Unauthorized"),
    ],
    example: { document: els.document },
  },
  "POST /api/register": {
    operationId: "registerDefaults",
    tag: "판매사 콘솔",
    summary: "기본 기준·상품 등록",
    description:
      "기본 진단 기준 v1과 기본 상품 3종 가운데 원장에 없는 것만 등록합니다. 모두 있으면 거래를 보내지 않습니다.",
    responses: {
      200: {
        description: "등록 뒤의 기준과 상품 목록",
        schema: registerResponseSchema,
      },
    },
    errors: sends("InvalidVersion", "Unauthorized"),
  },
  "GET /api/sales": {
    operationId: "listSales",
    tag: "판매사 콘솔",
    summary: "판매 건과 업무 목록 조회",
    description: [
      "판매·검토에는 `scope=work`를 사용합니다.",
      legacyApproval
        ? "관리자 승인 요청, 승인한 건, 거래 영수증을 기다리는 건, 원장에 기록된 판매 건을 돌려줍니다."
        : "거래 영수증을 기다리는 건과 원장에 기록된 판매 건을 돌려줍니다.",
      "`scope`를 생략하면 발급하거나 취소한 판매 ID도 조회할 수 있습니다.",
    ].join(" "),
    responses: {
      200: {
        description: "판매 건 목록",
        schema: arrayOf(saleSchema),
        example: [saleExamples.confirmed],
      },
    },
    errors: ["STORED_RECORD_MISMATCH"],
  },
  "POST /api/sales/:id/action/approve": {
    operationId: "approveSale",
    tag: "판매사 콘솔",
    ...(legacyApproval
      ? ({
          summary: "관리자 승인",
          description:
            "FINVERIC 내부통제 정책에 따라 누적 3회차부터 청약 전에 승인 서명을 만듭니다. 화면에서 검토한 회차를 expectedAttempt로 보내면 원장의 최신 회차가 달라졌을 때 요청을 거절합니다. 선택형 reason·reviewBasis와 서버 시각은 오프체인에만 보관합니다. 본문을 생략할 수 있습니다. 동일 회차의 재요청은 기록을 덮어쓰지 않습니다. 서명은 청약 거래 입력으로 공개됩니다.",
          example: {
            expectedAttempt: 3,
            reason: "correction_reviewed",
            reviewBasis: ["diagnosis_history", "risk_signals"],
          } satisfies ApproveRequest,
          responses: sale(
            "승인한 판매 건(status: draft, approvedAttempt 포함)",
            saleExamples.approved,
          ),
          errors: [
            "SALE_NOT_FOUND",
            "APPROVAL_NOT_NEEDED",
            "APPROVAL_ATTEMPT_CHANGED",
            "SALE_ABANDONED",
            "SALE_ALREADY_SUBSCRIBED",
            "STORED_RECORD_MISMATCH",
          ],
        } satisfies Omit<Operation, "operationId" | "tag">)
      : ({
          deprecated: true,
          summary: "기존 관리자 승인 경로",
          description:
            "관리자 승인은 v5 원장에서 처리합니다. v6 원장의 판매 건에 이 경로를 호출하면 `APPROVAL_NOT_NEEDED`를 돌려줍니다.",
          responses: {},
          errors: ["SALE_NOT_FOUND", "APPROVAL_NOT_NEEDED"],
        } satisfies Omit<Operation, "operationId" | "tag">)),
  },
  "POST /api/sales/:id/action/settle": {
    operationId: "settleSale",
    tag: "판매사 콘솔",
    summary: "결제 기록",
    description:
      "확정한 건의 결제 완료를 업무 인프라 키로 원장에 기록합니다. 이미 기록했으면 거래를 다시 보내지 않습니다.",
    responses: sale(
      "결제를 기록한 판매 건(status: confirmed, settled: true)",
      saleExamples.settled,
    ),
    errors: [
      "SALE_NOT_FOUND",
      "SETTLEMENT_NOT_ALLOWED",
      ...sends("InvalidState", "Unauthorized"),
    ],
  },
  "GET /api/signals": {
    operationId: "listSignals",
    tag: "판매사 콘솔",
    summary: "위험 신호 조회",
    description:
      "지정 원장의 진단·판매 이벤트로 고객 가명 ID별 위험 신호를 계산합니다. 청약 전 진단만으로 생긴 신호도 포함합니다.",
    responses: {
      200: { description: "위험 신호 목록", schema: arrayOf(signalSchema) },
    },
    errors: ["SIGNALS_UNAVAILABLE"],
  },
  "GET /api/traces": {
    operationId: "listTraces",
    tag: "판매사 콘솔",
    summary: "처리 기록 조회",
    description:
      "증명 생성, 거래 제출, 영수증, 원장 거절 기록을 시간순으로 돌려줍니다. 대기 중인 거래는 먼저 영수증을 대조합니다.",
    responses: {
      200: { description: "처리 기록 목록", schema: arrayOf(traceSchema) },
    },
  },
  "GET /api/keys": {
    operationId: "listApiKeys",
    tag: "판매사 콘솔",
    summary: "API 키 목록",
    description:
      "발급한 API 키를 최근 발급 순서로 돌려줍니다. 폐기한 키도 기록으로 남습니다. 키 원문은 돌려주지 않습니다.",
    responses: {
      200: { description: "API 키 목록", schema: arrayOf(apiKeySchema) },
    },
  },
  "POST /api/keys": {
    operationId: "issueApiKey",
    tag: "판매사 콘솔",
    summary: "API 키 발급",
    description:
      "증권사 앱 서버가 `판매 채널 연동` API를 부를 때 쓰는 키를 발급합니다. 키 원문(`key`)은 이 응답에만 한 번 나옵니다. 서버는 해시만 보관합니다. 사용 중인 키는 20개까지입니다. API 키로는 이 경로를 부를 수 없습니다.",
    responses: {
      200: { description: "발급한 키와 키 원문", schema: issuedApiKeySchema },
    },
    errors: ["API_KEY_LIMIT_REACHED"],
    example: { name: "증권사 앱 운영 서버" } satisfies IssueApiKeyRequest,
  },
  "POST /api/keys/:id/revoke": {
    operationId: "revokeApiKey",
    tag: "판매사 콘솔",
    summary: "API 키 폐기",
    description:
      "키를 폐기합니다. 폐기한 키로 보낸 요청은 바로 401입니다. 이미 폐기한 키는 그대로 돌려줍니다.",
    responses: {
      200: { description: "폐기한 키", schema: apiKeySchema },
    },
    errors: ["API_KEY_NOT_FOUND"],
  },
  "POST /api/demo/tamper": {
    operationId: "simulateTamper",
    tag: "판매사 콘솔",
    summary: "기록 변경 시도 시뮬레이션",
    description:
      "이미 기록한 진단 회차를 더 유리한 결과로 다시 쓰는 거래를 판매사 키로 시뮬레이션합니다. 거래는 보내지 않습니다. 원장은 `InvalidAttempt`로 거절합니다.",
    responses: {
      200: { description: "시뮬레이션 결과", schema: tamperResponseSchema },
    },
    errors: ["ATTEMPT_NOT_RECORDED", "RPC_UNAVAILABLE"],
    example: {
      customerNo: DEMO_CUSTOMER_NO,
      attempt: 1,
    } satisfies TamperRequest,
  },

  // ── 시스템 ────────────────────────────────────────────────
  "GET /api/health": {
    operationId: "getHealth",
    tag: "시스템",
    summary: "상태 확인",
    description:
      "RPC 연결과 체인 ID, 원장 코드, 판매 기록 저장소를 점검합니다. 모두 정상이면 200, 하나라도 실패하면 503입니다. 접근 코드 없이 부를 수 있습니다.",
    responses: {
      200: { description: "모든 점검 통과", schema: healthResponseSchema },
      503: {
        description:
          "점검 항목 가운데 하나 이상 실패. 본문 형식은 200과 같습니다.",
        schema: healthResponseSchema,
        example: {
          ok: false,
          network: "local",
          chainId: 31337,
          ledger: "0xe7f1725e7734ce288f8367e1bb143e90bb3f0512",
          checks: {
            rpc: { ok: false, ms: 5001, error: "응답 시간이 초과되었습니다." },
            ledger: {
              ok: false,
              ms: 5001,
              error: "응답 시간이 초과되었습니다.",
            },
            store: { ok: true, ms: 2 },
          },
        } satisfies HealthResponse,
      },
    },
  },
  "GET /api/openapi.json": {
    operationId: "getOpenApi",
    tag: "시스템",
    summary: "OpenAPI 문서",
    description:
      "이 API의 OpenAPI 3.1 문서입니다. 클라이언트 코드 생성 도구에 그대로 넣을 수 있습니다. 접근 코드 없이 부를 수 있습니다.",
    responses: {
      200: { description: "OpenAPI 3.1 문서", schema: { type: "object" } },
    },
  },
  "GET /api/docs": {
    operationId: "getDocs",
    tag: "시스템",
    summary: "API 문서 화면",
    description:
      "OpenAPI 문서를 읽어 사람이 읽는 참조 화면을 보여 줍니다. 접근 코드 없이 열 수 있습니다.",
    responses: {
      200: {
        description: "HTML 화면",
        contentType: "text/html",
        schema: { type: "string" },
        example: '<!doctype html>\n<html lang="ko">\n…\n</html>',
      },
    },
  },
});

export const OPERATIONS = operationsFor(false);
export const LEGACY_OPERATIONS = operationsFor(true);

/** 경로의 분류. API 키의 범위 검사에 쓴다. 문서에 없는 경로는 undefined다. */
export function tagOf(method: string, url: string): Tag | undefined {
  return OPERATIONS[`${method === "HEAD" ? "GET" : method} ${url}`]?.tag;
}
