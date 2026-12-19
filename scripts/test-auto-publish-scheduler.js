"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { buildSyncForNodeTest } = require("./esbuild-node-test-stubs.js");
const { createXaiMockServer, VALID_KEY } = require("./xai-mock-server.js");

const root = path.join(__dirname, "..");
const outDir = path.join(root, "test/.cache");
fs.mkdirSync(outDir, { recursive: true });

function load(entry, name) {
  const outfile = path.join(outDir, name);
  buildSyncForNodeTest({
    entryPoints: [path.join(root, entry)],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile,
    external: ["axios"],
  });
  return require(outfile);
}

const {
  shanghaiLocalToUtcMs,
  computeNextRunAt,
  advanceAfterMissedRun,
  isSlotBeyondGrace,
  AUTO_PUBLISH_SLOT_GRACE_MS,
} = load("src/shared/autoPublishTask.js", "autoPublishTask-scheduler.cjs");

const { createAutoPublishStore } = load(
  "src/main/services/autoPublishStore.js",
  "autoPublishStore-scheduler.cjs"
);

const { runSchedulerTickForTest } = load(
  "src/main/services/autoPublishScheduler.js",
  "autoPublishScheduler.cjs"
);

function mkStore(nowFn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mm-ap-sched-"));
  return {
    dir,
    store: createAutoPublishStore({
      filePath: path.join(dir, "auto-publish-tasks.json"),
      now: nowFn,
    }),
  };
}

function baseDailyTask(overrides = {}) {
  return {
    name: "每日",
    phone: "p",
    topicPrompt: "选题",
    schedule: { type: "daily", dailyTime: "09:00:00" },
    enabled: true,
    allowRealPublish: false,
    generateImage: false,
    ...overrides,
  };
}

function setNextRunAt(store, taskId, nextRunAt) {
  const disk = JSON.parse(fs.readFileSync(store.filePath, "utf8"));
  disk.tasks = disk.tasks.map((t) => (t.id === taskId ? { ...t, nextRunAt } : t));
  fs.writeFileSync(store.filePath, JSON.stringify(disk, null, 2));
}

