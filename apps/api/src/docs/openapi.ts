// API 문서: @fastify/swagger 설정. 등록한 경로에서 OpenAPI 3.1 문서를 만든다.
// 경로·경로 값·요청 본문은 경로의 스키마(packages/core/src/api.ts)에서 온다.
// 설명·분류·성공 응답은 operations.ts에서, 인증·오류·공통 설명은 이 파일에서 더한다.
// 응답 스키마는 문서에만 넣는다. 경로의 schema.response에 넣으면 직렬화에 쓰여 필드가 빠진다.
import type { FastifyDynamicSwaggerOptions } from "@fastify/swagger";
import type { FastifyInstance } from "fastify";
import {
  channelSale,
  channelSaleSchema,
  errorResponseSchema,
  openSaleBodySchema,
  saleSchema,
  type SaleDto,
} from "@finveric/core/api";
import {
  ERROR_CODES,
  ERROR_TYPES,
  errorBody,
  LEDGER_ERROR_CODES,
  type ErrorCode,
  type ErrorType,
} from "@finveric/core/errors";
import { LEDGER_ERRORS, type LedgerError } from "@finveric/core";
import {
  channelErrorBody,
  channelErrorCode,
  channelErrorInfo,
} from "../errors.ts";
import {
  API_KEY_ID_EXAMPLE,
  CHANNEL_TAG,
  LEGACY_OPERATIONS,
  OPERATIONS,
  PARAMETER_EXAMPLES,
  TAGS,
  type Operation,
} from "./operations.ts";

declare module "fastify" {
  interface FastifyInstance {
    internalSwagger: FastifyInstance["swagger"];
  }
}

/** Fastify 경로(`/api/sales/:id`)의 문서 설명. 없으면 문서를 만들지 않는다. */
function operationFor(
  operations: Record<string, Operation>,
  method: string,
  url: string,
): Operation {
  const operation = operations[`${method} ${url}`];
  if (!operation)
    throw new Error(
      `API 문서에 없는 경로입니다: ${method} ${url}. apps/api/src/docs/operations.ts에 추가하세요.`,
    );
  return operation;
}

const PARAMETER_DESCRIPTIONS: Record<string, string> = {
  id: "판매 ID(10진수)",
  customerNo: "판매사 시스템의 고객 번호",
};

type MediaType = { schema?: unknown; example?: unknown };
type OperationObject = {
  operationId?: string;
  /** 이 경로가 돌려줄 수 있는 오류 `code`. 경로만의 오류와 공통 오류다. 문서 화면의 경로별 오류 표가 읽는다. */
  "x-errors"?: ErrorCode[];
  parameters?: {
    in: string;
    name: string;
    description?: string;
    example?: unknown;
  }[];
  requestBody?: { required?: boolean; content: Record<string, MediaType> };
  responses?: Record<string, unknown>;
  security?: Record<string, string[]>[];
};
type Spec = {
  paths: Record<string, Record<string, OperationObject>>;
  components?: Record<string, unknown>;
  /** 오류 `type` 표. 문서 화면의 오류 코드 표가 읽는다. OpenAPI는 `x-` 확장을 허용한다. */
  "x-error-types"?: {
    type: ErrorType;
    status: readonly number[];
    meaning: string;
    action: string;
  }[];
  /** 오류 `code` 표. `common`은 경로마다 자동으로 더하는 공통 오류다. */
  "x-error-codes"?: {
    code: ErrorCode;
    type: ErrorType;
    status: number;
    message: string;
    description: string;
    common: boolean;
    ledgerError?: LedgerError;
  }[];
  /** 원장 오류 이름(`ledgerError`)과 그 `code`, 이유와 다음 행동. */
  "x-ledger-errors"?: { name: LedgerError; code: ErrorCode; meaning: string }[];
};

