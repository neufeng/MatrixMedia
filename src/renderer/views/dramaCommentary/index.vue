<template>
  <div
    class="page-shell studio"
    v-loading="busy && !selected && !editing"
    :element-loading-text="
      transfer && transfer.percent != null
        ? stage + ' ' + transfer.percent + '%'
        : stage
    "
  >
    <header>
      <div>
        <h1 class="page-title">热剧解说</h1>
        <p>头条横屏 · xAI 编稿 · 本地配音与剪辑</p>
      </div>
      <div>
        <el-button
          size="small"
          icon="el-icon-setting"
          @click="settingsVisible = true"
          >xAI 设置</el-button
        >
        <el-button
          type="primary"
          size="small"
          icon="el-icon-plus"
          @click="
            draft = blank();
            adding = true;
          "
          >新增选题</el-button
        >
      </div>
    </header>
    <el-dialog
      title="热剧解说与 AI 定时发帖共用此配置"
      width="620px"
      append-to-body
      :visible.sync="settingsVisible"
    >
      <XaiSettingsPanel v-if="settingsVisible" />
    </el-dialog>
    <el-tabs v-model="tab">
      <el-tab-pane :label="'选题库 · ' + candidates.length" name="ideas" />
      <el-tab-pane :label="'制作队列 · ' + jobs.length" name="jobs" />
      <el-tab-pane label="热剧搜索" name="search" />
    </el-tabs>
    <DramaSearch
      v-show="tab === 'search'"
      :files="downloads"
      :busy="busy"
      :results="searchResults"
      @clear="searchResults = null"
      @send="send"
    />
    <p v-if="tab !== 'search'">
      {{
        tab === "ideas"
          ? "按综合分排序，前十名优先推荐。支持本地文件和网络直链，请仅使用有权使用的素材。"
          : "原片预览为静音。生成成片后请检查标题、封面与前 30 秒。"
      }}
    </p>
    <el-table
      v-if="tab !== 'search'"
      :data="tab === 'ideas' ? candidates : jobs"
      empty-text="暂无记录"
      row-key="id"
    >
      <el-table-column label="综合分" width="100"
        ><template slot-scope="{ row, $index }"
          ><strong>{{ row.score.toFixed(1) }}</strong
          ><small v-if="tab === 'ideas' && $index < 10"
            >推荐 {{ $index + 1 }}</small
          ></template
        ></el-table-column
      >
      <el-table-column label="剧名 / 集数" min-width="150"
        ><template slot-scope="{ row }"
          >{{ row.title }}<small>{{ row.episode }}</small></template
        ></el-table-column
      >
      <el-table-column prop="angle" label="切入角度" min-width="200" />
      <el-table-column
        v-if="tab === 'ideas'"
        key="scores"
        label="评分明细"
        min-width="230"
        ><template slot-scope="{ row }"
          ><span v-for="(label, key) in labels" :key="key"
            >{{ label }} {{ row[key]
            }}{{
              row.defaultKeys && row.defaultKeys.includes(key)
                ? "（默认）"
                : ""
            }}　</span
          ></template
        ></el-table-column
      >
      <el-table-column v-else key="asset" label="素材 / 授权" min-width="190"
        ><template slot-scope="{ row }"
          >{{ row.filename
          }}<small
            >{{ row.proof || "未登记凭证" }}
            {{ row.until ? "· 至 " + row.until : "" }}</small
          ></template
        ></el-table-column
      >
      <el-table-column label="操作" :width="tab === 'ideas' ? 215 : 320"
        ><template slot-scope="{ row }">
          <el-button
            v-if="row.status === 'candidate'"
            type="primary"
            plain
            size="small"
            @click="
              selected = row;
              rights = {
                auto: false,
                allowed: false,
                until: '',
                proof: '',
                url: '',
              };
              picked = null;
              localId = '';
              remote = downloads.length ? 'local' : 'search';
              matches = [];
              site = 'youtube';
              query = '';
              searched = false;
            "
            >选题定稿</el-button
          >
          <template v-else
            ><el-button
              type="text"
              @click="send(row.status === 'ready' ? 'open' : 'retry', row.id)"
              >{{
                row.status === "ready" ? "原片预览" : "重试预处理"
              }}</el-button
            >
            <el-button
              v-if="row.status === 'ready'"
              type="text"
              @click="
                editing = row;
                softenSubs = !!(row.result && row.result.softenSubs);
                script = row.result ? row.result.script : row.draftScript || '';
              "
              >制作解说</el-button
            >
            <el-button type="text" @click="reset(row)">退回选题</el-button>
          </template>
          <el-button
            v-if="row.status === 'candidate'"
            type="text"
            @click="
              draft = { ...row };
              adding = true;
            "
            >修改</el-button
          >
          <el-button type="text" class="danger" @click="remove(row)"
            >删除</el-button
          >
          <div v-if="row.result">
            <small
              >成片 {{ row.result.seconds }} 秒 · 有效旁白约
              {{ row.result.ratio }}%</small
            >
            <el-button type="text" @click="review = row">终审成片</el-button>
          </div>
        </template></el-table-column
      >
    </el-table>
    <el-dialog
      :title="draft.id ? '修改选题' : '新增选题'"
      :visible.sync="adding"
      destroy-on-close
      width="520px"
      append-to-body
    >
      <el-form label-width="90px" size="small">
        <el-form-item label="剧名"
          ><el-input v-model="draft.title" maxlength="200"
        /></el-form-item>
        <el-form-item label="集数"
          ><el-input
            v-model="draft.episode"
            placeholder="例如 第 3 集"
            maxlength="200"
        /></el-form-item>
        <el-form-item label="切入角度"
          ><el-input v-model="draft.angle" placeholder="选填" maxlength="200"
        /></el-form-item>
        <details :key="draft.id || 'new'">
          <summary>选题评分（选填，展开调整）</summary>
          <p>
            五项默认各 50 分，风险扣分默认
            0。默认分仅用于排序，未采集真实平台数据。
          </p>
          <el-form-item
            v-for="(label, key) in labels"
            :key="key"
            :label="label"
          >
            <el-slider
              v-model="draft[key]"
              show-input
              :show-input-controls="false"
              @change="markScored(key)"
            />
          </el-form-item>
          <el-button type="text" @click="restoreScores">恢复默认分</el-button>
        </details>
      </el-form>
      <el-button
        slot="footer"
        type="primary"
        :loading="busy"
        @click="send(draft.id ? 'edit' : 'add', draft.id, draft)"
        >保存选题</el-button
      >
    </el-dialog>
    <el-dialog
      v-if="selected"
      title="选题定稿 · 头条"
      :visible="true"
      append-to-body
      width="660px"
      :show-close="!busy"
      :close-on-click-modal="!busy"
      :close-on-press-escape="!busy"
      @close="selected = null"
    >
      <h3>{{ selected.title }} · {{ selected.episode }}</h3>
      <div v-if="busy" class="job-progress" role="status">
        <strong>{{ stage }}</strong>
        <el-progress
          v-if="transfer && transfer.percent != null"
          :percentage="transfer.percent"
          :stroke-width="10"
        />
        <div v-else class="waiting"></div>
        <small v-if="transfer && transfer.downloaded != null">
          已下载 {{ size(transfer.downloaded)
          }}<template v-if="transfer.total">
            / {{ size(transfer.total) }}</template
          >
          <template v-if="transfer.speed">
            · {{ size(transfer.speed) }}/秒</template
          >
          <template v-if="transfer.eta != null">
            · 本轨剩余约 {{ transfer.eta }} 秒</template
          >
        </small>
      </div>
      <p>{{ selected.angle }}</p>
      <el-form v-if="!busy" label-width="90px">
        <el-form-item label="素材来源">
          <el-radio-group
            v-model="remote"
            @change="
              rights.url = '';
              matches = [];
              searched = false;
            "
            ><el-radio label="search">平台搜片</el-radio
            ><el-radio label="local">本地视频</el-radio
            ><el-radio label="link">视频直链</el-radio></el-radio-group
          >
        </el-form-item>
        <el-form-item v-if="remote === 'local'" label="本地片源">
          <el-select
            v-model="localId"
            filterable
            style="width: 70%"
            placeholder="选择已下载片源或浏览本机"
          >
            <el-option v-if="picked" :value="picked.id" :label="picked.name" />
            <el-option
              v-for="file in downloads"
              :key="file.id"
              :value="file.id"
              :label="file.title + ' · ' + new Date(file.time).toLocaleString()"
            />
          </el-select>
          <el-button size="small" @click="send('pickSource', selected.id)"
            >浏览本机</el-button
          >
        </el-form-item>
        <template v-if="remote === 'search'">
          <el-form-item label="关键词"
            ><el-input
              v-model.trim="query"
              maxlength="200"
              :placeholder="
                site === 'youtube'
                  ? selected.title + ' ' + selected.episode
                  : selected.title
              "
          /></el-form-item>
          <el-form-item label="平台">
            <el-radio-group
              v-model="site"
              :disabled="busy"
              @change="
                matches = [];
                rights.url = '';
                searched = false;
              "
            >
              <el-radio label="youtube">YouTube</el-radio
              ><el-radio label="youku">优酷</el-radio></el-radio-group
            >
            <el-button
              size="small"
              :loading="busy"
              @click="send('search', selected.id, { site, query })"
              >搜片</el-button
            >
          </el-form-item>
          <div v-if="matches.length" class="matches">
            <button
              type="button"
              :class="{ picked: rights.url === item.url }"
              v-for="item in matches"
              :key="item.url"
              @click="rights.url = item.url"
            >
              {{ item.title
              }}<small
                >{{ item.rank === 2 ? "相关视频 · " : "" }}{{ item.channel }} ·
                {{
                  item.seconds
                    ? Math.floor(item.seconds / 60) +
                      " 分 " +
                      Math.floor(item.seconds % 60) +
                      " 秒"
                    : "时长未知"
                }}</small
              >
            </button>
          </div>
          <p v-else-if="searched">未找到结果，请切换平台或粘贴单集地址。</p>
          <el-form-item label="单集地址"
            ><el-input
              v-model.trim="rights.url"
              placeholder="选择上方结果或粘贴 YouTube / 优酷单集链接"
          /></el-form-item>
          <p>
            请核对集数和时长。仅下载允许保存的公开视频，不读取会员登录。优先使用随片中文字幕，其次英文。
          </p>
        </template>
        <el-form-item v-if="remote === 'link'" label="视频直链"
          ><el-input
            v-model.trim="rights.url"
            placeholder="https://…  MP4 / MOV / MKV"
        /></el-form-item>
        <el-checkbox v-model="rights.auto"
          >用 xAI 编稿并自动配音、剪辑</el-checkbox
        >
        <VoicePicker
          v-if="rights.auto"
          v-model="voice"
          :available="qwenAvailable"
          :busy="busy"
        />
        <p v-if="rights.auto">
          {{ notice }} 平台视频没有独立字幕时，Mac
          会尝试识别画面下方的中文字幕，可能需要数分钟。
        </p>
        <p>以下授权信息均为选填。填写到期日后将检查有效期。</p>
        <el-form-item label="授权凭证"
          ><el-input
            v-model="rights.proof"
            placeholder="选填，合同编号或自有版权记录"
            maxlength="200"
        /></el-form-item>
        <el-form-item label="有效期至"
          ><el-date-picker
            v-model="rights.until"
            placeholder="选填"
            value-format="yyyy-MM-dd"
            :editable="false"
        /></el-form-item>
        <el-checkbox v-model="rights.allowed"
          >已核实该集在头条的商用改编授权（选填）</el-checkbox
        >
      </el-form>
      <el-button
        slot="footer"
        type="primary"
        :loading="busy"
        :disabled="remote !== 'local' && !rights.url"
        @click="
          send('approve', selected.id, {
            ...rights,
            localId: remote === 'local' ? localId : '',
            voice,
            url: remote === 'link' ? rights.url : '',
            page: remote === 'search' ? rights.url : '',
          })
        "
        >{{
          remote !== "local"
            ? "下载并定稿"
            : localId
            ? "使用本地片源定稿"
            : "选择本地视频并定稿"
        }}</el-button
      >
    </el-dialog>
    <el-dialog
      v-if="editing"
      title="制作解说 · 1080p 横屏"
      :visible="true"
      append-to-body
      width="660px"
      @close="editing = null"
      :show-close="!busy"
      :close-on-click-modal="false"
      :close-on-press-escape="!busy"
    >
      <p v-if="busy">{{ stage }}</p>
      <h3>{{ editing.title }} · {{ editing.episode }}</h3>
      <el-button
        size="small"
        :loading="busy"
        @click="send('highlights', editing.id)"
        >提取全集看点</el-button
      >
      <details
        class="points"
        v-if="editing.highlights && editing.highlights.length"
        open
      >
        <summary>
          全片 8 段 · {{ editing.highlights.length }} 个候选看点 ·
          点击时间码插入空行
        </summary>
        <div class="point-list">
          <button
            type="button"
            v-for="point in editing.highlights"
            :key="point.start"
            :disabled="busy"
            @click="insertPoint(point.start)"
          >
            <b>{{ timeLabel(point.start) }}</b> 第 {{ point.part }} 段 ·
            {{ point.tag }} · {{ point.text }}
          </button>
        </div>
      </details>
      <p>
        先在本地分析画面、声音和台词。自动编稿也会执行这一步。已有稿件需重新编稿或手动调整时间码。
      </p>
      <el-button
        v-if="canOcr && !editing.hasSubtitle"
        size="small"
        :loading="busy"
        @click="send('ocr', editing.id)"
        >本地识别硬字幕</el-button
      >
      <el-button
        v-if="editing.hasSubtitle"
        size="small"
        :loading="busy"
        @click="send('generate', editing.id, { manual: true })"
        >另选 SRT 编稿</el-button
      >
      <el-button
        size="small"
        :loading="busy"
        @click="send('generate', editing.id)"
        >{{
          editing.hasSubtitle ? "用已有字幕编稿" : "用 xAI 从 SRT 字幕编稿"
        }}</el-button
      >
      <p>
        {{ notice }}
        也可直接输入解说稿，每行填写原片起始秒数、竖线和一句解说，最多 50
        字。首句建议 10 字内。
      </p>
      <el-input
        type="textarea"
        ref="scriptBox"
        v-model="script"
        :rows="10"
        :disabled="busy"
        placeholder="12|她为什么突然改口？&#10;46|仔细看她手里的信，答案就藏在落款里。"
      />
      <VoicePicker v-model="voice" :available="qwenAvailable" :busy="busy" />
      <el-checkbox v-model="softenSubs"
        >弱化原片底部双语硬字幕（局部柔化）</el-checkbox
      >
      <p>
        每段原片最多 8 秒。头条建议时长为 3～6 分钟，其他时长也可进入发布设置。
      </p>
      <el-button
        slot="footer"
        type="primary"
        :loading="busy"
        :disabled="!script.trim()"
        @click="send('render', editing.id, { script, softenSubs, voice })"
        >配音并生成成片</el-button
      >
    </el-dialog>
    <el-dialog
      v-if="review"
      title="成片终审"
      :visible="true"
      append-to-body
      width="540px"
      @close="review = null"
    >
      <h3>{{ review.title }} {{ review.angle || review.episode }}</h3>
      <p>
        {{ localVoices[review.result.voice] || "系统配音" }} ·
        {{ review.result.seconds }} 秒 · 有效旁白约 {{ review.result.ratio }}% ·
        头条可能使用平台自动选图
      </p>
      <el-button
        v-for="(label, key) in {
          cover: '查看封面',
          intro: '前 30 秒',
          movie: '完整成片',
          folder: '查看成片',
        }"
        :key="key"
        @click="send(key, review.id)"
        >{{ label }}</el-button
      >
      <el-button
        slot="footer"
        type="primary"
        :loading="busy"
        @click="send('publish', review.id)"
        >确认并进入发布设置</el-button
      >
    </el-dialog>
    <LocalVideoPublish ref="publisher" />
  </div>
