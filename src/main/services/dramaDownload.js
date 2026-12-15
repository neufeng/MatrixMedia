const fs = require("fs");
const dns = require("dns");
const https = require("https");
const ip = require("ipaddr.js");
const { pipeline } = require("stream/promises");
const { Transform } = require("stream");
const limit = 8 * 1024 ** 3;
async function target(raw, lookup = dns.promises.lookup) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw Error("请输入完整的 HTTPS 视频直链");
  }
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    raw.length > 8192
  )
    throw Error("仅支持标准 HTTPS 视频直链");
  const { address } = await lookup(url.hostname.replace(/^\[|\]$/g, ""), {
    family: 4,
  });
  if (!ip.IPv4.isValid(address) || ip.parse(address).range() !== "unicast")
    throw Error("仅支持公网视频地址");
  return { url, address };
}
async function request(raw, signal) {
  for (let i = 0; i <= 5; i++) {
    const { url, address } = await target(raw);
    // 每次跳转重新检查，并固定实际连接地址。
    const res = await new Promise((resolve, reject) => {
      const req = https.get(
        url,
        {
          agent: false,
          signal,
          family: 4,
          lookup: (_, opts, cb) => cb(null, address, 4),
        },
        resolve
      );
      req.setTimeout(30000, () => req.destroy(Error("下载超时")));
      req.on("error", reject);
    });
    if (
      [301, 302, 303, 307, 308].includes(res.statusCode) &&
      res.headers.location
    ) {
      res.destroy();
      raw = new URL(res.headers.location, url).href;
      continue;
    }
    if (res.statusCode !== 200) {
      res.destroy();
      throw Error("下载失败 HTTP " + res.statusCode);
    }
    return res;
  }
  throw Error("下载跳转次数过多");
}
function videoType(header) {
  if (header.length < 12) throw Error("下载内容为空或损坏");
  if (header.readUInt32BE(0) === 0x1a45dfa3) return "mkv";
  if (header.toString("ascii", 4, 8) === "ftyp")
    return header.toString("ascii", 8, 12) === "qt  " ? "mov" : "mp4";
  throw Error("未识别视频，请提供支持的平台单集地址或 MP4、MOV、MKV 文件直链");
}

// 只读文件头，不把整集下载到内存。
async function probeDirect(raw, get = request) {
  const res = await get(raw, AbortSignal.timeout(30000));
  try {
    const bytes = Number(res.headers["content-length"]) || null;
    if (bytes > limit) throw Error("视频超过 8 GiB");
    let header = Buffer.alloc(0);
    for await (const chunk of res) {
      header = Buffer.concat([header, chunk.subarray(0, 12 - header.length)]);
      if (header.length >= 12) break;
    }
    const ext = videoType(header);
    const url = new URL(raw);
    let name = url.pathname.split("/").pop();
    try {
      name = decodeURIComponent(name);
    } catch {}
    const title = /\.(mp4|mov|mkv)$/i.test(name)
      ? name.slice(0, -4)
      : url.hostname + " 视频";
    return { title, channel: "视频直链", bytes, ext };
  } finally {
    res.destroy();
  }
}
async function download(raw, file, get = request, notify = () => {}) {
  const tmp = file + ".part";
  const res = await get(raw, AbortSignal.timeout(3600000));
  const total = Number(res.headers["content-length"]) || null;
  const start = Date.now();
  let last = 0;
  function report(finished = false) {
    const now = Date.now();
    if (!finished && now - last < 300) return;
    last = now;
    const speed = now > start ? (size * 1000) / (now - start) : null;
    notify({
      stage: "media",
      downloaded: size,
      total,
      percent: finished
        ? 100
        : total
        ? Math.min(99, Math.floor((100 * size) / total))
        : null,
      speed,
      eta:
        total && speed ? Math.max(0, Math.ceil((total - size) / speed)) : null,
    });
  }
  let size = 0,
    header = Buffer.alloc(0);
  try {
    if (Number(res.headers["content-length"]) > limit)
      throw Error("视频超过 8 GiB");
    await pipeline(
      res,
      new Transform({
        transform(chunk, _, done) {
          size += chunk.length;
          if (size > limit) return done(Error("视频超过 8 GiB"));
          if (header.length < 12) {
            header = Buffer.concat([header, chunk.subarray(0, 12)]);
            if (header.length >= 12) {
              try {
                videoType(header);
              } catch (error) {
                return done(error);
              }
            }
          }
          report();
          done(null, chunk);
        },
      }),
      fs.createWriteStream(tmp, { mode: 0o600 })
    );
    if (size < 12) throw Error("下载内容为空或损坏");
    if (total && size !== total) throw Error("下载不完整，请重试");
    fs.renameSync(tmp, file);
    report(true);
    return file;
  } finally {
    res.destroy();
    fs.rmSync(tmp, { force: true });
  }
}
module.exports = { target, download, probeDirect };
