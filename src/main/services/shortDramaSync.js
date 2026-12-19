// 16 kHz 单声道 PCM，每 20 ms 提取能量和各频段相对响度。
// 只使用视频原声定位张口、停顿和收音，成片始终使用本地配音。
const step = 0.02;
const hop = 320;
const bands = Array.from(
  { length: 32 },
  (_, i) => 2 * Math.cos((2 * Math.PI * (200 + i * 160)) / 16000)
);
function features(pcm) {
  const rows = [];
  const data = new Float64Array(hop);
  for (let offset = 0; offset + hop * 2 <= pcm.length; offset += hop * 2) {
    let energy = 0;
    for (let n = 0; n < hop; n++) {
      const v = pcm.readInt16LE(offset + n * 2) / 32768;
      energy += v * v;
      data[n] = v * (0.5 - 0.5 * Math.cos((2 * Math.PI * n) / (hop - 1)));
    }
    // Goertzel 滤波，合并相邻频率，减轻不同说话人基频的影响。
    const spectrum = new Float64Array(8);
    for (const [i, c] of bands.entries()) {
      let a = 0,
        b = 0;
      for (const x of data) {
        const y = x + c * a - b;
        b = a;
        a = y;
      }
      spectrum[i >> 2] += a * a + b * b - c * a * b;
    }
    rows.push({ db: 10 * Math.log10(energy / hop + 1e-12), spectrum });
  }
  const levels = rows.map((r) => r.db).sort((a, b) => a - b);
  const peak = levels[Math.floor(levels.length * 0.95)];
  if (rows.length < 8 || peak < -65)
    throw Error("未检测到可对齐的对白，请检查视频原声或关闭口型对齐");
  const limit = Math.min(
    peak - 10,
    Math.max(peak - 30, levels[Math.floor(levels.length * 0.08)] + 6)
  );
  for (const r of rows) {
    r.power = Math.max(0, Math.min(1, (r.db - limit + 5) / (peak - limit + 5)));
    const sum = r.spectrum.reduce((a, b) => a + b, 0) + 1e-12;
    r.vector = r.spectrum.map((x) => Math.sqrt(x / sum) * r.power);
  }
  const start = Math.max(0, rows.findIndex((r) => r.db >= limit) - 2);
  let end = rows.length;
  while (end > start && rows[end - 1].db < limit) end--;
  return { start, rows: rows.slice(start, end + 2) };
}

// 约束动态时间规整路径，防止把一个口型长时间冻结。
function align(source, target) {
  const a = features(source),
    b = features(target);
  const n = a.rows.length,
    m = b.rows.length;
  const costs = Array.from({ length: n + 1 }, () =>
    new Float64Array(m + 1).fill(Infinity)
  );
  const prev = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  costs[0][0] = 0;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const diff = Math.abs(i / n - j / m);
      if (diff > 0.35) continue;
      const l = a.rows[i - 1],
        r = b.rows[j - 1];
      let cost = (l.power - r.power) ** 2 + diff * 0.6;
      for (let k = 0; k < 8; k++) cost += (l.vector[k] - r.vector[k]) ** 2;
      const best = Math.min(
        costs[i - 1][j - 1],
        costs[i - 1][j] + 0.08,
        costs[i][j - 1] + 0.08
      );
      costs[i][j] = cost + best;
      prev[i][j] =
        best === costs[i - 1][j - 1]
          ? 0
          : best === costs[i - 1][j] + 0.08
          ? 1
          : 2;
    }
  }
  const map = new Float64Array(n);
  let i = n,
    j = m;
  while (i && j) {
    map[i - 1] = j - 1;
    const d = prev[i][j];
    if (d !== 2) i--;
    if (d !== 1) j--;
  }
  const points = [];
  const point = (x, y) =>
    points.push([(x + a.start) * step, (y + b.start) * step]);
  point(0, 0);
  for (let x = 8; x < n - 5; x += 8) {
    let avg = 0;
    for (let t = -4; t <= 4; t++) avg += map[x + t] / 9;
    point(x, 0.75 * avg + (0.25 * x * m) / n);
  }
  point(n, m);
  return points;
}

// 分段线性时间映射；FFmpeg 按新的时间戳采样，保留原始表演帧。
function timingFilter(source, target, offsetMs = 0) {
  const pts = align(source, target);
  const first = pts[0];
  let expr = (first[1] - first[0] + offsetMs / 1000).toFixed(5) + "+T";
  let lastRate = 1;
  for (let i = 1; i <= pts.length; i++) {
    const [x, y] = pts[i - 1];
    const rate = i === pts.length ? 1 : (pts[i][1] - y) / (pts[i][0] - x);
    expr +=
      "+" + (rate - lastRate).toFixed(5) + "*max(0,T-" + x.toFixed(3) + ")";
    lastRate = rate;
  }
  return (
    "settb=AVTB,setpts=PTS-STARTPTS,setpts='(" +
    expr +
    ")/TB',fps=fps=25:start_time=0"
  );
}
module.exports = { align, timingFilter };