</template>
<script>
import { ipcRenderer } from "electron";
import DramaSearch from "./DramaSearch.vue";
import VoicePicker from "./VoicePicker.vue";
import XaiSettingsPanel from "@/components/autoPublish/XaiSettingsPanel.vue";
import LocalVideoPublish from "@/components/LocalVideoPublish.vue";
import { localVoices } from "../../../shared/dramaVoices";
import { defaultScores } from "../../../shared/dramaScores";
function blank() {
  return {
    title: "",
    episode: "",
    angle: "",
    ...defaultScores(),
  };
}
export default {
  components: { DramaSearch, VoicePicker, LocalVideoPublish, XaiSettingsPanel },
  data() {
    return {
      settingsVisible: false,
      notice:
        "编稿会将剧名、集数、切入角度和下载、识别或选择的字幕文本及时间码发送给 xAI，可能产生 API 费用。原视频留在本机。",
      downloads: [],
      searchResults: null,
      picked: null,
      localId: "",
      query: "",
      canOcr: navigator.platform.includes("Mac"),
      remote: "search",
      site: "youtube",
      matches: [],
      searched: false,
      editing: null,
      voice: "tingting",
      localVoices,
      qwenAvailable: [],
      softenSubs: false,
      script: "",
      review: null,
      tab: "ideas",
      rows: [],
      busy: false,
      transfer: null,
      stage: "正在处理任务",
      adding: false,
      draft: blank(),
      selected: null,
      rights: {},
      labels: {
        heat: "热度",
        hits: "同类爆款",
        rating: "豆瓣评分",
        nostalgia: "怀旧",
        conflict: "冲突密度",
        risk: "风险扣分",
      },
    };
  },
  computed: {
    candidates() {
      return this.rows.filter((r) => r.status === "candidate");
    },
    jobs() {
      return this.rows.filter((r) => r.status !== "candidate");
    },
  },
  beforeDestroy() {
    ipcRenderer.removeListener("drama:progress", this.onProgress);
  },
  created() {
    ipcRenderer.on("drama:progress", this.onProgress);
    ipcRenderer
      .invoke("drama:studio", { action: "availableVoices" })
      .then((available) => {
        this.qwenAvailable = available;
        if (available.includes("fengshen")) this.voice = "fengshen";
      })
      .catch(() => this.$message.warning("无法检查本地音色，请检查配音环境"));
    ipcRenderer
      .invoke("drama:studio", { action: "downloads" })
      .then((files) => {
        this.downloads = files;
      })
      .catch((e) => this.$message.error(e.message));
    this.send("list");
  },
  methods: {
    size(n) {
      return n < 1048576
        ? (n / 1024).toFixed(1) + " KB"
        : (n / 1048576).toFixed(1) + " MB";
    },
    onProgress(_, stage) {
      if (!this.busy) return;
      this.transfer = typeof stage === "object" ? stage : null;
      this.stage = this.transfer
        ? {
            audio: "下载音轨",
            video: "下载视频轨",
            merge: "合并音视频",
            media: "下载素材",
          }[stage.stage] || "下载素材"
        : stage;
    },
    timeLabel(seconds) {
      return (
        String(Math.floor(seconds / 60)).padStart(2, "0") +
        ":" +
        String(seconds % 60).padStart(2, "0")
      );
    },
    insertPoint(start) {
      this.script =
        (this.script.trimEnd() ? this.script.trimEnd() + "\n" : "") +
        start +
        "|";
      this.$nextTick(() => this.$refs.scriptBox.focus());
    },
    blank,
    markScored(key) {
      this.draft.defaultKeys = (this.draft.defaultKeys || []).filter(
        (k) => k !== key
      );
    },
    restoreScores() {
      this.draft = { ...this.draft, ...defaultScores() };
    },
    async remove(row) {
      if (
        await this.$confirm(
          "删除该选题和模块下载的素材及预览？自行选择的原片和已导出成片会保留。"
        ).catch(() => false)
      )
        this.send("delete", row.id);
    },
    async reset(row) {
      if (
        await this.$confirm(
          "将清除授权登记、下载缓存和预览，保留自行选择的原片及已导出成片。确认退回？"
        ).catch(() => false)
      )
        this.send("reset", row.id);
    },
    async send(action, id, data) {
      if (this.busy) return;
      this.transfer = null;
      this.stage = "正在处理任务";
      this.busy = true;
      try {
        let result = await ipcRenderer.invoke("drama:studio", {
          action,
          id,
          data,
        });
        if (action === "probeDrama") {
          this.searchResults = result;
          if (!data.download) return;
          action = "downloadDrama";
          result = await ipcRenderer.invoke("drama:studio", {
            action,
            data: { token: result[0].token },
          });
        }
        if (action === "searchDrama") {
          this.searchResults = result;
          return;
        }
        if (action === "downloadDrama" || action === "openDownloads") {
          this.downloads = result;
          if (action === "downloadDrama")
            this.$message.success("已保存到本地片源，可在选题定稿时使用");
          return;
        }
        if (action === "pickSource") {
          if (result) {
            this.picked = result;
            this.localId = result.id;
          }
          return;
        }
        if (action === "search") {
          this.matches = result;
          this.searched = true;
          this.rights.url = "";
          return;
        }
        if (action === "generate") {
          if (result) {
            this.script = result;
            this.rows = await ipcRenderer.invoke("drama:studio", {
              action: "list",
            });
            this.editing = this.rows.find((row) => row.id === id);
          }
          return;
        }
        if (action === "publish") {
          this.review = null;
          const publisher = this.$refs.publisher;
          publisher.open(result.filePath);
          if (result.durationHint) this.$message.info(result.durationHint);
          Object.assign(publisher.form, {
            title: result.title,
            bt1: result.title,
            coverPath: result.cover,
          });
          return;
        }
        this.rows = result;
        if (action === "highlights") {
          this.editing = result.find((r) => r.id === id);
          if (!this.editing.highlights)
            this.$message.info(
              "未提取看点，请确认已选整集字幕且视频至少 5 分钟"
            );
        }
        if (action === "ocr") this.editing = result.find((r) => r.id === id);
        if (action === "render") {
          this.editing = null;
          this.review = result.find((r) => r.id === id);
        }
        if (action === "add" || action === "edit") {
          this.adding = false;
          this.tab = "ideas";
        }
        if (action === "approve" && this.jobs.some((r) => r.id === id)) {
          this.selected = null;
          this.tab = "jobs";
          this.review = this.jobs.find((r) => r.id === id && r.result) || null;
        }
      } catch (e) {
        this.$message.error(e.message);
        if (action === "approve") {
          this.rows = await ipcRenderer.invoke("drama:studio", {
            action: "list",
          });
          if (this.jobs.some((r) => r.id === id)) {
            this.selected = null;
            this.tab = "jobs";
          }
        }
      } finally {
        this.busy = false;
      }
    },
  },
};
</script>
<style scoped>
.point-list {
  display: grid;
  max-height: 160px;
  overflow: auto;
}
.point-list button {
  text-align: left;
  padding: 7px 10px;
  color: #42556e;
  background: #f6f9fc;
  border: 0;
  border-bottom: 1px solid white;
  cursor: pointer;
}
.point-list button:hover {
  background: #e8f3ff;
}
.point-list b {
  color: #1b68ae;
  margin-right: 10px;
  font-variant-numeric: tabular-nums;
}
.points {
  margin: 8px 0 14px;
}
.job-progress {
  padding: 18px 0;
}
.job-progress strong {
  display: block;
  margin-bottom: 14px;
}
.job-progress small {
  margin-top: 10px;
}
.waiting {
  height: 8px;
  border-radius: 6px;
  background: linear-gradient(90deg, #edf3fa 25%, #68aaf4 50%, #edf3fa 75%);
  background-size: 200% 100%;
  animation: activity 1.6s linear infinite;
}
@keyframes activity {
  from {
    background-position: 150% 0;
  }
  to {
    background-position: -50% 0;
  }
}
.matches {
  max-height: 225px;
  overflow: auto;
  margin-bottom: 16px;
}
.matches button {
  display: block;
  width: 100%;
  border: 1px solid #e4e7ed;
  background: white;
  text-align: left;
  padding: 9px;
  cursor: pointer;
  color: #293849;
}
.matches button:hover,
.matches .picked {
  border-color: #409eff;
  background: #ecf5ff;
}
summary {
  cursor: pointer;
  color: #2367bd;
  line-height: 32px;
}
details p {
  font-size: 13px;
}
.danger {
  color: #c43c36;
}
.studio {
  padding: 24px;
  overflow: auto;
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
p,
small {
  color: #637489;
  line-height: 1.6;
}
small {
  display: block;
}
strong {
  color: #2367bd;
  font-size: 18px;
}
</style>
