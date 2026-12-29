<!--
  用途：开发专用入口——在顶栏“更多”浮层里放一项“界面样板房”，只在 import.meta.env.DEV 下渲染。
  何时照抄：不是样板，不要把它照抄进业务页面；拷贝界面请回 README 选控件目录 / 预览 / 生成器 / 编辑器。
  必用：基座 Button（variant="ghost"、size="xs"，保留 App.vue 的 .hm-item 类，沿用“更多”浮层既有样式）、Icon（../components/Icon.vue）；不新增依赖。
  尺寸与间距：沿用 .hm-item 的既有高度与内边距，不另写尺寸；图标 14px。
  能放：一个菜单项，发出 open 事件交给 App 切到 #/showroom/catalog。
  不能放：业务逻辑、数据读写、生产入口、额外菜单项。
  禁改：不改成生产可见；不改 App 顶栏其他菜单项。
  可换：菜单文案“界面样板房”与图标名。
  参照真模块：src/renderer/src/App.vue 的 header-more 浮层（只借结构；借 .hm-item 的条目形态与点击后收起浮层的既有行为；不借业务动作；本入口仅开发环境）。
-->
<template>
  <Button variant="ghost" size="xs" class="hm-item" type="button" title="界面样板房（仅开发环境）" @click="$emit('open')">
    <Icon name="palette" :size="14" />
    <span>界面样板房</span>
  </Button>
</template>

<script setup>
import Icon from '../components/Icon.vue';
import { Button } from '../components/ui/button';

defineEmits(['open']);
</script>
