<template>
  <div
    class="page-shell overseas"
    v-loading="busy && !transfer"
    :element-loading-text="status"
  >
    <div class="head">
      <div>
        <h1 class="page-title">海外选片</h1>
        <p>
          YouTube / X · {{ state.videos.length }} 条候选 · 已关注
          {{ state.following.length }} 位 · 今日下载 {{ state.used }} /
          {{ state.limit }}
        </p>
      </div>
      <div>
        <el-button size="small" icon="el-icon-download" @click="pasteLink(false)"
          >链接下载</el-button
        >
        <el-button size="small" @click="connect">{{
          state.youtubeAccount
            ? "断开 · " + state.youtubeAccount
            : "连接 YouTube"
        }}</el-button>
        <el-button size="small" @click="settings = true">采集设置</el-button
        ><el-button
          type="primary"
          size="small"
          icon="el-icon-refresh"
          @click="scan"
          >立即采集</el-button
        >
      </div>
    </div>
    <el-alert
      v-if="state.scanWarning"
      type="warning"
      show-icon
      :closable="false"
      title="请检查采集结果"
      :description="state.scanWarning"
    />
    <el-alert
      v-if="submitted"
      type="success"
      title="任务已提交"
      @close="submitted = false"
    >
      <el-button type="text" @click="$router.push('/video-manager')"
        >前往视频管理查看各平台发布进度</el-button
      >
    </el-alert>
    <div class="topics">
      <el-radio-group
        v-model="category"
        size="small"
        @change="
          channel = '';
          limit = 36;
        "
      >
        <el-radio-button label=""
          >全部方向 {{ state.videos.length }}</el-radio-button
        >
        <el-radio-button v-for="key in categories" :key="key" :label="key"
          >{{ key }} {{ categoryCounts[key] }}</el-radio-button
        >
      </el-radio-group>
      <small>按搜索词归类，分方向浏览时优先显示标题相关的作品。</small>
    </div>
    <div class="columns">
      <aside ref="creators">
        <h3>推荐博主 · {{ filtered.creators.length }}</h3>
        <el-button size="mini" icon="el-icon-plus" @click="pasteLink(true)"
          >添加博主</el-button
        >
        <el-switch
          v-model="only"
          active-text="只看关注"
          @change="changeScope"
        />
        <p>本地关注仅用于筛选。YouTube 订阅需单独确认。</p>
        <div
          v-for="c in filtered.creators"
          :key="c.id"
          class="author"
          :class="{ active: channel === c.id }"
        >
          <button class="name" @click="channel = channel === c.id ? '' : c.id">
            {{ c.name
            }}<small>{{ c.count }} 条 · {{ count(c.views) }} 播放</small>
          </button>
          <el-button type="text" @click="request('follow', c.id)">{{
            followed(c.id) ? "取消本地关注" : "+ 本地关注"
          }}</el-button>
          <el-button type="text" size="mini" @click="subscribe(c.id)"
            >{{
              state.youtubeAccount ? "订阅到 YouTube" : "前往 YouTube 订阅"
            }}
            ↗</el-button
          >
          <el-checkbox
            v-if="followed(c.id)"
            :value="state.approved.includes(c.id)"
            @change="approve(c.id)"
            >允许自动下载</el-checkbox
          >
        </div>
      </aside>
      <section>
        <div class="head">
          <h3>
            {{ selected ? selected.name : "候选视频" }}
            <el-button v-if="selected" type="text" @click="channel = ''"
              >全部博主</el-button
            >
          </h3>
          <el-checkbox v-model="local">仅已下载</el-checkbox>
        </div>
        <p>点击封面查看原片。转发时可多选平台和账号，确认后才会发布。</p>
        <el-empty
          v-if="!videos.length"
          description="暂无匹配视频，请调整筛选或立即采集"
        />
        <div class="cards">
          <article v-for="v in videos.slice(0, limit)" :key="v.id">
            <button class="cover" @click="preview(v.id)">
              <img
                v-if="v.platform !== 'x' || v.thumbnail"
                loading="lazy"
                referrerpolicy="no-referrer"
                :src="v.platform === 'x' ? v.thumbnail : 'https://i.ytimg.com/vi/' + v.id + '/mqdefault.jpg'"
                :alt="v.title"
              />
              <span v-else>在 X 查看原帖</span>
              <b>{{ v.platform === "x" ? "X · " : "" }}{{ v.duration ? Math.round(v.duration) + " 秒" : "视频" }}</b>
            </button>
            <div class="info">
              <strong :title="v.title">{{ v.title }}</strong>
              <small>{{ v.name }} · {{ count(v.views) }} 播放</small>
              <div class="head">
                <el-button
                  type="text"
                  :disabled="v.available"
                  @click="prepare(v, false)"
                  >{{ v.available ? "已下载" : "下载" }}</el-button
                >
                <el-button
                  type="primary"
                  size="mini"
                  icon="el-icon-position"
                  @click="prepare(v, true)"
                  >一键转发</el-button
                >
              </div>
            </div>
          </article>
        </div>
        <el-button v-if="videos.length > limit" type="text" @click="limit += 36"
          >加载更多</el-button
        >
      </section>
    </div>
    <el-dialog
      title="采集设置"
      width="480px"
      :visible.sync="settings"
      append-to-body
      @open="reset"
    >
      <p>点击添加该方向的搜索词，删除对应行可停止采集。</p>
      <el-button
        v-for="key in categories"
        :key="key"
        size="mini"
        @click="addCategory(key)"
        >+ {{ key }}</el-button
      >
      <p>搜索关键词，每行一个</p>
      <el-input type="textarea" :rows="5" v-model="topics" />
      <p>每日下载上限（手动和自动共用，0 为暂停）</p>
      <el-input-number size="small" v-model="quota" :min="0" :precision="0" />
      <p>
        应用运行时每天 09:00
        后采集，只自动下载已授权的关注频道。仅关注模式会跳过关键词搜索。
      </p>
      <p v-if="state.report" class="report">
        {{ state.lastRun }} · {{ state.report }}
      </p>
      <div slot="footer">
        <el-button @click="settings = false">取消</el-button
        ><el-button type="primary" @click="save">保存</el-button>
      </div>
    </el-dialog>
    <el-dialog
      :visible="!!transfer"
      :title="transfer && transfer.heading"
      width="460px"
      append-to-body
      :close-on-click-modal="false"
      :close-on-press-escape="false"
      :show-close="false"
    >
      <div v-if="transfer" class="transfer">
        <strong>{{ progress.source || transfer.title }}</strong>
        <div class="head">
          <span
            ><i v-if="progress.percent == null" class="el-icon-loading" />
            {{ stageText }}</span
          >
          <span>已用时 {{ elapsed }} 秒</span>
        </div>
        <el-progress
          v-if="progress.percent != null"
          :percentage="progress.percent"
          :stroke-width="8"
        />
        <small v-if="progress.stage === 'scan' && progress.total">
          命中 {{ progress.hits }} 条（含重复） · 新增 {{ progress.added }} 条 ·
          失败 {{ progress.failed }} 个来源
        </small>
        <small v-if="progress.downloaded != null">
          {{ size(progress.downloaded)
          }}<template v-if="progress.total">
            / {{ size(progress.total) }}</template
          >
          <template v-if="progress.speed">
            · {{ size(progress.speed) }}/秒</template
          >
          <template v-if="progress.eta > 0">
            · 预计还需 {{ progress.eta }} 秒</template
          >
        </small>
        <p v-if="transfer.forward">
          准备完成后将打开账号选择，确认后才会提交发布。
        </p>
      </div>
    </el-dialog>
    <LocalVideoPublish ref="publisher" @published="submitted = true" />
  </div>
