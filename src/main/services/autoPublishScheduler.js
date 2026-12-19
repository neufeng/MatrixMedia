"use strict";

import { ipcMain, BrowserWindow } from "electron";
import {
  shouldAutoPublishDryRun,
  isStrictTrue,
  isSlotBeyondGrace,
} from "../../shared/autoPublishTask.js";
import { runAutoPublishTask, getAssetsDir } from "./autoPublishEngine.js";

const TICK_MS = 30 * 1000;
const PUBLISH_TIMEOUT_MS = 20 * 60 * 1000;

let started = false;
let tickTimer = null;
let running = false;
let deps = null;

function runAuthSnapshot(execTask) {
  return { allowRealPublishAtRun: isStrictTrue(execTask && execTask.allowRealPublish) };
}

function notifyRenderer() {
  try {
    ipcMain.emit("autoPublish:changed");
  } catch (_) {
    /* ignore */
  }
  try {
    BrowserWindow.getAllWindows().forEach((w) => {
      try {
        w.webContents.send("autoPublish:changed");
      } catch (_) {
        /* ignore */
      }
    });
  } catch (_) {
    /* ignore */
  }
}

function schedulerNowMs() {
  if (deps && deps.store && typeof deps.store.now === "function") return deps.store.now();
  return Date.now();
}

async function executeOne(task, { scheduled = false } = {}) {
  const nowMs = schedulerNowMs();
  const lock = scheduled
    ? deps.store.tryBeginScheduledRun(task.id, nowMs)
    : deps.store.tryAcquireRunLock(task.id);
  if (!lock.ok) return;

  const execTask = lock.task;
  const startedAt = Date.now();
  const dryRun = shouldAutoPublishDryRun(execTask);
  const authSnap = runAuthSnapshot(execTask);
  deps.store.recordRun({
    taskId: execTask.id,
    taskName: execTask.name,
    startedAt,
    status: "running",
    stage: "开始",
    message: dryRun ? "生成中（测试模式，不发帖）" : "生成并发布中",
    dryRun,
    ...authSnap,
  });

  try {
    const assetsDir = execTask.localNews === true ? null : getAssetsDir(deps.app);
    const recent = deps.store.list().runs.filter(r =>
      r.taskId === execTask.id && r.contentPreview &&
      (r.status === "success" || r.status === "needs_attention") &&
      (dryRun || !r.dryRun)
    ).slice(0, 8);
    const result = await runAutoPublishTask({
      task: execTask,
      resolveProvider: () => deps.xaiStore.resolve(),
      assetsDir,
      dryRun,
      deps: { recent, publishTimeoutMs: PUBLISH_TIMEOUT_MS, ...deps.engineDeps },
    });

    const finishedAt = Date.now();
    if (result.dryRun) {
      deps.store.afterSuccessfulRun(execTask.id);
      deps.store.recordRun({
        taskId: execTask.id,
        taskName: execTask.name,
        startedAt,
        finishedAt,
        status: "success",
        stage: "完成",
        message: result.message,
        ...result.source,
        contentPreview: result.contentPreview,
        imagePath: result.imagePath,
        dryRun: true,
        ...authSnap,
      });
      return;
    }

    if (result.publishAbnormal) {
      deps.store.afterFailedRun(execTask.id);
      deps.store.recordRun({
        taskId: execTask.id,
        taskName: execTask.name,
        startedAt,
        finishedAt,
        status: "needs_attention",
        stage: "发布",
        message: result.message,
        ...result.source,
        contentPreview: result.contentPreview,
        imagePath: result.imagePath,
        dryRun: false,
        ...authSnap,
      });
      return;
    }

    if (!result.publishOk) {
      deps.store.afterFailedRun(execTask.id);
      deps.store.recordRun({
        taskId: execTask.id,
        taskName: execTask.name,
        startedAt,
        finishedAt,
        status: result.loginRequired ? "login_required" : "failed",
        stage: "发布",
        message: result.message,
        ...result.source,
        contentPreview: result.contentPreview,
        imagePath: result.imagePath,
        dryRun: false,
        ...authSnap,
      });
      return;
    }

    deps.store.afterSuccessfulRun(execTask.id);
    deps.store.recordRun({
      taskId: execTask.id,
      taskName: execTask.name,
      startedAt,
      finishedAt,
      status: "success",
      stage: "完成",
      message: result.message,
      ...result.source,
      contentPreview: result.contentPreview,
      imagePath: result.imagePath,
      dryRun: false,
      ...authSnap,
    });
  } catch (error) {
    deps.store.releaseRunLock(execTask.id);
    deps.store.afterFailedRun(execTask.id);
    deps.store.recordRun({
      taskId: execTask.id,
      taskName: execTask.name,
      startedAt,
      finishedAt: Date.now(),
      status: "failed",
      stage: "错误",
      message: (error && error.message) || "执行失败",
      dryRun: shouldAutoPublishDryRun(execTask),
      ...authSnap,
    });
  } finally {
    deps.store.releaseRunLock(execTask.id);
    notifyRenderer();
  }
}

async function tick() {
  if (!deps || running) return;
  running = true;
  try {
    const nowMs = schedulerNowMs();
    const due = deps.store.dueTasks(nowMs);
    for (const task of due) {
      if (isSlotBeyondGrace(task, nowMs)) {
        deps.store.skipMissedSlot(task.id, nowMs);
        deps.store.recordRun({
          taskId: task.id,
          taskName: task.name,
          startedAt: nowMs,
          finishedAt: nowMs,
          status: "skipped",
          stage: "调度",
          message: "错过执行宽限窗口，已推进到下一档（不补发）",
          skippedMissed: true,
        });
        // eslint-disable-next-line no-continue
        continue;
      }
      // eslint-disable-next-line no-await-in-loop
      await executeOne(task, { scheduled: true });
    }
  } finally {
    running = false;
  }
}

export function startAutoPublishScheduler(injected) {
  deps = injected;
  if (started) return;
  started = true;
  deps.store.recoverAfterBoot();
  tickTimer = setInterval(() => {
    tick().catch((e) => console.error("[autoPublish]", e && e.message));
  }, TICK_MS);
  tick().catch((e) => console.error("[autoPublish]", e && e.message));
}

export function stopAutoPublishScheduler() {
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
  started = false;
  deps = null;
}

/** 单测注入 deps 后跑一轮 tick（不启动 interval） */
export async function runSchedulerTickForTest(injected) {
  const prev = deps;
  const prevStarted = started;
  deps = injected;
  started = true;
  try {
    await tick();
  } finally {
    deps = prev;
    started = prevStarted;
    running = false;
  }
}

export async function runAutoPublishTaskNow(store, xaiStore, app, taskId, engineDeps = {}) {
  const task = store.getTask(taskId);
  if (!task) throw new Error("任务不存在");
  if (!task.enabled) throw new Error("任务未启用");
  const wrap = { store, xaiStore, app, engineDeps };
  const prev = deps;
  deps = wrap;
  try {
    await executeOne(task);
  } finally {
    deps = prev;
  }
}