const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"),
  path = require("path"),
  os = require("os");
const { execFileSync } = require("child_process");
const {
  createStudio,
  topic,
  validateRights,
} = require("../src/main/services/dramaCommentary");
const data = {
  title: "测试剧",
  episode: "第三集",
  angle: "签名之谜",
  heat: 100,
  hits: 80,
  rating: 90,
  nostalgia: 100,
  conflict: 50,
  risk: 10,
};
const rights = { allowed: true, proof: "自制素材", until: "2099-01-01" };
function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drama-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test("五项加权和风险扣分", () => {
  assert.equal(topic(data).score, 78);
  assert.throws(() => topic({ ...data, heat: 101 }));
  assert.equal(topic({ ...data, angle: " " }).angle, "");
});
test("登记选填，仅拦截填写的过期或无效日期", () => {
  validateRights({});
  validateRights({ proof: "", allowed: false, until: null });
  for (const change of [{ until: "2020-01-01" }, { until: "2099-02-30" }])
    assert.throws(() => validateRights({ ...rights, ...change }));
});
test("取消选择保留候选，重复选题和越级预览被拦截", async (t) => {
  const studio = createStudio({
    dir: folder(t),
    choose: async () => undefined,
  });
  const [{ id }] = await studio({ action: "add", data });
  await assert.rejects(studio({ action: "add", data }), /存在/);
  assert.equal(
    (await studio({ action: "approve", id, data: rights }))[0].status,
    "candidate"
  );
  await assert.rejects(studio({ action: "open", id }), /状态/);
});
const ffmpeg =
  process.env.FFMPEG_PATH || path.resolve(".mm-youtube/bin/ffmpeg");
