// 증명 키(FINVERIC_ZK_DIR, 기본 circuits/build)에 맞는 Verifier와 현재 원장을 배포한다.
// 결과: .local/deployment-<network>.json. 로컬 배포는 웹 공개 설정도 쓴다.
// 이전 버전 원장의 배포 설정은 .local/deployment-<network>-v<버전>.json으로 보존한다.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { parseArgs } from "node:util";
import {
  createPublicClient,
  createWalletClient,
  encodeDeployData,
  http,
  keccak256,
  parseEther,
  type Address,
} from "viem";
import { COOLING_PERIOD, environment, roles } from "./environment.ts";
import {
  CURRENT_LEDGER_VERSION,
  json,
  ledgerAbi,
  type Deployment,
} from "@finveric/core";
import { proofKeyHash } from "./artifacts.ts";

const env = environment(process.argv[2]);
const {
  values: { "dry-run": dryRun, "skip-funding": skipFunding },
} = parseArgs({
  args: process.argv.slice(3),
  options: {
    "dry-run": { type: "boolean" },
    "skip-funding": { type: "boolean" },
  },
});
const client = createPublicClient({
  chain: env.chain,
  transport: http(env.rpcUrl),
});
if ((await client.getChainId()) !== env.chain.id)
  throw new Error("설정한 네트워크와 RPC의 chainId가 다릅니다.");
const wallet = createWalletClient({
  account: env.accounts.deployer,
  chain: env.chain,
  transport: http(env.rpcUrl),
});
if (
  env.network === "sepolia" &&
  !skipFunding &&
  (await client.getBalance({ address: wallet.account.address })) <
    parseEther("0.025")
) {
  throw new Error(
    `Sepolia 테스트 ETH가 부족합니다. ${wallet.account.address}에 약 0.03 Sepolia ETH를 충전하세요.`,
  );
}
const artifact = (name: string) =>
  JSON.parse(readFileSync(`out/${name}.sol/${name}.json`, "utf8"));
const deploymentPath = `.local/deployment-${env.network}.json`;
const readDeployment = (path: string) =>
  existsSync(path)
    ? (JSON.parse(readFileSync(path, "utf8")) as Deployment & {
        ruleVersion?: number;
      })
    : undefined;
const previous = readDeployment(deploymentPath);
const released = readDeployment(`deploy/${env.network}/deployment.json`);
const keyHash = proofKeyHash();
const publicRpc =
  process.env.PUBLIC_RPC_URL ??
  (env.network === "local"
    ? env.rpcUrl
    : "https://ethereum-sepolia-rpc.publicnode.com");
const rpc = new URL(publicRpc);
if (rpc.username || rpc.password || rpc.search)
  throw new Error("PUBLIC_RPC_URL에는 비공개 인증 정보를 넣을 수 없습니다.");

let existingVerifier: Deployment | undefined;
for (const candidate of [previous, released]) {
  if (
    !candidate ||
    candidate.proofKeyHash !== keyHash ||
    candidate.chainId !== env.chain.id
  )
    continue;
  const code = await client.getCode({ address: candidate.verifier });
  if (code && keccak256(code) === candidate.verifierCodeHash) {
    existingVerifier = candidate;
    break;
  }
}
const ledgerArgs = (verifier: Address) => [
  verifier,
  env.accounts.seller.address,
  env.accounts.approver.address,
  env.accounts.customer.address,
  env.accounts.infrastructure.address,
  BigInt(COOLING_PERIOD),
];
if (dryRun) {
  const name = existingVerifier ? "FundLedger" : "Groth16Verifier";
  const compiled = artifact(name);
  artifact("FundLedger");
  const gas = await client.estimateGas({
    account: wallet.account,
    data: encodeDeployData({
      abi: compiled.abi,
      bytecode: compiled.bytecode.object,
      args: existingVerifier ? ledgerArgs(existingVerifier.verifier) : [],
    }),
  });
  console.log(`${env.network} 배포 사전 검사 통과 · ${name} 예상 가스 ${gas}`);
  process.exit(0);
}

async function deploy(
  name: string,
  args: unknown[] = [],
): Promise<{ address: Address; block: bigint }> {
  const compiled = artifact(name);
  const hash = await wallet.deployContract({
    abi: compiled.abi,
    bytecode: compiled.bytecode.object,
    args,
  });
  console.log(`${name} 거래: ${hash}`);
  const receipt = await client.waitForTransactionReceipt({
    hash,
    timeout: 180_000,
  });
  if (receipt.status !== "success" || !receipt.contractAddress)
    throw new Error(`${name} 배포 실패`);
  return { address: receipt.contractAddress, block: receipt.blockNumber };
}
const verifierAddress =
  existingVerifier?.verifier ?? (await deploy("Groth16Verifier")).address;
const ledger = await deploy("FundLedger", ledgerArgs(verifierAddress));
if (
  (await client.readContract({
    address: ledger.address,
    abi: ledgerAbi,
    functionName: "ledgerVersion",
  })) !== BigInt(CURRENT_LEDGER_VERSION)
)
  throw new Error(
    "원장 버전이 다릅니다. npm run contracts:build로 다시 빌드하세요.",
  );
if (env.network === "sepolia" && !skipFunding) {
  // 판매사(등록·진단)가 거래를 가장 많이 보낸다.
  for (const role of roles.slice(1)) {
    const hash = await wallet.sendTransaction({
      to: env.accounts[role].address,
      value: parseEther(role === "seller" ? "0.006" : "0.003"),
    });
    const receipt = await client.waitForTransactionReceipt({
      hash,
      timeout: 180_000,
    });
    if (receipt.status !== "success")
      throw new Error(`${role} 테스트 ETH 충전 실패`);
  }
}
const result: Deployment = {
  ledgerVersion: CURRENT_LEDGER_VERSION,
  proofKeyHash: keyHash,
  chainId: env.chain.id as Deployment["chainId"],
  ledger: ledger.address,
  verifier: verifierAddress,
  blockNumber: ledger.block.toString(),
  rpcUrl: publicRpc,
  coolingPeriod: COOLING_PERIOD,
  roles: Object.fromEntries(
    roles.map((r) => [r, env.accounts[r].address]),
  ) as Deployment["roles"],
  verifierCodeHash: keccak256(
    (await client.getCode({ address: verifierAddress }))!,
  ),
  ledgerCodeHash: keccak256(
    (await client.getCode({ address: ledger.address }))!,
  ),
};
mkdirSync(".local", { recursive: true, mode: 0o700 });
// 이전 버전 원장의 기록은 그 주소에 남는다. 설정 파일만 보존한다.
const previousVersion = previous?.ledgerVersion ?? previous?.ruleVersion ?? 1;
const legacyPath = `.local/deployment-${env.network}-v${previousVersion}.json`;
if (
  previous &&
  previousVersion !== CURRENT_LEDGER_VERSION &&
  !existsSync(legacyPath)
)
  copyFileSync(deploymentPath, legacyPath);
writeFileSync(deploymentPath, json(result));
if (env.network === "local") {
  mkdirSync("apps/web/public", { recursive: true });
  writeFileSync("apps/web/public/deployment.json", json(result));
}
console.log(
  `배포 완료: 원장 v${CURRENT_LEDGER_VERSION} ${ledger.address} · 숙려 ${COOLING_PERIOD}초 · 공개 검증 설정 ${deploymentPath}`,
);
