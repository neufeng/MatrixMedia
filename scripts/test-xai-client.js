"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { buildSync } = require("esbuild");
const { createXaiMockServer, VALID_KEY } = require("./xai-mock-server.js");

const root = path.join(__dirname, "..");
const outDir = path.join(root, "test/.cache");
fs.mkdirSync(outDir, { recursive: true });
const outfile = path.join(outDir, "xaiClient.cjs");
buildSync({
  entryPoints: [path.join(root, "src/main/services/xaiClient.js")],
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile,
  external: [],
});
const {
  xaiGenerateImage,
  selectLiveTopic,
  generateWeitoutiaoText,
  generateWeitoutiaoImage,
  saveXaiImageToDir,
  testXaiConnection,
} = require(outfile);

async function main() {
  const { server } = createXaiMockServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const baseURL = `http://127.0.0.1:${port}/v1`;
  const provider = { baseURL, apiKey: VALID_KEY, chatModel: "grok-mock", imageModel: "grok-img-mock" };

  const text = await generateWeitoutiaoText(provider, "午后咖啡");
  assert.ok(text.content.length >= 10);

  const img = await generateWeitoutiaoImage(provider, "咖啡", "");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mm-xai-img-"));
  const saved = await saveXaiImageToDir(img.payload, dir);
  assert.ok(fs.existsSync(saved));
  await assert.rejects(saveXaiImageToDir({ kind: "url", value: "https://example.org/image" }, dir, {
    http: { request: async () => ({ data: "<html>gateway error</html>" }) },
  }), /配图格式无效/);

  const bad = await testXaiConnection({ ...provider, apiKey: "bad" }).catch((e) => e);
  assert.ok(/AI API Key/.test(bad.message));
  assert.ok(!bad.message.includes(VALID_KEY));

  const ok = await testXaiConnection(provider);
  assert.ok(ok.latencyMs >= 0);

  const official = { ...provider, baseURL: "https://api.x.ai/v1", chatModel: "grok-4.7-latest" };
  const images = [];
  const mockImage = { http: { request: async req => {
    images.push(req);
    return { data: { data: [{ b64_json: "test" }] } };
  } } };
  const params = { ...official, model: "custom-image", prompt: "客栈" };
  await xaiGenerateImage(params, mockImage);
  assert.strictEqual(images[0].data.aspect_ratio, "1:1");
  await xaiGenerateImage({ ...params, aspectRatio: "9:16", reference: "data:image/jpeg;base64,test" }, mockImage);
  assert.strictEqual(images[1].url, "https://api.x.ai/v1/images/edits");
  assert.strictEqual(images[1].data.aspect_ratio, "9:16");
  assert.strictEqual(images[1].data.image.url, "data:image/jpeg;base64,test");
  await xaiGenerateImage({ ...params, baseURL: "https://api.openai.com/v1", aspectRatio: "16:9" }, mockImage);
  assert.strictEqual(images[2].data.size, "1536x1024");
  assert.strictEqual(images[2].data.model, "custom-image");
  const drafts = [];
  await generateWeitoutiaoText(official, "咖啡", { http: { request: async req => {
    drafts.push(req.data);
    return { data: { choices: [{ message: { content: drafts.length === 1 ? "你怎么看" : "手冲咖啡" } }] } };
  } } });
  assert.deepStrictEqual(drafts.map(d => d.reasoning_effort), ["low", "low"]);
  const topic = "以下方向任选其一：民生消费、就业教育、文体赛事。限国内。【写作要求】不传给检索";
  const attempts = [];
  const failing = { request: async req => {
    attempts.push(req);
    if (attempts.length === 2) throw Object.assign(new Error(), { response: { status: 503 } });
    throw Object.assign(new Error(), { code: "ECONNABORTED" });
  } };
  await assert.rejects(selectLiveTopic(official, topic, [], null, failing),
    /综合：超时（60秒）.*媒体：服务端 HTTP 503.*地方与行业：超时（65秒）/);
  assert.strictEqual(attempts.length, 4);
  assert.strictEqual(attempts.reduce((sum, req) => sum + req.timeout, 0), 195000);
  assert.ok(attempts.every(req => req.data.reasoning.effort === "low"));
  assert.ok(attempts[1].data.tools[0].filters.allowed_domains.includes("news.cn"));
  assert.ok(!attempts[3].data.tools[0].filters);
  const directions = attempts.map(req => req.data.input[1].content);
  assert.strictEqual(new Set(directions.slice(0, 3)).size, 3);
  assert.ok(directions.every(d => d.includes("限国内") && !d.includes("不传给检索")));
  assert.ok(directions[3].includes("方向任选其一"));
  const item = {
    date: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10),
    anchor: "城市公共交通跨区域换乘优惠试点方案",
    fact: "公布试点范围", url: "https://example.org/article",
  };
  const success = { request: async req => {
    assert.ok(!req.data.reasoning && !req.data.tools[0].filters);
    return { data: { citations: [item.url], output_text: JSON.stringify({ items: [item] }) } };
  } };
  assert.strictEqual((await selectLiveTopic(provider, "公共交通", [], null, success)).anchor, item.anchor);
  server.close();
  console.log("test:xai-client: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});