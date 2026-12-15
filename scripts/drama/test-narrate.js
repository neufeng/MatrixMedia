// 本地集成测试，输出到独立目录，不写入选题库。
const path = require("path");
const fs = require("fs");
const { createStudio } = require("../../src/main/services/dramaCommentary");
const {
  localVoice,
  resolveVoiceHome,
} = require("../../src/main/services/dramaVoice");
const tools = path.resolve(__dirname, "../../.mm-youtube");
const voice = process.argv[2] || "fengshen";
const home = resolveVoiceHome(tools);
const dir = fs.mkdtempSync(path.join(home, "test-"));
const studio = createStudio({
  dir,
  ffmpeg: path.join(tools, "bin/ffmpeg"),
  choose: async () => path.join(home, "ep01.mp4"),
  qwen: localVoice(home, path.join(__dirname, "narrate.py")),
});
async function main() {
  const [{ id }] = await studio({
    action: "add",
    data: {
      title: "封神榜",
      episode: "第一集",
      angle: "风云初起",
      heat: 50,
      hits: 50,
      rating: 50,
      nostalgia: 50,
      conflict: 50,
      risk: 0,
    },
  });
  await studio({ action: "approve", id, data: {} });
  const [{ result }] = await studio(
    {
      action: "render",
      id,
      data: {
        voice,
        script:
          voice === "mixiaoquan"
            ? "135|你们猜，我今天在教室里发现了什么？\n144|一本会说话的历史书！"
            : "135|话说商朝末年，天下大乱。\n144|谁也没想到，改变天下命运的，竟是一个孩子。",
      },
    },
    console.log
  );
  require("assert").strictEqual(result.voice, voice);
  console.log(path.join(dir, result.name, "movie.mp4"));
}
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