const tick = (text: string) => `\`${text}\``;
/** 오류 응답 상태마다 문서 설명의 첫 문장. 뒤에 그 경로의 `code` 목록을 붙인다. */
const STATUS_TEXT: Record<number, string> = {
  400: "경로 값이나 본문이 스키마와 다르거나, 값 검사에 맞지 않습니다.",
  401: "접근 코드나 API 키가 맞지 않습니다.",
  403: "허용하지 않은 출처이거나, API 키로 부를 수 없는 경로입니다.",
  404: "경로 값의 대상이 없습니다.",
  409: "업무 규칙이나 원장이 요청을 거절했거나, 처리를 끝내지 못했습니다.",
  413: "본문이 64KB를 넘습니다.",
  415: "본문 형식(`Content-Type`)이 JSON이 아닙니다.",
  429: "요청 한도를 넘었습니다.",
};

const CHANNEL_ERROR_TYPES: Partial<
  Record<ErrorType, { meaning: string; action: string }>
> = {
  unauthorized: {
    meaning: "API 키를 확인하지 못했습니다.",
    action: "서버가 사용하는 키와 인증 헤더를 확인합니다.",
  },
  forbidden: {
    meaning: "요청 출처 또는 요청한 작업을 허용하지 않습니다.",
    action: "판매 채널 서버에서 공개 명세의 경로를 호출합니다.",
  },
  pending: {
    meaning: "원장 거래의 결과를 확인 중입니다.",
    action: "잠시 뒤 판매 건이나 진단 회차를 다시 조회합니다.",
  },
  unavailable: {
    meaning: "서비스가 요청 처리를 완료하지 못했습니다.",
    action: "요청의 기록 상태를 확인한 뒤 다시 요청합니다.",
  },
};

/**
 * 경로마다 자동으로 더하는 공통 오류. 인증, 출처·범위 검사, 요청 형식, 요청 한도, 저장소, 처리하지 못한 오류다.
 * 상태마다 먼저 나온 `code`가 응답 예시가 된다.
 */
function commonErrors(options: {
  method: string;
  open: boolean;
  channel: boolean;
  input: boolean;
  integration: boolean;
}): ErrorCode[] {
  const { method, open, channel, input, integration } = options;
  const post = method === "post";
  const codes: ErrorCode[] = [];
  // POST는 본문을 JSON으로 읽는다. 본문 스키마가 없어도 잘못된 JSON은 400, 64KB 초과는 413, JSON이 아니면 415다.
  if (input || post) codes.push("INVALID_REQUEST");
  if (post) codes.push("BODY_TOO_LARGE", "UNSUPPORTED_MEDIA_TYPE");
  if (!open) {
    if (!integration) codes.push("ACCESS_CODE_INVALID");
    codes.push("API_KEY_INVALID");
    // API 키로 판매 채널 연동 밖의 경로를 부르면 403이다. POST는 출처도 검사한다.
    if (!channel) codes.push("API_KEY_SCOPE_DENIED");
    if (post) codes.push("ORIGIN_NOT_ALLOWED");
    if (!integration) codes.push("DEMO_SCOPE_DENIED");
    codes.push("INTERNAL_ERROR");
    if (!integration)
      codes.push("STORE_UNAVAILABLE", "STORE_LOCK_BUSY", "STORE_LOCK_EXPIRED");
  }
  codes.push("RATE_LIMITED");
  return codes;
}

/** `type`별 `code` 목록(설명의 오류 코드 묶음). */
const codesOf = (type: ErrorType) =>
  (Object.keys(ERROR_CODES) as ErrorCode[]).filter(
    (code) => ERROR_CODES[code].type === type,
  );

/** title이 있는 스키마를 `components.schemas`로 옮기고 그 자리를 `$ref`로 바꾼다. */
class Components {
  readonly schemas: Record<string, unknown> = {};
  private readonly named = new Map<string, object>();

  ref(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((item) => this.ref(item));
    if (!value || typeof value !== "object") return value;
    const title = (value as { title?: unknown }).title;
    if (typeof title !== "string") return this.copy(value);
    const known = this.named.get(title);
    if (known && known !== value)
      throw new Error(`API 문서의 스키마 이름이 겹칩니다: ${title}`);
    if (!known) {
      this.named.set(title, value);
      this.schemas[title] = this.copy(value);
    }
    return { $ref: `#/components/schemas/${title}` };
  }
  private copy(value: object) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, this.ref(item)]),
    );
  }
}

