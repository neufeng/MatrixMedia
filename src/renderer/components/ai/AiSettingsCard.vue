<template>
  <el-card class="section-card ai-settings" shadow="never">
    <span slot="header">AI 设置</span>
    <div class="card-header">
      <strong>AI 服务商</strong>
      <el-button type="primary" size="mini" icon="el-icon-plus" @click="openEditor()">
        添加服务商
      </el-button>
    </div>
    <p class="section-tip">
      发布文案、AI 短剧、热剧解说和定时发帖共用服务商列表。文本生成支持 OpenAI 兼容接口。
      API Key 只保存在本机，并通过系统加密存储（Windows DPAPI / macOS 钥匙串 / Linux libsecret）加密，请求由主进程直接发往你填写的接口地址。
    </p>
    <el-alert
      v-if="loaded && !secureStorage"
      type="warning"
      :closable="false"
      show-icon
      class="ai-alert"
      title="当前系统不支持加密存储，API Key 将以编码形式保存在本机配置文件中（仅当前用户可读）。"
    />
    <el-table v-loading="loading" :data="providers" border size="small" class="doc-table" empty-text="还没有配置，点击右上角「添加服务商」">
      <el-table-column label="名称" min-width="120">
        <template slot-scope="{ row }">
          {{ row.name }}
          <el-tag v-if="row.isDefault" size="mini" type="success" class="ai-default-tag">默认</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="model" label="文本模型" min-width="120" show-overflow-tooltip />
      <el-table-column prop="baseURL" label="接口地址" min-width="200" show-overflow-tooltip />
      <el-table-column label="API Key" min-width="150">
        <template slot-scope="{ row }">
          <span v-if="row.keyError" class="ai-key-error">{{ row.keyError }}</span>
          <code v-else>{{ row.maskedKey || "未设置" }}</code>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="250">
        <template slot-scope="{ row }">
          <el-button size="mini" type="text" :loading="testingId === row.id" @click="testSaved(row)">测试连接</el-button>
          <el-button size="mini" type="text" :disabled="row.isDefault" @click="makeDefault(row)">设为默认</el-button>
          <el-button size="mini" type="text" @click="openEditor(row)">编辑</el-button>
          <el-button size="mini" type="text" class="ai-danger" @click="remove(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-divider />
    <div class="card-header">
      <strong>热剧解说与定时发帖</strong>
      <el-select :value="automationId" size="small" :disabled="!providers.length || switching"
        @change="changeAutomation" style="width: 280px">
        <el-option label="跟随默认服务商" value="" />
        <el-option v-for="p in providers" :key="p.id" :label="p.name" :value="p.id" />
      </el-select>
    </div>
    <p class="section-tip">
      字幕和发帖素材会发送给所选服务商。跟随默认时，更换默认服务商也会影响已有任务。
      热点优先从中新网 RSS 选取，备用检索需要支持 Responses 网页搜索和来源引用，配图需要图片生成接口和图片模型。测试连接仅检查文本接口。
    </p>

    <el-dialog
      :title="editing.id ? '编辑 AI 配置' : '添加 AI 配置'"
      :visible.sync="editorVisible"
      width="560px"
      append-to-body
      :close-on-click-modal="false"
    >
      <el-form ref="editorForm" :model="editing" label-width="96px" size="small">
        <el-form-item label="服务商">
          <el-select v-model="editing.preset" style="width: 100%" @change="applyPreset">
            <el-option v-for="p in presets" :key="p.key" :label="p.name" :value="p.key" />
          </el-select>
        </el-form-item>
        <el-form-item label="配置名称">
          <el-input v-model="editing.name" maxlength="40" placeholder="例如：DeepSeek 主账号" />
        </el-form-item>
        <el-form-item label="接口地址">
          <el-input v-model="editing.baseURL" placeholder="https://api.deepseek.com/v1" />
          <p class="form-tip">填到 /v1 即可，程序会自动拼接 /chat/completions</p>
        </el-form-item>
        <el-form-item label="文本模型">
          <el-select v-if="editing.preset === 'xai' || editing.baseURL === 'https://api.x.ai/v1'"
            v-model="editing.model" filterable allow-create default-first-option style="width: 100%"
            placeholder="选择或输入模型名称">
            <el-option label="Grok 4.7（跟随最新）" :value="latestGrok" />
            <el-option label="Grok 4.7（稳定版）" value="grok-4.7" />
          </el-select>
          <el-input v-else v-model="editing.model" placeholder="例如：deepseek-chat / qwen-plus" />
        </el-form-item>
        <el-form-item label="图片模型">
          <el-input v-model="editing.imageModel" maxlength="200" placeholder="可选，AI 短剧生图或定时发帖配图时需要" />
        </el-form-item>
        <el-form-item label="API Key">
          <el-input
            v-model="editing.apiKey"
            show-password
            autocomplete="off"
            :placeholder="editing.id ? `已保存 ${editing.maskedKey || ''}，留空表示不修改` : 'sk-...'"
          />
        </el-form-item>
        <el-form-item label="">
          <el-checkbox v-model="editing.setDefault">设为默认配置</el-checkbox>
        </el-form-item>
      </el-form>
      <div slot="footer">
        <el-button size="small" :loading="testingDraft" @click="testDraft">测试连接</el-button>
        <el-button size="small" @click="editorVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="save">保存</el-button>
      </div>
    </el-dialog>
  </el-card>
