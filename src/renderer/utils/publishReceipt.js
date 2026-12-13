import dataRequest from "./dataRequest";

// 海外选片可在视频管理首次挂载之前发起任务。按当次任务匹配，避免旧回执覆盖重发。
export async function recordForwardReceipt(payload, notify) {
  if (
    !payload ||
    !payload.overseasForward ||
    payload.interrupted ||
    !payload.taskId
  )
    return false;
  const result = await dataRequest({ type: "get", fileName: "pushData" });
  if (!result.success) throw new Error(result.message || "读取发布记录失败");
  for (const [date, rows] of Object.entries(result.data)) {
    const row = rows.find(
      (item) => item.forwardTaskId === payload.taskId && item.pt === payload.pt
    );
    if (!row || !["publishing", "drafting"].includes(row.publishStatus))
      continue;
    await persistPublishReceipt(payload, row, date, notify);
    return true;
  }
  return false;
}

export async function persistPublishReceipt(donePayload, row, date, notify) {
  async function write(request) {
    const result = await dataRequest(request);
    if (!result.success) throw new Error(result.message || "更新发布记录失败");
  }

  if (donePayload.skipped) {
    await write({
      type: "update",
      fileName: "pushData",
      item: {
        id: row.id,
        date,
        publishStatus: "skipped",
        lastPublishMessage: donePayload.message || "用户关闭窗口，已跳过发布",
        lastPublishAt: Date.now(),
      },
    });

    return;
  }
  const success = !!donePayload.status;
  const isDraftMode =
    donePayload.publishMode === "draft" || donePayload.publishToDraft === true;
  // 发布成功后平台会自动跳成功页；5 秒后地址没变说明疑似没发出去，
  // 主进程用 publishAbnormal 标记，这里单独记为「发布异常」而不是成功。
  const abnormal = success && donePayload.publishAbnormal === true;
  // 主进程在失败/异常瞬间截了发布页的图，这里存进记录，之后可以直接回看
  const failScreenshot = String(
    donePayload.failScreenshot || row.failScreenshot || ""
  );
  if (abnormal) {
    await write({
      type: "update",
      fileName: "pushData",
      item: {
        id: row.id,
        date,
        publishAbnormalCount: (Number(row.publishAbnormalCount) || 0) + 1,
        publishStatus: "abnormal",
        ...(failScreenshot ? { failScreenshot } : {}),
        lastPublishMessage:
          donePayload.message ||
          "发布异常：点击发布后 5 秒页面地址未变化，请到平台确认",
        lastPublishAt: Date.now(),
      },
    });
    notify({
      title: "发布异常",
      message:
        donePayload.message ||
        `${donePayload.pt || ""} 发布后页面未跳转，请到平台确认是否已发布`,
      type: "error",
      duration: 0,
    });

    return;
  }
  await write({
    type: "update",
    fileName: "pushData",
    item: {
      id: row.id,
      date,
      publishSuccessCount: success
        ? (Number(row.publishSuccessCount) || 0) + 1
        : Number(row.publishSuccessCount) || 0,
      publishFailCount: success
        ? Number(row.publishFailCount) || 0
        : (Number(row.publishFailCount) || 0) + 1,
      publishMode: isDraftMode ? "draft" : row.publishMode || "publish",
      publishStatus: success ? (isDraftMode ? "draft" : "success") : "failed",
      // 成功/存草稿时清掉旧截图，避免把上一次失败的画面留在成功记录上
      failScreenshot: success ? "" : failScreenshot,
      lastPublishMessage:
        donePayload.message ||
        (success ? (isDraftMode ? "保存草稿成功" : "发布成功") : "发布失败"),
      lastPublishAt: Date.now(),
    },
  });
  if (donePayload.needsAttention) {
    notify({
      title: "发布任务需要处理",
      message: donePayload.message || "任务已转为草稿，请前往平台检查",
      type: "warning",
      duration: 0,
    });
  }
}
