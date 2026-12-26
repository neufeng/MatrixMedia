"use strict";

// 将真实 Vue 方法接到主进程 IPC 和平台脚本，只替换网络、磁盘写入与 Electron。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const esbuild = require("esbuild");
const compiler = require("vue-template-compiler");
const { ADAPTERS } = require("../src/main/services/dataStats/adapters");

const root = path.resolve(__dirname, "..");
const handlers = {};
const updates = [];
const messages = [];
const requests = [];
let response;
let read = async () => ({ success: true, data: {} });
const store = {
  mergeDaily() {
    throw Error("核对不应更新日统计");
  },
  mergeWorks() {},
  writeMeta() {},
};
async function collectAccount({ platform, worksOnly }) {
  assert.equal(worksOnly, true);
  return vm.runInNewContext(ADAPTERS[platform].collectScript({ worksOnly }), {
    fetch: async (url) => {
      requests.push(url);
      return { text: async () => JSON.stringify(response) };
    },
  });
}
require.cache[require.resolve("electron")] = {
  exports: {
    ipcMain: {
      handle: (name, fn) => {
        handlers[name] = fn;
      },
    },
  },
};
require.cache[require.resolve("../src/main/services/dataStats/collector")] = {
  exports: { collectAccount },
};
require.cache[require.resolve("../src/main/services/dataStats/store")] = {
  exports: store,
};
require("../src/main/services/dataStats").registerDataStatsIpc();

const source = fs.readFileSync(
  path.join(root, "src/renderer/views/videoManager/index.vue"),
  "utf8"
);
const component = compiler.parseComponent(source);
assert.deepEqual(compiler.compile(component.template.content).errors, []);
assert.match(component.template.content, /@click="loadRecords"\s*>刷新列表/);
const mod = {};
const bundle = esbuild.buildSync({
  stdin: {
    contents: component.script.content,
    resolveDir: path.join(root, "src/renderer/views/videoManager"),
  },
  bundle: true,
  write: false,
  platform: "node",
  external: ["electron", "@/*"],
});
const stub = (name) => {
  if (name === "electron")
    return {
      ipcRenderer: { invoke: (channel, data) => handlers[channel](null, data) },
    };
  if (name === "@/utils/dataRequest")
    return async (args) => {
      if (args.type === "get") return read();
      updates.push(args.item);
      return { success: true };
    };
  return {};
};
new Function("module", "require", bundle.outputFiles[0].text)(mod, stub);
const page = mod.exports.default;
const state = {
  ...page.data(),
  ...page.methods,
  $set: (o, k, v) => {
    o[k] = v;
  },
  $message: {
    info() {},
    success() {},
    warning() {},
    error: (msg) => messages.push(msg),
  },
};
const row = {
  textType: "local",
  pt: "视频号",
  phone: "test",
  title: "本地标题",
  description: "村口的灯",
  tags: ["元旦", "故乡"],
  publishStatus: "publishing",
};
const match = (...items) =>
  state.handleGetStatus({ ...items[0], showAlltype: items });

async function main() {
  response = {
    errCode: 0,
    data: {
      list: [
        { objectId: "1", desc: { description: "村口的灯 #元旦 #故乡\n" } },
        { objectId: "2", desc: { shortTitle: [{ shortTitle: "年初 回家" }] } },
      ],
    },
  };
  await match(row, { ...row, shortTitle: "年初，回家", description: "" });
  assert.equal(requests.length, 1);
  assert.match(requests[0], /post_list/);
  assert.equal(updates.length, 2);
  assert.equal(updates[0].publishStatus, "success");
  response = {
    status_code: 0,
    items: [
      { id: "10", description: "拼接标题 村口的灯 #元旦 #故乡" },
      { id: "11", item_title: "本地标题", description: "另一段文字" },
    ],
  };
  await match(
    {
      ...row,
      pt: "抖音",
      publishStatus: "success",
      publishSuccessCount: 1,
      description: "",
    },
    { ...row, pt: "抖音", title: "拼接标题" }
  );
  assert.match(requests[1], /work_list/);
  assert.equal(updates[2].videoLink, "https://www.douyin.com/video/11");
  assert.equal(updates[2].publishSuccessCount, 1);
  assert.equal(updates[3].videoLink, "https://www.douyin.com/video/10");
  response = {
    status_code: 0,
    items: [
      { id: "12", description: "村口的灯" },
      { id: "13", description: "村口的灯" },
    ],
  };
  await match({ ...row, pt: "抖音" });
  assert.equal(updates.length, 4);
  response = { errCode: 1, errMsg: "登录失效" };
  await match(row);
  assert.match(messages.pop(), /作品列表获取失败.*登录失效/);
  assert.equal(updates.length, 4);

  const prefix = "春".repeat(30);
  const long = { ...row, pt: "抖音", title: prefix + "天", lastPublishAt: 1700000000000 };
  response = {
    status_code: 0,
    items: [{ id: "14", description: prefix, create_time: 1700000001 }],
  };
  await match({ ...long, lastPublishAt: long.lastPublishAt - 3600000 });
  assert.equal(updates.length, 4);
  await match(long);
  assert.equal(updates[4].videoLink, "https://www.douyin.com/video/14");

  let finish;
  read = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const old = state.loadRecords();
  assert.equal(state.refreshingRecords, true);
  read = async () => ({ data: { today: [row] } });
  await state.loadRecords();
  finish({ data: {} });
  await old;
  assert.equal(state.dataList.today.length, 1);
  read = async () => ({ success: false, message: "服务不可用" });
  await state.loadRecords();
  assert.equal(state.refreshingRecords, false);
  assert.equal(state.dataList.today.length, 1);
  assert.match(messages.pop(), /服务不可用/);
  console.log("视频管理作品匹配、错误提示和列表刷新测试通过");
}
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
