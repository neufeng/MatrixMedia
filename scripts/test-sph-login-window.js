"use strict";
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { buildSync } = require("esbuild");
const { runInNewContext } = require("node:vm");
const code = buildSync({
  entryPoints: ["src/main/services/sphLoginWindow.js"],
  bundle: true, platform: "node", format: "cjs", write: false,
}).outputFiles[0].text;
const home = "https://channels.weixin.qq.com/platform";
const partition = "persist:test-2视频号";

async function check({ url = "https://channels.weixin.qq.com/login.html", qr = false,
  result = { ok: true, loggedIn: true }, during, reuse, probes, redirects = 0 }) {
  let task;
  let count = 0;
  const mod = { exports: {} };
  runInNewContext(code, {
    module: mod, URL, console,
    setTimeout(fn) { task = fn; return fn; },
    clearTimeout(fn) { if (fn === task) task = null; },
  });
  const cookies = new EventEmitter();
  const win = new EventEmitter();
  const loads = [];
  win.loadURL = dest => loads.push(dest);
  win.webContents = {
    session: { cookies }, getURL: () => url, isLoadingMainFrame: () => false,
    isDestroyed: () => false, executeJavaScript: async () => qr,
  };
  mod.exports.watchSphLoginWindow(win, partition, async key => {
    assert.equal(key, partition);
    count++;
    if (during === "close") win.emit("closed");
    if (during === "navigate") url = home + "/post";
    if (during === "remove") change(true);
    return result;
  });
  function change(removed, domain = ".channels.weixin.qq.com") {
    cookies.emit("changed", {}, { domain, name: "sessionid", value: "mock" }, "explicit", removed);
  }
  change(false, "example.org");
  change(true);
  assert.ok(!task);
  if (reuse) win._mmCheckSphLogin();
  else { change(false); change(false); }
  while (task) {
    const run = task;
    task = null;
    await run();
    assert.ok(count <= 3);
  }
  assert.equal(count, probes);
  assert.deepEqual(loads, redirects ? [home] : []);
  if (redirects) assert.equal(cookies.listenerCount("changed"), 0);
  win.emit("closed");
  assert.equal(cookies.listenerCount("changed"), 0);
}
(async () => {
  await check({ probes: 1, redirects: 1 });
  await check({ url: home, qr: true, reuse: true, probes: 1, redirects: 1 });
  await check({ url: home, probes: 0 });
  await check({ url: "https://example.org/login.html", probes: 0 });
  for (const during of ["close", "navigate", "remove"]) await check({ during, probes: 1 });
  await check({ result: { ok: true, loggedIn: false }, probes: 3 });
  await check({ result: { ok: false }, probes: 3 });
  console.log("视频号登录窗口 9 项场景通过");
})().catch(error => { console.error(error); process.exitCode = 1; });
