const fs = require("fs");
const path = require("path");
const run = require("util").promisify(require("child_process").execFile);

async function recognize(source, sidecar, ffmpeg, swiftFile) {
  if (process.platform !== "darwin" || !fs.existsSync(swiftFile))
    throw Error("当前环境不支持本地识别，请手动选择 SRT");
  const dir = fs.mkdtempSync(path.join(path.dirname(sidecar), ".subtitle-"));
  try {
    await run(
      ffmpeg,
      [
        "-v",
        "error",
        "-nostdin",
        "-protocol_whitelist",
        "file",
        "-i",
        source,
        "-t",
        "7200",
        "-vf",
        "fps=1,crop=iw:ih*0.18:0:ih*0.76,scale=960:-2",
        "-q:v",
        "3",
        path.join(dir, "%05d.jpg"),
      ],
      { timeout: 3600000 }
    );
    const { stdout } = await run("/usr/bin/swift", [swiftFile, dir], {
      timeout: 1800000,
      maxBuffer: 2e6,
    });
    if (!stdout.trim()) throw Error("未识别出中文字幕，请手动选择 SRT");
    const temp = path.join(dir, "recognized.srt");
    fs.writeFileSync(temp, stdout, { mode: 0o600 });
    fs.renameSync(temp, sidecar);
    return sidecar;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
module.exports = { recognize };
