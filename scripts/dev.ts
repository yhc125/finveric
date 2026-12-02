import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, openSync } from "node:fs";
import { createPublicClient, http } from "viem";
import { CURRENT_LEDGER_VERSION } from "@finveric/core";
import { environment } from "./environment.ts";
import { proofKeyHash } from "./artifacts.ts";
// @ts-expect-error The portable binary resolver is a JavaScript entry point.
import { foundryBinary } from "./foundry.mjs";
const env = environment();
// 서버가 받을 주소. Docker에서는 0.0.0.0으로 컨테이너 밖에서 접속하게 한다.
const host = process.env.FINVERIC_HOST ?? "127.0.0.1";
const children: ChildProcess[] = [];
const run = (cmd: string, args: string[], options: object = {}) => {
  const child = spawn(cmd, args, { stdio: "inherit", ...options });
  children.push(child);
  return child;
};
const complete = async (cmd: string, args: string[]) =>
  new Promise<void>((resolve, reject) => {
    const child = run(cmd, args);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} 실패 (${code})`)),
    );
    child.on("error", reject);
  });
let stopping = false;
const stop = () => {
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
};
/**
 * 계속 도는 서버(API, 웹)가 끝나면 나머지도 멈추고 실패로 끝낸다.
 * 한 서버만 죽은 채 남지 않는다. Docker는 compose.yaml의 restart로 다시 시작한다.
 */
const keepRunning = (child: ChildProcess, name: string) =>
  child.on("exit", (code, signal) => {
    if (stopping) return;
    console.error(
      `${name} 서버가 끝났습니다(${code ?? signal}). 모든 서버를 멈춥니다.`,
    );
    stop();
    process.exit(1);
  });
process.on("SIGINT", () => {
  stop();
  process.exit(0);
});
process.on("SIGTERM", () => {
  stop();
  process.exit(0);
});
try {
  await complete("npm", ["run", "zk:setup"]);
  if (env.network === "local") {
    mkdirSync(".local", { recursive: true, mode: 0o700 });
    const rpc = createPublicClient({
      transport: http(env.rpcUrl, { timeout: 1000, retryCount: 0 }),
    });
    let running = false;
    try {
      running = (await rpc.getChainId()) === 31337;
    } catch {}
    if (!running) {
      const log = openSync(".local/anvil.log", "a", 0o600);
      run(
        foundryBinary("anvil"),
        [
          "--host",
          host,
          "--port",
          "8545",
          "--chain-id",
          "31337",
          "--state",
          ".local/anvil-state.json",
          "--state-interval",
          "10",
          "--allow-origin",
          "*",
        ],
        { stdio: ["ignore", log, log] },
      );
      for (let i = 0; i < 50; i++) {
        try {
          if ((await rpc.getChainId()) === 31337) {
            running = true;
            break;
          }
        } catch {}
        await new Promise((r) => setTimeout(r, 200));
      }
      if (!running)
        throw new Error("Anvil 시작 실패. .local/anvil.log를 확인하세요.");
    }
    const file = ".local/deployment-local.json";
    let needsDeploy = !existsSync(file);
    if (!needsDeploy) {
      const { deployment } = await import("./environment.ts");
      const dep = deployment("local");
      // 원장 버전이나 증명 키가 바뀌면 새 주소에 다시 배포한다. 이전 원장의 기록은 그 주소에 남는다.
      needsDeploy =
        dep.ledgerVersion !== CURRENT_LEDGER_VERSION ||
        !(await rpc.getCode({ address: dep.ledger })) ||
        dep.proofKeyHash !== proofKeyHash();
    }
    if (needsDeploy) {
      await complete("npm", ["run", "contracts:build"]);
      await complete("npm", ["run", "deploy:local"]);
    } else {
      const { copyFileSync } = await import("node:fs");
      mkdirSync("apps/web/public", { recursive: true });
      copyFileSync(file, "apps/web/public/deployment.json");
    }
  }
  // 개발 중 API 코드를 저장하면 다시 시작한다. 웹은 Vite가 바로 반영한다(HMR).
  keepRunning(
    run("tsx", ["watch", "--clear-screen=false", "apps/api/src/index.ts"], {
      env: { ...process.env, HOST: host },
    }),
    "API",
  );
  // 웹 한 서버가 진입 화면(/), 판매사 콘솔(/client/), 감독기관(/auditor/), 증권사 앱 예시(/channel/)를 제공한다.
  keepRunning(run("npm", ["run", "dev", "-w", "@finveric/web"]), "웹");
  console.log(
    "FINVERIC: http://127.0.0.1:5173/ (판매사 콘솔 /client/ · 감독기관 /auditor/ · 증권사 앱 예시 /channel/) · Ctrl+C로 종료",
  );
} catch (error) {
  stop();
  console.error(error instanceof Error ? error.message : "시작 실패");
  process.exitCode = 1;
}
