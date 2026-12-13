const VIDEOHAO_BT2_ALLOWED_REG = /^[\u4e00-\u9fa5A-Za-z0-9\s]+$/;
const VIDEOHAO_BT2_SANITIZE_REG = /[^\u4e00-\u9fa5A-Za-z0-9\s]/g;

export function sanitizeVideohaoBt2Input(value) {
  return String(value || "").replace(VIDEOHAO_BT2_SANITIZE_REG, "");
}

export function validateVideohaoBt2(value) {
  const bt2 = String(value || "").trim();
  if (!bt2) {
    // 短标题非必填，空值不报错
    return "";
  }
  const len = Array.from(bt2).length;
  if (len < 6 || len > 16) {
    return "视频号概括短标题长度需为 6～16 字";
  }
  if (!VIDEOHAO_BT2_ALLOWED_REG.test(bt2)) {
    return "视频号概括短标题不能包含特殊标点符号";
  }
  return "";
}

export function isBt2SelectAllShortcut(event) {
  if (!event || (!event.ctrlKey && !event.metaKey)) return false;
  const key = String(event.key || "").toLowerCase();
  return key === "a";
}

export function isVideohaoBt2AllowedChar(value) {
  return VIDEOHAO_BT2_ALLOWED_REG.test(String(value || ""));
}

// 视频号没有通用标题输入框。英文优先从词边界截断，过短时由用户补充。
export function suggestVideohaoShortTitle(title) {
  const clean = String(title || "")
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9]+/g, " ")
    .trim();
  let value = clean.slice(0, 16).trim();
  if (/[a-z0-9]/i.test(clean[15] || "") && /[a-z0-9]/i.test(clean[16] || "")) {
    const boundary = value.lastIndexOf(" ");
    if (boundary >= 6) value = value.slice(0, boundary);
  }
  return value.length >= 6 ? value : "";
}
