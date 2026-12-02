import type { Deployment, EvidenceReceipt } from "@finveric/core";
import type {
  LedgerVerification,
  SaleVerification,
  Voice,
} from "@finveric/core/verify";

const addressPattern = /^0x[0-9a-f]{40}$/i;
const hashPattern = /^0x[0-9a-f]{64}$/i;
const archives = new WeakMap<Deployment, Promise<Deployment | undefined>>();

export class UnknownReceiptLedger extends Error {}
export class ArchiveConfigurationError extends Error {}

async function fetchArchive(
  active: Deployment,
): Promise<Deployment | undefined> {
  const response = await fetch("/deployment-v5.json", { mode: "same-origin" });
  if (response.status === 404) return undefined;
  if (!response.ok) throw new ArchiveConfigurationError();
  const archive: Deployment | null = await response.json().catch(() => null);
  if (
    !archive ||
    archive.ledgerVersion !== 5 ||
    (archive.chainId !== 31337 && archive.chainId !== 11155111) ||
    typeof archive.ledger !== "string" ||
    !addressPattern.test(archive.ledger) ||
    typeof archive.verifier !== "string" ||
    !addressPattern.test(archive.verifier) ||
    typeof archive.ledgerCodeHash !== "string" ||
    !hashPattern.test(archive.ledgerCodeHash) ||
    typeof archive.verifierCodeHash !== "string" ||
    !hashPattern.test(archive.verifierCodeHash) ||
    typeof archive.roles?.approver !== "string" ||
    !addressPattern.test(archive.roles.approver) ||
    !Number.isSafeInteger(archive.coolingPeriod) ||
    archive.coolingPeriod < 0 ||
    typeof archive.rpcUrl !== "string" ||
    !archive.rpcUrl ||
    typeof archive.blockNumber !== "string" ||
    !/^\d+$/.test(archive.blockNumber)
  )
    throw new ArchiveConfigurationError();
  if (archive.chainId !== active.chainId) return undefined;
  if (archive.ledger.toLowerCase() === active.ledger.toLowerCase())
    throw new ArchiveConfigurationError();
  return archive;
}

function archivedDeployment(active: Deployment) {
  if (active.ledgerVersion === 5) return Promise.resolve(undefined);
  const known = archives.get(active);
  if (known) return known;
  const read = fetchArchive(active).catch((error: unknown) => {
    archives.delete(active);
    throw error;
  });
  archives.set(active, read);
  return read;
}

type LocatedSale = {
  deployment: Deployment;
  ledger: LedgerVerification;
  ledgerOnly: SaleVerification;
};

/**
 * 증명서는 배포 설정에 있는 원장 주소와 네트워크를 함께 확인한다.
 * 번호만 있으면 현재 원장에 기록이 없을 때만 이전 원장을 읽는다.
 */
export async function locateSaleLedger(
  active: Deployment,
  saleId: string,
  read: (deployment: Deployment) => Promise<LedgerVerification>,
  { receipt, voice }: { receipt?: EvidenceReceipt; voice?: Voice } = {},
): Promise<LocatedSale> {
  const verify = async (deployment: Deployment): Promise<LocatedSale> => {
    const ledger = await read(deployment);
    const ledgerOnly = await ledger.verifySale(
      saleId,
      undefined,
      undefined,
      voice,
    );
    return { deployment, ledger, ledgerOnly };
  };

  if (receipt) {
    if (
      receipt.chainId !== active.chainId ||
      typeof receipt.ledger !== "string" ||
      !addressPattern.test(receipt.ledger)
    )
      throw new UnknownReceiptLedger();
    const address = receipt.ledger.toLowerCase();
    if (address === active.ledger.toLowerCase()) return verify(active);
    const archive = await archivedDeployment(active);
    if (!archive || address !== archive.ledger.toLowerCase())
      throw new UnknownReceiptLedger();
    return verify(archive);
  }

  const current = await verify(active);
  if (current.ledgerOnly.outcome !== "missing") return current;
  const archive = await archivedDeployment(active);
  if (!archive) return current;
  const previous = await verify(archive);
  return previous.ledgerOnly.outcome === "missing" ? current : previous;
}
