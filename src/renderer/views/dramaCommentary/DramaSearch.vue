<template>
  <section>
    <el-form inline size="small" @submit.native.prevent="search">
      <el-form-item>
        <el-select
          :disabled="isLink || busy"
          v-model="site"
          style="width: 120px"
          @change="clear"
        >
          <el-option label="YouTube" value="youtube" />
          <el-option label="优酷" value="youku" />
        </el-select>
      </el-form-item>
      <el-form-item>
        <el-input
          v-model.trim="query"
          clearable
          maxlength="8192"
          :disabled="busy"
          style="width: 380px"
          placeholder="输入剧名，或粘贴单集播放地址、视频直链"
          @input="clear"
        />
      </el-form-item>
      <el-form-item>
        <el-button
          type="primary"
          native-type="submit"
          :disabled="!query || busy"
          icon="el-icon-search"
          >{{ isLink ? "探测链接" : "搜片" }}</el-button
        >
      </el-form-item>
      <el-form-item v-if="isLink">
        <el-button
          :disabled="busy"
          icon="el-icon-download"
          type="primary"
          plain
          @click="probe(true)"
          >探测并下载</el-button
        >
      </el-form-item>
    </el-form>
    <p>
      支持 YouTube、优酷单集地址和公网 HTTPS
      视频直链（MP4、MOV、MKV）。仅下载有权保存的公开视频。下载完成后，在「选题定稿」中选择「本地视频」即可复用。
    </p>
    <el-table
      v-if="results"
      :data="results"
      empty-text="未找到剧集，请更换关键词或平台"
      max-height="360"
    >
      <el-table-column
        :label="isLink ? '探测结果' : '搜索结果'"
        prop="title"
        min-width="260"
      />
      <el-table-column label="来源" prop="channel" min-width="120" />
      <el-table-column label="时长" width="110"
        ><template slot-scope="{ row }">{{
          row.seconds
            ? Math.floor(row.seconds / 60) +
              "分" +
              Math.floor(row.seconds % 60) +
              "秒"
            : "未知"
        }}</template></el-table-column
      >
      <el-table-column v-if="isLink" label="格式 / 预计大小" width="155">
        <template slot-scope="{ row }"
          >{{ row.height ? row.height + "p · " : ""
          }}{{ row.ext.toUpperCase() }}
          <div v-if="row.bytes">
            约 {{ (row.bytes / 1048576).toFixed(1) }} MB
          </div>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="100"
        ><template slot-scope="{ row }">
          <el-button type="text" :disabled="busy" @click="download(row)"
            >下载</el-button
          >
        </template></el-table-column
      >
    </el-table>
    <div class="library">
      <b>已下载 · {{ files.length }}</b>
      <el-button
        type="text"
        icon="el-icon-folder-opened"
        @click="$emit('send', 'openDownloads')"
        >打开下载目录</el-button
      >
    </div>
    <el-table :data="files" empty-text="暂无已下载片源">
      <el-table-column label="片源" min-width="240"
        ><template slot-scope="{ row }">{{
          row.title
        }}</template></el-table-column
      >
      <el-table-column label="大小" width="110"
        ><template slot-scope="{ row }"
          >{{ (row.bytes / 1048576).toFixed(1) }} MB</template
        ></el-table-column
      >
      <el-table-column label="随片字幕" width="100"
        ><template slot-scope="{ row }">{{
          row.hasSubtitle ? "SRT" : "无"
        }}</template></el-table-column
      >
      <el-table-column label="下载时间" width="200"
        ><template slot-scope="{ row }">{{
          new Date(row.time).toLocaleString()
        }}</template></el-table-column
      >
    </el-table>
  </section>
</template>
<script>
export default {
  props: { files: Array, busy: Boolean, results: Array },
  data() {
    return { site: "youtube", query: "" };
  },
  computed: {
    isLink() {
      return /^https?:\/\//i.test(this.query);
    },
  },
  methods: {
    clear() {
      this.$emit("clear");
    },
    search() {
      if (!this.query || this.busy) return;
      if (this.isLink) return this.probe(false);
      this.$emit("send", "searchDrama", null, {
        site: this.site,
        query: this.query,
        episode: (this.query.match(/(?:第\s*|EP\s*)\d+/i) || [])[0],
      });
    },
    probe(download) {
      this.clear();
      this.$emit("send", "probeDrama", null, { page: this.query, download });
    },
    download(item) {
      if (item.token)
        return this.$emit("send", "downloadDrama", null, { token: item.token });
      this.$emit("send", "downloadDrama", null, {
        page: item.url,
        title: item.title,
      });
    },
  },
};
</script>
<style scoped>
.library {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 20px;
}
p {
  color: #637489;
  margin: 0 0 16px;
}
</style>
