"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { buildSync } = require("esbuild");

// 保留真实的 auth_data 响应解析，仅替换 Electron 网络和账号代理。
const partition = "persist:测试-2视频号";
const events = [];
const logs = [];
let mode = "direct";
let errCode = 0;
const mocks = {
  "./proxyConfig.js": {
    async applyAccountProxyForTask(options) {
      events.push(options);
      if (mode === "fail") throw Error("private-proxy-url");
      return { mode, display: "private-proxy-url" };
    },
  },
  electron: {
    session: { fromPartition: key => key },
    net: {
      request(options) {
        events.push(options.session);
        const request = new EventEmitter();
        request.write = () => {};
        request.end = () => {
          const response = new EventEmitter();
          response.headers = {};
          request.emit("response", response);
          response.emit("data", JSON.stringify({ errCode }));
          response.emit("end");
        };
        return request;
      },
    },
  },
};
const { outputFiles } = buildSync({
  entryPoints: [require.resolve("../src/main/services/sphLoginState.js")],
  bundle: true,
  platform: "node",
  format: "cjs",
  external: Object.keys(mocks),
  write: false,
});
const mod = { exports: {} };
require("node:vm").runInNewContext(outputFiles[0].text, {
  module: mod, require: id => mocks[id], setTimeout, clearTimeout,
  console: { warn: line => logs.push(line) },
});
const { checkSphLoginState } = mod.exports;

async function run() {
  const local = { loggedIn: true, reason: "", expireMs: 123 };
  const missing = { loggedIn: false };
  assert.equal(await checkSphLoginState(missing, partition), missing);
  assert.equal(events.length, 0);
  mode = "fail";
  assert.equal(await checkSphLoginState(local, partition), local);
  assert.equal(events.length, 1);
  assert.equal(logs.pop(), "[sph-auth] route-unavailable");
  for (const code of [0, 300333, 300330, 300334]) {
    events.length = 0;
    mode = code === 0 ? "proxy" : "direct";
    errCode = code;
    const result = await checkSphLoginState(local, partition, "fixture");
    assert.equal(events.length, 2);
    assert.equal(events[0].partition, partition);
    assert.equal(events[0].phone, "fixture");
    assert.equal(events[0].pt, "视频号");
    assert.equal(events[1], partition);
    assert.equal(result.loggedIn, code === 0 || code === 300333);
    assert.equal(result.expireMs, local.expireMs);
    const state = code === 0 ? "valid" : code === 300333 ? "unknown" : "invalid";
    assert.equal(logs.pop(), `[sph-auth] ${mode} ${state} ${code}`);
  }
  console.log("test-sph-login-state passed");
}
run().catch(error => { console.error(error); process.exitCode = 1; });
