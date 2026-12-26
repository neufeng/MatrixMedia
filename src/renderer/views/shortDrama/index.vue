<template>
  <div class="page-shell short" v-loading="busy" :element-loading-text="stage">
    <header>
      <h1 class="page-title">AI 短剧</h1>
      <el-select
        size="small"
        :value="p.id || ''"
        placeholder="打开项目"
        @change="load"
        filterable
      >
        <el-option
          v-for="x in projects"
          :key="x.id"
          :label="x.title || '未命名'"
          :value="x.id"
        />
      </el-select>
      <el-button size="small" icon="el-icon-plus" @click="create"
        >新建</el-button
      >
      <el-button size="small" @click="create(true)">复制为下一集</el-button>
      <el-button
        v-if="p.id"
        size="small"
        type="danger"
        plain
        icon="el-icon-delete"
        :disabled="busy"
        @click="deleteEpisode"
        >删除本集</el-button
      >
      <span class="space"></span>
      <small>{{ dirty ? "有未保存的修改" : p.id ? "已保存" : "新项目" }}</small>
      <el-button size="small" icon="el-icon-folder-checked" @click="run('save')"
        >保存</el-button
      >
      <el-button
        size="small"
        type="primary"
        icon="el-icon-video-camera"
        @click="run('render')"
        >合成视频</el-button
      >
    </header>
    <div class="workspace">
      <aside>
        <div class="row">
          <b>剧集设置</b>
          <el-button v-if="!p.id && !dirty" type="text" @click="example"
            >载入双人示例</el-button
          >
        </div>
        <label>系列 / 集名</label>
        <el-input
          size="small"
          v-model="p.title"
          maxlength="80"
          placeholder="未命名短剧"
        />
        <label>画幅</label>
        <el-radio-group size="small" v-model="p.ratio">
          <el-radio-button label="9:16">竖屏 9:16</el-radio-button
          ><el-radio-button label="16:9">横屏 16:9</el-radio-button>
        </el-radio-group>
        <label>统一画风</label>
        <el-input type="textarea" :rows="2" v-model="p.style" maxlength="500" />
        <label>故事梗概或剧本</label>
        <el-input
          type="textarea"
          :rows="5"
          v-model="p.idea"
          maxlength="5000"
          placeholder="例：古代客栈里，掌柜宣布涨薪，伙计却发现涨的是房租。"
        />
        <div class="row">
          <label>模型与服务商</label
          ><el-button
            type="text"
            @click="$router.push('/project-detail?tab=ai')"
            >AI 设置</el-button
          >
        </div>
        <div class="provider" v-for="key in ['writer', 'artist']" :key="key">
          <span>{{ key === "writer" ? "编剧" : "绘图" }}</span>
          <el-select
            size="small"
            v-model="p[key]"
            placeholder="选择服务商"
            @change="ifArtist(key)"
          >
            <el-option
              v-for="c in providers"
              :key="c.id"
              :value="c.id"
              :disabled="key === 'artist' && !c.imageModel"
              :label="
                c.name +
                ' · ' +
                (key === 'writer' ? c.model : c.imageModel || '未配置图片模型')
              "
            />
          </el-select>
        </div>
        <el-checkbox v-if="grok" v-model="p.useRef"
          >用 Grok 定妆图作参考</el-checkbox
        >
        <p v-if="p.useRef">
          生图时会将说话人的 AI 定妆图发回同一 Grok 服务商。
        </p>
        <el-button
          class="wide"
          type="primary"
          plain
          size="small"
          icon="el-icon-magic-stick"
          @click="run('write')"
          >生成剧本与分镜</el-button
        >
        <p>
          编剧会发送梗概和角色设定。绘图会发送画风、角色和画面描述。模型调用可能计费。
        </p>
        <label>图生视频</label>
        <el-select
          size="small"
          v-model="p.videoProvider"
          placeholder="选择 Grok 服务商"
        >
          <el-option
            v-for="c in providers.filter((x) => x.grok)"
            :key="c.id"
            :value="c.id"
            :label="c.name"
          />
        </el-select>
        <el-select
          class="wide"
          size="small"
          filterable
          allow-create
          default-first-option
          v-model="p.videoModel"
          placeholder="输入视频模型"
        >
          <el-option
            v-for="model in [defaultVideoModel, 'grok-imagine-video-1.5']"
            :key="model"
            :label="model"
            :value="model"
          />
        </el-select>
        <p>
          先补齐分镜图片，再生成动作。仅将同一 Grok
          服务商生成的图片、动作描述和台词发回该服务商。配音在本地对齐。
        </p>
        <el-button
          class="wide"
          size="small"
          type="primary"
          plain
          :disabled="!pendingVideos"
          @click="run('animateAll')"
          >补齐动态镜头 ({{ pendingVideos }})</el-button
        >
        <label>背景音乐</label>
        <div class="row">
          <el-button size="mini" @click="run('music')">{{
            p.music ? "更换音乐" : "导入本地音乐"
          }}</el-button>
          <el-button
            type="text"
            v-if="p.music"
            @click="p.music = p.musicName = ''"
            >移除</el-button
          >
        </div>
        <template v-if="p.music"
          ><p>{{ p.musicName }} · {{ p.volume }}%</p>
          <el-slider v-model="p.volume"
        /></template>
      </aside>
      <main>
        <div class="row">
          <el-radio-group v-model="tab" size="small" @change="stop">
            <el-radio-button label="cast"
              >角色 · {{ p.cast.length }}</el-radio-button
            >
            <el-radio-button label="shots"
              >分镜 · {{ p.shots.length }}</el-radio-button
            >
          </el-radio-group>
          <div v-if="tab === 'shots'">
            <el-button size="small" v-if="p.shots.length" @click="toggleAll">{{
              p.shots.every((x) => x.dynamic) ? "全部改为图片" : "全部改为动态"
            }}</el-button>
            <el-button size="small" @click="run('fill')" :disabled="!missing"
              >补齐画面 ({{ missing }})</el-button
            >
            <el-button size="small" icon="el-icon-plus" @click="addShot"
              >加镜头</el-button
            >
          </div>
          <el-button v-else size="small" icon="el-icon-plus" @click="addCast"
            >加角色</el-button
          >
        </div>
        <template v-if="tab === 'cast'">
          <p>
            每个角色绑定一个音色。定妆图可选，复制为下一集时保留角色和画风。
          </p>
          <article v-for="c in p.cast" :key="c.id">
            <div class="art">
              <figure>
                <el-image
                  v-if="thumbs[c.portrait]"
                  :src="thumbs[c.portrait]"
                  fit="contain"
                  :preview-src-list="[thumbs[c.portrait]]"
                /><i v-else class="el-icon-user" />
              </figure>
              <el-button type="text" @click="run('portrait', { role: c.id })">{{
                c.portrait ? "重绘定妆图" : "生成定妆图"
              }}</el-button>
            </div>
            <div class="body">
              <div class="row">
                <el-input
                  size="small"
                  v-model="c.name"
                  maxlength="24"
                  placeholder="角色名"
                />
                <el-button
                  type="text"
                  v-if="c.portrait"
                  @click="c.portrait = ''"
                  >清除图</el-button
                >
                <el-button type="text" @click="removeCast(c)"
                  >移除角色</el-button
                >
              </div>
              <el-input
                type="textarea"
                v-model="c.look"
                :rows="2"
                maxlength="500"
                placeholder="年龄、脸型、发型、服装、性格和标志性配饰"
              />
              <VoicePicker
                v-model="c.voice"
                :available="available"
                :busy="busy"
                label="角色音色"
                @preview="stop"
              />
            </div>
          </article>
        </template>
        <template v-else>
          <p>
            每镜一句，建议 22 字以内，最长 8
            秒。合成保留已有图片，修改描述后可单独重绘。配音按台词和音色复用。
          </p>
          <el-empty
            v-if="!p.shots.length"
            description="填写故事生成分镜，或手动加镜头"
          />
          <article v-for="(s, i) in p.shots" :key="s.id">
            <div class="art">
              <figure :class="{ wideShot: p.ratio === '16:9' }">
                <el-image
                  v-if="thumbs[s.image]"
                  :src="thumbs[s.image]"
                  fit="contain"
                  :preview-src-list="[thumbs[s.image]]"
                /><i v-else class="el-icon-picture-outline" />
              </figure>
              <div>
                <el-button
                  type="text"
                  :disabled="s.locked"
                  @click="run('picture', { shot: s.id })"
                  >{{ s.image ? "重绘" : "生图" }}</el-button
                >
                <el-button
                  type="text"
                  :disabled="s.locked"
                  @click="run('import', { shot: s.id })"
                  >导入</el-button
                >
              </div>
              <el-checkbox v-if="s.image" v-model="s.locked"
                >锁定画面</el-checkbox
              >
              <el-button
                v-if="s.image && !s.locked"
                type="text"
                @click="s.image = ''"
                >清除</el-button
              >
            </div>
            <div class="body">
              <div class="row controls">
                <b>{{ String(i + 1).padStart(2, "0") }}</b>
                <el-select v-model="s.role" size="small" @change="stop"
                  ><el-option
                    v-for="c in p.cast"
                    :key="c.id"
                    :label="c.name + ' · ' + (voices[c.voice] || 'Tingting')"
                    :value="c.id"
                /></el-select>
                <el-select
                  v-if="!s.dynamic"
                  v-model="s.motion"
                  size="small"
                  style="width: 95px"
                  ><el-option
                    v-for="(v, k) of motions"
                    :key="k"
                    :label="v"
                    :value="k"
                /></el-select>
                <span class="space"></span>
                <el-button
                  type="text"
                  title="上移"
                  icon="el-icon-top"
                  :disabled="!i"
                  @click="move(i, -1)"
                />
                <el-button
                  type="text"
                  title="下移"
                  icon="el-icon-bottom"
                  :disabled="i === p.shots.length - 1"
                  @click="move(i, 1)"
                />
                <el-button
                  type="text"
                  title="复制镜头"
                  icon="el-icon-copy-document"
                  @click="copy(i)"
                />
                <el-button
                  type="text"
                  title="删除镜头"
                  icon="el-icon-delete"
                  @click="removeShot(i)"
                />
              </div>
              <el-input
                size="small"
                v-model="s.text"
                maxlength="50"
                show-word-limit
                placeholder="台词"
                @input="stop"
              />
              <el-input
                type="textarea"
                :rows="2"
                v-model="s.scene"
                maxlength="1200"
                placeholder="画面描述，包含地点、人物动作、表情与景别"
              />
              <div class="controls">
                <el-switch v-model="s.dynamic" active-text="动态镜头" />
                <el-button
                  size="mini"
                  :icon="
                    playing === s.id ? 'el-icon-video-pause' : 'el-icon-headset'
                  "
                  @click="play(s)"
                  >{{ playing === s.id ? "停止" : "试听台词" }}</el-button
                >
                <el-button size="mini" @click="play(s, true)"
                  >重新配音</el-button
                >
                <small v-if="lengths[voiceKey(p, s)]"
                  >{{ lengths[voiceKey(p, s)] }} 秒</small
                >
              </div>
              <div v-if="s.dynamic" class="motion-panel">
                <el-input
                  type="textarea"
                  :rows="2"
                  v-model="s.action"
                  maxlength="600"
                  placeholder="连续动作与运镜，例如抬头、挑眉，轻点食指后停住。留空采用画面描述。"
                />
                <div class="controls">
                  <el-button
                    type="primary"
                    plain
                    size="mini"
                    :disabled="!s.image"
                    @click="run('animate', { shot: s.id })"
                    >{{ videoReady(p, s) ? "重做动作" : "图生视频" }}</el-button
                  >
                  <el-button
                    v-if="videoReady(p, s)"
                    size="mini"
                    @click="run('motionPreview', { shot: s.id })"
                    >预览本镜</el-button
                  >
                  <small v-else>{{
                    !s.image
                      ? "请先生成分镜图"
                      : s.clip
                      ? "内容已变更，需更新动作"
                      : "待生成"
                  }}</small>
                  <el-checkbox v-model="s.closeUp">上半身特写</el-checkbox>
                  <el-checkbox v-model="s.sync">口型对齐</el-checkbox>
                  <template v-if="s.sync">
                    <small title="正数延后画面，负数提前画面"
                      >画面偏移 (ms)</small
                    >
                    <el-input-number
                      v-model="s.offset"
                      size="mini"
                      :min="-500"
                      :max="500"
                      :step="40"
                      :precision="0"
                    />
                  </template>
                </div>
              </div>
            </div>
          </article>
        </template>
        <div class="result row" v-if="p.output">
          <div>
            <b>上次成片 · {{ p.output.seconds.toFixed(1) }} 秒</b>
            <el-tag size="mini" type="warning" v-if="dirty || p.output.stale"
              >有修改，需重新合成</el-tag
            >
            <p>
              {{ p.output.title }} ·
              {{ new Date(p.output.created).toLocaleString() }}
            </p>
          </div>
          <div>
            <el-button size="small" @click="show('folder')">目录</el-button
            ><el-button size="small" @click="show('open')">预览</el-button
            ><el-button type="primary" size="small" @click="show('output')"
              >发布设置</el-button
            >
          </div>
        </div>
      </main>
    </div>
    <LocalVideoPublish ref="publisher" />
  </div>
