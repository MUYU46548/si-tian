<template>
  <div v-if="renderer" class="zoom-controls" @mousedown.stop @wheel.stop>
    <Button variant="ghost" size="xs" class="zoom-btn" title="缩小" @click="zoomStep(-1)">−</Button>
    <select
      class="zoom-select"
      :value="currentPreset"
      title="缩放百分比"
      @change="onPresetChange"
    >
      <option v-if="!presets.includes(displayPercent)" :value="displayPercent">{{ displayPercent }}%</option>
      <option v-for="p in presets" :key="p" :value="p">{{ p }}%</option>
    </select>
    <Button variant="ghost" size="xs" class="zoom-btn" title="放大" @click="zoomStep(1)">＋</Button>
    <Button v-if="onFitAll" variant="ghost" size="xs" class="zoom-btn zoom-fit" title="适配全部" @click="onFitAll">全图</Button>
    <Button v-if="onFitSelection" variant="ghost" size="xs" class="zoom-btn zoom-fit" title="适配选中" @click="onFitSelection">选区</Button>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { Button } from './ui/button';

// U2: 显式缩放控件 — 统一走 renderer.setScale / fitView 入口，与滚轮缩放显示同步
// props.renderer 为 useCanvasRenderer 返回对象；适配回调由宿主画布提供（画布知道自己内容的 bounds）

const props = defineProps({
  renderer: { type: Object, required: true },
  onFitAll: { type: Function, default: null },
  onFitSelection: { type: Function, default: null },
});

const presets = [25, 50, 75, 100, 150, 200, 300, 400];
const STEP = 1.2;

const displayPercent = computed(() => Math.round(props.renderer.viewTransform.scale * 100));
const currentPreset = computed(() => (presets.includes(displayPercent.value) ? displayPercent.value : null));

function zoomStep(dir) {
  props.renderer.setScale(props.renderer.viewTransform.scale * (dir > 0 ? STEP : 1 / STEP));
}

function onPresetChange(e) {
  const p = Number(e.target.value);
  if (Number.isFinite(p) && p > 0) {
    props.renderer.setScale(p / 100);
  }
  e.target.blur();
}
</script>

<style scoped>
.zoom-controls {
  position: absolute;
  right: 16px;
  bottom: 40px;
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
}
/* 2026-11-05：不再锁死 26×26 —— “全图 / 选区”两个按钮要放得下字（UI 坑 #5） */
.zoom-btn {
  min-width: 28px;
  height: 28px;
  padding: 0 8px;
  white-space: nowrap;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ui-secondary-foreground);
  cursor: pointer;
  font-size: 15px;
  line-height: 1;
}
.zoom-btn:hover {
  background: var(--ui-accent);
  color: var(--ui-foreground);
}
.zoom-select {
  height: 28px;
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  background: var(--ui-field);
  color: var(--ui-foreground);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}
.zoom-select:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
}
</style>
