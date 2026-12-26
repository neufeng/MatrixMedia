const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"),
  path = require("path"),
  os = require("os");
const { execFileSync } = require("child_process");
const { createShortDrama } = require("../src/main/services/shortDrama");
const {
  localVoice,
  resolveVoiceHome,
} = require("../src/main/services/dramaVoice");
const ffmpeg =
  process.env.FFMPEG_PATH || path.resolve(".mm-youtube/bin/ffmpeg");
const real = process.env.SHORT_DRAMA_REAL === "1";
const seed = {
  id: "",
  title: "客栈的雨",
  style: "国风",
  idea: "掌柜和伙计打赌",
  ratio: "9:16",
  volume: 10,
  music: "",
  musicName: "",
  writer: "a",
  artist: "a",
  useRef: true,
  cast: [
    { id: "a", voice: "qiaofeng", name: "掌柜", look: "蓝衣" },
    { id: "b", voice: "bainiangzi", name: "夫人", look: "白衣" },
  ],
  shots: [],
};
const lines = [
  { role: "掌柜", scene: "推开窗户", text: "雨停了，咱们开门吧。" },
  {
    role: "夫人",
    scene: "窗外雨落",
    text: "官人，你再仔细听听。",
    motion: "pan",
  },
];
function fixture(t, opt = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "short-test-"));
  if (!real) t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const provider = {
    name: "mock",
    id: "a",
    apiKey: "secret",
    baseURL: "https://api.x.ai/v1",
    model: "text-test",
    imageModel: "image-test",
  };
  const aiStore = {
    list: () => ({ providers: [provider] }),
    resolve: () => provider,
  };
  const handle = createShortDrama({
    dir,
    ffmpeg,
    aiStore,
    chat: async (x) => {
      assert(!x.messages[1].content.includes("qiaofeng"));
      return JSON.stringify(lines);
    },
    ...opt,
  });
  return {
    dir,
    call: (op, project = seed, args = {}) =>
      handle({ op, project, ...args }, real ? console.log : undefined),
  };
}
test("剧本、角色与项目隔离，非法角色、路径和旧版本不能覆盖项目", async (t) => {
  const { call } = fixture(t);
  assert(!JSON.stringify(await call("init")).includes("secret"));
  const p = await call("write");
  assert.deepEqual(
    p.shots.map((s) => s.role),
    ["a", "b"]
  );
  const copy = await call("duplicate", p);
  assert.notEqual(copy.id, p.id);
  assert.equal(copy.shots.length, 0);
  assert.deepEqual(copy.cast, p.cast);
  await assert.rejects(call("load", seed, { key: "../foo" }));
  await assert.rejects(call("save", { ...p, music: "../foo" }));
  await assert.rejects(call("save", { ...p, cast: [p.cast[0]] }));
  await call("save", p);
  await assert.rejects(call("save", p), /项目已更新/);
  const broken = fixture(t, {
    chat: async () => JSON.stringify([{ ...lines[0], role: "陌生人" }]),
  });
  await assert.rejects(broken.call("write"), /第 1 镜/);
});
test(
  "双角色配音、参考生图、断点续做、导入、字幕混音与两种画幅",
  { skip: !fs.existsSync(ffmpeg) },
  async (t) => {
    const cmd = (...args) =>
      execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-y", ...args]);
    const calls = [],
      images = [];
    let fail = true;
    const qwen = real
      ? localVoice(
          resolveVoiceHome(path.resolve(".mm-youtube")),
          path.resolve("scripts/drama/narrate.py")
        )
      : {
          available: () => true,
          generate: async (cwd, rows, notify, voice) => {
            calls.push(voice);
            rows.forEach((_, i) =>
              cmd(
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=420:duration=1.24",
                "-ar",
                "24000",
                path.join(cwd, i + ".wav")
              )
            );
          },
        };
    const { dir, call } = fixture(t, {
      qwen,
      video: async ({ folder, shot }) => {
        const clip = require("crypto").randomUUID();
        cmd(
          "-f",
          "lavfi",
          "-i",
          "testsrc2=s=240x320:r=25:d=3",
          "-f",
          "lavfi",
          "-i",
          "sine=frequency=900:duration=3",
          "-c:v",
          "libx264",
          "-c:a",
          "aac",
          path.join(folder, clip + ".motion.mp4")
        );
        return clip;
      },
      choose: async (music) => path.join(dir, music ? "tone.wav" : "img.jpg"),
      image: async (params) => {
        images.push(params);
        if (fail && images.length === 3) throw Error("模拟配额不足");
        return "test";
      },
      saveImage: async () => path.join(dir, "img.jpg"),
    });
    cmd(
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=640x640",
      "-frames:v",
      "1",
      path.join(dir, "img.jpg")
    );
    cmd(
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=240:duration=1",
      path.join(dir, "tone.wav")
    );
    let p = await call("write");
    p = await call("portrait", p, { role: "a" });
    p = await call("music", p);
    await assert.rejects(call("fill", p), /配额/);
    p = await call("load", seed, { key: p.id });
    assert(p.shots[0].image && !p.shots[1].image);
    assert.match(images[1].reference, /^data:image\/jpeg/);
    assert.equal(images[2].reference, undefined);
    fail = false;
    p = await call("fill", p);
    assert.equal(images.length, 4);
    const shot = p.shots[1].id;
    p = await call("import", p, { shot });
    await assert.rejects(call("picture", p, { shot }), /解锁/);
    p = await call("listen", p, { shot });
    assert((await call("audio", seed, { key: p.id, shot })).length > 1000);
    for (const ratio of ["9:16", "16:9"]) {
      p = await call("render", { ...p, ratio });
      const out = await call("output", seed, { key: p.id });
      assert(fs.existsSync(out.cover));
      const { stderr } = require("child_process").spawnSync(
        ffmpeg,
        ["-i", out.filePath, "-f", "null", "-"],
        { encoding: "utf8" }
      );
      assert(stderr.includes(ratio === "9:16" ? "1080x1920" : "1920x1080"));
      assert(stderr.includes("Audio: aac"));
      assert(p.output.seconds > 2);
      if (real) console.log(out.filePath, p.output.seconds);
    }
    assert.equal(images.length, 4);
    await assert.rejects(call("animate", p, { shot }), /本地图片不会上传/);
    p.shots[0].dynamic = true;
    await assert.rejects(call("render", p), /动态镜头/);
    p = await call("animateAll", p);
    assert(p.shots[0].clip);
    p.shots[0].offset = 40;
    p.shots[0].closeUp = true;
    p = await call("render", p);
    assert(!p.output.stale);
    p.shots[0].action = "转身";
    await assert.rejects(call("render", p), /动态镜头/);
    if (!real) assert.deepEqual(calls, ["bainiangzi", "qiaofeng"]);
  }
);

