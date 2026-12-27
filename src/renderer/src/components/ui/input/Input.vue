<script setup>
// shadcn-vue Input（2026-12-27 UI 基座）
//
// 与官方源码的差异都在仓内 token 纪律里：
//   · 颜色只走 --ui-*（bg-field / border-input / text-foreground / ring-ring），不写死色值；
//   · 显式写 border-solid —— preflight 已关，单靠 border-width utility 看不到边；
//   · 焦点态 2px ring，不靠 outline:none 静默（可机检基线：焦点必须可见）。
import { computed } from 'vue';
import { Primitive } from 'reka-ui';
import { cn } from '@/lib/utils';

const props = defineProps({
  as: { type: [String, Object], default: 'input' },
  class: { type: [String, Array, Object], default: undefined },
});

const classes = computed(() => cn(
  'flex h-8 w-full min-w-0 rounded-md border border-solid border-input bg-field px-2.5 py-1 text-[13px] leading-5 text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
  props.class,
));
</script>

<template>
  <Primitive :as="props.as" :class="classes">
    <slot />
  </Primitive>
</template>