const json = (schema: unknown, example?: unknown) => ({
  "application/json": {
    schema,
    ...(example === undefined ? {} : { example }),
  },
});

const INTEGRATION_URL = "https://finveric.vercel.app";
const channelSaleCurrentSchema = (() => {
  const { approvalRequested, approvedAttempt, ...properties } =
    channelSaleSchema.properties;
  return {
    ...channelSaleSchema,
    description: "판매 채널에서 조회하는 판매 건입니다.",
    properties: {
      ...properties,
      approvalRequired: {
        type: "boolean",
        const: false,
        description: "기존 연동 호환 필드입니다. 값은 항상 false입니다.",
      },
    },
  };
})();

/** 경로를 등록하기 전에 `app.register(swagger, openApiOptions(...))`로 쓴다. */
export function openApiOptions(
  publicPaths: ReadonlySet<string>,
  audience: "integration" | "internal",
  ledgerVersion: number,
): FastifyDynamicSwaggerOptions {
  const integration = audience === "integration";
  const legacyApproval = ledgerVersion === 5;
  const operations = legacyApproval ? LEGACY_OPERATIONS : OPERATIONS;
  const open = [...publicPaths].map((path) => `\`GET ${path}\``).join(", ");
  return {
    decorator: integration ? "swagger" : "internalSwagger",
    openapi: {
      openapi: "3.1.0",
      info: {
        title: "FINVERIC API",
        version: "0.1.0",
        description: integration
          ? [
              "판매 채널의 투자성향 진단, 상품 청약, 고객 증명서 발급을 FINVERIC과 연동합니다. 샌드박스에서 전체 흐름을 확인할 수 있습니다.",
              "### 기본 주소",
              "모든 요청 경로는 `/api`에서 시작합니다.",
              "### API 키",
              "`Authorization: Bearer fvk_...`\n\n판매사 콘솔에서 발급한 키를 서버에 보관하고 이 헤더로 보냅니다. 없는 키나 폐기한 키는 401을 돌려줍니다. 키마다 분당 120회 요청할 수 있습니다.",
              "### 연동 순서",
              [
                "1. **진단 기준과 상품 확인** `listRules`와 `listProducts`에서 적용할 기준과 상품 설명서 버전을 확인합니다.",
                "2. **투자성향 진단 기록** 고객이 답변을 제출하면 `diagnoseCustomer`로 기록합니다. `getCustomer`로 기록한 회차를 확인합니다.",
                legacyApproval
                  ? "3. **판매 ID 발급** 고객이 청약하거나 승인을 요청하면 `openSale`로 판매 ID를 받습니다. 관리자 승인은 판매사 담당자가 콘솔에서 처리합니다. 승인 상태는 `getSale`로 확인합니다."
                  : "3. **판매 ID 발급** 고객이 청약을 제출하면 `openSale`로 판매 ID를 받습니다.",
                "4. **청약과 최종 확인** 같은 판매 ID로 `subscribeSale`을 호출합니다. 숙려 대상이면 `getSale`의 `coolingEndsAt` 이후 고객의 최종 의사를 확인하고 `confirmSale`을 호출합니다.",
                "5. **고객 증명서 내려받기** `exportSale`에서 고객 증명서를 내려받습니다.",
              ].join("\n"),
              "### 샌드박스 조건",
              "판매사 한 곳의 흐름을 검증합니다. 청약 금액은 1,000만 원으로 고정하고, 녹취 대상에는 예시 녹취록을 씁니다.",
              "### 오류",
              "오류 응답의 `type`으로 처리 방법을 고르고 `code`로 상황을 확인합니다. 원장이 거절하면 `ledgerError`에 오류 이름이 들어갈 수 있습니다. 경로마다 오류와 응답 예시를 확인할 수 있습니다.",
              "### 값 형식",
              "판매 ID와 원장의 uint256 값은 10진수 문자열입니다. 해시와 주소는 `0x`로 시작하는 16진수입니다.",
            ].join("\n\n")
          : [
              "판매 채널은 FINVERIC API로 고객의 투자성향 진단, 청약, 최종 확인을 기록하고 고객 증명서를 내려받습니다.",
              legacyApproval
                ? "판매사 직원은 콘솔에서 진단 기준과 상품을 등록하고 관리자 승인을 처리합니다."
                : "판매사 직원은 콘솔에서 진단 기준과 상품을 관리하고 판매 기록을 확인합니다.",
              "결제 완료를 기록하려면 `settleSale`을 호출합니다. 감독기관은 원장에 기록한 진단과 판매 내역을 대조합니다.",
              "### 기본 주소",
              "모든 경로는 `/api`로 시작합니다. 서버 주소는 `/`입니다. 이 문서를 받은 서버(로컬, Docker, Vercel)에 그대로 요청합니다.",
              "### 접근 코드",
              `판매사 콘솔은 서버에 접근 코드(\`DEMO_TOKEN\`)를 설정한 경우 \`Authorization: Bearer <접근 코드>\` 헤더를 보냅니다. 코드가 없거나 다르면 401을 돌려줍니다. 공개 경로는 ${open}입니다. 접근 코드 설정 여부는 \`GET /api/config\`의 \`requiresToken\`으로 확인합니다.`,
              "공개 판매 채널을 켜면 증권사 앱은 탭마다 별도 세션을 사용합니다. 각 세션에서 상품을 살펴보고 해당 고객의 진단, 가입과 증빙을 처리합니다. 공개 판매 채널 설정은 `GET /api/config`의 `publicChannel`에서 확인합니다.",
              "접근 코드를 설정하지 않으면 판매사 기능과 증명서 대조를 공개합니다. 고객 답변 원본은 해당 가입 세션에서 받습니다.",
              "### API 키",
              "증권사 앱 서버는 판매사 콘솔에서 발급한 API 키로 `판매 채널 연동` API를 부릅니다. `Authorization: Bearer fvk_...` 헤더로 보냅니다. 키 원문은 발급할 때 한 번만 보여 줍니다. 서버는 해시만 보관합니다. 키는 서버에만 두고 고객 앱이나 브라우저에 넣지 않습니다. API 키는 접근 코드 설정과 관계없이 항상 검사합니다. 없는 키나 폐기한 키는 401, `판매 채널 연동` 밖의 경로는 403입니다. 요청 한도는 키마다 셉니다.",
              "### 출처 검사",
              "POST 요청에 `Origin` 헤더가 있으면 출처를 검사합니다. API와 같은 도메인, `WEB_ORIGIN`에 등록한 출처, 로컬 개발 서버(5173 포트)만 받습니다. 다른 출처는 403을 돌려줍니다. 서버 간 호출처럼 `Origin` 헤더가 없으면 검사하지 않습니다.",
              "### 오류",
              '오류 본문은 `{ "error": "<한국어 문장>", "type": "<종류>", "code": "<상황>", "ledgerError": "<원장 오류 이름>" }`입니다. `error`, `type`, `code`는 모든 오류 응답에 있습니다.',
              "`type`은 오류의 종류입니다. HTTP 상태를 정합니다. 연동 앱은 `type`으로 처리 방법을 고릅니다. `code`는 상황 하나를 가리키는 `UPPER_SNAKE_CASE` 값입니다. 값은 바뀌지 않습니다. 더 자세히 나눌 때 씁니다. 모르는 `code`는 `type`으로 다루고, 모르는 `type`은 `unavailable`처럼 다룹니다.",
              "`error`는 판매사 개발자와 판매사 콘솔이 읽는 합니다체 문장입니다. 원인과 다음 행동을 적습니다. 고객 화면에는 `error`를 그대로 보여 주지 않습니다. `type`과 `code`(원장 거절이면 `ledgerError`)로 고객용 문장을 고릅니다. 경로마다 생길 수 있는 `code`는 그 경로의 오류 응답 설명과 `x-errors`에 있습니다.",
              [
                "- 400: 경로 값이나 본문이 스키마와 다르거나, 본문이 올바른 JSON이 아니거나, 값 검사에 맞지 않습니다(`invalid_input`).",
                "- 401: 접근 코드가 없거나 다릅니다. 또는 없는 API 키, 폐기한 API 키입니다(`unauthorized`).",
                "- 403: 허용하지 않은 출처입니다. 또는 API 키나 가입 세션의 범위를 벗어났습니다(`forbidden`).",
                "- 404: 없는 경로이거나, 경로 값의 대상(판매 건, API 키, 청약 거래)이 없습니다(`not_found`).",
                "- 409: 업무 규칙이나 원장이 요청을 거절했습니다. RPC·저장소 연결 실패도 409입니다(`unavailable`). `type`과 `code`로 이유를 나눕니다.",
                "- 413: 본문이 64KB를 넘습니다(`BODY_TOO_LARGE`).",
                "- 415: 본문 형식(`Content-Type`)이 JSON이 아닙니다(`UNSUPPORTED_MEDIA_TYPE`).",
                "- 429: 같은 API 키로, 키가 없으면 같은 IP에서 1분에 120번을 넘게 요청했습니다(`RATE_LIMITED`).",
                "- 503: `GET /api/health`의 점검이 실패했습니다. Vercel 함수가 시작 검사에 실패해도 503입니다(`API_START_FAILED`).",
              ].join("\n"),
              "### 오류 코드",
              "`type`마다 HTTP 상태, 뜻, 다음 행동과 그 `code`는 다음과 같습니다. 같은 표가 문서 루트의 `x-error-types`와 `x-error-codes`에 있습니다. `code`마다 문장과 설명은 `x-error-codes`에 있습니다.",
              (Object.keys(ERROR_TYPES) as ErrorType[])
                .map((type) => {
                  const { status, meaning, action } = ERROR_TYPES[type];
                  return `- \`${type}\` (${status.join("·")}): ${meaning} ${action} \`code\`: ${codesOf(type).map(tick).join(", ")}.`;
                })
                .join("\n"),
              "`ledgerError`의 값과 이유, 다음 행동은 다음과 같습니다. 같은 표가 `x-ledger-errors`에 있습니다.",
              (Object.keys(LEDGER_ERRORS) as LedgerError[])
                .map(
                  (name) =>
                    `- \`${name}\` (\`${LEDGER_ERROR_CODES[name]}\`): ${LEDGER_ERRORS[name]}`,
                )
                .join("\n"),
              "### 값 형식",
              "원장의 uint256 값(커밋먼트, 블록 번호, 원장 시각 등)은 10진수 문자열입니다. 판매 ID도 10진수 문자열입니다. 해시와 주소는 `0x`로 시작하는 16진수입니다. 응답에 없는 선택 필드는 키를 넣지 않습니다.",
            ].join("\n\n"),
      },
      servers: [
        integration
          ? { url: INTEGRATION_URL, description: "FINVERIC 배포 서버" }
          : { url: "/", description: "이 문서를 받은 서버" },
      ],
      tags: TAGS.filter((tag) => !integration || tag.name === CHANNEL_TAG).map(
        (tag) => ({ ...tag }),
      ),
    },
    convertConstToEnum: false,
    transform: ({ schema, url, route }) => {
      if (schema?.hide) return { schema, url };
      if (schema?.response)
        throw new Error(
          `응답 스키마는 문서 전용입니다. ${url} 경로의 schema.response를 빼고 docs/operations.ts에 적으세요.`,
        );
      const method = Array.isArray(route.method)
        ? route.method[0]
        : route.method;
      const operation = operationFor(operations, String(method), url);
      if (integration && operation.tag !== CHANNEL_TAG)
        return { schema: { ...schema, hide: true }, url };
      return {
        schema: {
          ...schema,
          ...(!legacyApproval && operation.operationId === "openSale"
            ? {
                body: {
                  ...openSaleBodySchema,
                  properties: {
                    ...openSaleBodySchema.properties,
                    intent: { type: "string", enum: ["subscribe"] },
                  },
                },
              }
            : {}),
          operationId: operation.operationId,
          tags: [operation.tag],
          summary: operation.summary,
          description: operation.description,
          ...(operation.deprecated ? { deprecated: true } : {}),
        },
        url,
      };
    },
    transformObject: (document) => {
      if (!("openapiObject" in document))
        throw new Error("OpenAPI 문서만 만듭니다.");
      const spec = document.openapiObject as unknown as Spec;
      finish(spec, publicPaths, integration, operations, legacyApproval);
      return document.openapiObject;
    },
  };
}

