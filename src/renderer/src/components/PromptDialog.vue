<template>
  <div v-if="dlg.state.open" class="prompt-overlay" @click.self="dlg.cancel()">
    <div class="prompt-dialog">
      <h3 class="prompt-title">{{ dlg.state.title }}</h3>
      <p v-if="dlg.state.label" class="prompt-label">{{ dlg.state.label }}</p>

      <!-- 选项模式：点选即提交 -->
      <div v-if="dlg.state.mode === 'choice'" class="prompt-choices">
        <Button
          v-for="opt in dlg.state.options"
          :key="opt.key"
          variant="outline"
          size="sm"
          class="prompt-choice"
          @click="dlg.choose(opt)"
        >{{ opt.icon ? opt.icon + ' ' : '' }}{{ opt.label }}</Button>
      </div>

      <!-- 文本模式：Enter 提交 / Esc 取消 -->
      <template v-else>
        <input
          ref="inputEl"
          v-model="dlg.state.value"
          class="prompt-input"
          type="text"
          :placeholder="dlg.state.placeholder"
          @keydown.enter="dlg.submitText()"
          @keydown.esc="dlg.cancel()"
        />
        <div class="prompt-actions">
          <Button variant="default" size="sm" class="prompt-btn primary" @click="dlg.submitText()">确定</Button>
          <Button variant="outline" size="sm" class="prompt-btn" @click="dlg.cancel()">取消</Button>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup>
import { ref, watch, nextTick } from 'vue';
import { Button } from './ui/button';
import { usePromptDialog } from '../composables/usePromptDialog';

const dlg = usePromptDialog();
const inputEl = ref(null);

watch(() => dlg.state.open, async (open) => {
  if (open && dlg.state.mode === 'text') {
    await nextTick();
    inputEl.value?.focus();
    inputEl.value?.select();
  }
});
</script>

<style scoped>
.prompt-overlay {
  position: fixed;
  inset: 0;
  background: var(--ui-overlay);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1200;
}

.prompt-dialog {
  width: min(340px, calc(100vw - 48px));
  background: var(--ui-card);
  color: var(--ui-card-foreground);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  padding: 18px 20px 16px;
  box-shadow: var(--shadow-lg);
}

.prompt-title {
  margin: 0 0 6px;
  font-size: 15px;
  color: var(--ui-foreground);
}

.prompt-label {
  margin: 0 0 10px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.prompt-choices {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 8px;
}

.prompt-choice {
  width: 100%;
  height: auto;
  min-height: 32px;
  justify-content: flex-start;
  padding: 8px 12px;
  text-align: left;
  white-space: normal;
}

.prompt-input {
  width: 100%;
  box-sizing: border-box;
  margin-top: 8px;
  padding: 8px 10px;
  font-size: 13px;
  color: var(--ui-foreground);
  background: var(--ui-field);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  outline: none;
}

.prompt-input:focus {
  border-color: var(--ui-ring);
}

.prompt-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 14px;
}
</style>
