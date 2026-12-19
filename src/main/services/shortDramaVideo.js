const fs = require("fs");
const path = require("path");
const { createHash, randomUUID } = require("crypto");
const axios = require("axios");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bases = ["https://api.x.ai/v1", "https://api.grok.com/v1"];

// 请求编号保存在本机。轮询中断或下载失败时，继续原任务，不重新计费。
async function generateVideo(
  { folder, provider, model, shot, ratio, seconds, notify, force = false },
  http = axios,
  wait = sleep
) {
  const { baseURL, apiKey } = provider;
  if (!bases.includes(baseURL)) throw Error("请为视频选择官方 Grok 服务商");
  const duration = Math.max(3, Math.ceil(seconds + 0.18));
  const prompt = [
    "单个连续镜头，从给定首帧自然延续，保持角色五官、服装、身体结构、光线与画风一致。镜头稳定，不切镜。动作有起势和收势。",
    shot.action || shot.scene,
    "角色脸部清晰，嘴唇可见。画面中只有这一个人说话，用普通话自然地说下面这一句，逐字准确，不要增删。说话用时约" +
      seconds.toFixed(1) +
      "秒，开头结尾短暂停顿，说完闭嘴。只保留清晰人声，不要旁白、配乐、音效、字幕或文字。",
    "对白：“" + shot.text + "”",
  ].join("\n");
  const params = {
    model,
    prompt,
    duration,
    resolution: "720p",
    aspect_ratio: ratio,
    generate_audio: true,
  };
  const key = createHash("sha256")
    .update(JSON.stringify([provider.id, shot.image, params]))
    .digest("hex");
  const state = path.join(folder, key + ".job.json");
  const job = fs.existsSync(state)
    ? JSON.parse(fs.readFileSync(state, "utf8"))
    : {};
  if (
    !force &&
    job.clip &&
    fs.existsSync(path.join(folder, job.clip + ".motion.mp4"))
  )
    return job.clip;
  function update(value) {
    fs.writeFileSync(state + ".tmp", JSON.stringify(value), { mode: 0o600 });
    fs.renameSync(state + ".tmp", state);
  }
  async function request(method, url, data) {
    try {
      return (
        await http.request({
          method,
          url: baseURL + url,
          headers: { Authorization: "Bearer " + apiKey },
          data,
          timeout: 60000,
          maxRedirects: 0,
        })
      ).data;
    } catch (e) {
      throw Error(
        "Grok 视频请求失败（" +
          (e.response?.status || e.code || "网络异常") +
          "）" +
          (e.response?.status === 400 ? "，请检查模型和分镜参数" : "")
      );
    }
  }
  let id = job.request;
  if (!id) {
    const image = fs.readFileSync(path.join(folder, shot.image + ".jpg"));
    const result = await request("POST", "/videos/generations", {
      ...params,
      image: { url: "data:image/jpeg;base64," + image.toString("base64") },
    });
    id = result.request_id;
    if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,160}$/.test(id))
      throw Error("Grok 未返回视频任务编号");
    update({ request: id });
  }
  for (let k = 0; k < 120; k++) {
    notify("等待 Grok 动作视频 · 第 " + (k + 1) + " 次查询");
    await wait(5000);
    const result = await request("GET", "/videos/" + encodeURIComponent(id));
    if (result.status === "pending" || result.status === "processing") continue;
    if (
      result.status !== "done" ||
      result.video?.respect_moderation === false
    ) {
      update({});
      throw Error("Grok 未完成视频生成，检查动作描述和图片后重试");
    }
    const url = new URL(result.video.url);
    if (
      url.protocol !== "https:" ||
      !/(^|\.)(x\.ai|grok\.com)$/.test(url.hostname)
    )
      throw Error("视频下载地址不受支持");
    let bytes;
    try {
      bytes = Buffer.from(
        (
          await http.request({
            method: "GET",
            url: url.href,
            responseType: "arraybuffer",
            timeout: 120000,
            maxContentLength: 128 * 1024 * 1024,
            maxRedirects: 0,
          })
        ).data
      );
    } catch {
      throw Error("视频下载失败，重试可继续下载原任务");
    }
    if (bytes.toString("ascii", 4, 8) !== "ftyp")
      throw Error("未收到有效的 MP4 视频");
    const clip = randomUUID();
    fs.writeFileSync(path.join(folder, clip + ".motion.mp4"), bytes);
    update({ clip });
    return clip;
  }
  throw Error("视频仍在处理中，请稍后继续同一镜头");
}
module.exports = { generateVideo };
