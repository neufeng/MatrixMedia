import { isSphCookie } from "./sphCookieSession.js";
import { isSphLoginUrl } from "../../shared/loginState.js";

const platform = "https://channels.weixin.qq.com/platform";
const visibleLogin = `Array.from(document.querySelectorAll(
  '.login__type__container_qrcode, iframe[src*="login-for-iframe"], iframe[src*="qrconnect"]'
)).some(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')`;

async function stillScanning(wc) {
  if (wc.isDestroyed() || wc.isLoadingMainFrame()) return false;
  const url = new URL(wc.getURL());
  if (url.origin !== "https://channels.weixin.qq.com") return false;
  if (isSphLoginUrl(url.href) || url.pathname === "/login") return true;
  return /^\/platform\/?$/.test(url.pathname) && await wc.executeJavaScript(visibleLogin);
}

// 给站点留出自然跳转时间。只在本账号写入会话后或用户再次打开窗口时检查。
// 每个窗口最多补跳一次，避免站点拒绝登录时循环刷新二维码。
export function watchSphLoginWindow(win, partition, probe) {
  const wc = win.webContents;
  const cookies = wc.session.cookies;
  let timer;
  let revision = 0;
  let stopped = false;
  function stop() {
    stopped = true;
    clearTimeout(timer);
    cookies.removeListener("changed", changed);
    win.removeListener("closed", stop);
    delete win._mmCheckSphLogin;
  }
  function changed(event, cookie, cause, removed) {
    if (cookie.name !== "sessionid" || !isSphCookie(cookie)) return;
    clearTimeout(timer);
    revision++;
    if (!removed && cookie.value) schedule();
  }
  function schedule(attempt = 0) {
    clearTimeout(timer);
    const version = ++revision;
    const current = () => !stopped && version === revision && !wc.isDestroyed();
    timer = setTimeout(async () => {
      try {
        if (!current()) return;
        const url = wc.getURL();
        if (wc.isLoadingMainFrame()) {
          if (attempt < 2) schedule(attempt + 1);
          return;
        }
        if (!await stillScanning(wc) || !current()) return;
        const result = await probe(partition);
        if (!current() || wc.getURL() !== url) return;
        if (!result.ok || !result.loggedIn) {
          if (attempt < 2) schedule(attempt + 1);
          else console.warn("[sph-login-window]", result.ok ? "会话未通过验证" : "无法确认登录状态");
          return;
        }
        if (!await stillScanning(wc) || !current() || wc.getURL() !== url || wc.isLoadingMainFrame()) return;
        stop();
        console.info("[sph-login-window] 会话有效，扫码页未跳转，重新进入后台");
        await win.loadURL(platform);
      } catch (_) {
        if (!wc.isDestroyed()) console.warn("[sph-login-window] 检查扫码页或进入后台失败");
      }
    }, 1500);
  }
  win._mmCheckSphLogin = () => schedule();
  cookies.on("changed", changed);
  win.once("closed", stop);
}
