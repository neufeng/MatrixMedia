"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { buildSyncForNodeTest } = require("./esbuild-node-test-stubs.js");
const { createXaiMockServer, VALID_KEY } = require("./xai-mock-server.js");

const root = path.join(__dirname, "..");
const outDir = path.join(root, "test/.cache");
fs.mkdirSync(outDir, { recursive: true });
const outfile = path.join(outDir, "autoPublishEngine.cjs");
buildSyncForNodeTest({
  entryPoints: [path.join(root, "src/main/services/autoPublishEngine.js")],
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile,
});
const { runAutoPublishTask } = require(outfile);

async function main() {
  const fixtures = {};
  const { server, requests } = createXaiMockServer(fixtures);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const baseURL = `http://127.0.0.1:${server.address().port}/v1`;
  const provider = { baseURL, apiKey: VALID_KEY, chatModel: "m", imageModel: "i" };
  const assetsDir = fs.mkdtempSync(path.join(os.tmpdir(), "mm-ap-eng-"));
  const task = {
    id: "t1",
    name: "engine",
    pt: "头条",
    phone: "demo",
    topicPrompt: "咖啡",
    generateImage: true,
    allowRealPublish: false,
  };
  const result = await runAutoPublishTask({ task, xaiProvider: provider, assetsDir, dryRun: true });
  assert.strictEqual(result.dryRun, true);
  assert.ok(result.content.length > 0);
  assert.ok(fs.existsSync(result.imagePath));
  assert.ok(JSON.parse(requests[1].body).prompt.includes(result.content));
  const date = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const item = { date, anchor: "咖啡押金", fact: "试行循环杯", angle: "退杯成本", url: "https://example.org/news" };
  const post = "咖啡押金能退，绕路还杯的时间谁退？我支持循环杯，但要是只能回原店还，最先放弃的恐怕就是赶地铁的上班族。";
  fixtures.search = {
    citations: [item.url],
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify([
      { ...item, date: "2000-01-01", anchor: "过期" },
      { ...item, url: "https://example.org/fake", anchor: "假来源" },
      item,
    ]) }] }],
  };
  fixtures.posts = ["引发热议，你怎么看？", post];
  const run = recent => runAutoPublishTask({
    task: { ...task, liveTopics: true, imagePrompt: "水彩" },
    xaiProvider: provider, assetsDir, dryRun: true, deps: { recent },
  });
  const live = await run([]);
  assert.strictEqual(live.source.anchor, item.anchor);
  assert.strictEqual(live.content, post);
  assert.strictEqual(JSON.parse(requests[2].body).tools[0].type, "web_search");
  const prompt = JSON.parse(requests.at(-1).body).prompt;
  assert.ok(prompt.includes("水彩") && prompt.includes(post));
  await assert.rejects(run([{ ...live.source, contentPreview: post }]), /日期不符1条、来源不匹配1条、重复1条/);
  fixtures.posts = [post, post];
  await assert.rejects(run([{ contentPreview: post }]), /过于相似/);
  fixtures.search.citations = [];
  await assert.rejects(run([]), /搜索出处/);
  const part = fixtures.search.output[0].content[0];
  part.annotations = [{ type: "url_citation", url: item.url + "?utm_source=test" }];
  part.text = JSON.stringify({ items: [item] });
  fixtures.posts = [post];
  const checked = await runAutoPublishTask({
    task: { ...task, topicPrompt: "咖啡【写作要求】只输出正文", liveTopics: true, generateImage: false },
    xaiProvider: provider, assetsDir, dryRun: true,
  });
  assert.strictEqual(checked.source.sourceUrl, part.annotations[0].url);
  const search = JSON.parse(requests.at(-2).body);
  assert.ok(!search.input[1].content.includes("只输出正文"));
  assert.strictEqual(search.text.format.type, "json_schema");
  assert.ok(requests.at(-1).body.includes("只输出正文"));
  part.text = JSON.stringify({ items: [{ ...item, url: item.url + "?id=2" }] });
  await assert.rejects(run([]), /来源不匹配/);
  part.text = '{"items":[]}';
  const beforeEmpty = requests.length;
  await assert.rejects(run([]), /两次热点检索均未返回候选事件/);
  assert.strictEqual(requests.length, beforeEmpty + 2);
  assert.strictEqual(JSON.parse(requests.at(-1).body).tool_choice, "required");
  assert.ok(requests.at(-1).body.includes("换一批来源"));
  fixtures.searchQueue = [JSON.parse(JSON.stringify(fixtures.search))];
  part.text = JSON.stringify({ items: [item] });
  fixtures.posts = [post];
  const recovered = await runAutoPublishTask({
    task: { ...task, liveTopics: true, generateImage: false },
    xaiProvider: provider, assetsDir, dryRun: true,
  });
  assert.strictEqual(recovered.content, post);
  assert.deepStrictEqual(requests.slice(-3).map(r => r.url), ["/v1/responses", "/v1/responses", "/v1/chat/completions"]);
  assert.strictEqual(requests.filter(r => r.url.includes("images")).length, 2);
  server.close();
  console.log("test:auto-publish-engine: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});