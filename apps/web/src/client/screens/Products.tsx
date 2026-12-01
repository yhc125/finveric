import { SelectField } from "../../shared/SelectField.tsx";
import {
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Check, ChevronDown, Circle, Plus } from "lucide-react";
import {
  PRODUCT_CARD_COUNT,
  PRODUCT_TYPES,
  RISK_GRADE_NAMES,
  productDocumentHash,
  productId,
  validateProduct,
  type ProductDocument,
  type ProductType,
  type RiskGrade,
} from "@finveric/core";
import type {
  ProductEntryDto,
  RegisterProductRequest,
  RuleEntryDto,
} from "@finveric/core/api";
import { Button } from "../../shared/button.tsx";
import {
  Badge,
  ConfirmDialog,
  DetailRow,
  Disclosure,
  Facts,
  FieldError,
  DetailColumn,
  Heading,
  Notice,
  TableScroll,
} from "../../shared/components.tsx";
import { api, type LoadState } from "../../shared/api.ts";
import ui from "../../shared/ui.module.css";
import client from "../client.module.css";
import local from "./operations.module.css";
import formStyle from "./product-form.module.css";
import type { Run } from "../App.tsx";
import {
  DetailTableSkeletonRows,
  LoadingStatus,
  RegisterNotice,
} from "../components.tsx";
import { productDetailPath } from "../paths.ts";
import { ProductDetail } from "./ProductDetail.tsx";
import { activeRule, gradeName, productName } from "../../shared/sales.ts";

const s = { ...ui, ...client, ...local };
const GRADES = Object.keys(RISK_GRADE_NAMES).map(Number) as RiskGrade[];

const blankProduct = (seller: string): ProductDocument => ({
  format: "finveric-product-v5",
  code: "",
  version: 1,
  name: "",
  type: "ELS",
  issuer: "",
  seller,
  riskGrade: 3,
  complex: false,
  derivative: false,
  targetMarket: "",
  maxLoss: "",
  fee: "",
  summary: "",
  cards: Array.from({ length: PRODUCT_CARD_COUNT }, (_, index) => ({
    title: index === 0 ? "이런 분께는 맞지 않아요" : "",
    text: "",
  })),
});

