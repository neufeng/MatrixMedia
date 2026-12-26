const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");
const {
  normalize,
  asset,
  motions,
  voiceKey,
  motionKey,
  videoReady,
} = require("../../shared/shortDrama");
const { prepare, assemble, media, track } = require("./shortDramaRender");

async function storyboard(p, store, chat) {
  if (!p.idea) throw Error("请填写故事梗概或原始剧本");
  if (
    !p.cast.length ||
    p.cast.some((c) => !c.name) ||
    new Set(p.cast.map((c) => c.name)).size !== p.cast.length
  )
    throw Error("请填写不重复的角色名");
  if (!p.writer) throw Error("请选择编剧服务商");
  const provider = store.resolve(p.writer);
  const content = JSON.stringify({
    标题: p.title,
    故事: p.idea,
    画风: p.style,
    角色: p.cast.map((c) => ({ 名字: c.name, 外观: c.look })),
  });
  const text = await chat({
    ...provider,
    maxTokens: 6000,
    messages: [
      {
        role: "system",
        content:
          '你是中文短剧编剧、分镜导演。将故事写成有冲突和结尾的完整原创短剧。只输出 JSON 数组，每项为 {"role":"给定角色名","text":"一句可朗读中文台词","scene":"地点、人物动作、表情、景别和构图","action":"连续表演的起势、动作、收势与镜头运动","motion":"push"}。必须使用给定角色，不要添加旁白人物。每镜一句，台词不超过22字，镜头以说话人为主体，保持场景连贯。运镜可用 push、pull、pan、still。通常6到12镜，最多60镜。',
      },
      { role: "user", content },
    ],
  });
  let rows;
  try {
    rows = JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/gi, ""));
  } catch {
    throw Error("编剧返回的分镜格式无效，可重试或手动编写");
  }
  if (!Array.isArray(rows) || !rows.length || rows.length > 60)
    throw Error("编剧未返回 1～60 个分镜");
  return rows.map((row, i) => {
    const role = p.cast.find((c) => c.name === row?.role);
    if (!role || !row.text?.trim() || !row.scene?.trim())
      throw Error("生成的第 " + (i + 1) + " 镜缺少有效角色、台词或画面");
    return {
      id: randomUUID(),
      role: role.id,
      text: row.text,
      scene: row.scene,
      action: typeof row.action === "string" ? row.action.slice(0, 600) : "",
      motion: Object.keys(motions).includes(row.motion) ? row.motion : "push",
    };
  });
}

// 仅实质改变成片的字段参与比较，保存或试听不让成片失效。
function timeline(p) {
  return JSON.stringify([
    p.ratio,
    p.music,
    p.volume,
    p.shots.map((s) => [
      s.image,
      s.motion,
      voiceKey(p, s),
      s.dynamic ? [s.clip, motionKey(p, s), s.sync, s.offset, s.closeUp] : null,
    ]),
  ]);
}

