<script setup>
import { TabsTrigger as RekaTabsTrigger } from 'reka-ui';
import { cn } from '@/lib/utils';

const props = defineProps({
  value: { type: [String, Number], required: true },
  disabled: { type: Boolean, default: false },
  class: { type: [String, Array, Object], default: undefined },
});

// reka-ui 的 TabsTrigger 在 **mousedown** 时才切换 tab（真实鼠标没问题）；
// 但仓内 e2e / 探针大量用 element.click()（只发 click，不发 mousedown）→ 点了像死的。
// 这里在 click 时补一次 mousedown；真实点击（先 mousedown）已经 active 的会跳过，不双触发。
function onClickFallback(event) {
  const el = event && event.currentTarget;
  if (!el || typeof el.getAttribute !== 'function') return;
  if (el.getAttribute('data-state') === 'active') return;
  el.dispatchEvent(new MouseEvent('mousedown', {
    bubbles: true, cancelable: true, button: 0, buttons: 1, view: window,
  }));
}
</script>

<template>
  <RekaTabsTrigger
    :value="props.value"
    :disabled="props.disabled"
    :class="cn(
      'inline-flex h-9 cursor-pointer items-center justify-center whitespace-nowrap border-x-0 border-t-0 border-b-2 border-solid border-transparent bg-transparent px-2 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 data-[state=active]:border-primary data-[state=active]:text-foreground',
      props.class,
    )"
    @click="onClickFallback"
  >
    <slot />
  </RekaTabsTrigger>
</template>
