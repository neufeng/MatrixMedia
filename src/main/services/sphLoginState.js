import { applyAccountProxyForTask } from "./proxyConfig.js";
import { probeSphSession } from "./sphAuthProbe.js";

// GUI 回退和 CLI 读盘共用同一条鉴权路径。网络状态未知时保留本地判定。
export async function checkSphLoginState(verdict, partition, phone) {
  if (!verdict.loggedIn) {
    console.warn("[sph-auth] cookie-unavailable");
    return verdict;
  }

  let route;
  try {
    route = await applyAccountProxyForTask({ partition, phone, pt: "视频号" });
    if (route.error || !["direct", "proxy"].includes(route.mode)) throw new Error();
  } catch {
    // 不使用未初始化的系统代理发送会话，也不记录可能包含凭据的异常。
    console.warn("[sph-auth] route-unavailable");
    return verdict;
  }

  const result = await probeSphSession(partition).catch(() => ({ ok: false }));
  const state = !result.ok ? "unknown" : result.loggedIn ? "valid" : "invalid";
  const code = Number.isSafeInteger(result.errCode) ? result.errCode : "-";
  console.warn(`[sph-auth] ${route.mode} ${state} ${code}`);
  if (result.ok && result.loggedIn === false) {
    return { ...verdict, loggedIn: false, reason: result.reason || "会话已失效" };
  }
  return verdict;
}