function createShortDrama({
  dir,
  qwen,
  ffmpeg,
  aiStore,
  chat,
  image,
  saveImage,
  choose,
  open,
  video = require("./shortDramaVideo").generateVideo,
}) {
  let busy = false;
  fs.mkdirSync(dir, { recursive: true });
  const projectFile = (key) => path.join(dir, asset(key), "project.json");
  const read = (key) => JSON.parse(fs.readFileSync(projectFile(key), "utf8"));
  const list = () =>
    fs
      .readdirSync(dir)
      .filter((k) => /^[a-f0-9-]{36}$/.test(k) && fs.existsSync(projectFile(k)))
      .map((k) => {
        const { title, updated } = read(k);
        return { id: k, title, updated };
      })
      .sort((a, b) => b.updated - a.updated);
  return async function handle(
    { op, project, key, shot, role, updated },
    notify = () => {}
  ) {
    if (op === "init") {
      const { providers, automationId, defaultId } = aiStore.list();
      return {
        list: list(),
        providers: providers.map(
          ({ id, name, model, imageModel, baseURL }) => ({
            id,
            name,
            model,
            imageModel,
            grok: ["https://api.x.ai/v1", "https://api.grok.com/v1"].includes(
              baseURL
            ),
          })
        ),
        defaultId: automationId || defaultId,
      };
    }
    if (op === "load") {
      const saved = read(key);
      return { ...saved, ...normalize(saved) };
    }
    if (
      op === "thumb" ||
      op === "audio" ||
      op === "output" ||
      op === "open" ||
      op === "folder"
    ) {
      const saved = read(key);
      const folder = path.join(dir, asset(key));
      if (op === "folder" || op === "open" || op === "output") {
        const result = saved.output;
        if (op !== "folder" && !result) throw Error("请先合成视频");
        const filePath =
          op === "folder"
            ? folder
            : path.join(folder, asset(result.id) + ".mp4");
        if (!fs.existsSync(filePath)) throw Error("文件已移动或删除");
        if (op === "output")
          return {
            filePath,
            title: result.title,
            cover: path.join(folder, result.id + ".cover.jpg"),
          };
        const error = await open(filePath);
        if (error) throw Error(error);
        return;
      }
      if (op === "thumb") {
        const name = asset(shot);
        if (
          !name ||
          ![
            ...saved.cast.map((c) => c.portrait),
            ...saved.shots.map((s) => s.image),
          ].includes(name)
        )
          throw Error("未找到图片");
        return fs.promises.readFile(path.join(folder, name + ".thumb.jpg"));
      }
      const s = saved.shots.find((x) => x.id === shot);
      if (!s) throw Error("未找到分镜");
      return fs.promises.readFile(track(folder, saved, s));
    }
    if (busy) throw Error("短剧工作台正忙，请稍后再试");
    busy = true;
    try {
      if (op === "delete") {
        // asset 允许新项目的空编号，删除时必须明确指定已保存的一集。
        if (!asset(key)) throw Error("请选择已保存的剧集");
        const folder = path.join(dir, key);
        if (
          !fs.lstatSync(folder).isDirectory() ||
          !fs.lstatSync(projectFile(key)).isFile()
        )
          throw Error("剧集目录或项目文件异常，无法删除");
        const saved = read(key);
        if (
          saved.id !== key ||
          !Number.isFinite(updated) ||
          saved.updated !== updated
        )
          throw Error("项目已更新，请重新打开后删除");
        // 最后移除清单，文件被占用时仍能从列表重试清理。
        for (const name of await fs.promises.readdir(folder)) {
          if (name !== "project.json")
            await fs.promises.rm(path.join(folder, name), {
              recursive: true,
              maxRetries: 2,
            });
        }
        // 一并删除清单和目录，重试系统索引文件重建或短暂占用的情况。
        await fs.promises.rm(folder, { recursive: true, maxRetries: 3 });
        return true;
      }
      let p = normalize(project);
      let old = p.id ? read(p.id) : null;
      if (old && old.updated !== project.updated)
        throw Error("项目已更新，请重新打开后编辑");
      if (!p.id) p.id = randomUUID();
      const refs = old?.refs || {};
      // 导入素材只供本地剪辑，视频接口仅接收已登记的 Grok 生图。
      const generated = old?.generated || {};
      if (op === "duplicate") {
        const from = path.join(dir, p.id);
        p = {
          ...p,
          id: randomUUID(),
          title: (p.title || "短剧").slice(0, 72) + " · 下一集",
          shots: [],
          idea: "",
        };
        const dest = path.join(dir, p.id);
        fs.mkdirSync(dest);
        for (const c of p.cast)
          if (c.portrait)
            for (const ext of [".jpg", ".thumb.jpg"]) {
              fs.copyFileSync(
                path.join(from, c.portrait + ext),
                path.join(dest, c.portrait + ext)
              );
            }
        if (p.music)
          fs.copyFileSync(
            path.join(from, p.music + ".music"),
            path.join(dest, p.music + ".music")
          );
        old = null;
      }
      const folder = path.join(dir, p.id);
      fs.mkdirSync(folder, { recursive: true });
      const file = projectFile(p.id);
      const save = (output = old?.output || null) => {
        if (
          output &&
          output === old?.output &&
          (op === "voice" || timeline(p) !== timeline(old))
        ) {
          output = { ...output, stale: true };
        }
        const record = {
          ...p,
          refs,
          generated,
          output,
          updated: Math.max(Date.now(), (old?.updated || 0) + 1),
        };
        fs.writeFileSync(file + ".tmp", JSON.stringify(record), {
          mode: 0o600,
        });
        fs.renameSync(file + ".tmp", file);
        return record;
      };
      for (const name of [
        ...p.cast.map((c) => c.portrait),
        ...p.shots.map((s) => s.image),
      ].filter(Boolean)) {
        if (!fs.existsSync(path.join(folder, name + ".jpg")))
          throw Error("分镜图片已丢失，请清除后重试");
      }
      if (p.music && !fs.existsSync(path.join(folder, p.music + ".music")))
        throw Error("背景音乐已丢失，请重新选择");
      if (op === "save" || op === "duplicate") return save();
      if (op === "write") {
        const shots = await storyboard(p, aiStore, chat);
        p = normalize({ ...p, shots });
        return save();
      }
      if (op === "music") {
        const source = await choose(true);
        if (source) {
          const name = randomUUID();
          await media(ffmpeg, folder, [
            "-protocol_whitelist",
            "file",
            "-i",
            source,
            "-vn",
            "-t",
            "600",
            "-c:a",
            "aac",
            "-f",
            "adts",
            name + ".music",
          ]);
          p.music = name;
          p.musicName = path.basename(source);
        }
        return save();
      }
      const s = p.shots.find((x) => x.id === shot);
      const actor = p.cast.find((c) => c.id === role);
      async function picture(line, person, local = false) {
        const cwd = fs.mkdtempSync(path.join(folder, "picture-"));
        try {
          let source, provider;
          if (local) {
            source = await choose(false);
            if (!source) return;
          } else {
            if (!p.artist) throw Error("请选择绘图服务商");
            if (line && !line.scene) throw Error("请先填写画面描述");
            provider = aiStore.resolve(p.artist);
            if (!provider.imageModel)
              throw Error("请在 AI 设置中为绘图服务商填写图片模型");
            const c = person || p.cast.find((x) => x.id === line.role);
            const others = person
              ? []
              : p.cast
                  .filter(
                    (other) =>
                      other !== c &&
                      other.name &&
                      line.scene.includes(other.name)
                  )
                  .map((other) => other.name + "：" + other.look);
            const prompt = [
              p.style,
              person
                ? "单人全身角色设定图，素色背景，面部清晰，服装完整"
                : "电影分镜，主体居中，" + p.ratio + " 构图。" + line.scene,
              "主体：" + c.name + "，" + c.look,
              ...others,
              "不要字幕、文字、边框或水印。",
            ].join("。");
            let reference;
            if (!person && p.useRef && c.portrait) {
              if (
                !["https://api.x.ai/v1", "https://api.grok.com/v1"].includes(
                  provider.baseURL
                ) ||
                refs[c.portrait] !== provider.id
              )
                throw Error(
                  "参考图需由同一 Grok 服务商生成，请重新生成定妆图或关闭参考图"
                );
              reference =
                "data:image/jpeg;base64," +
                fs
                  .readFileSync(path.join(folder, c.portrait + ".jpg"))
                  .toString("base64");
            }
            const payload = await image({
              ...provider,
              model: provider.imageModel,
              aspectRatio: person ? "9:16" : p.ratio,
              prompt,
              reference,
            });
            source = await saveImage(payload, cwd);
          }
          const name = randomUUID();
          await media(ffmpeg, cwd, [
            "-protocol_whitelist",
            "file",
            "-i",
            source,
            "-frames:v",
            "1",
            "-vf",
            "scale='min(2048,iw)':-2",
            "-q:v",
            "2",
            "frame.jpg",
          ]);
          await media(ffmpeg, cwd, [
            "-i",
            "frame.jpg",
            "-frames:v",
            "1",
            "-vf",
            "scale=360:-2",
            "thumb.jpg",
          ]);
          fs.renameSync(
            path.join(cwd, "frame.jpg"),
            path.join(folder, name + ".jpg")
          );
          fs.renameSync(
            path.join(cwd, "thumb.jpg"),
            path.join(folder, name + ".thumb.jpg")
          );
          if (person) {
            person.portrait = name;
            refs[name] = provider.id;
          } else {
            if (!local) generated[name] = provider.id;
            line.image = name;
            line.clip = line.clipKey = "";
            if (local) line.dynamic = false;
            line.locked = local;
          }
        } finally {
          fs.rmSync(cwd, { recursive: true, force: true });
        }
      }
      const ctx = { folder, p, qwen, ffmpeg, notify };
      if (op === "portrait" && actor) {
        await picture(null, actor);
        return save();
      }
      if (s && ["picture", "import", "voice", "listen"].includes(op)) {
        if (op === "voice" || op === "listen")
          await prepare(ctx, [s], op === "voice");
        else {
          if (s.locked) throw Error("请先解锁画面");
          await picture(s, null, op === "import");
        }
        return save();
      }
      if (op === "motionPreview" && s) {
        if (!videoReady(p, s)) throw Error("请先生成当前镜头的动作视频");
        await prepare(ctx, [s]);
        const preview = await assemble({
          ...ctx,
          p: { ...p, shots: [{ ...s, dynamic: true }], music: "" },
        });
        const error = await open(path.join(folder, preview.id + ".mp4"));
        if (error) throw Error(error);
        return save();
      }
      if (op === "animate" || op === "animateAll") {
        if (!p.videoProvider || !p.videoModel)
          throw Error("请选择视频服务商并填写视频模型");
        const provider = aiStore.resolve(p.videoProvider);
        const selected =
          op === "animate"
            ? [s]
            : p.shots.filter((x) => x.dynamic && !videoReady(p, x));
        if (!selected.length || !selected[0])
          throw Error("没有待生成的动态镜头");
        for (const line of selected) {
          if (!line.image || generated[line.image] !== provider.id)
            throw Error(
              "第 " +
                (p.shots.indexOf(line) + 1) +
                " 镜需要同一 Grok 配置生成的分镜图片，本地图片不会上传"
            );
        }
        await prepare(ctx, selected);
        for (const line of selected) {
          const index = p.shots.indexOf(line) + 1;
          const { stdout } = await media(ffmpeg, folder, [
            "-i",
            track(folder, p, line),
            "-ar",
            "16000",
            "-ac",
            "1",
            "-f",
            "s16le",
            "pipe:1",
          ]);
          const seconds = stdout.length / 32000;
          if (seconds < 0.2 || seconds > 8.01)
            throw Error("第 " + index + " 镜配音时长异常");
          const clip = await video({
            folder,
            provider,
            model: p.videoModel,
            shot: line,
            seconds,
            ratio: p.ratio,
            force: op === "animate" && videoReady(p, line),
            notify: (stage) => notify("第 " + index + " 镜 · " + stage),
          });
          line.clip = asset(clip);
          line.clipKey = motionKey(p, line);
          line.dynamic = true;
          save();
        }
        return save();
      }
      if (!["render", "fill"].includes(op)) throw Error("无效的短剧操作");
      if (!p.shots.length) throw Error("请先添加分镜");
      if (
        op === "render" &&
        p.shots.some((x) => x.dynamic && !videoReady(p, x))
      )
        throw Error("请先生成缺失或已修改的动态镜头，也可以切回图片运镜");
      const missing = p.shots.filter((x) => !x.image);
      if (missing.some((x) => !x.scene || x.locked))
        throw Error("请补全缺图镜头的画面描述或导入图片");
      if (
        missing.length &&
        (!p.artist || !aiStore.resolve(p.artist).imageModel)
      )
        throw Error("请在 AI 设置中配置绘图模型，或为所有镜头导入本地图片");
      if (op === "render") await prepare(ctx, p.shots);
      for (const [i, line] of missing.entries()) {
        notify("生成画面 " + (i + 1) + " / " + missing.length);
        await picture(line);
        save();
      }
      if (op === "render") {
        const output = await assemble(ctx);
        return save(output);
      }
      return save();
    } finally {
      busy = false;
    }
  };
}
module.exports = { createShortDrama };
