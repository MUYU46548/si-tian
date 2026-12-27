<script setup>
import { TabsList as RekaTabsList } from 'reka-ui';
import { cn } from '@/lib/utils';

const props = defineProps({
  class: { type: [String, Array, Object], default: undefined },
});
</script>

<template>
  <RekaTabsList :class="cn('inline-flex items-center gap-1 border-t-0 border-r-0 border-l-0 border-b border-solid border-border', props.class)">
    <slot />
  </RekaTabsList>
</template>
