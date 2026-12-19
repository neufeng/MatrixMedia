"use strict";

// 仅使用本地 HTML 和临时浏览器配置，不访问账号或平台。
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const puppeteer = require("puppeteer-core");
const { buildSync } = require("esbuild");

async function test() {
  const executablePath =
    process.env.CHROME_PATH ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mm-tt-dom-"));
  let browser;
  try {
    const outfile = path.join(dir, "cover.cjs");
    buildSync({
      entryPoints: ["src/main/services/upLoad/toutiaoCoverPage.js"],
      outfile,
      bundle: true,
      platform: "node",
    });
    const {
      pageNeedsToutiaoCoverUpscale,
      uploadToutiaoCoverImage,
    } = require(outfile);
    browser = await puppeteer.launch({ executablePath, headless: "new" });
    const page = await browser.newPage();
    await page.setContent(`
      <input type="file" accept="video/*">
      <div class="Dialog-container">
        <div class="m-poster-upgrade">
          <span>清晰的封面有利于推荐，建议 >= 1920*1080</span>
          <button onclick="document.querySelector('template').replaceWith(document.querySelector('template').content)">本地上传</button>
          <template><input type="file" accept="image/jpg,image/jpeg,image/png,image/webp"></template>
        </div>
      </div>
      <div class="byte-modal" hidden>封面分辨率不足</div>
    `);
    assert.equal(await pageNeedsToutiaoCoverUpscale(page), false);
    const image = path.join(dir, "cover.png");
    await page.screenshot({ path: image });
    await uploadToutiaoCoverImage(page, image);
    assert.deepEqual(
      await page.$$eval("input", (els) => els.map((el) => el.files.length)),
      [0, 1]
    );
    await page.$eval(".byte-modal", (el) => {
      el.hidden = false;
    });
    assert.equal(await pageNeedsToutiaoCoverUpscale(page), true);
    console.log("test-toutiao-cover-dom: ok");
  } finally {
    await browser?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
test().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