async function main() {
  const { server } = createXaiMockServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const xaiBase = `http://127.0.0.1:${server.address().port}/v1`;
  const xaiStore = {
    resolve: () => ({
      apiKey: VALID_KEY,
      baseURL: xaiBase,
      chatModel: "grok-test",
      imageModel: "grok-img",
    }),
  };

  try {
    const task = {
      enabled: true,
      nextRunAt: shanghaiLocalToUtcMs("2026-11-29", "09:00:00"),
      schedule: { type: "daily" },
    };
    const t0 = shanghaiLocalToUtcMs("2026-11-29", "09:00:00");
    const t30 = shanghaiLocalToUtcMs("2026-11-29", "09:00:30");
    const t5 = shanghaiLocalToUtcMs("2026-11-29", "09:05:00");
    assert.strictEqual(isSlotBeyondGrace(task, t0), false);
    assert.strictEqual(isSlotBeyondGrace(task, t30), false);
    assert.strictEqual(isSlotBeyondGrace(task, t5), false);
    assert.strictEqual(isSlotBeyondGrace(task, t0 + AUTO_PUBLISH_SLOT_GRACE_MS + 1), true);

    const nine = shanghaiLocalToUtcMs("2026-11-29", "09:00:00");
    const nextDayNine = shanghaiLocalToUtcMs("2026-11-30", "09:00:00");
    let nowMs = nine;
    const dailyCtx = mkStore(() => nowMs);
    const saved = dailyCtx.store.saveTask(baseDailyTask(), { isNew: true });
    setNextRunAt(dailyCtx.store, saved.id, nine);

    let beginCount = 0;
    const origBegin = dailyCtx.store.tryBeginScheduledRun.bind(dailyCtx.store);
    dailyCtx.store.tryBeginScheduledRun = (...args) => {
      const r = origBegin(...args);
      if (r.ok) beginCount += 1;
      return r;
    };

    const deps = {
      store: dailyCtx.store,
      xaiStore,
      app: { getPath: () => dailyCtx.dir },
      engineDeps: {},
    };

    await runSchedulerTickForTest(deps);
    assert.strictEqual(beginCount, 1, "09:00:00 tick 应执行一次");
    assert.strictEqual(dailyCtx.store.getTask(saved.id).nextRunAt, nextDayNine);

    nowMs = shanghaiLocalToUtcMs("2026-11-29", "09:00:30");
    await runSchedulerTickForTest(deps);
    assert.strictEqual(beginCount, 1, "09:00:30 不应再执行");

    nowMs = shanghaiLocalToUtcMs("2026-11-29", "09:05:00");
    await runSchedulerTickForTest(deps);
    assert.strictEqual(beginCount, 1, "09:05 不应再执行");
    fs.rmSync(dailyCtx.dir, { recursive: true, force: true });

    const slot = shanghaiLocalToUtcMs("2026-11-29", "09:00:00");
    const late = shanghaiLocalToUtcMs("2026-11-29", "11:31:00");
    nowMs = late;
    const lateCtx = mkStore(() => nowMs);
    const lateSaved = lateCtx.store.saveTask(baseDailyTask(), { isNew: true });
    setNextRunAt(lateCtx.store, lateSaved.id, slot);

    let lateBegin = 0;
    const lateOrigBegin = lateCtx.store.tryBeginScheduledRun.bind(lateCtx.store);
    lateCtx.store.tryBeginScheduledRun = (...args) => {
      lateBegin += 1;
      return lateOrigBegin(...args);
    };

    await runSchedulerTickForTest({
      store: lateCtx.store,
      xaiStore,
      app: { getPath: () => lateCtx.dir },
      engineDeps: {},
    });
    assert.strictEqual(lateBegin, 0);
    assert.strictEqual(lateCtx.store.getTask(lateSaved.id).nextRunAt, nextDayNine);
    assert.ok(lateCtx.store.list().runs.some((r) => r.skippedMissed));
    fs.rmSync(lateCtx.dir, { recursive: true, force: true });

    const boot = shanghaiLocalToUtcMs("2026-11-29", "12:00:00");
    const bootCtx = mkStore(() => boot);
    const bootSaved = bootCtx.store.saveTask(baseDailyTask(), { isNew: true });
    setNextRunAt(bootCtx.store, bootSaved.id, slot);
    bootCtx.store.recoverAfterBoot();
    assert.ok(bootCtx.store.getTask(bootSaved.id).nextRunAt > boot);
    fs.rmSync(bootCtx.dir, { recursive: true, force: true });

    const onceAt = shanghaiLocalToUtcMs("2026-11-29", "09:00:00");
    nowMs = onceAt;
    const onceCtx = mkStore(() => nowMs);
    const onceSaved = onceCtx.store.saveTask(
      {
        name: "一次",
        phone: "p",
        topicPrompt: "x",
        schedule: { type: "once", onceAt: "2026-11-29 09:00:00" },
        enabled: true,
        allowRealPublish: false,
        generateImage: false,
      },
      { isNew: true }
    );
    setNextRunAt(onceCtx.store, onceSaved.id, onceAt);
    let onceBegin = 0;
    const onceOrig = onceCtx.store.tryBeginScheduledRun.bind(onceCtx.store);
    onceCtx.store.tryBeginScheduledRun = (...args) => {
      onceBegin += 1;
      return onceOrig(...args);
    };
    await runSchedulerTickForTest({
      store: onceCtx.store,
      xaiStore,
      app: { getPath: () => onceCtx.dir },
      engineDeps: {},
    });
    assert.strictEqual(onceBegin, 1);
    const onceAfter = onceCtx.store.getTask(onceSaved.id);
    assert.strictEqual(onceAfter.enabled, false);
    assert.strictEqual(onceAfter.nextRunAt, null);
    fs.rmSync(onceCtx.dir, { recursive: true, force: true });

    nowMs = nine;
    const lockCtx = mkStore(() => nowMs);
    const lockSaved = lockCtx.store.saveTask(baseDailyTask(), { isNew: true });
    setNextRunAt(lockCtx.store, lockSaved.id, nine);
    const lock1 = lockCtx.store.tryBeginScheduledRun(lockSaved.id, nowMs);
    const lock2 = lockCtx.store.tryBeginScheduledRun(lockSaved.id, nowMs);
    assert.strictEqual(lock1.ok, true);
    assert.strictEqual(lock2.ok, false);
    fs.rmSync(lockCtx.dir, { recursive: true, force: true });

    const maxCtx = mkStore(() => Date.now());
    const maxT = maxCtx.store.saveTask(
      {
        ...baseDailyTask({ schedule: { type: "daily", dailyTime: "09:00:00", maxRuns: 2 } }),
        runCount: 2,
      },
      { isNew: true }
    );
    assert.strictEqual(computeNextRunAt(maxT, Date.now()), null);
    assert.strictEqual(
      advanceAfterMissedRun({ ...maxT, nextRunAt: 1 }, Date.now()).nextRunAt,
      null
    );
    const endSaved = maxCtx.store.saveTask(
      {
        ...baseDailyTask({
          schedule: { type: "daily", dailyTime: "09:00:00", endDate: "2026-11-28" },
        }),
      },
      { isNew: true }
    );
    assert.strictEqual(
      computeNextRunAt(endSaved, shanghaiLocalToUtcMs("2026-11-29", "08:00:00")),
      null
    );
    fs.rmSync(maxCtx.dir, { recursive: true, force: true });

    const preserveCtx = mkStore(() => Date.now());
    const created = preserveCtx.store.saveTask(baseDailyTask(), { isNew: true });
    preserveCtx.store.afterSuccessfulRun(created.id);
    const bumped = preserveCtx.store.getTask(created.id);
    const edited = preserveCtx.store.saveTask(
      {
        id: created.id,
        name: created.name,
        phone: created.phone,
        topicPrompt: "新选题",
        schedule: created.schedule,
        enabled: true,
      },
      { isNew: false }
    );
    assert.strictEqual(edited.runCount, bumped.runCount);
    assert.strictEqual(edited.createdAt, created.createdAt);
    assert.ok(edited.lastRunAt != null);
    fs.rmSync(preserveCtx.dir, { recursive: true, force: true });

    // 无密钥、无提示词、无图片模型时仍能完成本地调度。
    const local = mkStore(() => nine);
    const localTask = local.store.saveTask(baseDailyTask({
      topicPrompt: "", localNews: true, newsKeywords: "汽车、消费", generateImage: true,
    }), { isNew: true });
    assert.strictEqual(localTask.generateImage, false);
    setNextRunAt(local.store, localTask.id, nine);
    const titles = ["汽车行业发布新数据", "消费市场周报", "其他新闻"];
    const feed = titles.map((title, i) =>
      `<item><title>${title}</title><link>https://www.chinanews.com.cn/sh/2026/12-19/${i}.shtml</link><pubDate>${new Date().toUTCString()}</pubDate></item>`
    ).join("");
    const localDeps = {
      store: local.store,
      engineDeps: { newsHttp: { get: async () => ({ data: "<rss><channel>" + feed + "</channel></rss>" }) } },
    };
    await runSchedulerTickForTest(localDeps);
    const brief = local.store.list().runs[0];
    assert.strictEqual(brief.status, "success", brief.message);
    assert.strictEqual(brief.dryRun, true);
    assert.strictEqual(brief.newsSources.length, 2);
    assert.ok(brief.contentPreview.includes("中新网") && brief.contentPreview.includes(titles[1]));
    assert.ok(!brief.contentPreview.includes(titles[2]));
    assert.strictEqual(brief.imagePath, "");
    setNextRunAt(local.store, localTask.id, nine);
    await runSchedulerTickForTest(localDeps);
    assert.match(local.store.list().runs[0].message, /未使用的新闻/);
    const fallbackTask = local.store.saveTask(baseDailyTask({ liveTopics: true }), { isNew: true });
    assert.strictEqual(fallbackTask.newsFallback, true);
    setNextRunAt(local.store, fallbackTask.id, nine);
    await runSchedulerTickForTest({
      ...localDeps, app: { getPath: () => local.dir },
      xaiStore: { resolve() { throw Error("未配置服务商"); } },
    });
    const fallbackRun = local.store.list().runs[0];
    assert.strictEqual(fallbackRun.status, "success");
    assert.strictEqual(fallbackRun.dryRun, true);
    assert.match(fallbackRun.message, /AI 配置读取失败，改用本地新闻简讯/);
    assert.ok(fallbackRun.newsSources.length);
    fs.rmSync(local.dir, { recursive: true, force: true });

    console.log("test:auto-publish-scheduler: ok");
  } finally {
    server.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});