test(
  "真实 FFmpeg 失败恢复、素材替换、预览和退回",
  { skip: !fs.existsSync(ffmpeg) },
  async (t) => {
    const dir = folder(t),
      source = path.join(dir, "原片.mp4");
    execFileSync(ffmpeg, [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=5",
      "-t",
      "32",
      source,
    ]);
    const bytes = fs.readFileSync(source);
    let preview;
    const options = {
      dir,
      choose: async () => source,
      open: async (file) => {
        preview = file;
      },
      ffmpeg,
    };
    let studio = createStudio({
      ...options,
      ffmpeg: path.join(dir, "missing"),
    });
    const [{ id }] = await studio({ action: "add", data });
    await assert.rejects(
      studio({ action: "approve", id, data: rights }),
      /ENOENT/
    );
    studio = createStudio(options);
    assert.equal((await studio({ action: "list" }))[0].status, "queued");
    fs.appendFileSync(source, "x");
    await assert.rejects(studio({ action: "retry", id }), /素材已变化/);
    fs.writeFileSync(source, bytes);
    const task = studio({ action: "retry", id });
    await assert.rejects(studio({ action: "retry", id }), /进行中/);
    assert.equal((await task)[0].status, "ready");
    await createStudio(options)({ action: "open", id });
    const frames = execFileSync(ffmpeg, [
      "-v",
      "error",
      "-xerror",
      "-i",
      preview,
      "-f",
      "framemd5",
      "-",
    ]).toString();
    assert.match(frames, /1280x720/);
    assert.equal(
      frames.split("\n").filter((s) => s.startsWith("0,")).length,
      150
    );
    assert.equal(
      (await studio({ action: "reset", id }))[0].status,
      "candidate"
    );
    assert.ok(!fs.existsSync(preview));
    assert.deepEqual(fs.readFileSync(source), bytes);
  }
);
test("选题可修改和删除，保留 ID 并重算分数", async (t) => {
  const dir = folder(t),
    studio = createStudio({ dir });
  const [{ id }] = await studio({
    action: "add",
    data: { ...data, angle: undefined },
  });
  const [edited] = await studio({
    action: "edit",
    id,
    data: { ...data, heat: 0 },
  });
  assert.equal(edited.id, id);
  assert.equal(edited.score, 48);
  assert.deepEqual(await studio({ action: "delete", id }), []);
  assert.deepEqual(await createStudio({ dir })({ action: "list" }), []);
});
const { target, download } = require("../src/main/services/dramaDownload");
const { Readable } = require("stream");
test("公网页面和非视频响应不会写入素材库", async (t) => {
  const file = path.join(folder(t), "a.mp4");
  await assert.rejects(target("https://127.0.0.1/"), /公网/);
  await assert.rejects(target("http://example.org/"), /HTTPS/);
  await assert.rejects(
    target("https://example.org/", async () => ({ address: "10.0.0.2" })),
    /公网/
  );
  const get = async () =>
    Object.assign(Readable.from([Buffer.from("<html>invalid content")]), {
      headers: {},
    });
  await assert.rejects(download("x", file, get), /直链/);
  assert.ok(!fs.existsSync(file + ".part") && !fs.existsSync(file));
});
test("SRT 时间轴和脚本校验", () => {
  const { cues } = require("../src/main/services/dramaScript");
  const { parseScript } = require("../src/main/services/dramaRender");
  assert.deepEqual(cues("1\n00:01:03,000 --> 00:01:05,000\n你好"), [
    [63, "你好"],
  ]);
  assert.deepEqual(parseScript("63|他来了"), [{ start: 63, text: "他来了" }]);
  assert.throws(() => parseScript("-10|越界"));
});
test(
  "模拟下载流、空授权定稿、自动生成、真实剪辑与清理",
  { skip: !fs.existsSync(ffmpeg) },
  async (t) => {
    const dir = folder(t);
    const source = path.join(dir, "input.mp4");
    execFileSync(ffmpeg, [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=25",
      "-t",
      "6",
      source,
    ]);
    const { render } = require("../src/main/services/dramaRender");
    const studio = createStudio({
      dir,
      ffmpeg,
      chooseSubtitle: async () => "test.srt",
      writer: { check() {}, generate: async () => "0|测试一句\n3|测试两句" },
      download: (url, file) =>
        download(url, file, async () =>
          Object.assign(fs.createReadStream(source), { headers: {} })
        ),
      render: (opts) =>
        render({
          ...opts,
          synthesize: async (cwd) =>
            execFileSync(
              ffmpeg,
              [
                "-v",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=400:duration=2",
                "voice.aiff",
              ],
              { cwd }
            ),
        }),
    });
    const [{ id }] = await studio({ action: "add", data });
    const [job] = await studio({
      action: "approve",
      id,
      data: { url: "https://example.org/movie.mp4", auto: true },
    });
    assert.equal(job.result.seconds, 4);
    assert.equal(job.result.voice, "tingting");
    const output = path.join(dir, job.result.name);
    const timeline = JSON.parse(
      fs.readFileSync(path.join(output, "timeline.json"), "utf8")
    );
    assert.ok(timeline.every((clip) => clip.sourceSeconds === clip.seconds));
    // 旧版在每句末尾一秒切为纯色卡。抽取上半幅，检查这一秒仍有运动画面。
    const hashes = execFileSync(ffmpeg, [
      "-v",
      "error",
      "-ss",
      "1.2",
      "-i",
      path.join(output, "movie.mp4"),
      "-frames:v",
      "10",
      "-vf",
      "crop=iw:ih/2:0:0,scale=96:27",
      "-f",
      "framemd5",
      "-",
    ])
      .toString()
      .split("\n")
      .filter((s) => s.startsWith("0,"))
      .map((s) => s.split(",").pop());
    assert.ok(new Set(hashes).size > 1);

    assert.equal(job.allowed, false);
    assert.ok(
      !fs
        .readFileSync(path.join(dir, "topics.json"), "utf8")
        .includes("example.org")
    );
    for (const file of ["movie.mp4", "intro.mp4", "cover.jpg", "timeline.json"])
      assert.ok(fs.statSync(path.join(dir, job.result.name, file)).size > 0);
    const settings = await studio({ action: "publish", id });
    assert.equal(
      settings.filePath,
      path.join(dir, job.result.name, "movie.mp4")
    );
    assert.match(settings.durationHint, /3～6/);
    await studio({ action: "delete", id });
    assert.ok(!fs.existsSync(path.join(dir, job.filename)));
    assert.ok(fs.existsSync(source));
  }
);