/** 성공 응답, 경로별 오류, 인증, 예시를 더한다. */
function finish(
  spec: Spec,
  publicPaths: ReadonlySet<string>,
  integration: boolean,
  operations: Record<string, Operation>,
  legacyApproval: boolean,
) {
  const components = new Components();
  const usedCodes = new Set<ErrorCode>(["ROUTE_NOT_FOUND", "API_START_FAILED"]);
  const byId = new Map(
    Object.values(operations).map((op) => [op.operationId, op]),
  );

  for (const [path, item] of Object.entries(spec.paths)) {
    const fastifyPath = path.replace(/\{(\w+)\}/g, ":$1");
    const open = publicPaths.has(fastifyPath);
    for (const [method, op] of Object.entries(item)) {
      const operation = byId.get(op.operationId ?? "");
      if (!operation)
        throw new Error(`API 문서에 없는 경로입니다: ${method} ${path}`);
      const responses: Record<string, unknown> = {};
      for (const [status, response] of Object.entries(operation.responses)) {
        const channelView = integration && response.schema === saleSchema;
        const schema = channelView
          ? legacyApproval
            ? channelSaleSchema
            : channelSaleCurrentSchema
          : response.schema;
        const example =
          channelView && response.example
            ? channelSale(response.example as SaleDto)
            : response.example;
        responses[status] = {
          description: response.description,
          ...(schema
            ? {
                content: {
                  [response.contentType ?? "application/json"]: {
                    schema: components.ref(schema),
                    ...(example === undefined ? {} : { example }),
                  },
                },
              }
            : {}),
        };
      }
      const channel = operation.tag === CHANNEL_TAG;
      // 오류 응답은 이 경로의 `code`에서 만든다. 상태마다 설명에 `code` 목록을, 예시에 처음 나온 `code`를 넣는다.
      // 없는 경로(ROUTE_NOT_FOUND)와 시작 실패(API_START_FAILED)는 모든 주소의 오류라 경로마다 적지 않는다.
      const codes = [
        ...new Set([
          ...(operation.errors ?? []).map((code) =>
            integration ? channelErrorCode(code) : code,
          ),
          ...commonErrors({
            method,
            open,
            channel,
            input: !!(op.parameters?.length || op.requestBody),
            integration,
          }),
        ]),
      ];
      op["x-errors"] = codes;
      for (const code of codes) usedCodes.add(code);
      const byStatus = new Map<number, ErrorCode[]>();
      for (const code of codes) {
        const status = ERROR_CODES[code].status;
        byStatus.set(status, [...(byStatus.get(status) ?? []), code]);
      }
      for (const [status, list] of byStatus) {
        const summary =
          integration && status === 401
            ? "API 키가 유효하지 않습니다."
            : STATUS_TEXT[status];
        responses[status] = {
          description: `${summary} \`code\`: ${list.map(tick).join(", ")}.`,
          content: json(
            components.ref(errorResponseSchema),
            integration ? channelErrorBody(list[0]) : errorBody(list[0]),
          ),
        };
      }
      op.responses = Object.fromEntries(
        Object.entries(responses).sort(([a], [b]) => Number(a) - Number(b)),
      );
      // 판매 채널 연동 API는 접근 코드나 API 키 중 하나로 부른다. 나머지는 접근 코드만 받는다.
      op.security = open
        ? []
        : integration
          ? [{ apiKey: [] }]
          : channel
            ? [{ accessCode: [] }, { apiKey: [] }]
            : [{ accessCode: [] }];
      const keyPath = fastifyPath.startsWith("/api/keys/");
      for (const parameter of op.parameters ?? []) {
        const keyId = keyPath && parameter.name === "id";
        parameter.description ??= keyId
          ? "API 키 ID"
          : PARAMETER_DESCRIPTIONS[parameter.name];
        parameter.example ??= keyId
          ? API_KEY_ID_EXAMPLE
          : PARAMETER_EXAMPLES[parameter.name];
      }
      const body = op.requestBody?.content["application/json"];
      if (op.operationId === "approveSale" && op.requestBody)
        op.requestBody.required = false;
      if (body && operation.example !== undefined)
        body.example = operation.example;
    }
  }

  // 경로를 operations.ts의 순서(업무 순서)로 둔다. 문서 화면도 이 순서로 보여 준다.
  const order = [...byId.keys()];
  const rank = (op: OperationObject) => order.indexOf(op.operationId ?? "");
  const first = (item: Record<string, OperationObject>) =>
    Math.min(...Object.values(item).map(rank));
  spec.paths = Object.fromEntries(
    Object.entries(spec.paths)
      .sort(([, a], [, b]) => first(a) - first(b))
      .map(([path, item]) => [
        path,
        Object.fromEntries(
          Object.entries(item).sort(([, a], [, b]) => rank(a) - rank(b)),
        ),
      ]),
  );
  // 오류 코드 표. API 설명의 목록과 같은 값이다. 문서 화면은 이 확장으로 표를 그린다.
  const errorCodes = (Object.keys(ERROR_CODES) as ErrorCode[]).filter(
    (code) => !integration || usedCodes.has(code),
  );
  const usedTypes = new Set(errorCodes.map((code) => ERROR_CODES[code].type));
  const errorTypes = (Object.keys(ERROR_TYPES) as ErrorType[]).filter(
    (type) => !integration || usedTypes.has(type),
  );
  const ledgerErrors = (Object.keys(LEDGER_ERRORS) as LedgerError[]).filter(
    (name) => !integration || usedCodes.has(LEDGER_ERROR_CODES[name]),
  );
  spec["x-error-types"] = errorTypes.map((type) => ({
    type,
    ...ERROR_TYPES[type],
    ...(integration ? CHANNEL_ERROR_TYPES[type] : undefined),
  }));
  spec["x-error-codes"] = errorCodes.map((code) => ({
    code,
    ...(integration ? channelErrorInfo(code) : ERROR_CODES[code]),
  }));
  spec["x-ledger-errors"] = ledgerErrors.map((name) => ({
    name,
    code: LEDGER_ERROR_CODES[name],
    meaning: integration
      ? channelErrorInfo(LEDGER_ERROR_CODES[name]).message
      : LEDGER_ERRORS[name],
  }));
  if (integration) {
    const properties = errorResponseSchema.properties;
    components.schemas.Error = {
      ...errorResponseSchema,
      properties: {
        ...properties,
        type: { ...properties.type, enum: errorTypes },
        code: { ...properties.code, enum: errorCodes },
        ledgerError: { ...properties.ledgerError, enum: ledgerErrors },
      },
    };
  }
  spec.components = {
    ...spec.components,
    schemas: components.schemas,
    securitySchemes: {
      ...(!integration && {
        accessCode: {
          type: "http",
          scheme: "bearer",
          description:
            "접근 코드. 판매사 콘솔이 씁니다. 서버에 `DEMO_TOKEN`을 설정한 경우에만 검사합니다. `GET /api/config`의 `requiresToken`이 true면 필요합니다.",
        },
      }),
      apiKey: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "fvk_<32자>",
        description:
          "API 키. 증권사 앱 서버가 씁니다. 판매사 콘솔에서 발급합니다. `판매 채널 연동` API만 부를 수 있습니다.",
      },
    },
  };
}
