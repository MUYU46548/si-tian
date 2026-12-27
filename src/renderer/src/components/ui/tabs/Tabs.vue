<script setup>
// shadcn-vue Tabs（2026-12-27 UI 基座；reka-ui 的无障碍状态机）
// 司天纪律：不套 Portal、颜色走 --ui-* 语义色，控件高度 ≥28px（由 Trigger 的 h-9 保证）。
import { TabsRoot } from 'reka-ui';
import { cn } from '@/lib/utils';

const props = defineProps({
  modelValue: { type: [String, Number], default: undefined },
  defaultValue: { type: [String, Number], default: undefined },
  orientation: { type: String, default: 'horizontal' },
  class: { type: [String, Array, Object], default: undefined },
});
const emits = defineEmits(['update:modelValue']);
</script>

<template>
  <TabsRoot
    :model-value="props.modelValue"
    :default-value="props.defaultValue"
    :orientation="props.orientation"
    :class="cn('flex flex-col', props.class)"
    @update:model-value="emits('update:modelValue', $event)"
  >
    <slot />
  </TabsRoot>
</template>
