const fs = require("fs");
const path = require("path");
const { randomUUID, createHash } = require("crypto");
const { execFile } = require("child_process");
const run = require("util").promisify(execFile);

const { localVoices } = require("../../shared/dramaVoices");
const { scoreDefaults } = require("../../shared/dramaScores");
const weights = { heat: 30, hits: 25, rating: 20, nostalgia: 15, conflict: 10 };
function topic(input) {
  const row = {};
  for (const key of ["title", "episode", "angle"]) {
    const value = key === "angle" ? input[key] ?? "" : input[key];
    if (
      typeof value !== "string" ||
      (key !== "angle" && !value.trim()) ||
      value.length > 200
    )
      throw Error("请填写剧名和集数（每项最多 200 字）");
    row[key] = value.trim();
  }
  row.defaultKeys = [];
  let total = 0;
  for (const key of [...Object.keys(weights), "risk"]) {
    const n = input[key] ?? scoreDefaults[key];
    if (
      input[key] == null ||
      (n === scoreDefaults[key] &&
        Array.isArray(input.defaultKeys) &&
        input.defaultKeys.includes(key))
    ) {
      row.defaultKeys.push(key);
    }
    if (!Number.isFinite(n) || n < 0 || n > 100)
      throw Error("分项评分和风险扣分应在 0～100 之间");
    row[key] = n;
    total += n * (weights[key] || 0);
  }
  return {
    ...row,
    id: randomUUID(),
    score: Math.round(total) / 100 - row.risk,
    status: "candidate",
  };
}
async function fingerprint(file) {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
function validateRights(data) {
  if (
    data.proof != null &&
    (typeof data.proof !== "string" || data.proof.length > 200)
  )
    throw Error("凭证最多 200 字");
  if (!data.until) return;
  const expiry = Date.parse(data.until + "T23:59:59+08:00");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(data.until) ||
    !Number.isFinite(expiry) ||
    new Date(expiry).toISOString().slice(0, 10) !== data.until ||
    expiry < Date.now()
  )
    throw Error("授权日期无效或已过期");
}
function createStudio({
  dir,
  ffmpeg,
  choose,
  open,
  chooseSubtitle,
  qwen,
  writer,
  sources,
  recognize,
  render = require("./dramaRender").render,
  download = require("./dramaDownload").download,
  probeDirect = require("./dramaDownload").probeDirect,
}) {
  const file = path.join(dir, "topics.json");
  fs.mkdirSync(dir, { recursive: true });
  const rows = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, "utf8"))
    : [];
  let busy = false;
  // 独立下载的片源可供多个选题复用。渲染进程只持有片源编号。
  const library = path.join(dir, "downloads");
  let picked, detected;
  function downloads() {
    fs.mkdirSync(library, { recursive: true });
    return fs
      .readdirSync(library, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() &&
          / - [a-f0-9-]{36}\.(?:mp4|mov|mkv)$/.test(entry.name)
      )
      .map(({ name }) => {
        const file = path.join(library, name);
        const stat = fs.statSync(file);
        return {
          id: name.slice(-40, -4),
          title: name.slice(0, -43),
          name,
          bytes: stat.size,
          time: stat.mtimeMs,
          hasSubtitle: fs.existsSync(file + ".srt"),
        };
      })
      .sort((a, b) => b.time - a.time);
  }
  function downloadedFile(id) {
    const item = downloads().find((item) => item.id === id);
    if (!item) throw Error("片源已移动或删除，请重新选择");
    return path.join(library, item.name);
  }
  function save(next) {
    fs.writeFileSync(file + ".tmp", JSON.stringify(next), { mode: 0o600 });
    fs.renameSync(file + ".tmp", file);
    rows.splice(0, rows.length, ...next);
  }
  function update(row, patch) {
    save(rows.map((x) => (x.id === row.id ? { ...x, ...patch } : x)));
  }
  function list() {
    return rows
      .map(({ source, ...row }) => ({
        ...row,
        hasSubtitle: Boolean(
          source && fs.existsSync(path.join(dir, row.id + ".source.mp4.srt"))
        ),
        filename: source ? path.basename(source) : "",
      }))
      .sort((a, b) => b.score - a.score);
  }
  function voiceOptions(voice = "tingting") {
    if (voice === "tingting") return { voice };
    if (!Object.keys(localVoices).includes(voice)) throw Error("未知配音音色");
    if (!qwen?.available(voice))
      throw Error(
        "未找到" + localVoices[voice] + "模型，请检查本地部署或选择系统配音"
      );
    return {
      voice,
      generateVoice: (cwd, lines, progress) =>
        qwen.generate(cwd, lines, progress, voice, ffmpeg),
    };
  }
  return async function handle({ action, id, data }, notify = () => {}) {
    if (action === "previewVoice") {
      if (typeof data?.voice !== "string") throw Error("未知配音音色");
      const { voice } = voiceOptions(data.voice);
      if (voice !== "tingting") return qwen.preview(voice);
      if (process.platform !== "darwin") throw Error("系统配音需要 macOS");
      const temp = await fs.promises.mkdtemp(path.join(dir, ".voice-"));
      try {
        const wav = path.join(temp, "preview.wav");
        await run("/usr/bin/say", [
          "-v", "Tingting", "-r", "205", "-o", wav, "--data-format=LEI16@24000",
          "话说那天清晨，城门刚开，一位少年骑着白马进了城。",
        ], { timeout: 10000 });
        return await fs.promises.readFile(wav);
      } finally {
        await fs.promises.rm(temp, { recursive: true, force: true });
      }
    }
    if (action === "availableVoices")
      return Object.keys(localVoices).filter((id) => qwen?.available(id));
    if (action === "voiceAvailable") return Boolean(qwen?.available());
    if (action === "list") return list();
    if (busy) throw Error("本地任务进行中，请稍后再试");
    busy = true;
    try {
      if (action === "downloads") return downloads();
      if (action === "openDownloads") {
        fs.mkdirSync(library, { recursive: true });
        const error = await open(library);
        if (error) throw Error(error);
        return downloads();
      }
      if (action === "searchDrama") {
        const query = String(data.query || "")
          .trim()
          .slice(0, 200);
        if (!query) throw Error("请填写剧名或关键词");
        notify("正在搜索公开剧集");
        return await sources.search(
          data.site,
          query,
          String(data.episode || "").slice(0, 20),
          query
        );
      }
      if (action === "probeDrama") {
        detected = null;
        const raw = String(data.page || "").trim();
        if (!/^https:\/\//i.test(raw) || raw.length > 8192)
          throw Error("请提供完整的 HTTPS 单集播放地址或视频直链");
        notify("正在探测视频信息和可下载格式");
        const page = require("./dramaSources").pageUrl(raw);
        const info = page ? await sources.probe(page) : await probeDirect(raw);
        if (info.bytes > 8 * 1024 ** 3) throw Error("视频超过 8 GiB");
        const token = randomUUID();
        detected = { token, page, raw, info };
        return [{ ...info, token }];
      }
      if (action === "downloadDrama") {
        const link = data.token ? detected : null;
        if (data.token && link?.token !== data.token)
          throw Error("链接已变化，请重新探测");
        fs.mkdirSync(library, { recursive: true });
        const title =
          Array.from(
            String(link ? link.info.title : data.title || "")
              .replace(/[\\/:*?"<>|\x00-\x1f]/g, " ")
              .trim()
              .replace(/^\.+/, "")
          )
            .slice(0, 48)
            .join("") || "单集";
        const file = path.join(
          library,
          title + " - " + randomUUID() + "." + (link ? link.info.ext : "mp4")
        );
        notify("正在下载视频，请保持应用运行");
        try {
          if (link && !link.page)
            await download(link.raw, file, undefined, notify);
          else
            await sources.download(link ? link.page : data.page, file, notify);
        } catch (error) {
          fs.rmSync(file + ".srt", { force: true });
          fs.rmSync(file, { force: true });
          throw error;
        }
        return downloads();
      }
      if (action === "add" || action === "edit") {
        if (
          action === "edit" &&
          !rows.some((x) => x.id === id && x.status === "candidate")
        )
          throw Error("请先退回选题");
        const item = topic(data);
        if (
          rows.some(
            (r) =>
              (action === "add" || r.id !== id) &&
              r.title === item.title &&
              r.episode === item.episode &&
              r.angle === item.angle
          )
        )
          throw Error("该选题已存在");
        if (action === "edit") update({ id }, { ...item, id });
        else save([...rows, item]);
        return list();
      }
      let row = rows.find((x) => x.id === id);
      if (!row) throw Error("找不到选题");
      if (!/^[a-f0-9-]{36}$/.test(row.id)) throw Error("无效选题编号");
      if (action === "pickSource" && row.status === "candidate") {
        const file = await choose();
        if (!file) return null;
        picked = { file, id: randomUUID(), topic: row.id };
        return { id: picked.id, name: path.basename(file) };
      }
      const cached = path.join(dir, row.id + ".source.mp4");
      if (action === "search" && row.status === "candidate") {
        notify("正在搜索公开剧集");
        return await sources.search(
          data.site,
          row.title,
          row.episode,
          String(data.query || "")
            .trim()
            .slice(0, 200)
        );
      }
      const sidecar = cached + ".srt";
      const preview = path.join(dir, row.id + ".mp4");
      if (row.status === "ready" && action === "ocr" && recognize) {
        if ((await fingerprint(row.source)) !== row.digest)
          throw Error("素材已变化，请重新定稿");
        notify("正在本地识别中文字幕，整集可能需要数分钟");
        await recognize(row.source, sidecar);
        update(row, { highlights: null });
        return list();
      }
      async function extract(file) {
        if (!writer.analyze) return null;
        if ((await fingerprint(row.source)) !== row.digest)
          throw Error("素材已变化，请重新定稿");
        const points = await writer.analyze(row, file, ffmpeg, notify, dir);
        update(row, { highlights: points });
        return points;
      }
      if (row.status === "ready" && action === "highlights") {
        validateRights(row);
        const file = fs.existsSync(sidecar) ? sidecar : await chooseSubtitle();
        if (file) await extract(file);
        return list();
      }
      if (row.status === "ready" && action === "generate") {
        validateRights(row);
        writer.check();
        const file =
          !data?.manual && fs.existsSync(sidecar)
            ? sidecar
            : await chooseSubtitle();
        if (file) {
          const points = await extract(file);
          notify("正在用 AI 编稿");
          return await writer.generate(row, file, points);
        }
        return null;
      }
      if (row.status === "ready" && action === "render") {
        validateRights(row);
        if ((await fingerprint(row.source)) !== row.digest)
          throw Error("素材已变化，请重新定稿");
        const result = await render({
          dir,
          row,
          script: typeof data === "string" ? data : data.script,
          ...voiceOptions(data.voice),
          softenSubs: data.softenSubs === true,
          ffmpeg,
          notify,
        });
        update(row, { result });
        return list();
      }
      if (
        row.status === "ready" &&
        row.result &&
        ["movie", "intro", "cover", "publish", "folder"].includes(action)
      ) {
        validateRights(row);
        if (!/^[a-f0-9-]{36}$/.test(row.result.name))
          throw Error("成片编号无效");
        const folder = path.join(dir, row.result.name);
        if (action === "publish") {
          const { seconds } = row.result;
          return {
            durationHint:
              seconds < 180 || seconds > 360
                ? "当前成片 " +
                  seconds +
                  " 秒，头条建议时长为 3～6 分钟，可继续设置发布。"
                : "",
            filePath: path.join(folder, "movie.mp4"),
            cover: path.join(folder, "cover.jpg"),
            title: row.title + " " + (row.angle || row.episode),
          };
        }
        const error = await open(
          action === "folder"
            ? folder
            : path.join(folder, action + (action === "cover" ? ".jpg" : ".mp4"))
        );
        if (error) throw Error(error);
        return list();
      }
      if (action === "delete") {
        save(rows.filter((x) => x.id !== row.id));
        fs.rmSync(preview, { force: true });
        fs.rmSync(cached, { force: true });
        fs.rmSync(sidecar, { force: true });
        return list();
      }
      let subtitle, narration;
      if (action === "approve" && row.status === "candidate") {
        data = data || {};
        validateRights(data);
        let local;
        if (data.localId) {
          const fromLibrary = !(
            picked &&
            picked.topic === row.id &&
            data.localId === picked.id
          );
          local = fromLibrary ? downloadedFile(data.localId) : picked.file;
          if (!fs.existsSync(local))
            throw Error("本地视频已移动或删除，请重新选择");
          data = { ...data, page: "", url: "" };
          fs.rmSync(sidecar, { force: true });
          if (fromLibrary && fs.existsSync(local + ".srt"))
            fs.copyFileSync(local + ".srt", sidecar);
        }
        if (data.auto) {
          narration = voiceOptions(data.voice);
          writer.check();
          if (!data.page && !local) {
            subtitle = await chooseSubtitle();
            if (!subtitle) return list();
          }
        }
        if (data.page) fs.rmSync(sidecar, { force: true });
        if (data.page || data.url) notify("正在下载视频，请保持应用运行");
        const source = local
          ? local
          : data.page
          ? await sources.download(data.page, cached, notify)
          : data.url
          ? await download(data.url, cached, undefined, notify)
          : await choose();
        if (!source) return list();
        notify("正在校验素材");
        const digest = await fingerprint(source);
        validateRights(data);
        update(row, {
          source,
          digest,
          allowed: data.allowed === true,
          proof: (data.proof || "").trim(),
          until: data.until || null,
          status: "queued",
        });
        row = rows.find((x) => x.id === id);
      } else if (action === "open" && row.status === "ready") {
        validateRights(row);
        const error = await open(preview);
        if (error) throw Error(error);
        return list();
      } else if (action === "reset" && row.status !== "candidate") {
        fs.rmSync(preview, { force: true });
        fs.rmSync(cached, { force: true });
        fs.rmSync(sidecar, { force: true });
        update(row, {
          ...topic(row),
          id: row.id,
          highlights: null,
          draftScript: null,
          result: null,
          source: null,
          digest: null,
          proof: null,
          allowed: false,
          until: null,
        });
        return list();
      } else if (action !== "retry" || row.status !== "queued")
        throw Error("选题状态已变化，请刷新");
      validateRights(row);
      if (action === "retry" && (await fingerprint(row.source)) !== row.digest)
        throw Error("素材已变化，请重新定稿");
      notify("正在制作原片预览");
      const temp = preview + ".tmp.mp4";
      try {
        await run(
          ffmpeg,
          [
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            "-y",
            "-protocol_whitelist",
            "file",
            "-i",
            row.source,
            "-t",
            "30",
            "-map",
            "0:v:0",
            "-an",
            "-vf",
            "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2",
            "-pix_fmt",
            "yuv420p",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-threads",
            "4",
            "-movflags",
            "+faststart",
            temp,
          ],
          { timeout: 120000 }
        );
        validateRights(row);
        fs.renameSync(temp, preview);
        update(row, { status: "ready" });
        if (action === "approve" && (data.page || data.localId) && data.auto) {
          if (!fs.existsSync(sidecar) && recognize)
            notify("正在本地识别中文字幕，整集可能需要数分钟");
          subtitle = fs.existsSync(sidecar)
            ? sidecar
            : recognize
            ? await recognize(row.source, sidecar)
            : data.localId
            ? null
            : await chooseSubtitle();
          if (!subtitle)
            throw Error("视频已保存，未找到可用字幕。可在制作队列继续编稿");
        }
        if (subtitle) {
          const points = await extract(subtitle);
          notify("正在用 AI 编稿");
          const script = await writer.generate(row, subtitle, points);
          update(row, { draftScript: script });
          validateRights(row);
          if ((await fingerprint(row.source)) !== row.digest)
            throw Error("素材已变化，请重新定稿");
          const result = await render({
            dir,
            row,
            script,
            ffmpeg,
            notify,
            ...narration,
          });
          update(row, { result, draftScript: null });
        }
      } finally {
        fs.rmSync(temp, { force: true });
      }
      return list();
    } finally {
      busy = false;
    }
  };
}
module.exports = { createStudio, topic, validateRights };
