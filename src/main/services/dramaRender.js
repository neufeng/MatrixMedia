const fs = require("fs");
const path = require("path");
const run = require("util").promisify(require("child_process").execFile);
const { randomUUID } = require("crypto");

function parseScript(script) {
  if (typeof script !== "string" || script.length > 16000)
    throw Error("解说稿过长");
  const lines = script
    .trim()
    .split(/\r?\n/)
    .filter((x) => x.trim());
  if (!lines.length || lines.length > 100) throw Error("请输入 1～100 行解说");
  return lines.map((line, index) => {
    const match = line
      .trim()
      .match(/^(\d{1,5}(?:\.\d{1,3})?)\s*[|｜]\s*(.{1,50})$/u);
    if (!match || !match[2].trim())
      throw Error(
        "第 " + (index + 1) + " 行请填写 原片秒数|解说词（最多 50 字）"
      );
    return { start: Number(match[1]), text: match[2].trim() };
  });
}
// 长句按标点拆成依次出现的单行字幕。时间与 25 fps 画面帧对齐。
function captionParts(text) {
  const chars = Array.from(text.replace(/[{}\\\r\n]/g, " ").trim());
  const parts = [];
  while (chars.length > 22) {
    const middle = Math.ceil(chars.length / Math.ceil(chars.length / 22));
    let cut = middle;
    for (let n = 0; n <= 6; n++) {
      const at = [middle - n, middle + n].find(
        (i) =>
          i >= 8 &&
          i <= 22 &&
          chars.length - i >= 7 &&
          /[，。？！；、,!?]/.test(chars[i - 1])
      );
      if (at) {
        cut = at;
        break;
      }
    }
    parts.push(chars.splice(0, cut).join(""));
  }
  parts.push(chars.join(""));
  return parts;
}
function subtitles(text, frames, cover = false, portrait = false) {
  const parts = cover
    ? [
        text
          .replace(/[{}\\\r\n]/g, " ")
          .match(/.{1,17}/gu)
          .join("\\N"),
      ]
    : captionParts(text);
  const total = parts.join("").length;
  let used = 0;
  const time = () =>
    "0:00:" +
    (Math.round((frames * used) / total) / 25).toFixed(2).padStart(5, "0");
  const events = parts
    .map((part) => {
      const start = time();
      used += part.length;
      return `Dialogue: 0,${start},${time()},Main,,0,0,0,,${part}`;
    })
    .join("\n");
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${portrait ? 1080 : 1920}
PlayResY: ${portrait ? 1920 : 1080}
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Main,Heiti SC,${
    cover ? 84 : portrait ? 44 : 46
  },&H00FFFFFF,&H00FFFFFF,&H00111111,&H00000000,-1,0,0,0,100,100,0,0,1,2,1,2,80,80,${
    cover ? 110 : portrait ? 275 : 42
  },1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events}
