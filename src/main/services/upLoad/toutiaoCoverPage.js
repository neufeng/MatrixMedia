"use strict";

import { isToutiaoLowResCoverHint } from "../../../shared/toutiaoCover.js";

async function hasCoverWarning(page, modalOnly) {
  const texts = await page.evaluate((onlyModal) => {
    const dialog = ".byte-modal, .Dialog-container, [role='dialog']";
    const selectors = onlyModal
      ? dialog
      : dialog +
        ", .form-item-poster, .video-form-item-control, .xigua-poster-editor, [role='alert'], .byte-message";
    return Array.from(document.querySelectorAll(selectors))
      .filter(
        (el) =>
          el.getClientRects().length &&
          getComputedStyle(el).visibility === "visible" &&
          !el.closest('[aria-hidden="true"]')
      )
      .map((el) => el.innerText || "");
  }, modalOnly);
  return texts.some(isToutiaoLowResCoverHint);
}

export function isToutiaoLowResCoverModalVisible(page) {
  return hasCoverWarning(page, true);
}

export function pageNeedsToutiaoCoverUpscale(page) {
  return hasCoverWarning(page, false);
}

async function clickButtonByTexts(page, texts, rootSelector) {
  return page.evaluate(
    ({ labels, rootSel }) => {
      const norm = (t) =>
        String(t || "")
          .replace(/\s+/g, "")
          .trim();
      const root = rootSel ? document.querySelector(rootSel) : document;
      const scope = root || document;
      const nodes = scope.querySelectorAll(
        "button, .m-button, [role='button'], a, span"
      );
      for (const el of nodes) {
        const t = norm(el.textContent);
        if (!labels.some((l) => t === l || t.includes(l))) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) continue;
        el.scrollIntoView({ block: "center", inline: "center" });
        el.click();
        return { ok: true, text: t };
      }
      return { ok: false };
    },
    { labels: texts, rootSel: rootSelector }
  );
}

export async function clickToutiaoReplaceCoverEntry(page) {
  const modalFirst = await clickButtonByTexts(
    page,
    ["替换封面"],
    ".byte-modal"
  );
  if (modalFirst?.ok) return modalFirst;
  return clickButtonByTexts(page, ["替换封面", "上传封面", "本地上传"], null);
}

export async function uploadToutiaoCoverImage(page, filePath) {
  if (await isToutiaoLowResCoverModalVisible(page)) {
    await clickToutiaoReplaceCoverEntry(page);
    await page.waitForTimeout(800);
  }

  // 新版弹窗默认是「封面截取」，切换标签后才挂载图片 input。
  await page.waitForSelector(".Dialog-container .m-poster-upgrade", {
    visible: true,
    timeout: 15000,
  });
  await page.evaluate(() => {
    const editor = document.querySelector(
      ".Dialog-container .m-poster-upgrade"
    );
    const tab = Array.from(editor.querySelectorAll("*")).find(
      (el) => el.getClientRects().length && el.textContent.trim() === "本地上传"
    );
    tab?.click();
  });
  await page.waitForTimeout(500);
  // 仅在封面编辑器内选择图片输入框。页面还有两个视频上传框。
  const input = await page.waitForSelector(
    '.Dialog-container .m-poster-upgrade input[type="file"]:not(:disabled):not([accept*="video"]):is([accept*="image"], [accept*=".jpg"], [accept*=".png"], [accept*=".jpeg"])',
    { timeout: 15000 }
  );
  try {
    await input.uploadFile(filePath);
    return true;
  } finally {
    await input.dispose();
  }
}

export async function confirmToutiaoCoverAfterUpload(page, clickReadyElement) {
  const nextSelector =
    "body .Dialog-container .m-poster-upgrade .footer .m-button.red, body .Dialog-container .footer .m-button.red";
  try {
    await clickReadyElement(page, nextSelector, "头条封面上传下一步", 8000);
  } catch (_) {
    /* 部分新版上传后直接进编辑器 */
  }
  await page.waitForTimeout(800);
  try {
    await clickReadyElement(
      page,
      ".base-content-wrap .btn-sure",
      "头条封面上传确认",
      8000
    );
  } catch (_) {
    await page.evaluate(() => {
      const el = document.querySelector(".base-content-wrap .btn-sure");
      if (el) el.click();
    });
  }
  await page.waitForTimeout(500);
  try {
    await clickReadyElement(
      page,
      ".Dialog-container .footer .m-button.red",
      "头条封面弹窗确认",
      8000
    );
  } catch (_) {
    await page.evaluate(() => {
      const el = document.querySelector(
        ".Dialog-container .footer .m-button.red"
      );
      if (el) el.click();
    });
  }
  await page.waitForTimeout(1000);
}
