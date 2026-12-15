<template>
  <div class="voice-picker">
    <span>旁白音色</span>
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
    <small v-if="value !== 'tingting'"
      >本机离线合成，发布前请确认音色授权。</small
    >
  </div>
</template>
<script>
import { localVoices } from "../../../shared/dramaVoices";
export default {
  data() {
    return { localVoices };
  },
  props: { value: String, available: Array, busy: Boolean },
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