</template>

<script>
import { AI_PROVIDER_PRESETS, XAI_LATEST_MODEL } from "../../../shared/aiContent.js";
import {
  deleteAiProvider,
  listAiProviders,
  saveAiProvider,
  setDefaultAiProvider,
  setAutomationProvider,
  testAiProvider,
} from "@/utils/aiContent";

function blankEditing() {
  const preset = AI_PROVIDER_PRESETS[0];
  return {
    id: "",
    preset: preset.key,
    name: preset.name,
    baseURL: preset.baseURL,
    model: preset.model,
    imageModel: preset.imageModel || "",
    apiKey: "",
    maskedKey: "",
    setDefault: false,
  };
}

export default {
  name: "AiSettingsCard",
  data() {
    return {
      presets: AI_PROVIDER_PRESETS,
      latestGrok: XAI_LATEST_MODEL,
      providers: [],
      automationId: "",
      switching: false,
      secureStorage: true,
      loaded: false,
      loading: false,
      editorVisible: false,
      editing: blankEditing(),
      saving: false,
      testingDraft: false,
      testingId: "",
    };
  },
  mounted() {
    this.refresh();
  },
  beforeDestroy() {
    // 不在组件里长期保留明文 Key
    this.editing.apiKey = "";
  },
  methods: {
    applyResult(res) {
      this.providers = res.providers || [];
      this.automationId = res.automationId || "";
      this.secureStorage = res.secureStorage !== false;
      this.loaded = true;
    },
    async refresh() {
      this.loading = true;
      try {
        this.applyResult(await listAiProviders());
      } catch (e) {
        this.$message.error("读取 AI 设置失败：" + e.message);
      } finally {
        this.loading = false;
      }
    },
    applyPreset(key) {
      const preset = this.presets.find((p) => p.key === key);
      if (!preset) return;
      const presetNames = this.presets.map((p) => p.name);
      if (!this.editing.name || presetNames.includes(this.editing.name)) this.editing.name = preset.name;
      this.editing.imageModel = preset.imageModel || "";
      if (preset.key !== "custom") {
        this.editing.baseURL = preset.baseURL;
        this.editing.model = preset.model;
      }
    },
    openEditor(row) {
      this.editing = row
        ? { ...blankEditing(), ...row, apiKey: "", setDefault: row.isDefault }
        : { ...blankEditing(), setDefault: this.providers.length === 0 };
      this.editorVisible = true;
    },
    async save() {
      this.saving = true;
      try {
        const res = await saveAiProvider({ ...this.editing });
        this.applyResult(res);
        this.editing.apiKey = "";
        this.editorVisible = false;
        this.$message.success("AI 配置已保存");
      } catch (e) {
        this.$message.error(e.message);
      } finally {
        this.saving = false;
      }
    },
    async testDraft() {
      this.testingDraft = true;
      try {
        const res = await testAiProvider({ ...this.editing });
        this.$message.success(`连接成功，耗时 ${res.latencyMs} ms`);
      } catch (e) {
        this.$message.error("连接失败：" + e.message);
      } finally {
        this.testingDraft = false;
      }
    },
    async testSaved(row) {
      this.testingId = row.id;
      try {
        const res = await testAiProvider({ id: row.id });
        this.$message.success(`「${row.name}」连接成功，耗时 ${res.latencyMs} ms`);
      } catch (e) {
        this.$message.error(`「${row.name}」连接失败：${e.message}`);
      } finally {
        this.testingId = "";
      }
    },
    async changeAutomation(id) {
      this.switching = true;
      try {
        this.applyResult(await setAutomationProvider(id));
        this.$message.success("已更新热剧解说与定时发帖的服务商");
      } catch (e) {
        this.$message.error(e.message);
      } finally {
        this.switching = false;
      }
    },
    async makeDefault(row) {
      try {
        this.applyResult(await setDefaultAiProvider(row.id));
        this.$message.success(`已将「${row.name}」设为默认`);
      } catch (e) {
        this.$message.error(e.message);
      }
    },
    async remove(row) {
      try {
        await this.$confirm(`确定删除 AI 配置「${row.name}」吗？已保存的 API Key 会一并删除。`, "删除确认", {
          type: "warning",
          confirmButtonText: "删除",
          cancelButtonText: "取消",
        });
      } catch (_) {
        return;
      }
      try {
        this.applyResult(await deleteAiProvider(row.id));
        this.$message.success("已删除");
      } catch (e) {
        this.$message.error(e.message);
      }
    },
  },
};
</script>

<style lang="scss" scoped>
.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.ai-alert {
  margin-bottom: 12px;
}
.ai-default-tag {
  margin-left: 6px;
}
.ai-danger {
  color: #f56c6c;
}
.ai-key-error {
  color: #f56c6c;
  font-size: 12px;
}
.form-tip {
  margin: 4px 0 0;
  font-size: 12px;
  color: #909399;
  line-height: 1.5;
}
</style>
