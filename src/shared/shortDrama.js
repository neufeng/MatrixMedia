const { localVoices } = require("./dramaVoices");
const motions = { push: "缓推", pull: "拉远", pan: "横移", still: "固定" };
const defaultVideoModel = "grok-imagine-video-1.5-lite";
function motionKey(p, s) {
  return JSON.stringify([
    s.image,
    s.text.trim(),
    (s.action || s.scene).trim(),
    p.ratio,
    p.videoModel,
    p.videoProvider,
  ]);
}
function videoReady(p, s) {
  return !!s.clip && s.clipKey === motionKey(p, s);
}
const ratios = ["9:16", "16:9"];
function str(value, max = 200) {
  if (typeof value !== "string" || value.length > max)
    throw Error("短剧字段无效或过长");
  return value.trim();
}
function id(value) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(value))
    throw Error("无效的短剧编号");
  return value;
}
function asset(value) {
  if (!value) return "";
  if (!/^[a-f0-9-]{36}$/.test(id(value))) throw Error("无效素材编号");
  return value;
}
function rows(list, max, parse) {
  if (!Array.isArray(list) || list.length > max)
    throw Error("最多允许 " + max + " 项");
  const result = list.map(parse);
  if (new Set(result.map((x) => x.id)).size !== result.length)
    throw Error("编号重复");
  return result;
}
// 仅持久化可编辑字段和工作目录内的素材编号。
function normalize(p) {
  const cast = rows(p.cast, 16, (c) => {
    if (c.voice !== "tingting" && !Object.keys(localVoices).includes(c.voice))
      throw Error("未知配音音色");
    return {
      id: id(c.id),
      name: str(c.name, 24),
      look: str(c.look, 500),
      voice: c.voice,
      portrait: asset(c.portrait),
    };
  });
  const shots = rows(p.shots, 60, (s) => {
    if (!cast.some((c) => c.id === s.role))
      throw Error("请为每个镜头指定说话人");
    if (!Object.keys(motions).includes(s.motion)) throw Error("未知运镜");
    return {
      id: id(s.id),
      role: s.role,
      text: str(s.text, 50),
      scene: str(s.scene, 1200),
      motion: s.motion,
      image: asset(s.image),
      locked: !!s.locked,
      dynamic: !!s.dynamic,
      action: str(s.action ?? "", 600),
      clip: asset(s.clip),
      clipKey: str(s.clipKey ?? "", 4000),
      sync: s.sync !== false,
      closeUp: !!s.closeUp,
      offset: Number.isInteger(s.offset)
        ? Math.min(500, Math.max(-500, s.offset))
        : 0,
    };
  });
  if (
    !ratios.includes(p.ratio) ||
    !Number.isInteger(p.volume) ||
    p.volume < 0 ||
    p.volume > 100
  )
    throw Error("请检查画幅或音量");
  return {
    id: asset(p.id),
    title: str(p.title, 80),
    idea: str(p.idea, 5000),
    style: str(p.style, 500),
    cast,
    shots,
    ratio: p.ratio,
    music: asset(p.music),
    musicName: str(p.musicName, 300),
    volume: p.volume,
    writer: str(p.writer),
    artist: str(p.artist),
    useRef: !!p.useRef,
    videoModel: str(p.videoModel ?? defaultVideoModel),
    videoProvider: str(p.videoProvider ?? p.artist),
  };
}
function voiceKey(p, s) {
  return JSON.stringify([
    p.cast.find((c) => c.id === s.role).voice,
    s.text.trim(),
  ]);
}
module.exports = {
  normalize,
  asset,
  voiceKey,
  motions,
  ratios,
  defaultVideoModel,
  motionKey,
  videoReady,
};