</template>
<script>
import { ipcRenderer, shell } from "electron";
import { presets, rank } from "../../../shared/youtubeTopics.js";
import LocalVideoPublish from "@/components/LocalVideoPublish.vue";
export default {
  name: "OverseasVideos",
  components: { LocalVideoPublish },
  data() {
    return {
      state: {
        videos: [],
        creators: [],
        approved: [],
        following: [],
        topics: [],
        used: 0,
        limit: 5,
      },
      busy: false,
      submitted: false,
      transfer: null,
      progress: {},
      elapsed: 0,
      status: "",
      settings: false,
      topics: "",
      quota: 5,
      category: "",
      categories: Object.keys(presets),
      channel: "",
      local: false,
      only: false,
      limit: 36,
    };
  },
  computed: {
    stageText() {
      if (this.progress.stage === "scan") {
        const { completed, total } = this.progress;
        return total
          ? `已处理 ${completed} / ${total} 个来源`
          : "正在准备采集…";
      }
      return (
        {
          resolve: "正在获取视频信息",
          video: "正在下载画面",
          audio: "正在下载音轨",
          media: "正在下载视频",
          merge: "正在合并画面和音轨",
          verify: "正在检查本地文件",
        }[this.progress.stage] || "正在准备视频"
      );
    },
    categoryCounts() {
      return Object.fromEntries(
        this.categories.map((key) => [
          key,
          this.state.videos.filter(
            (v) => v.categories && v.categories.includes(key)
          ).length,
        ])
      );
    },
    filtered() {
      return this.category ? rank(this.state, this.category) : this.state;
    },
    selected() {
      return this.filtered.creators.find((c) => c.id === this.channel);
    },
    videos() {
      return this.filtered.videos.filter(
        (v) =>
          (!this.local || v.available) &&
          (!this.selected || v.channel === this.channel)
      );
    },
  },
  mounted() {
    this.request("state");
  },
  activated() {
    if (!this.busy) this.request("state");
  },
  beforeDestroy() {
    this.stopProgress();
  },
  methods: {
    size(bytes) {
      return bytes < 1048576
        ? (bytes / 1024).toFixed(1) + " KB"
        : (bytes / 1048576).toFixed(1) + " MB";
    },
    scan() {
      return this.withProgress(
        "scan",
        undefined,
        { heading: "正在采集 YouTube 视频", title: "正在读取采集来源…" },
        "scan"
      );
    },
    async pasteLink(creator) {
      const input = await this.$prompt(
        creator
          ? "粘贴 YouTube 频道主页链接。添加后可在推荐列表中本地关注，采集该频道的 Shorts。"
          : "支持 YouTube 视频、Shorts 和 X 公开帖子（取首个视频）。请确认平台允许下载且你已获得授权。",
        creator ? "添加推荐博主" : "通过链接下载视频",
        {
          inputPlaceholder: creator
            ? "https://www.youtube.com/@..."
            : "https://x.com/.../status/... 或 YouTube 链接",
          inputPattern: /\S/,
          inputErrorMessage: "请粘贴链接",
          confirmButtonText: creator ? "添加" : "确认并下载",
          cancelButtonText: "取消",
        }
      ).catch(() => null);
      if (!input) return;
      const url = input.value.trim();
      if (creator) {
        if (await this.request("addCreator", null, { url })) {
          this.category = "";
          this.$refs.creators.scrollTop = 0;
        }
        return;
      }
      const result = await this.withProgress(
        "downloadLink", null,
        { heading: "下载视频", title: url.split("?")[0] },
        "resolve", { url }
      );
      if (result) {
        this.category = "";
        this.channel = "";
        shell.showItemInFolder(result.filePath);
      }
    },
    async withProgress(action, id, transfer, stage, extra) {
      if (this.busy || this.transfer) return;
      this.transfer = transfer;
      this.progress = { stage };
      this.elapsed = 0;
      const start = Date.now();
      this._timer = setInterval(() => {
        this.elapsed = Math.floor((Date.now() - start) / 1000);
      }, 1000);
      this._onProgress = (_, data) => {
        if (data.id === id) this.progress = data;
      };
      ipcRenderer.on("overseas:progress", this._onProgress);
      try {
        return await this.request(action, id, extra);
      } finally {
        this.stopProgress();
      }
    },
    stopProgress() {
      clearInterval(this._timer);
      if (this._onProgress)
        ipcRenderer.removeListener("overseas:progress", this._onProgress);
      this._onProgress = null;
      this.transfer = null;
    },
    addCategory(key) {
      const current = this.topics
        .split("\n")
        .map((t) => t.trim())
        .filter(Boolean);
      this.topics = [...new Set([...current, ...presets[key]])].join("\n");
    },
    followed(id) {
      return this.state.following.includes(id);
    },
    count(n) {
      return Number(n).toLocaleString("zh-CN");
    },
    preview(id) {
      if (/^x\.\d+$/.test(id)) return shell.openExternal("https://x.com/i/status/" + id.slice(2));
      shell.openExternal(
        "https://www.youtube.com/watch?v=" + encodeURIComponent(id)
      );
    },
    reset() {
      this.topics = this.state.topics.join("\n");
      this.quota = this.state.limit;
    },
    async request(action, id, extra = {}) {
      if (this.busy) return;
      this.busy = true;
      this.status =
        action === "connect"
          ? "请在浏览器中完成 YouTube 授权…"
          : action === "addCreator"
          ? "正在读取 YouTube 频道…"
          : action === "scan"
          ? "正在采集 YouTube 视频…"
          : ["prepare", "download"].includes(action)
          ? "正在准备本地视频…"
          : "正在读取选片…";
      try {
        const result = await ipcRenderer.invoke("overseas:youtube", {
          action,
          id,
          topics: this.state.topics.join("\n"),
          limit: this.state.limit,
          only: this.state.only,
          ...extra,
        });
        if (action === "scan") {
          this.local = false;
          this.channel = "";
        }
        this.state = result;
        this.only = result.only;
        if (!this.selected) this.channel = "";
        if (result.message) this.$message.info(result.message);
        return result;
      } catch (e) {
        if (action === "subscribe" && e.message.includes("过期"))
          this.state.youtubeAccount = "";
        this.$message.error(
          e.message.includes("ENOENT")
            ? "找不到 yt-dlp，请安装后重启应用"
            : e.message
        );
      } finally {
        this.busy = false;
      }
    },
    async save() {
      if (
        await this.request("save", null, {
          topics: this.topics,
          limit: this.quota,
        })
      )
        this.settings = false;
    },
    async changeScope() {
      await this.request("save", null, { only: this.only });
      this.only = this.state.only;
    },
    async connect() {
      if (this.state.youtubeAccount) return this.request("disconnect");
      if (
        await this.confirm(
          "选择 Google 桌面应用 OAuth 客户端 JSON 后，在浏览器授权。YouTube 授权范围包含管理账号内容，应用仅查询当前频道、按确认订阅。令牌仅本次运行有效。没有配置可直接点「前往 YouTube 订阅」。"
        )
      )
        await this.request("connect");
    },
    subscribe(id) {
      if (this.state.youtubeAccount) return this.request("subscribe", id);
      return shell.openExternal(
        "https://www.youtube.com/channel/" +
          encodeURIComponent(id) +
          "?sub_confirmation=1"
      );
    },
    async approve(id) {
      if (
        !this.state.approved.includes(id) &&
        !(await this.confirm("确认该频道允许下载，且已取得所需授权？"))
      )
        return;
      await this.request("approve", id);
    },
    confirm(text) {
      return this.$confirm(text, "授权确认", { confirmButtonText: "继续" })
        .then(() => true)
        .catch(() => false);
    },
    async prepare(v, forward) {
      if (!v.available && this.state.used >= this.state.limit)
        return this.$message.warning("已达到今日下载上限");
      if (
        !v.available &&
        !(await this.confirm(
          forward
            ? "将下载后打开平台选择。请确认有权下载及跨平台转载。"
            : "请确认平台允许下载且你已获得授权。"
        ))
      )
        return;
      if (this.busy || this.transfer) return;
      this.submitted = false;
      const result = await this.withProgress(
        forward ? "prepare" : "download",
        v.id,
        { title: v.title, forward, heading: forward ? "准备转发" : "下载视频" },
        v.available ? "verify" : "resolve"
      );
      if (forward && result && this.$refs.publisher)
        this.$refs.publisher.openForward(result.filePath, v.title);
    },
  },
};
</script>
<style scoped>
.topics {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin: 12px 0;
}
.transfer .head {
  margin: 16px 0 12px;
}
.head,
.columns,
.author {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.columns {
  align-items: flex-start;
  gap: 22px;
}
aside {
  width: 220px;
  flex: none;
  position: sticky;
  top: 0;
  max-height: 76vh;
  overflow: auto;
}
section {
  flex: 1;
  min-width: 0;
}
.author {
  flex-wrap: wrap;
  padding: 12px 6px;
  border-bottom: 1px solid #e8edf3;
  gap: 4px;
}
.active {
  background: #eaf3ff;
}
button.name,
.cover {
  border: 0;
  background: transparent;
  text-align: left;
  cursor: pointer;
  padding: 0;
  color: inherit;
}
.name {
  flex: 1;
  overflow-wrap: anywhere;
  font-weight: 600;
}
small,
p {
  color: #788699;
  font-size: 13px;
  line-height: 1.6;
}
small {
  display: block;
  font-weight: 400;
  margin: 6px 0;
}
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(215px, 1fr));
  gap: 16px;
}
article {
  border-radius: 12px;
  border: 1px solid #e5eaf1;
  overflow: hidden;
  background: white;
}
.cover,
img {
  width: 100%;
  display: block;
  aspect-ratio: 16/9;
}
.cover {
  position: relative;
  background: #eef2f7;
}
b {
  position: absolute;
  bottom: 7px;
  right: 7px;
  background: #000a;
  color: white;
  font-size: 12px;
  padding: 3px 6px;
  border-radius: 4px;
}
.info {
  padding: 12px;
}
strong {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  line-height: 21px;
  height: 42px;
  overflow-wrap: anywhere;
}
.report {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 150px;
  overflow: auto;
}
</style>
