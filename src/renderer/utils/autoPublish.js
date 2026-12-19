import { ipcRenderer } from "electron";

async function invoke(channel, ...args) {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res || !res.ok) throw new Error((res && res.message) || "操作失败");
  return res;
}

export const listAutoPublish = () => invoke("autoPublish:list");
/** @param {{ pt?: string }} payload */
export const listAutoPublishAccounts = (payload) => invoke("autoPublish:list-accounts", payload || {});
export const saveAutoPublishTask = (input) => invoke("autoPublish:save", input);
export const removeAutoPublishTask = (id) => invoke("autoPublish:remove", id);
export const setAutoPublishEnabled = (id, enabled) => invoke("autoPublish:set-enabled", { id, enabled });
export const runAutoPublishNow = (id) => invoke("autoPublish:run-now", id);

export function onAutoPublishChanged(callback) {
  const fn = () => callback();
  ipcRenderer.on("autoPublish:changed", fn);
  return () => ipcRenderer.removeListener("autoPublish:changed", fn);
}