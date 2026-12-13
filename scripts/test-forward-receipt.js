"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { transformSync } = require("esbuild");
const vm = require("node:vm");

function loadReceipt(row) {
  const src = readFileSync(
    require.resolve("../src/renderer/utils/publishReceipt"),
    "utf8"
  );
  const { code } = transformSync(src, { format: "cjs" });
  const mod = { exports: {} };
  async function request({ type, item }) {
    if (type === "get") return { success: true, data: { "2026-12-13": [row] } };
    assert.equal(type, "update");
    assert.equal(item.id, row.id);
    Object.assign(row, item);
    return { success: true };
  }
  vm.runInNewContext(code, { module: mod, require: () => request });
  return mod.exports.recordForwardReceipt;
}

test("海外选片回执无需视频管理页面，忽略旧任务、重复回执和其他平台", async () => {
  const row = {
    id: 1,
    pt: "视频号",
    forwardTaskId: 2,
    publishStatus: "publishing",
  };
  const record = loadReceipt(row);
  const done = { overseasForward: true, taskId: 2, pt: "视频号", status: true };
  for (const patch of [
    { taskId: 1 },
    { pt: "抖音" },
    { interrupted: true },
    { overseasForward: false },
  ])
    assert.equal(await record({ ...done, ...patch }), false);
  assert.equal(await record(done), true);
  assert.equal(row.publishStatus, "success");
  assert.equal(await record(done), false);
  assert.equal(row.publishSuccessCount, 1);
});

test("转发回执保留草稿、跳过、异常和失败语义", async () => {
  for (const [patch, expected] of [
    [{ publishToDraft: true }, "draft"],
    [{ skipped: true }, "skipped"],
    [{ publishAbnormal: true }, "abnormal"],
    [{ status: false }, "failed"],
  ]) {
    const row = {
      id: 1,
      pt: "视频号",
      forwardTaskId: 2,
      publishStatus: "publishing",
    };
    const record = loadReceipt(row);
    await record(
      {
        overseasForward: true,
        taskId: 2,
        pt: "视频号",
        status: true,
        ...patch,
      },
      () => {}
    );
    assert.equal(row.publishStatus, expected);
  }
});
