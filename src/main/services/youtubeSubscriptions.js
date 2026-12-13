// 桌面 OAuth，客户端配置和访问令牌只在主进程内存使用。
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const axios = require("axios");
const api = "https://youtube.googleapis.com/youtube/v3/";
const random = () => crypto.randomBytes(32).toString("base64url");

function authorize(client, open) {
  const verifier = random();
  const state = random();
  return new Promise((resolve, reject) => {
    let redirect;
    const server = http.createServer((req, res) => {
      if (!req.url.startsWith("/?")) return res.writeHead(400).end();
      const url = new URL(req.url, "http://127.0.0.1");
      if (
        req.method !== "GET" ||
        url.pathname !== "/" ||
        url.searchParams.get("state") !== state
      ) {
        res.writeHead(400).end();
        return;
      }
      const code = url.searchParams.get("code");
      res
        .writeHead(200, {
          "Content-Type": "text/plain;charset=utf-8",
          "Cache-Control": "no-store",
          Connection: "close",
        })
        .end("请返回 MatrixMedia 查看授权结果。");
      if (!code) return finish(Error("未取得 YouTube 授权"));
      finish(
        null,
        new URLSearchParams({
          code,
          code_verifier: verifier,
          client_id: client.client_id,
          client_secret: client.client_secret,
          redirect_uri: redirect,
          grant_type: "authorization_code",
        }).toString()
      );
    });
    function finish(error, value) {
      clearTimeout(timer);
      server.close();
      if (error) reject(error);
      else resolve(value);
    }
    const timer = setTimeout(
      () => finish(Error("授权超时，请重新连接")),
      180000
    );
    server.once("error", () => finish(Error("无法启动本地授权回调")));
    server.listen(0, "127.0.0.1", () => {
      redirect = "http://127.0.0.1:" + server.address().port + "/";
      const params = new URLSearchParams({
        client_id: client.client_id,
        redirect_uri: redirect,
        response_type: "code",
        state,
        scope: "https://www.googleapis.com/auth/youtube.force-ssl",
        prompt: "select_account",
        code_challenge: crypto
          .createHash("sha256")
          .update(verifier)
          .digest("base64url"),
        code_challenge_method: "S256",
      });
      open("https://accounts.google.com/o/oauth2/v2/auth?" + params).catch(() =>
        finish(Error("无法打开系统浏览器"))
      );
    });
  });
}
function createSubscriptions({
  dialog,
  shell,
  request = axios,
  auth = authorize,
}) {
  let session;
  async function send(config) {
    try {
      return (await request({ ...config, timeout: 25000, maxRedirects: 0 }))
        .data;
    } catch (err) {
      const status = err.response?.status;
      const reason = err.response?.data?.error?.errors?.[0]?.reason;
      if (reason === "subscriptionDuplicate") return { duplicate: true };
      if (status === 401) session = null;
      throw Error(
        status === 403
          ? "请检查 YouTube Data API v3 是否已启用、授权范围和配额。"
          : status === 401
          ? "授权已过期，请重新连接。"
          : "YouTube 请求失败，请检查网络和桌面 OAuth 配置。"
      );
    }
  }
  function account() {
    if (session && Date.now() >= session.until) session = null;
    return session?.name || "";
  }
  async function connect() {
    const { filePaths, canceled } = await dialog.showOpenDialog({
      title: "选择 Google 桌面应用 OAuth 客户端 JSON",
      properties: ["openFile"],
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (canceled) return account();
    let client;
    try {
      client = JSON.parse(fs.readFileSync(filePaths[0], "utf8")).installed;
    } catch {}
    if (
      !client?.client_id?.endsWith?.(".apps.googleusercontent.com") ||
      !client.client_secret
    )
      throw Error(
        "请选择 Google 桌面应用 OAuth 客户端 JSON，普通 API Key 无法订阅。"
      );
    const data = await auth(client, (url) => shell.openExternal(url));
    const token = await send({
      method: "POST",
      url: "https://oauth2.googleapis.com/token",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      data,
    });
    if (!token.access_token) throw Error("未取得访问令牌");
    const headers = { Authorization: "Bearer " + token.access_token };
    const result = await send({
      url: api + "channels",
      params: { part: "snippet", mine: true },
      headers,
    });
    const name = result.items?.[0]?.snippet?.title;
    if (!name) throw Error("该账号没有可用的 YouTube 频道");
    session = { name, headers, until: Date.now() + token.expires_in * 1000 };
    return name;
  }
  async function subscribe(id, name) {
    if (!account()) throw Error("请先连接 YouTube 账号");
    if (!/^UC[\w-]{22}$/.test(id)) throw Error("无效频道");
    const current = session;
    const { response } = await dialog.showMessageBox({
      type: "question",
      buttons: ["取消", "确认订阅"],
      defaultId: 0,
      cancelId: 0,
      message: "使用 " + current.name + " 在 YouTube 订阅 " + name + "？",
      detail: "https://www.youtube.com/channel/" + id,
    });
    if (response !== 1 || session !== current) return "";
    const result = await send({
      method: "POST",
      url: api + "subscriptions",
      params: { part: "snippet" },
      headers: current.headers,
      data: {
        snippet: { resourceId: { kind: "youtube#channel", channelId: id } },
      },
    });
    return result.duplicate ? "已订阅该频道" : "YouTube 订阅成功";
  }
  return {
    account,
    connect,
    subscribe,
    disconnect() {
      session = null;
    },
  };
}
module.exports = { createSubscriptions };
