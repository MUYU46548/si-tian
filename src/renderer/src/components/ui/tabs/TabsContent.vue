<script setup>
import { TabsContent as RekaTabsContent } from 'reka-ui';
import { cn } from '@/lib/utils';

const props = defineProps({
  value: { type: [String, Number], required: true },
  forceMount: { type: Boolean, default: false },
  class: { type: [String, Array, Object], default: undefined },
});
</script>

<template>
  <RekaTabsContent
    :value="props.value"
    :force-mount="props.forceMount"
    :class="cn('mt-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', props.class)"
  >
    <slot />
  </RekaTabsContent>
</template>
