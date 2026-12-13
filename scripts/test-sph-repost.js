"use strict";
require("@babel/register")({ extensions: [".js"], ignore: [/node_modules/] });
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { clickSphDraftButton, clickSphPublishButton } = require("../src/main/services/upLoad/sph");

for (const submit of [clickSphDraftButton, clickSphPublishButton]) {
  test(submit.name + "：转载时取消已勾选的原创并复查", async (t) => {
    const calls = [];
    const input = {
      checked: true,
      click() { calls.push("uncheck"); this.checked = false; },
    };
    const button = {
      getAttribute() {}, scrollIntoView() {},
      click() { calls.push("submit"); },
    };
    const shadowRoot = {
      querySelector(sel) {
        if (sel === ".declare-original-checkbox") return { querySelector: () => input };
        return button;
      },
    };
    global.document = { querySelector: () => ({shadowRoot}) };
    t.after(() => {delete global.document;});
    const page = {evaluate: (fn,arg) => fn(arg), waitForTimeout: async () => {}};
    const run = (creativeStatement) => submit(page,{data:{creativeStatement}});
    await run("repost");
    assert.deepEqual(calls, ["uncheck", "submit"]);
    calls.length = 0;
    await run("内容为转载");
    assert.deepEqual(calls, ["submit"]);
    calls.length = 0;
    input.checked = true;
    input.disabled = true;
    await assert.rejects(run("转载"), /停止提交/);
    assert.deepEqual(calls, []);
    await run("ai_generated");
    assert.deepEqual(calls, ["submit"]);
  });
}