const { createWriter } = require("../src/main/services/dramaScript");
test("AI 编稿动态读取共享设置，发送字段最小化，校验模型输出", async (t) => {
  const file = path.join(folder(t), "剧集.srt");
  fs.writeFileSync(file, "1\n00:00:03,000 --> 00:00:04,000\n她签字了。");
  const provider = {
    baseURL: "https://api.x.ai/v1",
    chatModel: "test-model",
    apiKey: "fake-key",
  };
  let response =
    '```json\n{"lines":[{"start":3,"text":"她为什么签字？"}]}\n```';
  const calls = [];
  const writer = createWriter(
    { resolve: () => ({ ...provider }) },
    async (req) => {
      calls.push(req);
      return response;
    }
  );
  const row = {
    ...data,
    source: "private.mp4",
    proof: "合同",
    url: "https://test.invalid",
  };
  assert.equal(await writer.generate(row, file), "3|她为什么签字？");
  const req = calls[0];
  assert.equal(req.model, provider.chatModel);
  assert.equal(req.apiKey, provider.apiKey);
  assert.deepEqual(JSON.parse(req.messages[1].content), {
    title: data.title,
    episode: data.episode,
    angle: data.angle,
    subtitles: [[3, "她签字了。"]],
  });
  provider.chatModel = "changed";
  response = '{"lines":[{"start":5,"text":"越界"}]}';
  await assert.rejects(writer.generate(row, file), /时间码/);
  assert.equal(calls[1].model, "changed");
  response = "bad json";
  await assert.rejects(writer.generate(row, file), /有效 JSON/);
  provider.baseURL = "https://example.org";
  response = '{"lines":[{"start":3,"text":"她为什么签字？"}]}';
  assert.equal(await writer.generate(row, file), "3|她为什么签字？");
  assert.equal(calls[3].baseURL, provider.baseURL);
});
test("未配置 Key 时自动制作在文件选择和下载前停止，手动定稿可用", async (t) => {
  const dir = folder(t);
  let chosen = 0;
  const studio = createStudio({
    dir,
    writer: createWriter({
      resolve() {
        throw Error("尚未配置 xAI API Key");
      },
    }),
    chooseSubtitle: async () => assert.fail(),
    download: async () => assert.fail(),
    choose: async () => {
      chosen++;
      return null;
    },
  });
  const [{ id }] = await studio({ action: "add", data });
  await assert.rejects(
    studio({
      action: "approve",
      id,
      data: { auto: true, url: "https://example.org" },
    }),
    /API Key/
  );
  await studio({ action: "approve", id, data: {} });
  assert.equal(chosen, 1);
});

test("只填剧名和集数可保存，修改后保留零分及默认来源", async (t) => {
  const dir = folder(t);
  const studio = createStudio({ dir });
  const [first] = await studio({
    action: "add",
    data: { title: "测试剧", episode: "第 1 集" },
  });
  assert.equal(first.score, 50);
  assert.equal(first.risk, 0);
  assert.equal(first.defaultKeys.length, 6);
  await studio({
    action: "edit",
    id: first.id,
    data: { ...first, heat: 0, hits: 100 },
  });
  const [edited] = await createStudio({ dir })({ action: "list" });
  assert.equal(edited.heat, 0);
  assert.equal(edited.score, 47.5);
  assert.deepEqual(edited.defaultKeys, [
    "rating",
    "nostalgia",
    "conflict",
    "risk",
  ]);
  const { defaultScores } = require("../src/shared/dramaScores");
  assert.equal(topic({ ...edited, ...defaultScores() }).score, 50);
  assert.deepEqual(topic(data).defaultKeys, []);
});

