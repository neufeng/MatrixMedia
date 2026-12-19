"use strict";

import path from "path";
import ptConfig from "../config/ptConfig";
import { runPuppeteerTask } from "./puppeteerFile";
import { buildAccountPartitionOf } from "../../shared/accountIdentity.js";
import { findAccountRecordFlexible } from "./accountLookup.js";
import { buildLocalNews, loadNewsCandidates, selectRssTopic } from "./chinaNewsRss.js";
import { XAI_IMAGE_TIMEOUT_MS, xaiChatCompletion, selectLiveTopic, generateWeitoutiaoText, generateWeitoutiaoImage, saveXaiImageToDir } from "./xaiClient.js";
import { shouldAutoPublishDryRun, useNewsFallback } from "../../shared/autoPublishTask.js";

// 生成和下载共用一个截止时间。取消任务时绝不继续发布。
async function preparePostImage(task, provider, content, assetsDir, deps) {
  if (task.generateImage === false) return { imagePath: "" };
  if (!provider.imageModel) return { imagePath: "", imageNotice: "未配置图片模型" };
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timer = setTimeout(cancel, deps.imageBudgetMs ?? XAI_IMAGE_TIMEOUT_MS);
  deps.signal?.addEventListener("abort", cancel, { once: true });
  let stage = "配图生成";
  try {
    const img = await generateWeitoutiaoImage(provider, content, task.imagePrompt, { signal: controller.signal });
    stage = "配图下载或保存";
    const imagePath = await saveXaiImageToDir(img.payload, path.join(assetsDir, task.id), {
      ...deps, signal: controller.signal,
    });
    return { imagePath };
  } catch (error) {
    if (deps.signal?.aborted) throw new Error("定时发帖已取消");
    const timedOut = controller.signal.aborted || /超时|timeout/i.test(error.message || "");
    return { imagePath: "", imageNotice: stage + (timedOut ? "超时" : "失败") };
  } finally {
    clearTimeout(timer);
    deps.signal?.removeEventListener("abort", cancel);
  }
}

// 所有降级都在提交平台之前完成。平台回执失败或不明时不另发一篇。
async function preparePost(task, provider, resolveProvider, assetsDir, deps) {
  const { signal, newsHttp, recent = [] } = deps;
  if (signal?.aborted) throw new Error("定时发帖已取消");
  if (task.localNews === true) return buildLocalNews(task, recent, signal, newsHttp);

  let stage = "AI 配置读取";
  let candidates;
  let live;
  let content;
  try {
    provider = provider || resolveProvider?.();
    if (!provider?.apiKey) throw new Error("未配置 AI API Key");
    if (task.liveTopics === true) {
      stage = "热点选题";
      candidates = await loadNewsCandidates(recent, signal, newsHttp);
      const rss = await selectRssTopic(provider, task.topicPrompt, recent, signal, xaiChatCompletion, newsHttp, candidates);
      live = rss.topic;
      if (!live) {
        try {
          live = await selectLiveTopic(provider, task.topicPrompt, recent, signal);
        } catch (error) {
          if (signal?.aborted) throw error;
          throw new Error(`中新网 RSS：${rss.reason}；备用搜索：${error.message}`);
        }
      }
    }
    stage = "AI 正文生成";
    const text = await generateWeitoutiaoText(provider, task.topicPrompt, {
      signal, live, recent, runCount: task.runCount,
    });
    content = text.content;
  } catch (error) {
    if (signal?.aborted || error.code === "ERR_CANCELED" || error.name === "AbortError") throw error;
    if (!useNewsFallback(task)) throw error;
    const reason = stage + (/超时|timeout/i.test(error.message) ? "超时" : "失败");
    try {
      const brief = await buildLocalNews(task, recent, signal, newsHttp, candidates);
      return { ...brief, fallbackReason: reason };
    } catch (fallbackError) {
      if (signal?.aborted) throw fallbackError;
      throw new Error(`${reason}（${error.message}）；本地简讯失败：${fallbackError.message}`);
    }
  }

  if (signal?.aborted) throw new Error("定时发帖已取消");
  const source = live ? { anchor: live.anchor, sourceUrl: live.url, eventDate: live.date } : {};
  const image = await preparePostImage(task, provider, content, assetsDir, deps);
  return { content, source, ...image };
}

