const fs = require("fs");
const path = require("path");
const os = require("os");
const run = require("util").promisify(require("child_process").execFile);

// 按半秒计算亮度变化和音量。跳过上下黑边与硬字幕区，不保存原图和音频。
function signals(frames, audio) {
  const stride = 48 * 27,
    samples = 4000;
  const motion = [],
    volume = [];
  for (let i = 0; i + stride <= frames.length; i += stride) {
    let delta = 0;
    if (i)
      for (let j = 48 * 4; j < 48 * 19; j++)
        delta += Math.abs(frames[i + j] - frames[i - stride + j]);
    motion.push(delta / (15 * 48));
    let energy = 0;
    const offset = (motion.length - 1) * samples * 2;
    for (
      let j = offset;
      j + 1 < Math.min(audio.length, offset + samples * 2);
      j += 2
    )
      energy += audio.readInt16LE(j) ** 2;
    volume.push(Math.sqrt(energy / samples));
  }
  const normalize = (values) => {
    const ordered = [...values].sort((a, b) => a - b);
    const low = ordered[Math.floor(values.length * 0.3)] || 0;
    const high = ordered[Math.floor(values.length * 0.96)] || 0;
    return values.map((v) =>
      Math.max(0, Math.min(1, (v - low) / Math.max(1, high - low)))
    );
  };
  const loud = normalize(volume),
    change = normalize(motion);
  return change.map((v, i) => [Math.round(v * 100), Math.round(loud[i] * 100)]);
}
function select(rows, track) {
  const duration = track.length / 2;
  const usable = rows.filter(
    ([s, t]) =>
      s >= 0 &&
      s <= duration - 8 &&
      t.trim().length >= 2 &&
      !/片尾曲|片头曲|演职员|出品人|字幕组|片尾字幕|发行许可|制作公司|联合出品|备案号|总导演|演唱[:：]/.test(
        t
      )
  );
  if (duration < 300) return null;
  if (
    !usable.length ||
    usable[0][0] > duration * 0.2 ||
    usable.at(-1)[0] < duration * 0.8
  )
    throw Error("字幕没有覆盖整集，请补充完整字幕或重新识别");
  const begin = usable[0][0],
    end = usable.at(-1)[0];
  const span = (end - begin + 1) / 8;
  const groups = Array.from({ length: 8 }, () => []);
  for (const [start, raw] of usable) {
    const text = raw.replace(/\s+/g, " ").trim();
    const part = Math.min(7, Math.floor((start - begin) / span));
    const region = track.slice(start * 2, start * 2 + 10);
    const peak = (k) =>
      (region.reduce((sum, x) => sum + x[k], 0) / region.length) * 0.6 +
      Math.max(...region.map((x) => x[k])) * 0.4;
    const movement = peak(0),
      sound = peak(1);
    const reversal =
      /竟然|居然|原来|没想到|真相|其实|难道|认出|真的是|不会忘|想起来|明明|却|后悔|背叛|不可能/.test(
        text
      );
    const conflict =
      /救|死|凶手|不准|别动|报仇|危险|报复|欺骗|伤害|失踪|害怕|放开|阻止|不要|威胁|误会|奸细|绝对|凭什么|为什么|为何|不许|[！？!?]/.test(
        text
      );
    const score = Math.round(
      movement * 0.32 +
        sound * 0.23 +
        Math.min(
          45,
          (reversal ? 26 : 0) +
            (conflict ? 18 : 0) +
            Math.min(12, text.length * 0.65)
        )
    );
    groups[part].push({
      start,
      text,
      part: part + 1,
      score,
      tag: reversal
        ? "转折"
        : conflict
        ? "冲突"
        : movement > sound
        ? "画面变化"
        : "声音峰值",
    });
  }
  // 追逐、打斗等无对白段也可入选，保留前后对白线索，避免把音量本身当作剧情。
  for (let i = 1; i < usable.length; i++) {
    const [before, lead] = usable[i - 1],
      [after, follow] = usable[i];
    if (after - before < 14 || after - before > 90) continue;
    let best = 0,
      time;
    for (let start = before + 4; start <= after - 6; start++) {
      const window = track.slice(start * 2, start * 2 + 8);
      const strength =
        window.reduce(
          (n, [motion, volume]) => n + motion * 0.65 + volume * 0.35,
          0
        ) / window.length;
      if (strength > best) {
        best = strength;
        time = start;
      }
    }
    if (best >= 55) {
      const part = Math.min(7, Math.floor((time - begin) / span));
      groups[part].push({
        start: time,
        part: part + 1,
        tag: "无对白高峰",
        text: "前后对白：" + lead.slice(0, 32) + " → " + follow.slice(0, 32),
        score: Math.round(best),
      });
    }
  }
  const chosen = [];
  const seen = new Set();
  for (const [i, group] of groups.entries()) {
    const limit = i % 2 === 0 ? 6 : 5;
    const sorted = group.sort((a, b) => b.score - a.score);
    for (const gap of [Math.min(25, span / 9), 9]) {
      for (const point of sorted) {
        if (chosen.filter((x) => x.part === i + 1).length >= limit) break;
        if (
          seen.has(point.text) ||
          chosen.some((x) => Math.abs(x.start - point.start) < Math.max(gap, 8))
        )
          continue;
        chosen.push(point);
        seen.add(point.text);
      }
    }
  }
  if (
    chosen.length < 32 ||
    groups.some((_, i) => chosen.filter((x) => x.part === i + 1).length < 3)
  )
    throw Error(
      "全片有效看点不足，部分时段缺少字幕，请检查时间轴或改用手动编稿"
    );
  return chosen.sort((a, b) => a.start - b.start);
}
async function analyze(row, file, ffmpeg, notify, dir) {
  if (fs.statSync(file).size > 2e6) throw Error("字幕超过 2 MB");
  const rows = require("./dramaScript")
    .cues(fs.readFileSync(file, "utf8"))
    .sort((a, b) => a[0] - b[0]);
  if (!/^[a-f0-9]{64}$/.test(row.digest)) throw Error("请重新定稿以校验素材");
  const cache = path.join(dir, "drama-" + row.digest + ".signals.json");
  let track;
  if (fs.existsSync(cache))
    try {
      track = JSON.parse(fs.readFileSync(cache, "utf8"));
    } catch {}
  if (!track) {
    notify("正在扫描全集画面变化和声音峰值，请保持应用运行");
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "drama-scan-"));
    try {
      const frame = path.join(tmp, "video"),
        audio = path.join(tmp, "audio");
      const input = [
        "-nostdin",
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        "-i",
        row.source,
      ];
      const args = [
        "-progress",
        "pipe:1",
        "-vf",
        "fps=2,scale=48:27,format=gray",
        "-an",
        "-f",
        "rawvideo",
        frame,
      ];
      try {
        const job = run(
          ffmpeg,
          [
            ...input,
            ...args,
            "-vn",
            "-ac",
            "1",
            "-ar",
            "8000",
            "-f",
            "s16le",
            audio,
          ],
          { timeout: 5400000, maxBuffer: 8e6 }
        );
        let last = 0;
        require("readline")
          .createInterface({ input: job.child.stdout })
          .on("line", (line) => {
            if (line.startsWith("out_time=") && Date.now() - last > 1000) {
              notify("正在扫描全集 · 已分析至 " + line.slice(9, 17));
              last = Date.now();
            }
          });
        await job;
      } catch (err) {
        if (
          !/does not contain any stream|matches no streams/i.test(err.message)
        )
          throw err;
        await run(ffmpeg, [...input, "-y", ...args], { timeout: 5400000 });
      }
      track = signals(
        fs.readFileSync(frame),
        fs.existsSync(audio) ? fs.readFileSync(audio) : Buffer.alloc(0)
      );
      if (!track.length) throw Error("没有解码到画面");
      fs.writeFileSync(cache, JSON.stringify(track), { mode: 0o600 });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  return select(rows, track);
}
module.exports = { signals, select, analyze };