test("平台地址只允许单集，去除列表和跟踪参数", () => {
  const { pageUrl } = require("../src/main/services/dramaSources");
  assert.equal(
    pageUrl("https://youtu.be/WKV5yoDQD7Q?t=10"),
    "https://www.youtube.com/watch?v=WKV5yoDQD7Q"
  );
  assert.equal(
    pageUrl("https://v.youku.com/v_show/id_XMjk4ODAyMzIyOA==.html?x=1"),
    "https://v.youku.com/v_show/id_XMjk4ODAyMzIyOA==.html"
  );
  for (const url of [
    "file:///etc/hosts",
    "https://youtube.com.example.org/watch?v=WKV5yoDQD7Q",
    "https://youtube.com/playlist?list=xxx",
    "https://v.youku.com/",
  ])
    assert.equal(pageUrl(url), null);
});
test("优酷剧集目录优先匹配集数，区分用户解说并去重", () => {
  const { youkuResults } = require("../src/main/services/dramaSources");
  const related = {
    videoId: "XNTgzNjMzMDc0NA==",
    titleDTO: { displayName: "一口气看完" },
    userName: "测试",
  };
  const html =
    "window.__INITIAL_DATA__ =" +
    JSON.stringify({
      nodes: [
        related,
        related,
        ...[1, 2].map((n) => ({
          title: "剧集 " + n,
          orderId: n,
          videoId: "XMjk4ODAyMzIyO" + n + "==",
          seconds: 2230,
        })),
      ],
    }) +
    ";window.__ENV__='prod'";
  const rows = youkuResults(html, "第2集");
  assert.equal(rows.length, 3);
  assert.equal(rows[0].title, "剧集 2");
  assert.equal(rows[2].rank, 2);
  assert.throws(() => youkuResults("verify", "1"), /网页验证/);
});
test(
  "平台搜索、下载、随片字幕和退回，不触发手动选择",
  { skip: !fs.existsSync(ffmpeg) },
  async (t) => {
    const dir = folder(t),
      page = "https://www.youtube.com/watch?v=WKV5yoDQD7Q";
    const studio = createStudio({
      dir,
      ffmpeg,
      sources: {
        search: async (site, title) => [{ site, title }],
        download: async (url, dest) => {
          assert.equal(url, page);
          execFileSync(ffmpeg, [
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=320x180:rate=5",
            "-t",
            "1",
            dest,
          ]);
          fs.writeFileSync(dest + ".srt", "字幕");
          return dest;
        },
      },
      writer: {
        check() {},
        generate: async (row, file) => fs.readFileSync(file, "utf8"),
      },
      qwen: {
        available: () => true,
        generate: async (_, __, ___, voice) => voice,
      },
      render: async ({ script, voice, generateVoice }) => {
        assert.equal(typeof generateVoice, "function");
        assert.equal(await generateVoice(), voice);
        return { script, voice };
      },
    });
    const [{ id }] = await studio({ action: "add", data });
    assert.equal(
      (await studio({ action: "search", id, data: { site: "youtube" } }))[0]
        .title,
      data.title
    );
    const [job] = await studio({
      action: "approve",
      id,
      data: { page, auto: true, voice: "fengshen" },
    });
    assert.equal(job.result.script, "字幕");
    assert.equal(job.result.voice, "fengshen");
    assert.equal(await studio({ action: "voiceAvailable" }), true);
    const [manual] = await studio({
      action: "render",
      id,
      data: { voice: "mixiaoquan", script: "0|手动" },
    });
    assert.equal(manual.result.voice, "mixiaoquan");
    assert.equal(manual.result.script, "0|手动");
    assert.equal(job.hasSubtitle, true);
    await studio({ action: "reset", id });
    assert.ok(!fs.existsSync(path.join(dir, id + ".source.mp4.srt")));
  }
);

test("长句优先按标点拆分，单行最多 22 字", () => {
  const { captionParts } = require("../src/main/services/dramaRender");
  const text = "等她第六次醒来，身边的人已经忘了这一切。她却还记得。";
  assert.equal(captionParts(text)[0], "等她第六次醒来，");
  for (const line of [text, "长".repeat(50), "她为什么偏要拉他下车？"]) {
    const parts = captionParts(line);
    assert.equal(parts.join(""), line);
    assert.ok(parts.every((p) => p.length <= 22));
  }
});