test("视频轮询在下载中断后复用任务，凭证不随下载发送", async (t) => {
  const { generateVideo } = require("../src/main/services/shortDramaVideo");
  const { dir } = fixture(t);
  const shot = { image: "frame", action: "抬头", text: "好消息" };
  fs.writeFileSync(path.join(dir, "frame.jpg"), "image");
  let submits = 0,
    downloads = 0;
  const invoke = () =>
    generateVideo(
      {
        folder: dir,
        shot,
        provider: { baseURL: "https://api.x.ai/v1", id: "grok", apiKey: "KEY" },
        model: "video",
        ratio: "9:16",
        seconds: 3.4,
        notify: () => {},
      },
      {
        request: async (req) => {
          if (req.method === "POST") {
            submits++;
            assert.equal(req.data.duration, 4);
            assert.equal(req.data.generate_audio, true);
            assert(!req.data.reference_audios);
            return { data: { request_id: "r1" } };
          }
          if (req.url.endsWith("/videos/r1"))
            return {
              data: {
                status: "done",
                video: { url: "https://vidgen.x.ai/test.mp4" },
              },
            };
          assert(!req.headers);
          if (++downloads === 1) throw Error("offline");
          return { data: Buffer.from("0000ftyp0000") };
        },
      },
      async () => {}
    );
  await assert.rejects(invoke(), /继续下载/);
  const clip = await invoke();
  assert.equal(await invoke(), clip);
  assert.equal(submits, 1);
  assert.equal(downloads, 2);
});
test("口型时间轴校正开头静音，拒绝无声源", () => {
  const { align } = require("../src/main/services/shortDramaSync");
  const audio = Buffer.alloc(32000);
  for (let i = 800; i < 14800; i++)
    audio.writeInt16LE(Math.round(Math.sin(i * 0.13) * 9000), i * 2);
  const points = align(Buffer.concat([Buffer.alloc(9600), audio]), audio);
  assert(Math.abs(points[0][0] - points[0][1] - 0.3) < 0.025);
  assert(
    points.slice(1).every(([x, y], i) => x > points[i][0] && y > points[i][1])
  );
  assert.throws(() => align(Buffer.alloc(32000), audio), /对白/);
});