</template>
<script>
import { ipcRenderer } from "electron";
import VoicePicker from "../dramaCommentary/VoicePicker.vue";
import LocalVideoPublish from "@/components/LocalVideoPublish.vue";
import { localVoices } from "../../../shared/dramaVoices";
import {
  motions,
  voiceKey,
  videoReady,
  defaultVideoModel,
} from "../../../shared/shortDrama";
const rpc = (op, args = {}) =>
  ipcRenderer.invoke("drama:studio", {
    action: "shortDrama",
    data: { op, ...args },
  });
const motionFields = () => ({
  action: "",
  dynamic: false,
  sync: true,
  closeUp: false,
  offset: 0,
  clip: "",
  clipKey: "",
});
const uid = () => crypto.randomUUID();
const cast = (name, voice) => ({
  id: uid(),
  name,
  voice,
  look: "",
  portrait: "",
});
function blank() {
  return {
    id: "",
    title: "",
    style: "国风插画，暖色光影，电影构图",
    idea: "",
    ratio: "9:16",
    volume: 12,
    music: "",
    musicName: "",
    writer: "",
    artist: "",
    useRef: false,
    videoModel: defaultVideoModel,
    videoProvider: "",
    cast: [],
    shots: [],
  };
}
export default {
  components: { VoicePicker, LocalVideoPublish },
  data() {
    return {
      p: blank(),
      projects: [],
      available: [],
      providers: [],
      voices: localVoices,
      motions,
      defaultVideoModel,
      thumbs: {},
      lengths: {},
      busy: false,
      stage: "",
      tab: "cast",
      saved: "",
      playing: "",
    };
  },
  computed: {
    dirty() {
      return !!this.saved && this.saved !== JSON.stringify(this.p);
    },
    pendingVideos() {
      return this.p.shots.filter((s) => s.dynamic && !videoReady(this.p, s))
        .length;
    },
    missing() {
      return this.p.shots.filter((s) => !s.image).length;
    },
    grok() {
      return this.providers.some((x) => x.id === this.p.artist && x.grok);
    },
  },
  async created() {
    this._listener = (_, stage) => {
      this.stage = stage;
    };
    ipcRenderer.on("short-drama:progress", this._listener);
    this.busy = true;
    try {
      const init = await rpc("init");
      this.projects = init.list;
      this.providers = init.providers;
      this._default = init.defaultId;
      this.available = await ipcRenderer.invoke("drama:studio", {
        action: "availableVoices",
      });
      if (this.projects.length) {
        this.apply(await rpc("load", { key: this.projects[0].id }));
        if (this.p.shots.length) this.tab = "shots";
      } else this.reset();
    } catch (e) {
      this.error(e);
    } finally {
      this.busy = false;
    }
  },
  beforeRouteLeave(to, from, next) {
    if (this.busy) {
      this.$message.info("请等待当前任务完成");
      next(false);
      return;
    }
    this.ensure().then((ok) => next(ok ? undefined : false));
  },
  deactivated() {
    this.stop();
  },
  async activated() {
    if (this.busy) return;
    try {
      const init = await rpc("init");
      this.projects = init.list;
      this.providers = init.providers;
      this._default = init.defaultId;
      if (!this.p.writer) this.p.writer = this._default || "";
      if (!this.p.artist)
        this.p.artist =
          (this.providers.find((x) => x.imageModel) || {}).id || "";
    } catch (e) {
      this.error(e);
    }
  },
  beforeDestroy() {
    this.stop();
    ipcRenderer.removeListener("short-drama:progress", this._listener);
  },
  methods: {
    voiceKey,
    videoReady,
    toggleAll() {
      const flag = !this.p.shots.every((s) => s.dynamic);
      this.p.shots.forEach((s) => this.$set(s, "dynamic", flag));
    },
    error(e) {
      this.$message.error(
        String(e.message || e)
          .split("Error: ")
          .pop()
      );
    },
    ifArtist(key) {
      if (key === "artist" && !this.grok) this.p.useRef = false;
    },
    example() {
      const [a, b] = this.p.cast;
      this.p.title = "江湖打工人 · 涨薪";
      this.p.idea = "掌柜宣布涨薪，伙计却发现涨的是房租。";
      a.look = "四十岁，浓眉短须，深青长袍，手持算盘，故作严肃";
      b.look = "二十岁，圆脸，灰色短褂，肩搭白毛巾，老实又机灵";
      this.p.shots = [
        [
          a,
          "好消息！从今天起，每个月多一两银子。",
          "掌柜站在木制客栈的柜台后，举起一根手指，晨光穿过花窗。",
          "push",
        ],
        [
          b,
          "掌柜的，您终于肯给我涨工钱了？",
          "伙计在客栈大堂停下擦桌子的手，惊喜地望向柜台。",
          "pan",
        ],
        [
          a,
          "工钱照旧。涨的是你楼上的房租。",
          "掌柜低头拨算盘，神情平静，柜台上摊着账本。",
          "still",
        ],
        [
          b,
          "那我搬到楼下，睡您柜台上。",
          "伙计把包袱往柜台上一搁，认真地整理枕头。",
          "pull",
        ],
      ].map(([c, text, scene, motion]) => ({
        ...motionFields(),
        id: uid(),
        role: c.id,
        text,
        scene,
        motion,
        image: "",
        locked: false,
      }));
      this.tab = "shots";
    },
    reset() {
      const p = blank();
      p.writer = this._default || "";
      p.artist =
        (
          this.providers.find((c) => c.grok && c.imageModel) ||
          this.providers.find((c) => c.imageModel) ||
          {}
        ).id || "";
      p.cast = ["掌柜", "伙计"].map((n, i) =>
        cast(
          n,
          this.available.includes(i ? "xuzhu" : "qiaofeng")
            ? i
              ? "xuzhu"
              : "qiaofeng"
            : this.available[0] || "tingting"
        )
      );
      this.apply(p);
    },
    apply(p) {
      if (!p.videoProvider)
        p.videoProvider =
          (
            this.providers.find((x) => x.grok && x.id === p.artist) ||
            this.providers.find((x) => x.grok) ||
            {}
          ).id || "";
      p.shots = p.shots.map((s) => ({ ...motionFields(), ...s }));
      this.p = p;
      this.saved = JSON.stringify(p);
      for (const shot of [
        ...p.cast.map((c) => c.portrait),
        ...p.shots.map((s) => s.image),
      ]) {
        if (!shot || this.thumbs[shot]) continue;
        rpc("thumb", { key: p.id, shot })
          .then((bytes) => {
            if (this.p.id !== p.id) return;
            this.$set(
              this.thumbs,
              shot,
              "data:image/jpeg;base64," + Buffer.from(bytes).toString("base64")
            );
          })
          .catch((e) => {
            if (this.p.id === p.id) this.error(e);
          });
      }
    },
    async ensure() {
      return !this.dirty || !!(await this.run("save"));
    },
    async create(copy) {
      if (!(await this.ensure())) return;
      this.stop();
      if (copy === true) {
        if (!this.p.id) await this.run("save");
        if (!this.p.id) return;

        await this.run("duplicate");
      } else this.reset();
      this.tab = "cast";
    },
    async deleteEpisode() {
      const { id: key, updated } = this.p;
      if (this.busy || !key) return;
      const episode = this.projects.find((item) => item.id === key);
      try {
        await this.$confirm(
          `永久删除《${episode?.title || "未命名"}》？` +
            (this.dirty ? "未保存的修改也会丢失。" : "") +
            "本集目录内的所有文件都会删除，包括分镜、配音、临时文件、封面和历次成片。此操作无法撤销。",
          "删除本集",
          {
            type: "warning",
            confirmButtonText: "永久删除",
            cancelButtonText: "取消",
            confirmButtonClass: "el-button--danger",
          }
        );
      } catch {
        return;
      }
      if (this.busy || this.p.id !== key || this.p.updated !== updated) return;
      this.stop();
      this.busy = true;
      this.stage = "正在删除本集和相关文件";
      try {
        await rpc("delete", { key, updated });
        this.projects = this.projects.filter((item) => item.id !== key);
        this.thumbs = {};
        this.lengths = {};
        this.reset();
        this.tab = "cast";
        this.$message.success("本集和相关文件已删除");
      } catch (e) {
        this.error(e);
      } finally {
        this.busy = false;
      }
    },
    async load(key) {
      if (!(await this.ensure())) return;
      this.stop();
      try {
        this.apply(await rpc("load", { key }));
        this.tab = this.p.shots.length ? "shots" : "cast";
      } catch (e) {
        this.error(e);
      }
    },
    addCast() {
      if (this.p.cast.length >= 16)
        return this.$message.warning("每集最多 16 个角色");
      this.p.cast.push(cast("", this.available[0] || "tingting"));
    },
    removeCast(c) {
      if (this.p.cast.length === 1 || this.p.shots.some((s) => s.role === c.id))
        return this.$message.warning("请保留至少一个角色，并先调整关联的分镜");
      this.p.cast.splice(this.p.cast.indexOf(c), 1);
    },
    addShot() {
      if (this.p.shots.length >= 60)
        return this.$message.warning("每集最多 60 镜");
      this.p.shots.push({
        ...motionFields(),
        id: uid(),
        role: this.p.cast[0].id,
        text: "",
        scene: "",
        motion: "push",
        image: "",
        locked: false,
      });
    },
    copy(i) {
      if (this.p.shots.length >= 60)
        return this.$message.warning("每集最多 60 镜");
      this.p.shots.splice(i + 1, 0, { ...this.p.shots[i], id: uid() });
    },
    move(i, n) {
      this.p.shots.splice(i + n, 0, ...this.p.shots.splice(i, 1));
    },
    async removeShot(i) {
      try {
        await this.$confirm("移除第 " + (i + 1) + " 镜？", "删除镜头");
        this.stop();
        this.p.shots.splice(i, 1);
      } catch {}
    },
    async run(op, args = {}) {
      if (this.busy) return;
      if (op === "render" && this.pendingVideos)
        return this.$message.warning(
          "请先补齐动态镜头，或关闭相应镜头的动态开关"
        );
      if (["animate", "animateAll"].includes(op)) {
        const selected =
          op === "animate"
            ? this.p.shots.filter((x) => x.id === args.shot)
            : this.p.shots.filter((x) => x.dynamic && !videoReady(this.p, x));
        if (!this.p.videoProvider || !this.p.videoModel)
          return this.$message.warning("请选择 Grok 视频服务商与模型");
        if (
          selected.some(
            (x) =>
              !x.image || this.p.generated?.[x.image] !== this.p.videoProvider
          )
        )
          return this.$message.warning(
            "请先使用同一 Grok 配置生成目标镜头的分镜图，导入的图片仅在本机使用。"
          );
        try {
          await this.$confirm(
            "将使用 " +
              this.p.videoModel +
              " 生成 " +
              selected.length +
              " 个动态镜头，每镜约 3～9 秒，按服务商价格计费。已提交的任务将继续查询。",
            "确认生成视频"
          );
        } catch {
          return;
        }
      }
      if (op === "write" && this.p.shots.length) {
        try {
          await this.$confirm(
            "成功生成后会替换本集全部分镜，包括已锁定画面。",
            "重新编剧"
          );
        } catch {
          return;
        }
      }
      if (["fill", "render"].includes(op) && this.missing) {
        try {
          await this.$confirm(
            "将向绘图服务商请求 " +
              this.missing +
              " 张缺失画面，可能产生费用。",
            "补齐画面"
          );
        } catch {
          return;
        }
      }
      this.stop();
      this.busy = true;
      this.stage =
        {
          animate: "准备动态镜头",
          animateAll: "准备动态镜头",
          motionPreview: "正在合成单镜预览",
          write: "编写剧本与分镜",
          render: "准备配音",
          save: "保存项目",
          voice: "生成台词",
          picture: "绘制分镜",
          portrait: "绘制角色定妆图",
        }[op] || "处理中";
      try {
        if (!["save", "duplicate"].includes(op) && (!this.p.id || this.dirty)) {
          this.apply(await rpc("save", { project: this.p }));
          this.projects = (await rpc("init")).list;
        }
        const p = await rpc(op, { project: this.p, ...args });
        this.apply(p);
        this.projects = (await rpc("init")).list;
        if (["write", "render"].includes(op)) this.tab = "shots";
        if (op === "render")
          this.$message.success("合成完成，可在上次成片中预览");
        return true;
      } catch (e) {
        this.error(e);
        if (
          ["fill", "render", "animateAll", "animate"].includes(op) &&
          this.p.id &&
          !this.dirty
        )
          this.apply(await rpc("load", { key: this.p.id }));
      } finally {
        this.busy = false;
      }
    },
    stop() {
      this.playing = "";
      if (this._audio) {
        this._audio.pause();
        this._audio.onended = null;
        URL.revokeObjectURL(this._audio.src);
        this._audio = null;
      }
    },
    async play(s, force = false) {
      if (!force && this.playing === s.id) return this.stop();
      if (!(await this.run(force ? "voice" : "listen", { shot: s.id }))) return;
      this.playing = s.id;
      try {
        const bytes = await rpc("audio", { key: this.p.id, shot: s.id });
        if (this.playing !== s.id) return;
        const audio = (this._audio = new Audio(
          URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }))
        ));
        audio.onended = this.stop;
        await audio.play();
        this.$set(this.lengths, voiceKey(this.p, s), audio.duration.toFixed(1));
      } catch (e) {
        this.stop();
        this.error(e);
      }
    },
    async show(op) {
      if (op === "output" && (this.dirty || this.p.output.stale)) {
        try {
          await this.$confirm(
            "本次修改尚未合成，继续使用上次的成片？",
            "发布设置"
          );
        } catch {
          return;
        }
      }
      try {
        const out = await rpc(op, { key: this.p.id });
        if (op === "output") {
          const publisher = this.$refs.publisher;
          publisher.open(out.filePath);
          Object.assign(publisher.form, {
            title: out.title,
            bt1: out.title,
            coverPath: out.cover,
          });
        }
      } catch (e) {
        this.error(e);
      }
    },
  },
};
</script>
<style scoped>
.short {
  overflow: auto;
  height: 100%;
  color: #253248;
  font-size: 14px;
  padding: 18px 24px;
  background: #f5f7fa;
}
header,
.row,
.controls,
.provider {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
header {
  margin-bottom: 18px;
}
.short h1 {
  margin: 0 12px 0 0;
}
.row {
  justify-content: space-between;
}
.space {
  flex: 1;
}
.workspace {
  display: grid;
  grid-template-columns: 285px minmax(0, 1fr);
  gap: 18px;
  align-items: start;
  max-width: 1560px;
  margin: auto;
}
aside,
main {
  padding: 18px;
  background: white;
  border: 1px solid #e2e7ef;
  border-radius: 10px;
  min-width: 0;
}
aside > label:not(.el-checkbox):not(.el-radio-button),
aside .row > label {
  display: block;
  margin: 15px 0 7px;
  font-size: 13px;
  font-weight: 500;
}
.provider {
  flex-wrap: nowrap;
  margin-bottom: 9px;
  font-size: 12px;
}
.provider .el-select,
.body .el-input {
  flex: 1;
  min-width: 0;
}
.wide {
  width: 100%;
  margin-top: 10px;
}
.short p,
small {
  font-size: 12px;
  line-height: 1.6;
  color: #68778a;
  overflow-wrap: anywhere;
}
article {
  display: flex;
  gap: 16px;
  border-top: 1px solid #e8edf3;
  padding: 16px 0;
}
.art {
  flex: 0 0 126px;
  text-align: center;
}
figure {
  margin: 0;
  height: 152px;
  background: #eff3f8;
  color: #94a5be;
  display: grid;
  place-items: center;
  border-radius: 7px;
  overflow: hidden;
  font-size: 32px;
}
.motion-panel {
  display: grid;
  gap: 10px;
  padding: 12px;
  border-radius: 8px;
  background: #f2f7fc;
}
figure.wideShot {
  height: 80px;
}
figure .el-image {
  width: 126px;
  height: inherit;
}
.body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.body .voice-picker {
  margin: 0;
}
.short .el-button + .el-button {
  margin-left: 0;
}
.art .el-button + .el-button {
  margin-left: 12px;
}
.result {
  position: sticky;
  bottom: 0;
  background: #edf6ff;
  padding: 14px;
  border-radius: 8px;
  z-index: 1;
}
.result p {
  margin: 3px 0 0;
}
@media (max-width: 960px) {
  .workspace {
    grid-template-columns: 1fr;
  }
}
</style>