test("直链有长度显示百分比，未知大小先显示字节数，末尾报告完成", async (t) => {
  const dir = folder(t);
  for (const size of [32, null]) {
    const events = [];
    const get = async () =>
      Object.assign(
        Readable.from([Buffer.from("0000ftypisom0000"), Buffer.alloc(16)]),
        { headers: size ? { "content-length": String(size) } : {} }
      );
    await download("test", path.join(dir, "v" + size), get, (p) =>
      events.push(p)
    );
    assert.equal(events[0].percent, size ? 50 : null);
    assert.equal(events[0].downloaded, 16);
    assert.equal(events.at(-1).percent, 100);
    assert.equal(events.at(-1).downloaded, 32);
  }
});
test(
  "平台下载向定稿窗口发送真实视频轨、音轨与合并事件",
  { skip: process.platform === "win32" },
  async (t) => {
    const bin = folder(t);
    fs.writeFileSync(
      path.join(bin, "yt-dlp"),
      `#!/usr/bin/env node
const fs=require("fs")
if(!process.argv.includes("--progress-template")||process.argv.includes("--no-progress"))process.exit(2)
console.log("MM_PROGRESS|av1|none|128|512|NA|64|6")
console.log("MM_PROGRESS|none|aac|5|10|NA|5|1")
console.log("[Merger] Merging")
fs.writeFileSync("episode.mp4","fixture")
`,
      { mode: 0o700 }
    );
    const events = [];
    const sources = require("../src/main/services/dramaSources").createSources(
      bin,
      "ffmpeg"
    );
    await sources.download(
      "https://youtu.be/WKV5yoDQD7Q",
      path.join(bin, "saved.mp4"),
      (p) => events.push(p)
    );
    assert.deepEqual(
      events.map((p) => p.stage),
      ["video", "audio", "merge"]
    );
    assert.equal(events[0].percent, 25);
    assert.equal(events[0].eta, 6);
  }
);
test("全片扫描提取八段，覆盖无对白的动作场面，并拒绝只取开头的稿件", async (t) => {
  const { select } = require("../src/main/services/dramaHighlights");
  const track = Array.from({ length: 2400 }, () => [5, 10]);
  for (let i = 346; i < 354; i++) track[i] = [100, 90];
  const rows = Array.from({ length: 115 }, (_, i) => [
    i * 10 + 20,
    "第" + i + "次转折？",
  ]).filter(([s]) => s !== 170 && s !== 180);
  assert.throws(() => select(rows.slice(0, 12), track), /没有覆盖整集/);
  const points = select(rows, track);
  assert.equal(new Set(points.map((x) => x.part)).size, 8);
  assert.ok(points.some((x) => x.tag === "无对白高峰"));
  assert.ok(points.every((x, i) => !i || x.start - points[i - 1].start >= 8));
  const file = path.join(folder(t), "test.srt");
  fs.writeFileSync(file, "1\n00:00:20,000 --> 00:00:22,000\n样本");
  let lines = points.map((p) => ({
    start: p.start,
    text: "这一次他改变了主意。",
  }));
  const writer = createWriter(
    { resolve: () => ({ baseURL: "https://api.x.ai/v1" }) },
    async (req) => {
      assert.equal(
        JSON.parse(req.messages[1].content).highlights.length,
        points.length
      );
      return JSON.stringify({ lines });
    }
  );
  assert.equal(
    (await writer.generate(data, file, points)).split("\n").length,
    points.length
  );
  lines = lines.slice(0, 5);
  await assert.rejects(writer.generate(data, file, points), /未覆盖/);
});

test("音色缺失或无效时，在下载和调用编稿服务前阻止自动制作", async (t) => {
  const studio = createStudio({ dir: folder(t) });
  assert.equal(await studio({ action: "voiceAvailable" }), false);
  const [{ id }] = await studio({ action: "add", data });
  for (const voice of ["fengshen", "mixiaoquan", "../unknown"]) {
    await assert.rejects(
      studio({
        action: "approve",
        id,
        data: { auto: true, voice },
      }),
      /未找到(封神榜旁白|米小圈)模型|未知配音音色/
    );
  }
});

