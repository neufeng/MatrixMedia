<template>
  <div class="voice-picker">
    <span>{{ label }}</span>
    <el-select
      size="small"
      :value="value"
      :disabled="busy"
      @input="$emit('input', $event)"
    >
      <el-option
        v-for="(label, id) in localVoices"
        :key="id"
        :value="id"
        :disabled="!available.includes(id)"
        :label="label + (available.includes(id) ? ' · Qwen3-TTS' : ' · 未部署')"
      />
      <el-option value="tingting" label="系统配音 · Tingting" />
    </el-select>
    <el-button
      size="small"
      plain
      type="primary"
      :disabled="busy || (value !== 'tingting' && !available.includes(value))"
      :icon="playing ? 'el-icon-video-pause' : 'el-icon-video-play'"
      @click="togglePreview"
      >{{ playing ? "停止" : "试听" }}</el-button
    >
    <small v-if="value !== 'tingting'"
      >本机离线合成，发布前请确认音色授权。</small
    >
  </div>
</template>
<script>
import { ipcRenderer } from "electron";
import { localVoices } from "../../../shared/dramaVoices";
let activePicker;
export default {
  data() {
    return { localVoices, playing: false };
  },
  props: { label: { type: String, default: "旁白音色" }, value: String, available: Array, busy: Boolean },
  watch: {
    value: "stopPreview",
    busy: "stopPreview",
  },
  beforeDestroy() {
    this.stopPreview();
  },
  deactivated() {
    this.stopPreview();
  },
  methods: {
    stopPreview() {
      const audio = this._preview;
      if (!audio) return;
      if (activePicker === this) activePicker = null;
      this._preview = null;
      this.playing = false;
      audio.onended = null;
      audio.pause();
      if (audio.src) URL.revokeObjectURL(audio.src);
    },
    async togglePreview() {
      if (this.playing) return this.stopPreview();
      this.$emit("preview");
      if (activePicker) activePicker.stopPreview();
      activePicker = this;
      const audio = new Audio();
      this._preview = audio;
      this.playing = true;
      try {
        const bytes = await ipcRenderer.invoke("drama:studio", {
          action: "previewVoice",
          data: { voice: this.value },
        });
        // 等待样音时可能已切换音色或关闭弹窗。
        if (this._preview !== audio) return;
        audio.src = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
        audio.onended = this.stopPreview;
        await audio.play();
      } catch {
        if (this._preview !== audio) return;
        this.stopPreview();
        this.$message.warning("无法试听，请检查本机音色和试听文件");
      }
    },
  },
};
</script>
<style scoped>
.voice-picker {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin: 12px 0;
}
.voice-picker small {
  color: #606266;
}
</style>