/**
 * 单任务执行：本地简讯或 AI 图文 → 复用 Puppeteer 微头条发布。
 */
export async function runAutoPublishTask({
  task,
  xaiProvider,
  resolveProvider,
  assetsDir,
  dryRun = false,
  deps = {},
}) {
  if (!task) throw new Error("任务为空");
  const { content, imagePath, source, imageNotice, fallbackReason } =
    await preparePost(task, xaiProvider, resolveProvider, assetsDir, deps);
  if (deps.signal?.aborted) throw new Error("定时发帖已取消");
  const notice = fallbackReason ? fallbackReason + "，改用本地新闻简讯。"
    : imageNotice ? imageNotice + "，改用纯文字。" : "";
  if (dryRun || shouldAutoPublishDryRun(task)) {
    return {
      dryRun: true,
      content,
      source,
      contentPreview: content,
      imagePath,
      message: notice + (source.newsSources ? "已生成本地新闻简讯（未发帖）"
        : "已完成 AI 生成（未开启正式自动发布，未调用平台发布）"),
    };
  }

  const cfg = ptConfig[task.pt] || {};
  const uploadUrl = cfg.weitoutiaoUpload || cfg.upload || cfg.graphicUpload;
  if (!uploadUrl) throw new Error(`未找到平台「${task.pt}」的微头条发布地址`);

  const accountRecord = (deps.findAccountRecord || findAccountRecordFlexible)({ phone: task.phone, pt: task.pt });
  const partition = accountRecord
    ? buildAccountPartitionOf(accountRecord, task.pt)
    : buildAccountPartitionOf({ phone: task.phone }, task.pt);
  const imagePaths = imagePath ? [imagePath] : [];
  const titleLine = content.split(/\r?\n/)[0] || "微头条";

  const taskPayload = {
    taskId: Date.now() + Math.random(),
    bookName: task.name,
    textType: "weitoutiao",
    data: {
      title: titleLine.slice(0, 30),
      content,
      articleFilePath: "",
      coverPath: "",
      category: "",
      tags: "",
      summary: "",
      imagePaths,
    },
    textOtherName: titleLine.slice(0, 30),
    selectedFile: "",
    url: uploadUrl,
    show: false,
    mmCliSuppressWindow: true,
    closeWindowAfterPublish: true,
    useragent: cfg.useragent,
    partition,
    pt: task.pt,
    phone: task.phone,
    date: new Date().toISOString().slice(0, 10),
    coverPath: "",
    imagePaths,
    publishMode: "publish",
    publishToDraft: false,
  };

  const publishResult = await new Promise((resolve, reject) => {
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      resolve(payload);
    };
    const transport = {
      reply(channel, payload) {
        if (payload && payload.taskId != null && payload.taskId !== taskPayload.taskId) return;
        if (channel === "puppeteerFile-done") finish(payload);
        else if (channel === "puppeteer-noLogin") {
          finish({
            status: false,
            message: "登录态失效，需先登录后再执行自动发帖",
            loginRequired: true,
          });
        }
      },
    };
    try {
      (deps.runPuppeteerTask || runPuppeteerTask)(taskPayload, transport, () => {});
    } catch (e) {
      reject(e);
    }
    if (deps.publishTimeoutMs) {
      setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve({
            status: false,
            publishAbnormal: true,
            message: "发布结果不明确（超时），未自动重试以防重复发帖",
          });
        }
      }, deps.publishTimeoutMs);
    }
  });

  const ok = publishResult && publishResult.status === true;
  const abnormal = ok && publishResult.publishAbnormal === true;
  return {
    dryRun: false,
    content,
    source,
    contentPreview: content,
    imagePath,
    publishOk: ok && !abnormal,
    publishAbnormal: abnormal,
    message: notice + ((publishResult && publishResult.message) ||
      (ok ? (abnormal ? "发布回执异常，请人工核对" : "发布成功") : "发布失败")),
    loginRequired: publishResult && publishResult.loginRequired,
  };
}

export function getAssetsDir(app) {
  const base = app.getPath("userData");
  const dir = path.join(base, "auto-publish-assets");
  return dir;
}