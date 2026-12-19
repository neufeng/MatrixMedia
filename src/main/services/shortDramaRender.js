const fs = require("fs");
const path = require("path");
const { randomUUID, createHash } = require("crypto");
const run = require("util").promisify(require("child_process").execFile);
const { subtitles, speak } = require("./dramaRender");
const { timingFilter } = require("./shortDramaSync");
const { voiceKey } = require("../../shared/shortDrama");

function track(folder, p, s) {
  return path.join(
    folder,
    createHash("sha256").update(voiceKey(p, s)).digest("hex") + ".wav"
  );
}
async function media(ffmpeg, cwd, args) {
  return run(ffmpeg, ["-nostdin", "-y", "-loglevel", "error", ...args], {
    cwd,
    encoding: "buffer",
    timeout: 180000,
    maxBuffer: 4 * 1024 * 1024,
  });
}
async function prepare(
  { folder, p, ffmpeg, qwen, notify },
  shots,
  force = false
) {
  const tasks = new Map();
  for (const s of shots) {
    const voice = p.cast.find((c) => c.id === s.role).voice;
    const target = track(folder, p, s);
    if (!s.text)
      throw Error("请填写第 " + (p.shots.indexOf(s) + 1) + " 镜台词");
    if (!force && fs.existsSync(target)) continue;
    if (voice !== "tingting" && !qwen.available(voice))
      throw Error("请先部署角色音色或切换音色");
    if (!tasks.has(voice)) tasks.set(voice, new Map());
    tasks.get(voice).set(target, s);
  }
  // 每种音色只加载一次模型。相同音色与台词共享缓存。
  for (const [voice, items] of tasks) {
    const cwd = fs.mkdtempSync(path.join(folder, "speech-"));
    try {
      const lines = [...items.values()];
      if (voice !== "tingting") {
        try {
          await qwen.generate(cwd, lines, notify, voice, ffmpeg);
        } catch (err) {
          // 配音进程按同一音色编号，错误提示需还原到整集分镜。
          throw Error(
            err.message.replace(/第 (\d+) 句/, (label, n) =>
              lines[n - 1]
                ? "第 " + (p.shots.indexOf(lines[n - 1]) + 1) + " 镜"
                : label
            )
          );
        }
      }
      for (const [i, s] of lines.entries()) {
        if (voice === "tingting") {
          notify("系统配音 " + (i + 1) + " / " + lines.length);
          await speak(cwd, s.text);
          await media(ffmpeg, cwd, [
            "-i",
            "voice.aiff",
            "-ar",
            "24000",
            "-ac",
            "1",
            i + ".wav",
          ]);
        }
        fs.renameSync(path.join(cwd, i + ".wav"), track(folder, p, s));
      }
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  }
}
function camera(motion, frames, w, h) {
  const t = "on/" + (frames - 1);
  const zoom = {
    push: "1+0.09*" + t,
    pull: "1.09-0.09*" + t,
    pan: "1.12",
    still: "1",
  }[motion];
  const x = motion === "pan" ? "(iw-iw/zoom)*" + t : "(iw-iw/zoom)/2";
  return (
    "scale=" +
    w * 2 +
    ":" +
    h * 2 +
    ":force_original_aspect_ratio=increase,crop=" +
    w * 2 +
    ":" +
    h * 2 +
    ",setsar=1,zoompan=z='" +
    zoom +
    "':x='" +
    x +
    "':y='(ih-ih/zoom)/2':s=" +
    w +
    "x" +
    h +
    ":fps=25:d=" +
    frames +
    ",format=yuv420p"
  );
}
async function assemble({ folder, p, ffmpeg, notify }) {
  const cwd = fs.mkdtempSync(path.join(folder, "render-"));
  const encode = (args) => media(ffmpeg, cwd, args);
  const portrait = p.ratio === "9:16";
  const [w, h] = portrait ? [1080, 1920] : [1920, 1080];
  const font = "/System/Library/Fonts/STHeiti Medium.ttc";
  const output = randomUUID();
  let total = 0;
  try {
    if (fs.existsSync(font)) {
      fs.mkdirSync(path.join(cwd, "fonts"));
      fs.symlinkSync(font, path.join(cwd, "fonts", "Heiti.ttc"));
    }
    for (const [i, s] of p.shots.entries()) {
      notify("合成分镜 " + (i + 1) + " / " + p.shots.length);
      const audio = track(folder, p, s);
      const { stdout } = await encode([
        "-i",
        audio,
        "-ar",
        "24000",
        "-ac",
        "1",
        "-f",
        "s16le",
        "pipe:1",
      ]);
      const seconds = stdout.length / 48000;
      if (seconds < 0.2 || seconds > 8.01 || !stdout.some((x) => x))
        throw Error("第 " + (i + 1) + " 镜配音为空或超过 8 秒，请调整台词");
      const frames = Math.ceil((seconds + 0.24) * 25);
      total += frames;
      fs.writeFileSync(
        path.join(cwd, "line.ass"),
        subtitles(s.text, frames, false, portrait)
      );
      let input = path.join(folder, s.image + ".jpg");
      let visual = camera(s.motion, frames, w, h);
      if (s.dynamic) {
        if (!s.clip) throw Error("第 " + (i + 1) + " 镜还未生成动作视频");
        input = path.join(folder, s.clip + ".motion.mp4");
        let timing = "setpts=PTS-STARTPTS,fps=25";
        if (s.sync !== false) {
          const pcm = async (file) =>
            (
              await encode([
                "-protocol_whitelist",
                "file",
                "-i",
                file,
                "-map",
                "0:a:0",
                "-t",
                "16",
                "-ar",
                "16000",
                "-ac",
                "1",
                "-f",
                "s16le",
                "pipe:1",
              ])
            ).stdout;
          try {
            timing = timingFilter(
              await pcm(input),
              await pcm(audio),
              s.offset || 0
            );
          } catch (e) {
            throw Error(
              "第 " + (i + 1) + " 镜无法对齐对白，检查视频音轨或关闭口型对齐"
            );
          }
        }
        visual =
          timing +
          (s.closeUp ? ",crop=iw*0.73:ih*0.73:iw*0.135:ih*0.015" : "") +
          ",scale=" +
          w +
          ":" +
          h +
          ":force_original_aspect_ratio=increase,crop=" +
          w +
          ":" +
          h +
          ",setsar=1,format=yuv420p,tpad=stop_mode=clone:stop_duration=10";
      }
      const vf =
        visual +
        ",ass=line.ass" +
        (fs.existsSync(font) ? ":fontsdir=fonts" : "");
      await encode([
        "-protocol_whitelist",
        "file",
        "-i",
        input,
        "-i",
        audio,
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-vf",
        vf,
        "-af",
        "apad",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-t",
        String(frames / 25),
        "-c:v",
        "libx264",
        "-threads",
        "4",
        "-preset",
        "veryfast",
        "-c:a",
        "pcm_s16le",
        i + ".mkv",
      ]);
    }
    notify("合并分镜与混音");
    fs.writeFileSync(
      path.join(cwd, "list.txt"),
      p.shots.map((_, i) => "file " + i + ".mkv").join("\n")
    );
    const args = ["-f", "concat", "-safe", "1", "-i", "list.txt"];
    if (p.music && p.volume) {
      args.push(
        "-stream_loop",
        "-1",
        "-i",
        path.join(folder, p.music + ".music"),
        "-filter_complex",
        "[1:a]volume=" +
          p.volume / 100 +
          ",afade=t=out:st=" +
          Math.max(0, total / 25 - 1) +
          ":d=1[bg];[0:a][bg]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[mix]",
        "-map",
        "0:v",
        "-map",
        "[mix]"
      );
    }
    await encode([
      ...args,
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-movflags",
      "+faststart",
      "movie.mp4",
    ]);
    await encode(["-i", "movie.mp4", "-frames:v", "1", "cover.jpg"]);
    for (const [from, to] of [
      ["cover.jpg", ".cover.jpg"],
      ["movie.mp4", ".mp4"],
    ])
      fs.renameSync(path.join(cwd, from), path.join(folder, output + to));
    return {
      id: output,
      seconds: total / 25,
      title: p.title,
      created: Date.now(),
    };
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}
module.exports = { track, prepare, assemble, media };
