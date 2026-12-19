"use strict";

/** 头条竖屏封面建议尺寸（平台弹窗文案：不低于 618×1000） */
export const TT_COVER_MIN_WIDTH = 618;
export const TT_COVER_MIN_HEIGHT = 1000;
export const TT_COVER_MAX_BYTES = 20 * 1024 * 1024;

const RESOLUTION_PAIR_RE = /(\d{2,5})\s*[×x*]\s*(\d{2,5})/i;

export function parseResolutionPair(text) {
  const m = String(text || "").match(RESOLUTION_PAIR_RE);
  if (!m) return null;
  const width = parseInt(m[1], 10);
  const height = parseInt(m[2], 10);
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  return { width, height };
}

export function meetsToutiaoCoverMinSize(
  width,
  height,
  minW = TT_COVER_MIN_WIDTH,
  minH = TT_COVER_MIN_HEIGHT
) {
  return width >= minW && height >= minH;
}

/**
 * 等比放大到同时满足最小宽、高（取较大缩放比）。
 */
export function scaleToMeetMinimum(
  width,
  height,
  minW = TT_COVER_MIN_WIDTH,
  minH = TT_COVER_MIN_HEIGHT
) {
  const w = Math.max(1, Number(width) || 1);
  const h = Math.max(1, Number(height) || 1);
  const scale = Math.max(minW / w, minH / h, 1);
  return {
    width: Math.ceil(w * scale),
    height: Math.ceil(h * scale),
  };
}

// 横版没有统一的公开硬门槛。只在生成文件时采用高清目标。
export function toutiaoCoverTarget(width, height) {
  return width >= height
    ? scaleToMeetMinimum(width, height, 1920, 1080)
    : scaleToMeetMinimum(width, height, 1080, 1920);
}

export function isToutiaoLowResCoverHint(text) {
  const raw = String(text || "").replace(/\s+/g, "");
  if (
    /上传更清晰的封面|封面(?:图片|图)?(?:的)?(?:分辨率|尺寸|清晰度)(?:过低|较低|太低|不足|太小|不达标|不符合)/.test(
      raw
    )
  )
    return true;
  // 仅解析当前值，避免把帮助文字、视频分辨率或建议值当作封面实测值。
  const current = raw.match(
    /(?:当前|所选|上传的)?封面(?:图片|图)?(?:的)?(?:分辨率|尺寸)(?:为|是)?[:：]?(\d{2,5}[×x*]\d{2,5})/i
  );
  if (!current) return false;
  const { width, height } = parseResolutionPair(current[1]);
  const hint = raw.match(
    /(?:不低于|至少|最低为?|不小于|>=|≥)[:：]?(\d{2,5}[×x*]\d{2,5})/i
  );
  const min = hint && parseResolutionPair(hint[1]);
  if (min && width >= height === min.width >= min.height)
    return !meetsToutiaoCoverMinSize(width, height, min.width, min.height);
  return width < height && !meetsToutiaoCoverMinSize(width, height);
}

export const pageTextSuggestsLowToutiaoCover = isToutiaoLowResCoverHint;
