import assert from "node:assert/strict";
import { test } from "node:test";
import type { Deployment, EvidenceReceipt } from "@finveric/core";
import type { LedgerVerification, VerifyOutcome } from "@finveric/core/verify";
import { toHex } from "viem";
import {
  ArchiveConfigurationError,
  locateSaleLedger,
  UnknownReceiptLedger,
} from "../apps/web/src/shared/sale-verification.ts";

const address = (value: number) => toHex(value, { size: 20 });
const hash = toHex(1, { size: 32 });
const v5: Deployment = {
  ledgerVersion: 5,
  chainId: 11155111,
  ledger: address(10),
  verifier: address(20),
  proofKeyHash: hash.slice(2),
  blockNumber: "10",
  rpcUrl: "https://rpc.example.invalid",
  coolingPeriod: 60,
  roles: {
    deployer: address(1),
    seller: address(2),
    approver: address(3),
    customer: address(4),
    infrastructure: address(5),
  },
  ledgerCodeHash: hash,
  verifierCodeHash: hash,
};
const v6: Deployment = { ...v5, ledgerVersion: 6, ledger: address(60) };
const receipt: EvidenceReceipt = {
  format: "finveric-receipt-v5",
  saleId: "24",
  chainId: v5.chainId,
  ledger: v5.ledger,
  customerRef: hash,
  productId: hash,
  productVersion: 1,
  documentHash: hash,
  attempt: 3,
  ruleHash: hash,
  amount: "10000000",
  subscribeTx: hash,
  issuedAt: "2026-11-23T00:00:00.000Z",
};

function reader(
  calls: number[],
  current: VerifyOutcome | Error,
  previous: VerifyOutcome = "match",
) {
  return async (deployment: Deployment): Promise<LedgerVerification> => {
    const { ledgerVersion, chainId } = deployment;
    calls.push(ledgerVersion);
    return {
      snapshot: {
        rules: [],
        products: [],
        diagnoses: [],
        sales: [],
        latestBlock: 20n,
      },
      verifySale: async (saleId) => {
        const outcome = ledgerVersion === 5 ? previous : current;
        if (outcome instanceof Error) throw outcome;
        return {
          outcome,
          chainId,
          saleId,
          checks: [],
          diagnoses: [],
          references: [],
          verifiedAt: receipt.issuedAt,
        };
      },
    };
  };
}

test("번호 조회는 현재 원장에 기록이 없을 때만 이전 원장을 읽는다", async (t) => {
  const fetchArchive = t.mock.method(
    globalThis,
    "fetch",
    async (url: RequestInfo | URL) => {
      assert.equal(url, "/deployment-v5.json");
      return Response.json(v5);
    },
  );
  for (const outcome of ["match", "mismatch"] as const) {
    const calls: number[] = [];
    const found = await locateSaleLedger(
      { ...v6 },
      "24",
      reader(calls, outcome),
    );
    assert.deepEqual(calls, [6]);
    assert.equal(found.deployment.ledgerVersion, 6);
    assert.equal(found.ledgerOnly.outcome, outcome);
  }
  const rpcError = new Error("RPC");
  const failed: number[] = [];
  await assert.rejects(
    locateSaleLedger({ ...v6 }, "24", reader(failed, rpcError)),
    rpcError,
  );
  assert.deepEqual(failed, [6]);
  assert.equal(fetchArchive.mock.callCount(), 0);

  const searched: number[] = [];
  const found = await locateSaleLedger(
    { ...v6 },
    "24",
    reader(searched, "missing"),
  );
  assert.deepEqual(searched, [6, 5]);
  assert.deepEqual(found.deployment, v5);
  assert.equal(found.ledgerOnly.outcome, "match");
  assert.equal(fetchArchive.mock.callCount(), 1);
});

test("증명서의 체인과 주소가 가리키는 등록 원장만 확인한다", async (t) => {
  const fetchArchive = t.mock.method(globalThis, "fetch", async () =>
    Response.json(v5),
  );
  const calls: number[] = [];
  const read = reader(calls, new Error("현재 원장을 읽지 않아야 한다"));
  const found = await locateSaleLedger({ ...v6 }, "24", read, {
    receipt: { ...receipt, ledger: `0x${v5.ledger.slice(2).toUpperCase()}` },
  });
  assert.deepEqual(calls, [5]);
  assert.deepEqual(found.deployment, v5);

  const current: number[] = [];
  const absent = await locateSaleLedger(
    { ...v6 },
    "24",
    reader(current, "missing"),
    {
      receipt: { ...receipt, ledger: v6.ledger },
    },
  );
  assert.deepEqual(current, [6]);
  assert.equal(absent.ledgerOnly.outcome, "missing");

  for (const wrong of [
    { ...receipt, chainId: 31337 },
    { ...receipt, ledger: address(99) },
  ]) {
    await assert.rejects(
      locateSaleLedger({ ...v6 }, "24", read, { receipt: wrong }),
      UnknownReceiptLedger,
    );
  }
  assert.deepEqual(calls, [5]);
  assert.equal(fetchArchive.mock.callCount(), 2);
});

test("이전 원장 설정이 없는 환경과 설정을 읽지 못한 상황을 구분한다", async (t) => {
  const calls: number[] = [];
  const active = { ...v6 };
  const read = reader(calls, "missing");
  let status = 503;
  const fetchArchive = t.mock.method(globalThis, "fetch", async () => {
    return new Response(null, { status });
  });
  await assert.rejects(
    locateSaleLedger(active, "24", read),
    ArchiveConfigurationError,
  );
  status = 404;
  const absent = await locateSaleLedger(active, "24", read);
  assert.equal(absent.ledgerOnly.outcome, "missing");
  assert.deepEqual(calls, [6, 6]);
  assert.equal(fetchArchive.mock.callCount(), 2);
});