`;
}
async function speak(cwd, text) {
  if (process.platform !== "darwin")
    throw Error("当前内置配音需要 macOS 中文语音");
  fs.writeFileSync(path.join(cwd, "line.txt"), text);
  await run(
    "/usr/bin/say",
    ["-v", "Tingting", "-r", "205", "-o", "voice.aiff", "-f", "line.txt"],
    { cwd, timeout: 60000 }
  );
}
async function render({
  dir,
  row,
  script,
  ffmpeg,
  notify = () => {},
  softenSubs = false,
  synthesize = speak,
  voice = "tingting",
  generateVoice,
}) {
  const lines = parseScript(script);
  const cwd = fs.mkdtempSync(path.join(dir, ".render-"));
  const name = randomUUID();
  const dest = path.join(dir, name);
  const encode = (args) =>
    run(ffmpeg, ["-nostdin", "-v", "error", "-xerror", "-y", ...args], {
      cwd,
      timeout: 180000,
      encoding: "buffer",
    });
  const timeline = [];
  let total = 0,
    voiced = 0;
  try {
    const font = "/System/Library/Fonts/STHeiti Medium.ttc";
    const fonts = fs.existsSync(font) ? ":fontsdir=fonts" : "";
    if (fonts) {
      fs.mkdirSync(path.join(cwd, "fonts"));
      fs.symlinkSync(font, path.join(cwd, "fonts", "Heiti.ttc"));
    }
    if (generateVoice) await generateVoice(cwd, lines, notify);
    for (const [i, line] of lines.entries()) {
      notify(
        (generateVoice ? "正在剪辑 · " : "正在配音和剪辑 · ") +
          (i + 1) +
          " / " +
          lines.length
      );
      if (!generateVoice) await synthesize(cwd, line.text);
      const audio = generateVoice ? i + ".wav" : "voice.aiff";
      const { stdout: pcm } = await encode([
        "-i",
        audio,
        "-ac",
        "1",
        "-ar",
        "16000",
        "-f",
        "s16le",
        "pipe:1",
      ]);
      const duration = pcm.length / 32000;
      if (duration < 0.4 || duration > 16)
        throw Error("第 " + (i + 1) + " 句配音长度异常，请调整句长");
      // 20 毫秒窗口估算有效语音，排除静音。
      let speech = 0;
      for (let p = 0; p + 640 <= pcm.length; p += 640) {
        let power = 0;
        for (let k = p; k < p + 640; k += 2) power += pcm.readInt16LE(k) ** 2;
        if (power / 320 > 100 ** 2) speech += 0.02;
      }
      const frames = Math.ceil(Math.max(2, duration) * 25);
      if (frames > 200)
        throw Error(
          "第 " + (i + 1) + " 句配音超过 8 秒，请拆成两句并分别指定时间码"
        );
      fs.writeFileSync(
        path.join(cwd, "line.ass"),
        subtitles(line.text, frames)
      );
      // 只对明确选中的双语硬字幕片源，在下方字形周围做局部柔化。
      const soften = softenSubs
        ? "split=2[main][bottom];[bottom]crop=1920:216:0:744,scale=960:108,split=3[base][clean][letters];" +
          "[letters]lutyuv=y='if(gt(val,165),255,0)',dilation,dilation,dilation,dilation,gblur=sigma=2[mask];" +
          "[clean]gblur=sigma=10:sigmaV=18[blur];[base][blur][mask]maskedmerge=planes=1,scale=1920:216[strip];" +
          "[main][strip]overlay=0:744:shortest=1,"
        : "";
      const graph = `[0:v]fps=25,scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p,trim=end_frame=${frames},setpts=PTS-STARTPTS,${soften}ass=line.ass${fonts}[out]`;
      await encode([
        "-protocol_whitelist",
        "file",
        "-ss",
        String(line.start),
        "-t",
        String(frames / 25 + 0.2),
        "-i",
        row.source,
        "-i",
        audio,
        "-filter_complex",
        graph,
        "-map",
        "[out]",
        "-map",
        "1:a",
        "-af",
        "apad",
        "-ar",
        "48000",
        "-ac",
        "1",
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
        "-progress",
        "pipe:1",
        i + ".mkv",
      ]).then(({ stdout }) => {
        const count = Number(
          [...stdout.toString().matchAll(/^frame=(\d+)/gm)].pop()?.[1]
        );
        if (count !== frames)
          throw Error("第 " + (i + 1) + " 行素材不足，请检查时间码");
      });
      timeline.push({
        ...line,
        sourceSeconds: frames / 25,
        outputStart: total,
        seconds: frames / 25,
        speech,
      });
      total += frames / 25;
      voiced += speech;
    }
    notify("正在检查旁白、合并成片和制作封面");
    if (voiced <= total / 2)
      throw Error("有效旁白未超过 50%，请增加解说或合并短句");
    fs.writeFileSync(
      path.join(cwd, "parts.txt"),
      lines.map((_, i) => "file " + i + ".mkv").join("\n")
    );
    await encode([
      "-f",
      "concat",
      "-safe",
      "1",
      "-i",
      "parts.txt",
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-movflags",
      "+faststart",
      "movie.mp4",
    ]);
    // 重编码预览，避免复制 B 帧导致结尾超过 30 秒。
    await encode([
      "-i",
      "movie.mp4",
      "-t",
      "30",
      "-c:v",
      "libx264",
      "-threads",
      "4",
      "-preset",
      "veryfast",
      "-c:a",
      "aac",
      "intro.mp4",
    ]);
    fs.writeFileSync(
      path.join(cwd, "cover.ass"),
      subtitles(
        (row.title + " " + (row.angle || row.episode)).slice(0, 34),
        25,
        true
      )
    );
    await encode([
      "-protocol_whitelist",
      "file",
      "-ss",
      String(lines[0].start),
      "-i",
      row.source,
      "-vf",
      "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,eq=brightness=-0.07,drawbox=x=0:y=ih*0.69:w=iw:h=ih*0.31:color=0x101c2b:t=fill,ass=cover.ass" +
        fonts,
      "-frames:v",
      "1",
      "cover.jpg",
    ]);
    fs.mkdirSync(dest);
    for (const file of ["movie.mp4", "intro.mp4", "cover.jpg"])
      fs.renameSync(path.join(cwd, file), path.join(dest, file));
    fs.writeFileSync(
      path.join(dest, "timeline.json"),
      JSON.stringify(timeline, null, 2)
    );
    return {
      name,
      voice,
      softenSubs,
      seconds: Number(total.toFixed(2)),
      ratio: Math.round((100 * voiced) / total),
      script,
    };
  } catch (error) {
    fs.rmSync(dest, { recursive: true, force: true });
    throw error;
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}
module.exports = { render, parseScript, captionParts, subtitles, speak };
