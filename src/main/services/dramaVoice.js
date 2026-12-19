const { localVoices } = require("../../shared/dramaVoices");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { createInterface } = require("readline");

// 开发版、打包版和集成测试共用同一个本地配音环境。
function resolveVoiceHome(tools) {
  const override = process.env.MATRIXMEDIA_QWEN_HOME;
  if (override) return path.resolve(override);
  const shared = path.join(
    require("os").homedir(),
    "Documents",
    "work",
    "VoiceCloning"
  );
  const legacy = path.join(tools, "fengshen");
  return !fs.existsSync(shared) && fs.existsSync(legacy) ? legacy : shared;
}

function localVoice(home, worker) {
  const python = path.join(home, ".venv/bin/python");
  function reference(voice) {
    if (!Object.keys(localVoices).includes(voice)) throw Error("未知配音音色");
    return voice === "fengshen" ? home : path.join(home, "voices", voice);
  }
  function available(voice = "fengshen") {
    const ref = reference(voice);
    return (
      process.platform === "darwin" &&
      process.arch === "arm64" &&
      [
        python,
        worker,
        path.join(ref, "ref.txt"),
        path.join(ref, "ref.wav"),
        ...[
          "model/model.safetensors",
          "model/speech_tokenizer/model.safetensors",
          "model/config.json",
        ].map((file) => path.join(home, file)),
      ].every((file) => fs.existsSync(file))
    );
  }
  function generate(cwd, lines, notify, voice = "fengshen", ffmpeg = "ffmpeg") {
    const ref = reference(voice);
    fs.writeFileSync(
      path.join(cwd, "lines.json"),
      JSON.stringify(lines.map((x) => x.text)),
      { mode: 0o600 }
    );
    notify("正在加载本地 Qwen3-TTS · " + localVoices[voice]);
    return new Promise((resolve, reject) => {
      const child = spawn(python, ["-I", worker, home, ref, ffmpeg], {
        cwd,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          HF_HUB_OFFLINE: "1",
          HF_HOME: path.join(home, "hf"),
        },
      });
      let error,
        current = 0,
        detail = "";
      const timer = setTimeout(() => {
        error = "本地配音超时，请检查 Metal 和模型环境";
        child.kill("SIGKILL");
      }, 180000);
      child.stderr.on("data", (chunk) => {
        detail = (detail + chunk).slice(-2000);
      });
      createInterface({ input: child.stdout }).on("line", (line) => {
        if (/^LINE \d+$/.test(line)) {
          current = Number(line.slice(5));
          timer.refresh();
          notify(
            localVoices[voice] + " · 正在配音 " + current + " / " + lines.length
          );
        }
        if (line === "TOO_LONG")
          error =
            "第 " + current + " 句配音超过 8 秒，请拆成两句并分别指定时间码";
      });
      child.on("error", () => {
        error = "无法启动本地配音，请检查 Python 环境";
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (error) return reject(Error(error));
        if (code !== 0 || current !== lines.length) {
          const reason = /Metal device/.test(detail)
            ? "无法使用 Metal"
            : "请检查本地模型和参考音频";
          return reject(
            Error(
              (current ? "第 " + current + " 句配音" : "Qwen3-TTS 加载") +
                "失败，" +
                reason
            )
          );
        }
        resolve();
      });
    });
  }
  async function preview(voice) {
    const file = path.join(
      reference(voice),
      voice === "fengshen" ? "demo.wav" : "preview.wav"
    );
    const stat = await fs.promises.stat(file);
    if (!stat.isFile() || stat.size > 5 * 1024 * 1024)
      throw Error("试听文件无效或超过 5 MB");
    return fs.promises.readFile(file);
  }
  return { available, generate, preview };
}
module.exports = { localVoice, resolveVoiceHome };
