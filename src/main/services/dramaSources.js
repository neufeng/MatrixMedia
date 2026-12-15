const fs = require("fs");
const path = require("path");
const { progressArgs, watchProgress } = require("./youtubeProgress");
const axios = require("axios");
const exec = require("util").promisify(require("child_process").execFile);
const youtubeId = /^[\w-]{11}$/;
const youkuId = /^[\w-]{5,100}={0,2}$/;
function pageUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port)
    return null;
  const host = url.hostname;
  if (
    host === "youtu.be" ||
    ["youtube.com", "www.youtube.com", "m.youtube.com"].includes(host)
  ) {
    const id =
      host === "youtu.be"
        ? url.pathname.slice(1)
        : url.pathname === "/watch"
        ? url.searchParams.get("v")
        : url.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})\/?$/)?.[1];
    if (id && youtubeId.test(id))
      return "https://www.youtube.com/watch?v=" + id;
  }
  if (host === "v.youku.com") {
    const id = url.pathname
      .replace(/%3D/gi, "=")
      .match(/^\/v_show\/id_([\w-]+={0,2})\.html$/)?.[1];
    if (id && youkuId.test(id))
      return "https://v.youku.com/v_show/id_" + id + ".html";
  }
  return null;
}
function youkuResults(html, episode) {
  // 只读搜索结果中的 JSON，不执行网页脚本。
  const text = html
    .split(/window\.__INITIAL_DATA__\s*=\s*/)[1]
    ?.split(/;\s*window\./)[0];
  if (!text)
    throw Error(
      "优酷搜索暂不可用或需要网页验证，请在官网搜索后粘贴单集播放地址"
    );
  const found = new Map();
  const number = Number(episode.match(/\d+/)?.[0]);
  const pending = [JSON.parse(text)];
  while (pending.length) {
    const item = pending.pop();
    if (!item || typeof item !== "object") continue;
    const title = item.titleDTO?.displayName || item.title;
    if (
      typeof item.videoId === "string" &&
      youkuId.test(item.videoId) &&
      typeof title === "string" &&
      !found.has(item.videoId)
    ) {
      const order = Number(item.orderId);
      found.set(item.videoId, {
        title,
        channel: order ? "优酷 · 剧集目录" : item.userName || "优酷 · 相关视频",
        seconds: Number(item.seconds) || 0,
        url: "https://v.youku.com/v_show/id_" + item.videoId + ".html",
        rank: order ? (order === number ? 0 : 1) : 2,
      });
    }
    for (const child of Object.values(item).reverse())
      if (child && typeof child === "object") pending.push(child);
  }
  return [...found.values()].sort((a, b) => a.rank - b.rank).slice(0, 50);
}
function createSources(bin, ffmpeg) {
  const tool = (name) =>
    path.join(bin, name + (process.platform === "win32" ? ".exe" : ""));
  const binary =
    process.env.YT_DLP ||
    [tool("yt-dlp"), tool("yt-dlp_macos")].find((x) => fs.existsSync(x)) ||
    "yt-dlp";
  async function run(args, cwd, notify) {
    try {
      const job = exec(
        binary,
        [
          "--ignore-config",
          ...(notify ? progressArgs : ["--no-progress"]),
          "--socket-timeout",
          "15",
          "--retries",
          "1",
          ...(fs.existsSync(tool("deno"))
            ? ["--js-runtimes", "deno:" + tool("deno")]
            : []),
          ...args,
        ],
        { cwd, timeout: cwd ? 1800000 : 120000, maxBuffer: 8388608 }
      );
      if (notify) watchProgress(job.child, notify);
      return (await job).stdout;
    } catch (error) {
      if (error.code === "ENOENT") throw Error("未找到 yt-dlp，请配置 YT_DLP");
      const msg = String(error.stderr);
      if (/country|geo.restrict/i.test(msg))
        throw Error("该视频在当前地区无法播放，请更换片源");
      if (/-6004|限制播放/.test(msg))
        throw Error("优酷限制了此视频的公开访问（-6004），请更换片源");
      if (/sign in|login|会员|DRM/i.test(msg))
        throw Error("此视频需要登录、会员权限或受保护，请选择可下载的公开片源");
      throw Error("yt-dlp 处理失败，请检查网络、单集地址和工具版本");
    }
  }
  async function search(site, title, episode, query) {
    if (site === "youku") {
      const { data } = await axios.get(
        "https://so.youku.com/search/q_" + encodeURIComponent(query || title),
        {
          timeout: 20000,
          maxContentLength: 8e6,
          responseType: "text",
          maxRedirects: 0,
        }
      );
      return youkuResults(data, episode);
    }
    if (site !== "youtube") throw Error("未知搜片平台");
    const raw = await run([
      "--flat-playlist",
      "-j",
      "--",
      "ytsearch20:" +
        (query ||
          title +
            " " +
            episode +
            " EP" +
            (episode.match(/\d+/)?.[0] || "1").padStart(2, "0")),
    ]);
    return raw
      .split(/\r?\n/)
      .filter(Boolean)
      .map((s) => JSON.parse(s))
      .filter((x) => x.id && youtubeId.test(x.id) && x.title)
      .map((x) => ({
        title: x.title,
        channel: x.channel || x.uploader || "YouTube",
        seconds: Number(x.duration) || 0,
        url: "https://www.youtube.com/watch?v=" + x.id,
      }))
      .map((x) => ({
        ...x,
        rank: /解说|一口气|速看|讲解|花絮|预告|剪辑|看完|讲完|合集|trailer/i.test(
          x.title
        )
          ? 2
          : x.seconds >= 1200
          ? 0
          : 1,
      }))
      .sort((a, b) => a.rank - b.rank);
  }
  const format =
    "bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/b[height<=1080]";
  async function probe(raw) {
    const url = pageUrl(raw);
    if (!url) throw Error("请输入 YouTube 或优酷单集播放地址");
    const info = JSON.parse(
      await run(["--no-playlist", "--simulate", "-j", "-f", format, "--", url])
    );
    if (
      info.is_live ||
      info.live_status === "is_upcoming" ||
      info._type === "playlist"
    )
      throw Error("请提供已结束的单集视频，暂不支持直播或播放列表");
    if (!info.id || info.vcodec === "none")
      throw Error("未探测到可下载的视频轨");
    return {
      title: info.title || info.id,
      channel: info.channel || info.uploader || info.extractor_key,
      seconds: Number(info.duration) || null,
      height: Number(info.height) || null,
      bytes: Number(info.filesize || info.filesize_approx) || null,
      ext: "mp4",
    };
  }
  async function download(raw, file, notify) {
    const url = pageUrl(raw);
    if (!url) throw Error("请输入 YouTube 或优酷单集播放地址");
    const cwd = fs.mkdtempSync(path.join(path.dirname(file), ".episode-"));
    try {
      await run(
        [
          "--no-playlist",
          "--max-filesize",
          "8G",
          ...(path.isAbsolute(ffmpeg) ? ["--ffmpeg-location", ffmpeg] : []),
          "-f",
          format,
          "--merge-output-format",
          "mp4",
          "--remux-video",
          "mp4",
          "--write-subs",
          "--sub-langs",
          "zh.*,en",
          "--convert-subs",
          "srt",
          "-o",
          "episode.%(ext)s",
          "--",
          url,
        ],
        cwd,
        notify
      );
      const movie = path.join(cwd, "episode.mp4");
      if (
        !fs.existsSync(movie) ||
        !fs.statSync(movie).size ||
        fs.statSync(movie).size > 8 * 1024 ** 3
      )
        throw Error("未取得有效的单集视频或文件超过 8 GiB");
      const sub = fs
        .readdirSync(cwd)
        .filter((x) => /^episode\.(zh[\w.-]*|en)\.srt$/i.test(x))
        .sort()
        .reverse()[0];
      if (sub) fs.renameSync(path.join(cwd, sub), file + ".srt");
      fs.renameSync(movie, file);
      return file;
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  }
  return { search, download, probe };
}
module.exports = { createSources, youkuResults, pageUrl };
