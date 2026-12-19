"use strict";

// 用真实 Electron 构建产物覆盖 getCookie 子进程和 history 共用的数据目录解析。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const electron = require("electron");
const entry = path.resolve(process.argv[2] || "dist/electron/main.js");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mm-cli-paths-"));
const env = {
  ...process.env,
  MATRIXMEDIA_DATA_DIR: path.join(tmp, "data"),
  MATRIXMEDIA_DISABLE_TELEMETRY: "1",
};
delete env.ELECTRON_RUN_AS_NODE;
function cli(...args) {
  return execFileSync(electron, [entry, "cli", ...args], {
    env,
    encoding: "utf8",
    timeout: 30000,
    stdio: "pipe",
  });
}
try {
  const dir = path.join(env.MATRIXMEDIA_DATA_DIR, "pushData");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "2026-01-01.json"),
    JSON.stringify([
      { id: "history-path-fixture", pt: "抖音", publishStatus: "success" },
    ])
  );
  const out = path.join(tmp, "accounts.json");
  cli("accounts", "--json", "--out", out);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, "utf8")), []);
  assert.match(cli("history", "--json"), /"id":\s*"history-path-fixture"/);
  for (const cmd of ["accounts", "history"]) {
    assert.match(cli(cmd, "--help"), new RegExp(cmd));
  }
  console.log("accounts --json --out / history --json / --help: ok", entry);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