test(
  "独立搜片、跨重启复用片源与字幕、打开成片目录、本机选片",
  { skip: !fs.existsSync(ffmpeg) },
  async (t) => {
    const dir = folder(t);
    const sample = path.join(dir, "local.mp4");
    execFileSync(ffmpeg, [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=5",
      "-t",
      "1",
      sample,
    ]);
    let opened,
      picks = 0,
      downloads = 0;
    const page = "https://www.youtube.com/watch?v=abcdefghijk";
    const options = {
      dir,
      ffmpeg,
      open: async (file) => {
        opened = file;
      },
      choose: async () => {
        picks++;
        return sample;
      },
      sources: {
        search: async (site, title, episode, query) => {
          assert.deepEqual(
            [site, title, episode, query],
            ["youtube", "测试剧 EP03", "EP03", "测试剧 EP03"]
          );
          return [{ title: "测试剧", url: page }];
        },
        download: async (url, file) => {
          assert.equal(url, page);
          downloads++;
          fs.copyFileSync(sample, file);
          fs.writeFileSync(file + ".srt", "随片字幕");
          return file;
        },
      },
      writer: {
        check() {},
        generate: async (row, file) => fs.readFileSync(file, "utf8"),
      },
      render: async ({ script }) => ({
        name: require("crypto").randomUUID(),
        script,
      }),
    };
    let studio = createStudio(options);
    const [match] = await studio({
      action: "searchDrama",
      data: { site: "youtube", query: "测试剧 EP03", episode: "EP03" },
    });
    const [item] = await studio({
      action: "downloadDrama",
      data: { page: match.url, title: match.title },
    });
    assert.equal(item.title, match.title);
    assert.equal(item.hasSubtitle, true);
    assert.deepEqual(await studio({ action: "list" }), []);
    studio = createStudio(options);
    assert.deepEqual(await studio({ action: "downloads" }), [item]);
    await studio({ action: "openDownloads" });
    assert.equal(opened, path.join(dir, "downloads"));
    const [{ id }] = await studio({ action: "add", data });
    await assert.rejects(
      studio({ action: "approve", id, data: { localId: "../unknown" } }),
      /重新选择/
    );
    const [job] = await studio({
      action: "approve",
      id,
      data: { localId: item.id, auto: true, page },
    });
    assert.equal(job.result.script, "随片字幕");
    assert.equal(job.filename, item.name);
    assert.equal(picks, 0);
    await studio({ action: "folder", id });
    assert.equal(opened, path.join(dir, job.result.name));
    await studio({ action: "movie", id });
    assert.equal(opened, path.join(dir, job.result.name, "movie.mp4"));
    await studio({ action: "reset", id });
    assert.deepEqual(await studio({ action: "downloads" }), [item]);
    const picked = await studio({ action: "pickSource", id });
    const [local] = await studio({
      action: "approve",
      id,
      data: { localId: picked.id, page },
    });
    assert.equal(local.filename, "local.mp4");
    assert.equal(local.hasSubtitle, false);
    assert.equal(picks, 1);
    await studio({ action: "reset", id });
    await assert.rejects(
      studio({ action: "approve", id, data: { localId: picked.id, auto: true } }),
      /视频已保存，未找到可用字幕/
    );
    assert.equal((await studio({ action: "list" }))[0].status, "ready");
    await studio({ action: "reset", id });
    studio = createStudio({
      ...options,
      chooseSubtitle: async () => assert.fail("已选片源不应弹出字幕选择框"),
      recognize: async (source, dest) => {
        assert.equal(source, sample);
        fs.writeFileSync(dest, "识别字幕");
        return dest;
      },
    });
    const file = await studio({ action: "pickSource", id });
    const [automatic] = await studio({
      action: "approve",
      id,
      data: { localId: file.id, auto: true },
    });
    assert.equal(automatic.result.script, "识别字幕");
    assert.equal(picks, 2);
    assert.equal(downloads, 1);
  }
);