/** 상품마다 등록 버전을 모은다. 최신 등록 버전을 먼저 고른다. */
function groupProducts(entries: ProductEntryDto[]) {
  const groups = new Map<string, ProductEntryDto[]>();
  for (const entry of entries) {
    const key = entry.product.id.toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  return [...groups.values()].map((versions) => {
    versions.sort((a, b) => a.product.version - b.product.version);
    return {
      id: versions[0].product.id,
      versions,
      latest: versions.find((entry) => entry.latest) ?? versions.at(-1)!,
    };
  });
}

const PRODUCT_SECTIONS = [
  {
    id: "basics",
    title: "상품 기본 정보",
    fields: ["name", "code", "type", "issuer", "seller"],
  },
  {
    id: "terms",
    title: "판매 조건",
    fields: ["riskGrade", "targetMarket", "maxLoss", "fee", "summary"],
  },
  { id: "cards", title: "핵심 설명 카드", fields: [] },
] as const;
const FIELD_ERROR_PREFIXES = {
  code: "상품 코드",
  name: "상품명을",
  type: "상품 유형",
  issuer: "발행사·운용사를",
  seller: "판매사를",
  riskGrade: "위험등급",
  targetMarket: "판매대상 고객군을",
  maxLoss: "최대 손실을",
  fee: "수수료를",
  summary: "상품 요약을",
} as const;
type ProductTextKey = Exclude<
  keyof typeof FIELD_ERROR_PREFIXES,
  "type" | "riskGrade"
>;

/** Core의 검사 문구를 화면의 해당 필드에 연결한다. */
function productErrorField(error: string) {
  const card = /^(\d+)번 카드의 (제목|내용)/.exec(error);
  if (card)
    return `card-${Number(card[1]) - 1}-${card[2] === "내용" ? "text" : "title"}`;
  return Object.entries(FIELD_ERROR_PREFIXES).find(([, prefix]) =>
    error.startsWith(prefix),
  )?.[0];
}

function ProductTextField({
  id,
  field,
  label,
  value,
  onChange,
  error,
  hint,
  rows,
  maxLength = 500,
  readOnly,
  placeholder,
}: {
  id: string;
  field: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: string;
  rows?: number;
  maxLength?: number;
  readOnly?: boolean;
  placeholder?: string;
}) {
  const input = {
    id,
    value,
    readOnly,
    placeholder,
    maxLength,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onChange(event.target.value),
    "aria-required": true,
    "aria-invalid": Boolean(error) || undefined,
    "aria-describedby":
      [hint && `${id}-hint`, error && `${id}-error`]
        .filter(Boolean)
        .join(" ") || undefined,
  };
  return (
    <div className={formStyle.field} data-product-field={field}>
      <label htmlFor={id}>{label}</label>
      {rows ? <textarea {...input} rows={rows} /> : <input {...input} />}
      {hint && (
        <span id={`${id}-hint`} className={formStyle.hint}>
          {hint}
        </span>
      )}
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </div>
  );
}

/** 상품 설명서 입력. 새 상품이나 기존 상품의 새 버전을 원장에 등록한다. */
function ProductForm({
  base,
  existing,
  busy,
  run,
  cancel,
  registered,
}: {
  base: ProductDocument;
  existing: ProductEntryDto[];
  busy: boolean;
  run: Run;
  cancel: () => void;
  registered: (id: string) => void;
}) {
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const newVersion = base.code !== "";
  const [doc, setDoc] = useState<ProductDocument>(() => structuredClone(base));
  const [initial] = useState(() => JSON.stringify(base));
  const changed = JSON.stringify(doc) !== initial;
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState<ReadonlySet<string>>(() => new Set());
  const edit = (field: string, change: (draft: ProductDocument) => void) => {
    if (busy) return;
    if (!touched.has(field)) {
      setTouched((current) => new Set([...current, field]));
    }
    setDoc((current) => {
      const next = structuredClone(current);
      change(next);
      return next;
    });
  };
  const id = doc.code ? productId(doc.code) : undefined;
  const sameCode = existing.filter(
    (entry) => entry.registered && entry.product.id === id,
  );
  const version =
    Math.max(0, ...sameCode.map((entry) => entry.product.version)) + 1;
  const stale = newVersion && version > base.version + 1;
  const source = { ...doc, version };
  const errors = validateProduct(source);
  const byField = new Map<string, string>();
  const otherErrors: string[] = [];
  for (const error of errors) {
    const field = productErrorField(error);
    if (!field) {
      otherErrors.push(error);
    } else if (error.includes("제목과 내용을")) {
      byField.set(field, "카드 제목을 입력하세요.");
      byField.set(field.replace(/-title$/, "-text"), "카드 내용을 입력하세요.");
    } else {
      byField.set(field, error);
    }
  }
  const fieldError = (field: string) =>
    submitted || touched.has(field) ? byField.get(field) : undefined;
  const cardError = (index: number) =>
    byField.has(`card-${index}-title`) || byField.has(`card-${index}-text`);
  const completeCards = doc.cards.filter(
    (_, index) => !cardError(index),
  ).length;

  const text = (
    key: ProductTextKey,
    label: string,
    options: { hint?: string; rows?: number; placeholder?: string } = {},
  ) => (
    <ProductTextField
      id={`${formId}-${key}`}
      field={key}
      label={label}
      value={doc[key]}
      error={fieldError(key)}
      readOnly={busy || (key === "code" && newVersion)}
      {...options}
      onChange={(value) =>
        edit(key, (draft) => {
          draft[key] = key === "code" ? value.toUpperCase() : value;
        })
      }
    />
  );
  const selectField = (
    key: "type" | "riskGrade",
    label: string,
    options: readonly { value: string; label: string }[],
    update: (draft: ProductDocument, value: string) => void,
  ) => (
    <div className={formStyle.field} data-product-field={key}>
      <SelectField
        label={label}
        className={formStyle.select}
        value={String(doc[key])}
        options={options}
        blocked={busy}
        aria-invalid={Boolean(fieldError(key)) || undefined}
        aria-describedby={
          fieldError(key) ? `${formId}-${key}-error` : undefined
        }
        onChange={(value) => edit(key, (draft) => update(draft, value))}
      />
      <FieldError id={`${formId}-${key}-error`}>{fieldError(key)}</FieldError>
    </div>
  );
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || stale || (newVersion && !changed)) return;
    if (errors.length) {
      setSubmitted(true);
      const invalid = form.current?.querySelectorAll<HTMLElement>(
        "[data-product-field]",
      );
      const first = Array.from(invalid ?? []).find((element) =>
        byField.has(element.dataset.productField ?? ""),
      );
      const disclosure = first?.closest("details");
      if (disclosure) disclosure.open = true;
      const target = first?.querySelector<HTMLElement>(
        "input, textarea, button",
      );
      requestAnimationFrame(() =>
        (
          target ??
          form.current?.querySelector<HTMLElement>("[data-review-title]")
        )?.focus(),
      );
      return;
    }
    const entry = await run(
      "상품 설명서를 원장에 등록하고 있습니다",
      () =>
        api<ProductEntryDto>("/products", {
          document: source,
          ...(newVersion ? { expectedVersion: base.version } : {}),
        } satisfies RegisterProductRequest),
      newVersion
        ? "상품 설명서의 새 버전을 등록했습니다."
        : "상품을 등록했습니다.",
    );
    if (entry) registered(entry.product.id);
  };
  return (
    <>
      <Heading
        title={newVersion ? "상품 수정" : "새 상품 만들기"}
        description={
          newVersion
            ? `${base.name}의 설명서를 새 버전으로 등록합니다.`
            : "판매할 상품의 정보와 고객에게 안내할 설명을 입력합니다."
        }
      >
        <Button
          variant="outline"
          blocked={busy}
          onClick={() => (changed ? setConfirmCancel(true) : cancel())}
        >
          편집 취소
        </Button>
      </Heading>
      <form
        className={formStyle.layout}
        ref={form}
        noValidate
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.nativeEvent.isComposing &&
            event.target instanceof HTMLInputElement
          ) {
            // 입력 중에는 Enter로 원장 등록을 시작하지 않는다.
            event.preventDefault();
          }
        }}
        onSubmit={submit}
      >
        <div className={formStyle.sheet}>
          <section
            className={formStyle.section}
            aria-labelledby={`${formId}-basics`}
          >
            <h2 id={`${formId}-basics`} tabIndex={-1}>
              상품 기본 정보
            </h2>
            <div className={formStyle.fields}>
              {text("name", "상품명")}
              <div className={formStyle.columns}>
                {text("code", "상품 코드", {
                  hint: newVersion
                    ? "기존 상품 코드는 계속 사용합니다."
                    : "영문 대문자, 숫자, 하이픈으로 2~40자를 입력합니다.",
                  placeholder: "예: ELS-2026-004",
                })}
                {selectField(
                  "type",
                  "상품 유형",
                  PRODUCT_TYPES.map((type) => ({ value: type, label: type })),
                  (draft, value) => {
                    draft.type = value as ProductType;
                  },
                )}
              </div>
              {!newVersion && sameCode.length > 0 && (
                <Notice tone="warning">
                  이미 등록한 상품 코드입니다. 이 상품의 다음 설명서 버전은 v
                  {version}입니다.
                </Notice>
              )}
              <div className={formStyle.columns}>
                {text("issuer", doc.type === "펀드" ? "운용사" : "발행사")}
                {text("seller", "판매사")}
              </div>
            </div>
          </section>

          <section
            className={formStyle.section}
            aria-labelledby={`${formId}-terms`}
          >
            <h2 id={`${formId}-terms`} tabIndex={-1}>
              판매 조건
            </h2>
            <div className={formStyle.fields}>
              <div className={formStyle.columns}>
                {selectField(
                  "riskGrade",
                  "위험등급",
                  GRADES.map((grade) => ({
                    value: String(grade),
                    label: gradeName(grade),
                  })),
                  (draft, value) => {
                    draft.riskGrade = Number(value) as RiskGrade;
                  },
                )}
                {text("targetMarket", "판매대상 고객군")}
              </div>
              <fieldset className={formStyle.classification}>
                <legend>상품 속성</legend>
                <div className={formStyle.columns}>
                  {(
                    [
                      ["complex", "고난도 금융투자상품"],
                      ["derivative", "파생결합증권"],
                    ] as const
                  ).map(([key, label]) => (
                    <label className={formStyle.checkOption} key={key}>
                      <input
                        type="checkbox"
                        checked={doc[key]}
                        aria-disabled={busy || undefined}
                        onClick={(event) => {
                          if (busy) event.preventDefault();
                        }}
                        onChange={(event) =>
                          edit(key, (draft) => {
                            draft[key] = event.target.checked;
                          })
                        }
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className={formStyle.columns}>
                {text("maxLoss", "최대 손실")}
                {text("fee", "수수료")}
              </div>
              {text("summary", "상품 요약", { rows: 3 })}
            </div>
          </section>

          <section
            className={formStyle.section}
            aria-labelledby={`${formId}-cards`}
          >
            <div className={formStyle.sectionHeading}>
              <h2 id={`${formId}-cards`} tabIndex={-1}>
                핵심 설명 카드
              </h2>
              <span className={formStyle.count}>
                {completeCards}/{PRODUCT_CARD_COUNT}장 작성
              </span>
            </div>
            <p className={formStyle.sectionNote}>
              고객은 가입 중에 카드를 차례로 봅니다. 첫 장에는 부적합 고객
              유형과 손실 사례를 씁니다.
            </p>
            <div className={formStyle.cardList}>
              {doc.cards.map((card, index) => (
                <details
                  className={formStyle.card}
                  key={index}
                  open={index === 0 || undefined}
                >
                  <summary>
                    <span className={formStyle.order}>{index + 1}</span>
                    <span className={formStyle.cardTitle}>
                      {index === 0
                        ? "부적합 고객 유형과 손실 사례"
                        : card.title.trim() || `${index + 1}번 카드`}
                    </span>
                    {!cardError(index) && (
                      <>
                        <Check
                          size={16}
                          className={formStyle.ready}
                          aria-hidden="true"
                        />
                        <span className={s.srOnly}>작성 완료</span>
                      </>
                    )}
                    {submitted && cardError(index) && (
                      <span className={formStyle.missing}>입력 필요</span>
                    )}
                    <ChevronDown
                      size={18}
                      className={formStyle.chevron}
                      aria-hidden="true"
                    />
                  </summary>
                  <div className={formStyle.cardFields}>
                    {(["title", "text"] as const).map((key) => {
                      const field = `card-${index}-${key}`;
                      return (
                        <ProductTextField
                          key={key}
                          id={`${formId}-${field}`}
                          field={field}
                          label={key === "title" ? "제목" : "내용"}
                          value={card[key]}
                          error={fieldError(field)}
                          rows={key === "text" ? 3 : undefined}
                          maxLength={key === "text" ? 1000 : 100}
                          readOnly={busy}
                          onChange={(value) =>
                            edit(field, (draft) => {
                              draft.cards[index][key] = value;
                            })
                          }
                        />
                      );
                    })}
                  </div>
                </details>
              ))}
            </div>
          </section>
        </div>

        <aside className={formStyle.review}>
          <div className={formStyle.reviewTop}>
            <h2 tabIndex={-1} data-review-title>
              등록 확인
            </h2>
            <p className={formStyle.sectionNote}>
              등록할 설명서 버전 <strong>v{version}</strong>
            </p>
          </div>
          <nav
            className={formStyle.reviewNav}
            aria-label="상품 설명서 입력 항목"
          >
            {PRODUCT_SECTIONS.map((section) => {
              const complete =
                section.id === "cards"
                  ? completeCards === PRODUCT_CARD_COUNT
                  : section.fields.every((field) => !byField.has(field));
              const target = `${formId}-${section.id}`;
              return (
                <a
                  href={`#${target}`}
                  key={section.id}
                  onClick={(event) => {
                    event.preventDefault();
                    form.current?.ownerDocument.getElementById(target)?.focus();
                  }}
                >
                  {complete ? (
                    <Check
                      size={16}
                      className={formStyle.ready}
                      aria-hidden="true"
                    />
                  ) : (
                    <Circle size={16} aria-hidden="true" />
                  )}
                  <span>{section.title}</span>
                  <span
                    className={complete ? formStyle.ready : formStyle.stepState}
                  >
                    {section.id === "cards"
                      ? `${completeCards}/${PRODUCT_CARD_COUNT}장`
                      : complete
                        ? "입력 완료"
                        : "입력 필요"}
                  </span>
                </a>
              );
            })}
          </nav>
          <div className={formStyle.reviewActions}>
            {stale && (
              <Notice tone="warning">
                새 상품 버전이 등록됐습니다. 편집을 닫고 최신 버전을 확인한 뒤
                다시 수정하세요.
              </Notice>
            )}
            {submitted && errors.length > 0 && (
              <div className={formStyle.submitError} role="alert">
                <p>표시된 입력 항목을 확인하세요.</p>
                {otherErrors.length > 0 && (
                  <ul>
                    {otherErrors.map((error) => (
                      <li key={error}>{error}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <Button
              type="submit"
              busy={busy}
              blocked={stale || (newVersion && !changed)}
            >
              {newVersion ? "새 버전 등록" : "원장에 등록"}
            </Button>
            <p className={formStyle.hint}>
              {newVersion && !changed
                ? "설명서를 수정하면 새 버전을 등록할 수 있습니다."
                : "등록한 설명서는 새 버전을 만들어 수정할 수 있습니다."}
            </p>
          </div>
          <Disclosure
            label="원장 기록 정보"
            className={formStyle.ledgerDetails}
          >
            <Facts
              rows={[
                ["상품 ID", <code>{id ?? "—"}</code>],
                [
                  "설명서 지문",
                  errors.length ? (
                    "검사 통과 뒤 계산"
                  ) : (
                    <code>{productDocumentHash(source)}</code>
                  ),
                ],
              ]}
            />
          </Disclosure>
        </aside>
      </form>
      <ConfirmDialog
        open={confirmCancel}
        title="편집한 내용을 버릴까요?"
        text="편집한 내용이 모두 사라집니다. 되돌릴 수 없습니다."
        confirmLabel="편집 내용 버리기"
        cancelLabel="계속 편집하기"
        onCancel={() => setConfirmCancel(false)}
        onConfirm={() => {
          setConfirmCancel(false);
          cancel();
        }}
      />
    </>
  );
}

/** 판매 상품과 설명서 버전 등록, 버전 이력, 투자성향별 권유 가능 상품. */
export function Products({
  load,
  rules,
  products,
  busy,
  run,
  register,
}: {
  load: LoadState;
  rules: RuleEntryDto[];
  products: ProductEntryDto[];
  busy: boolean;
  run: Run;
  register: () => unknown;
}) {
  const navigate = useNavigate();
  const { productId: selected } = useParams();
  const groups = groupProducts(products);
  const [form, setForm] = useState<ProductDocument>();
  const group = groups.find(
    (entry) => entry.id.toLowerCase() === selected?.toLowerCase(),
  );
  const loading = load === "loading";
  const anyRegistered = products.some((entry) => entry.registered);
  const seller =
    products.find((entry) => entry.registered)?.product.document.seller ?? "";
  const rule = activeRule(rules);

  if (form)
    return (
      <ProductForm
        base={form}
        existing={products}
        busy={busy}
        run={run}
        cancel={() => setForm(undefined)}
        registered={(id) => {
          setForm(undefined);
          if (selected?.toLowerCase() !== id.toLowerCase())
            navigate(productDetailPath(id));
        }}
      />
    );

  if (selected)
    return (
      <ProductDetail
        load={load}
        latest={group?.latest}
        versions={group?.versions ?? []}
        busy={busy}
        onEdit={setForm}
      />
    );

  return (
    <>
      <Heading
        title="상품 관리"
        description="상품 상세에서 설명서를 수정하고 버전 이력을 확인할 수 있습니다."
      >
        <Button blocked={busy} onClick={() => setForm(blankProduct(seller))}>
          <Plus size={16} />새 상품 만들기
        </Button>
      </Heading>
      <LoadingStatus loading={loading}>상품을 불러오고 있습니다.</LoadingStatus>
      {load === "ready" && !anyRegistered && !rule && (
        <RegisterNotice busy={busy} register={register} />
      )}
      <section className={s.panel} aria-busy={loading || undefined}>
        <TableScroll label="판매 상품">
          <table>
            <caption className={s.tableCaption}>판매 상품</caption>
            <thead>
              <tr>
                <th scope="col">상품</th>
                <th scope="col">유형</th>
                <th scope="col">위험등급</th>
                <th scope="col">속성</th>
                <th scope="col">최신 버전</th>
                <th scope="col">원장 등록</th>
                <DetailColumn label="판매 상품 상세" />
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <DetailTableSkeletonRows
                  widths={["15rem", "5rem", "5rem", "8rem", "5rem", "4rem"]}
                />
              ) : (
                groups.map(({ id, latest, versions }) => {
                  const { document } = latest.product;
                  const name = productName(document);
                  return (
                    <DetailRow
                      key={id}
                      destination={{
                        to: productDetailPath(id),
                        label: `${name} · 판매 상품 상세`,
                      }}
                    >
                      <td className={s.wrapCell}>
                        <strong>{name}</strong>
                      </td>
                      <td>{document.type}</td>
                      <td>{gradeName(document.riskGrade)}</td>
                      <td>
                        {[
                          document.complex && "고난도",
                          document.derivative && "파생결합증권",
                        ]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </td>
                      <td>
                        v{latest.product.version}
                        {versions.length > 1 && ` · ${versions.length}개 버전`}
                      </td>
                      <td>
                        <Badge tone={latest.registered ? "success" : "warning"}>
                          {latest.registered ? "등록" : "등록 전"}
                        </Badge>
                      </td>
                    </DetailRow>
                  );
                })
              )}
            </tbody>
          </table>
        </TableScroll>
        {!loading &&
          (groups.length === 0 ? (
            <p className={s.empty}>
              {load === "ready"
                ? "등록한 상품이 없습니다."
                : "상품을 불러오지 못했습니다. 연결을 확인하고 화면을 새로 고치세요."}
            </p>
          ) : (
            <p className={s.tableNote}>
              상품을 선택하면 설명서와 버전 이력을 확인할 수 있습니다. 청약에는
              최신 등록 버전을 씁니다.
            </p>
          ))}
      </section>
      {rule && (
        <Link to="/rules" className={s.tableNote}>
          진단 기준에서 투자성향별 권유 가능 상품 확인하기
        </Link>
      )}
    </>
  );
}