test("删除本集清理历次成片和临时目录，保留外部文件与下一集", async (t) => {
  const { dir, call } = fixture(t);
  const p = await call("save");
  const folder = path.join(dir, p.id);
  const external = path.join(dir, "original.wav");
  fs.writeFileSync(external, "original");
  const music = require("crypto").randomUUID();
  fs.copyFileSync(external, path.join(folder, music + ".music"));
  const saved = await call("save", { ...p, music });
  const next = await call("duplicate", saved);
  for (const name of [
    "old.mp4",
    "shot.motion.mp4",
    "voice.wav",
    "old.cover.jpg",
    "task.job.json",
  ])
    fs.writeFileSync(path.join(folder, name), "cache");
  fs.mkdirSync(path.join(folder, "render-tmp"));
  fs.writeFileSync(path.join(folder, "render-tmp", "clip.mp4"), "temp");
  if (process.platform !== "win32")
    fs.symlinkSync(dir, path.join(folder, "render-tmp", "link"));
  const remove = (key, updated) => call("delete", null, { key, updated });
  for (const key of ["", undefined, "..", "../" + p.id])
    await assert.rejects(remove(key, saved.updated));
  await assert.rejects(remove(p.id, p.updated), /项目已更新/);
  await assert.rejects(remove(p.id), /项目已更新/);
  assert.ok(fs.existsSync(path.join(folder, "old.mp4")));
  await remove(p.id, saved.updated);
  assert.ok(!fs.existsSync(folder));
  assert.equal(fs.readFileSync(external, "utf8"), "original");
  assert.equal(
    fs.readFileSync(path.join(dir, next.id, music + ".music"), "utf8"),
    "original"
  );
  assert.deepEqual(
    (await call("init")).list.map((x) => x.id),
    [next.id]
  );
  await assert.rejects(call("save", saved));
  assert.ok(!fs.existsSync(folder));
});

test("短剧生成期间拒绝删除，且不跟随项目目录链接", async (t) => {
  let finish;
  const { call, dir } = fixture(t, {
    chat: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  const p = await call("save");
  const writing = call("write", p);
  await assert.rejects(
    call("delete", null, { key: p.id, updated: p.updated }),
    /正忙/
  );
  finish(JSON.stringify(lines));
  const saved = await writing;
  if (process.platform !== "win32") {
    const folder = path.join(dir, p.id);
    fs.renameSync(folder, folder + "-real");
    fs.symlinkSync(folder + "-real", folder);
    await assert.rejects(
      call("delete", null, { key: p.id, updated: saved.updated }),
      /目录/
    );
    assert.ok(fs.existsSync(path.join(folder, "project.json")));
  }
});