test("视频直链探测只检查文件头，识别格式并拒绝网页、超限响应", async () => {
  const { probeDirect } = require("../src/main/services/dramaDownload");
  const { Readable } = require("stream");
  const url = "https://example.org/%E5%89%A7%E9%9B%86.mov?signature=private";
  const get =
    (body, size = 1024) =>
    async () =>
      Object.assign(Readable.from([body.subarray(0, 5), body.subarray(5)]), {
        headers: { "content-length": String(size) },
      });
  const header = Buffer.from("000000146674797071742020", "hex");
  const info = await probeDirect(url, get(header));
  assert.equal(info.ext, "mov");
  assert.equal(info.title, "剧集");
  assert.equal(info.bytes, 1024);
  await assert.rejects(probeDirect(url, get(header, 9 * 1024 ** 3)), /8 GiB/);
  await assert.rejects(
    probeDirect(url, get(Buffer.from("<html>not a video"))),
    /直链/
  );
});
test("单集链接探测和下载不依赖选题，切换地址后旧探测失效", async (t) => {
  const dir = folder(t);
  const raw = "https://example.org/episode.mkv?signature=private";
  let count = 0;
  const studio = createStudio({
    dir,
    sources: {
      probe: async (page) => {
        assert.equal(page, "https://www.youtube.com/watch?v=tFHRV8--H9E");
        return { title: "第一集", height: 1080, ext: "mp4" };
      },
      download: async (page, file) => {
        count++;
        fs.writeFileSync(file, "test");
      },
    },
    probeDirect: async () => ({ title: "第二集", ext: "mkv" }),
    download: async (url, file) => {
      assert.equal(url, raw);
      count++;
      fs.writeFileSync(file, "test");
    },
  });
  const probe = async (page) =>
    (await studio({ action: "probeDrama", data: { page } }))[0];
  const save = (token) => studio({ action: "downloadDrama", data: { token } });
  const first = await probe("https://youtube.com/shorts/tFHRV8--H9E?list=abc");
  assert.equal(first.height, 1080);
  assert.equal(count, 0);
  assert.equal((await save(first.token))[0].title, "第一集");
  const second = await probe(raw);
  assert.ok(!JSON.stringify(second).includes("signature"));
  await assert.rejects(save(first.token), /重新探测/);
  const files = await save(second.token);
  assert.ok(files.some((f) => f.title === "第二集" && f.name.endsWith(".mkv")));
  assert.equal(count, 2);
  await assert.rejects(probe("http://example.org"), /HTTPS/);
});

test("本地音色独立检测，米小圈可单独部署", async (t) => {
  const studio = createStudio({
    dir: folder(t),
    qwen: { available: (id) => id === "mixiaoquan" },
  });
  assert.deepEqual(await studio({ action: "availableVoices" }), ["mixiaoquan"]);
});

test("姜小牙、铁头与李黎可独立加入旁白菜单", async (t) => {
  const ids = ["jiangxiaoya", "tietou", "lili"];
  const studio = createStudio({
    dir: folder(t),
    qwen: { available: (id) => ids.includes(id) },
  });
  assert.deepEqual(await studio({ action: "availableVoices" }), ids);
});

test("天龙八部与唐伯虎音色按本机部署情况进入旁白菜单", async (t) => {
  const ids = ["qiaofeng", "duanyu", "xuzhu", "wangyuyan", "tangbohu"];
  const studio = createStudio({
    dir: folder(t),
    qwen: { available: (id) => ids.includes(id) },
  });
  assert.deepEqual(await studio({ action: "availableVoices" }), ids);
});

test("试听按音色读取样音，拒绝未知或未部署的音色", async (t) => {
  const dir = folder(t);
  const { localVoice } = require("../src/main/services/dramaVoice");
  const { preview } = localVoice(dir, "");
  fs.mkdirSync(path.join(dir, "voices", "qiaofeng"), { recursive: true });
  fs.writeFileSync(path.join(dir, "demo.wav"), "demo");
  fs.writeFileSync(path.join(dir, "voices/qiaofeng/preview.wav"), "sample");
  const studio = createStudio({
    dir,
    qwen: { preview, available: (id) => ["fengshen", "qiaofeng"].includes(id) },
  });
  const play = (voice) => studio({ action: "previewVoice", data: { voice } });
  assert.equal((await play("fengshen")).toString(), "demo");
  assert.equal((await play("qiaofeng")).toString(), "sample");
  await assert.rejects(play("../unknown"), /未知配音音色/);
  await assert.rejects(play("duanyu"), /未找到段誉/);
});

test("紫薇、白娘子、容嬷嬷、刘姥姥、小美和小帅的试听使用各自的音色编号", async (t) => {
  const ids = ["ziwei", "bainiangzi", "rongmomo", "liulaolao", "xiaomei", "xiaoshuai"];
  const studio = createStudio({
    dir: folder(t),
    qwen: { available: (id) => ids.includes(id), preview: (id) => id },
  });
  assert.deepEqual(await studio({ action: "availableVoices" }), ids);
  for (const voice of ids) {
    assert.equal(await studio({ action: "previewVoice", data: { voice } }), voice);
  }
});
