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
const engine = require(outfile);
const offline = { get: async () => { throw new Error("RSS offline"); } };
const runAutoPublishTask = args => engine.runAutoPublishTask({
  ...args, deps: { newsHttp: offline, ...args.deps },
});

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
  await assert.rejects(run([]), /已重试3次仍失败.*无候选事件/);
  assert.strictEqual(requests.length, beforeEmpty + 4);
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
  const quickRun = () => runAutoPublishTask({
    task: { ...task, liveTopics: true, generateImage: false },
    xaiProvider: provider, assetsDir, dryRun: true,
  });
  fixtures.search = {
    citations: [{ url: item.url }],
    output_text: JSON.stringify({ items: [item], draft: post }),
  };
  const beforeQuick = requests.length;
  assert.strictEqual((await quickRun()).content, post);
  assert.strictEqual(requests.length, beforeQuick + 1);
  assert.strictEqual(requests.at(-1).url, "/v1/responses");
  const beforeLastRetry = requests.length;
  fixtures.searchQueue = Array(3).fill({ output_text: '{"items":[]}' });
  fixtures.posts = [post];
  assert.strictEqual((await quickRun()).content, post);
  assert.deepStrictEqual(requests.slice(beforeLastRetry).map(r => r.url),
    [...Array(4).fill("/v1/responses"), "/v1/chat/completions"]);
  for (const bad of [
    { output_text: "invalid" },
    { output_text: fixtures.search.output_text },
    { ...fixtures.search, output_text: JSON.stringify({ items: [{ ...item, date: "2000-01-01" }] }) },
  ]) {
    fixtures.searchQueue = [bad];
    fixtures.posts = [post];
    assert.strictEqual((await quickRun()).content, post);
    assert.deepStrictEqual(requests.slice(-3).map(r => r.url),
      ["/v1/responses", "/v1/responses", "/v1/chat/completions"]);
  }
  fixtures.search = {
    output: [{ type: "web_search_call", action: { sources: [{ url: item.url }] } }],
    output_text: JSON.stringify({ items: [item], draft: "不合格" }),
  };
  fixtures.posts = [post];
  assert.strictEqual((await quickRun()).content, post);
  assert.strictEqual(requests.at(-1).url, "/v1/chat/completions");
  // 新闻源只访问固定域名，按候选编号读取原文；其他频道不可用时仍能完成。
  const root = "https://www.chinanews.com.cn";
  const article = n => root + "/sh/" + date.replace("-", "/") + "/" + n + ".shtml";
  const rssItem = (title, url, time = new Date()) =>
    `<item><title><![CDATA[${title}]]></title><link>${url}</link><pubDate>${time.toUTCString()}</pubDate></item>`;
  const feed = "<rss><channel>" + [
    rssItem("旧闻", article(1), new Date(0)),
    rssItem("外部", "https://example.org/sh/2026/01-01/1.shtml"),
    rssItem("图集", article(2).replace("/sh/", "/tp/")),
    rssItem("写过的新闻", article(3)),
    rssItem("咖啡店推出新规则", article(4)),
    rssItem("咖啡押金试点", article(5)),
    rssItem("咖啡押金试点", article(6)),
    rssItem("同一篇新闻", article(5)),
  ].join("") + "</channel></rss>";
  const downloads = [];
  const newsHttp = { get: async (url, config) => {
    downloads.push(url);
    assert.strictEqual(config.maxRedirects, 0);
    assert.ok(!config.headers);
    if (url.endsWith("/society.xml")) return { data: feed };
    if (url === article(4)) return { data: "<p>没有正文区域</p>" };
    if (url === article(5)) return { data: '<div class="left_zw"><p>原文专有细节：' + post.repeat(2) + '</p></div>' };
    throw new Error("offline");
  } };
  const rssRun = () => runAutoPublishTask({
    task: { ...task, liveTopics: true, generateImage: false }, xaiProvider: provider, assetsDir, dryRun: true,
    deps: { newsHttp, recent: [{ sourceUrl: article(3), contentPreview: "之前的一篇旧稿" }] },
  });
  const startRss = requests.length;
  fixtures.posts = [JSON.stringify([
    { id: 1, date, anchor: "咖啡店" },
    { id: 2, date, anchor: item.anchor, url: "https://example.org/bad" },
  ]), post];
  const fromRss = await rssRun();
  assert.strictEqual(fromRss.source.sourceUrl, article(5));
  assert.deepStrictEqual(downloads.slice(4), [article(4), article(5)]);
  assert.deepStrictEqual(requests.slice(startRss).map(r => r.url), ["/v1/chat/completions", "/v1/chat/completions"]);
  assert.strictEqual(JSON.parse(JSON.parse(requests[startRss].body).messages[1].content).candidates.length, 2);
  assert.ok(requests.at(-1).body.includes("原文专有细节"));
  fixtures.posts = ["[]", post];
  assert.strictEqual((await rssRun()).source.sourceUrl, item.url);
  assert.strictEqual(requests.at(-2).url, "/v1/responses");
  const noModel = await runAutoPublishTask({
    task, xaiProvider: { ...provider, imageModel: "" }, assetsDir, dryRun: true,
  });
  assert.strictEqual(noModel.imagePath, "");
  assert.match(noModel.message, /未配置图片模型，改用纯文字/);
  const sent = [];
  const deps = {
    findAccountRecord: () => null,
    runPuppeteerTask(payload, transport) {
      sent.push(payload);
      transport.reply("puppeteerFile-done", { status: true, message: "模拟发布成功" });
    },
  };
  const publish = overrides => runAutoPublishTask({
    task: { ...task, allowRealPublish: true }, xaiProvider: provider, assetsDir,
    deps: { ...deps, ...overrides },
  });
  fixtures.imageDelay = 100;
  fixtures.posts = [post];
  const timedOut = await publish({ imageBudgetMs: 15 });
  assert.strictEqual(timedOut.publishOk, true);
  assert.match(timedOut.message, /配图生成超时，改用纯文字.*模拟发布成功/);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].data.content, post);
  assert.deepStrictEqual(sent[0].imagePaths, []);
  assert.deepStrictEqual(sent[0].data.imagePaths, []);
  fixtures.imageDelay = 0;
  const writeFailed = await publish({ fileSystem: { mkdirSync() { throw Error("no space"); } } });
  assert.match(writeFailed.message, /配图下载或保存失败，改用纯文字/);
  assert.strictEqual(sent.length, 2);
  const controller = new AbortController();
  fixtures.imageDelay = 100;
  fixtures.onImage = () => controller.abort();
  await assert.rejects(publish({ signal: controller.signal }), /已取消/);
  assert.strictEqual(sent.length, 2);
  fixtures.onImage = null;
  fixtures.imageDelay = 0;
  const liveTask = { ...task, liveTopics: true, allowRealPublish: true };
  const runTier = (changes = {}) => runAutoPublishTask({
    task: liveTask, xaiProvider: provider, assetsDir, deps: { ...deps, newsHttp }, ...changes,
  });
  // 校验不通过时复用 RSS，未进入配图阶段，只向模拟平台提交一次。
  const rank = JSON.stringify([{ id: 3, date, anchor: item.anchor }]);
  fixtures.posts = [rank, "太短", "仍太短"];
  const beforeBrief = requests.length;
  const beforeFetch = downloads.length;
  const brief = await runTier();
  assert.strictEqual(brief.publishOk, true);
  assert.match(brief.message, /正文生成失败，改用本地新闻简讯/);
  assert.ok(brief.source.newsSources.length);
  assert.strictEqual(sent.length, 3);
  assert.match(sent[2].data.content, /中新网.*新闻简讯/);
  assert.deepStrictEqual(sent[2].data.imagePaths, []);
  assert.strictEqual(downloads.length - beforeFetch, 5);
  assert.deepStrictEqual(requests.slice(beforeBrief).map(r => r.url), Array(3).fill("/v1/chat/completions"));

  fixtures.posts = ["[]"];
  fixtures.search = { output_text: '{"items":[]}' };
  const preview = await runTier({ dryRun: true });
  assert.match(preview.message, /热点选题失败，改用本地新闻简讯.*未发帖/);
  assert.strictEqual(sent.length, 3);
  const unavailable = { xaiProvider: null, resolveProvider() { throw Error("未配置服务商"); } };
  const keyed = await runTier({ ...unavailable, task: { ...liveTask, newsKeywords: "押金" }, dryRun: true });
  assert.strictEqual(keyed.source.newsSources.length, 1);
  assert.strictEqual(keyed.source.sourceUrl, article(5));
  await assert.rejects(runTier({ ...unavailable, task: { ...liveTask, newsKeywords: "没有此关键词" } }), /本地简讯失败/);
  await assert.rejects(runTier({ ...unavailable, task: { ...liveTask, newsFallback: false } }), /未配置服务商/);
  await assert.rejects(runTier({ ...unavailable, task: { ...liveTask, liveTopics: false } }), /未配置服务商/);
  await assert.rejects(runTier({ deps: { ...deps, newsHttp, signal: controller.signal } }), /已取消/);
  assert.strictEqual(sent.length, 3);
  const beforeSubmit = requests.length;
  let submissions = 0;
  const uncertain = await runTier({
    ...unavailable, deps: { ...deps, newsHttp, runPuppeteerTask(payload, transport) {
      submissions++;
      transport.reply("puppeteerFile-done", { status: true, publishAbnormal: true });
    } },
  });
  assert.strictEqual(uncertain.publishAbnormal, true);
  assert.strictEqual(submissions, 1);
  assert.strictEqual(requests.length, beforeSubmit);
  server.close();
  console.log("test:auto-publish-engine: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});