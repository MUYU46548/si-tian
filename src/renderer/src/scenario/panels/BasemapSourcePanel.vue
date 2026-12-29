<template>
  <!-- 从留底恢复底图面板（2026-11-06 从 ScenarioMap.vue 拆出）
       为什么拆：30 行模板 + 100 行样式只服务这一处；`ScenarioMap.vue` 已经 6,900+ 行。

       口径保持不变：这个面板**只读**（列清单 / 列原文），真正的写走父组件的
       `restoreFromSource` —— 那是与“导入 .map”同一条链，本组件不碰数据。
       `fmtBytes` / `fmtTime` 用父组件那一对（同一份格式化，别在这里再写一遍）。

       2026-12-27 按 showroom 样板房迁移（S-02 / S-12）：面板标题改宋体 20px + 黄铜竖线，
       基座 Button、token 色板、字号只留 12/13/15/20；事件 / testid / 结构不动。 -->
  <div v-if="open" class="bmsrc-panel" data-testid="basemap-source-panel">
    <div class="bmsrc-header">
      <span class="bmsrc-rule" aria-hidden="true"></span>
      <span class="bmsrc-title">从留底恢复底图</span>
      <Button variant="ghost" size="icon-sm" class="bmsrc-close" data-testid="basemap-source-close" title="关闭" @click="$emit('close')">×</Button>
    </div>
    <div class="bmsrc-body">
      <div v-if="loading" class="bmsrc-hint">正在读取清单…</div>
      <div v-else-if="!files.length" class="bmsrc-hint" data-testid="basemap-source-empty">
        这里还没有留底的 .map —— 每次导入 .map 时，原文会自动留一份在项目备份目录里
      </div>
      <template v-else>
        <div class="bmsrc-hint">
          共 {{ files.length }} 份（导入 .map 时自动留底，最近 10 份）。
          恢复 = 拿它走一遍“导入 .map”：同名底图**只补缺**，你已切好的省份与归属不会被覆盖。
        </div>
        <div
          v-for="f in files"
          :key="f.name"
          class="bmsrc-row"
          :data-testid="'basemap-source-row-' + f.name"
        >
          <div class="bmsrc-meta">
            <span class="bmsrc-name" :title="f.path">{{ f.name }}</span>
            <span class="bmsrc-sub">{{ fmtBytes(f.bytes) }} · {{ fmtTime(f.mtime) }}</span>
          </div>
          <Button variant="default" size="xs" class="bmsrc-use" :disabled="busy" @click="$emit('restore', f)">用这份恢复</Button>
        </div>
      </template>
      <div v-if="dir" class="bmsrc-dir" :title="dir">{{ dir }}</div>
      <div v-if="msg" class="bmsrc-msg" data-testid="basemap-source-msg">{{ msg }}</div>
    </div>
  </div>
</template>

<script setup>
import { Button } from '../../components/ui/button';

defineProps({
  open: { type: Boolean, default: false },
  loading: { type: Boolean, default: false },
  busy: { type: Boolean, default: false },
  files: { type: Array, default: () => [] },
  dir: { type: String, default: '' },
  msg: { type: String, default: '' },
  fmtBytes: { type: Function, default: (n) => String(n) },
  fmtTime: { type: Function, default: (t) => String(t) },
});
defineEmits(['close', 'restore']);
</script>

<style scoped>
.bmsrc-panel {
  position: absolute;
  top: 100px;
  right: 16px;
  width: 340px;
  max-height: 60%;
  display: flex;
  flex-direction: column;
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-xl);
  padding: 16px;
  z-index: 100;
  box-shadow: var(--shadow-lg);
  color: var(--ui-card-foreground);
  font-family: var(--ui-font-sans);
  font-size: 13px;
  line-height: 1.5;
}

.bmsrc-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.bmsrc-rule {
  flex: none;
  width: 2px;
  height: 28px;
  border-radius: 1px;
  background: var(--ui-primary);
}

.bmsrc-title {
  flex: 1 1 auto;
  min-width: 0;
  font-family: var(--ui-font-serif);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: 0.04em;
  color: var(--ui-foreground);
  white-space: nowrap;
}

.bmsrc-close {
  flex: none;
  color: var(--ui-muted-foreground);
}

.bmsrc-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow-y: auto;
  min-height: 0;
}

.bmsrc-body::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.bmsrc-body::-webkit-scrollbar-thumb {
  background: var(--ui-border);
  border: 3px solid var(--ui-card);
  border-radius: 999px;
}

.bmsrc-hint,
.bmsrc-msg {
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted-foreground);
}

.bmsrc-msg { color: var(--ui-secondary-foreground); }

.bmsrc-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px;
  background: var(--ui-field);
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-md);
}

.bmsrc-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}

.bmsrc-name {
  font-size: 13px;
  color: var(--ui-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bmsrc-sub {
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.bmsrc-use {
  flex: none;
}

.bmsrc-use:disabled { opacity: 0.5; cursor: default; }

.bmsrc-dir {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
