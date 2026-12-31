<template>
  <nav class="app-breadcrumb" data-testid="app-breadcrumb" aria-label="层级导航">
    <Button
      v-if="store.viewLevel !== 'world'"
      variant="ghost"
      size="xs"
      class="back-btn bc-back"
      :data-testid="backTestid || undefined"
      :title="backTitle"
      @click="goBack"
    ><Icon name="chevron-left" :size="14" /> 返回</Button>
    <span v-if="store.viewLevel !== 'world'" class="bc-divider" aria-hidden="true"></span>

    <div class="bc-trail">
      <!-- 根：世界（选择页 / 世界列表） -->
      <div class="breadcrumb-item">
        <Button
          variant="ghost"
          size="xs"
          class="bc-btn bc-home"
          :class="{ active: store.viewLevel === 'world' }"
          title="回到世界选择"
          @click="store.backToWorld()"
        ><Icon name="globe" :size="13" /><span>世界</span></Button>
        <Button variant="ghost" size="xs" class="dropdown-arrow" aria-label="切换世界" @click.stop="toggleDropdown('world')">▾</Button>
        <div v-if="dropdowns.world" class="dropdown-menu" data-testid="breadcrumb-menu-world" @click.stop>
          <div
            v-for="w in store.worlds"
            :key="w.id"
            :class="{ current: w.id === store.currentWorld?.id }"
            @click="pickWorld(w)"
          >{{ w.displayName || w.name }}</div>
          <div v-if="!store.worlds.length" class="dropdown-empty">还没有世界</div>
        </div>
      </div>

      <!-- 世界（当前星图所属世界） -->
      <template v-if="store.currentWorld">
        <span class="separator" aria-hidden="true">›</span>
        <div class="breadcrumb-item">
          <Button
            variant="ghost"
            size="xs"
            class="bc-btn"
            :class="{ active: store.viewLevel === 'domain' }"
            :title="store.viewLevel === 'domain' ? '当前：世界星图' : '回到世界星图'"
            @click="store.backToDomain()"
          >{{ store.currentWorld.displayName || store.currentWorld.name }}</Button>
          <Button variant="ghost" size="xs" class="dropdown-arrow" aria-label="切换星域" @click.stop="toggleDropdown('domain')">▾</Button>
          <div v-if="dropdowns.domain" class="dropdown-menu" data-testid="breadcrumb-menu-domain" @click.stop>
            <div
              v-for="d in store.currentWorldDomains"
              :key="d.id"
              :class="{ current: d.id === store.currentDomain?.id }"
              @click="jumpToDomain(d)"
            >{{ d.displayName || d.name }}</div>
            <div v-if="!store.currentWorldDomains.length" class="dropdown-empty">这个世界还没有星域</div>
          </div>
        </div>
      </template>

      <!-- 星域 -->
      <template v-if="showDomainCrumb">
        <span class="separator" aria-hidden="true">›</span>
        <div class="breadcrumb-item">
          <Button
            variant="ghost"
            size="xs"
            class="bc-btn"
            title="回到世界星图"
            @click="store.backToDomain()"
          >{{ store.currentDomain.displayName || store.currentDomain.name }}</Button>
          <Button variant="ghost" size="xs" class="dropdown-arrow" aria-label="切换恒星系" @click.stop="toggleDropdown('system')">▾</Button>
          <div v-if="dropdowns.system" class="dropdown-menu" data-testid="breadcrumb-menu-system" @click.stop>
            <div
              v-for="g in store.currentDomainGalaxies"
              :key="g.id"
              :class="{ current: g.id === store.currentSystem?.id }"
              @click="pickSystem(g)"
            >{{ g.displayName || g.name }}</div>
            <div v-if="!store.currentDomainGalaxies.length" class="dropdown-empty">这个星域还没有恒星系</div>
          </div>
        </div>
      </template>

      <!-- 恒星系 -->
      <template v-if="showSystemCrumb">
        <span class="separator" aria-hidden="true">›</span>
        <div class="breadcrumb-item">
          <Button
            variant="ghost"
            size="xs"
            class="bc-btn"
            :class="{ active: store.viewLevel === 'system_detail' }"
            :title="store.viewLevel === 'system_detail' ? '当前：恒星系' : '回到该恒星系'"
            @click="goSystem"
          >{{ store.currentSystem.displayName || store.currentSystem.name }}</Button>
          <Button variant="ghost" size="xs" class="dropdown-arrow" aria-label="切换恒星系" @click.stop="toggleDropdown('systemDetail')">▾</Button>
          <div v-if="dropdowns.systemDetail" class="dropdown-menu" data-testid="breadcrumb-menu-system-detail" @click.stop>
            <div
              v-for="g in store.currentDomainGalaxies"
              :key="g.id"
              :class="{ current: g.id === store.currentSystem?.id }"
              @click="pickSystem(g)"
            >{{ g.displayName || g.name }}</div>
            <div v-if="!store.currentDomainGalaxies.length" class="dropdown-empty">这个星域还没有恒星系</div>
          </div>
        </div>
      </template>

      <!-- 行星 -->
      <template v-if="store.currentPlanet">
        <span class="separator" aria-hidden="true">›</span>
        <div class="breadcrumb-item">
          <Button
            variant="ghost"
            size="xs"
            class="bc-btn"
            :class="{ active: store.viewLevel === 'planet' }"
            :title="store.viewLevel === 'planet' ? '当前：行星' : '回到该行星'"
            @click="store.backToPlanet()"
          >{{ store.currentPlanet.displayName || store.currentPlanet.name }}</Button>
          <Button variant="ghost" size="xs" class="dropdown-arrow" aria-label="切换行星" @click.stop="toggleDropdown('planet')">▾</Button>
          <div v-if="dropdowns.planet" class="dropdown-menu" data-testid="breadcrumb-menu-planet" @click.stop>
            <div
              v-for="p in store.currentSystemPlanets"
              :key="p.id"
              :class="{ current: p.id === store.currentPlanet?.id }"
              @click="pickPlanet(p)"
            >{{ p.displayName || p.name }}</div>
          </div>
        </div>
      </template>

      <!-- 区域 / 城市画布 -->
      <template v-if="store.currentArea">
        <span class="separator" aria-hidden="true">›</span>
        <div class="breadcrumb-item">
          <Button
            variant="ghost"
            size="xs"
            class="bc-btn"
            :class="{ active: store.viewLevel === 'area' }"
            :title="store.viewLevel === 'area' ? '当前：区域' : '回到该区域'"
            @click="store.backToArea()"
          >{{ store.currentArea.displayName || store.currentArea.name }}</Button>
          <Button variant="ghost" size="xs" class="dropdown-arrow" aria-label="切换区域" @click.stop="toggleDropdown('area')">▾</Button>
          <div v-if="dropdowns.area" class="dropdown-menu" data-testid="breadcrumb-menu-area" @click.stop>
            <div
              v-for="a in store.currentPlanetPlaces"
              :key="a.id"
              :class="{ current: a.id === store.currentArea?.id }"
              @click="pickArea(a)"
            >{{ a.displayName || a.name }}</div>
          </div>
        </div>
      </template>

      <!-- 建筑 -->
      <template v-if="store.currentBuilding">
        <span class="separator" aria-hidden="true">›</span>
        <div class="breadcrumb-item">
          <span class="bc-btn bc-current" aria-current="page">{{ store.currentBuilding.displayName || store.currentBuilding.name }}</span>
        </div>
      </template>

      <span class="bc-level-tag">{{ levelTag }}</span>
    </div>

    <slot />
  </nav>
</template>

<script setup>
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { ref, reactive, computed, onMounted, onUnmounted, nextTick } from 'vue';
import { useGeodataStore } from '../store/geodata';
import { targetMatches } from '../utils/eventTarget';

/**
 * 统一面包屑外壳（2026-12-31）：
 *   每一层视图共用同一条“返回 + 世界 › 世界名 › 星域 › 恒星系 › 行星 › 区域 › 建筑”导航。
 *   - 页面自己的标题栏不再重复写“← 返回 X — 类型”，只留该层的操作按钮与操作提示；
 *   - 根节点“世界”回世界选择页；各级祖先可点回跳，▾ 可切同级；
 *   - 末级用 .active 高亮，右侧小标签写明当前是什么屏（星图 / 恒星系 / 行星 / 区域 / 室内）。
 */

const store = useGeodataStore();

defineProps({
  // 个别页面（如城市画布）沿用既有 data-testid 选择器，由调用方传入
  backTestid: { type: String, default: '' },
});

const dropdowns = reactive({ world: false, domain: false, system: false, systemDetail: false, planet: false, area: false });

function closeDropdowns() {
  Object.keys(dropdowns).forEach(k => { dropdowns[k] = false; });
}
function toggleDropdown(level) {
  Object.keys(dropdowns).forEach(k => { if (k !== level) dropdowns[k] = false; });
  dropdowns[level] = !dropdowns[level];
}

function handleClickOutside(e) {
  if (!targetMatches(e.target, '.breadcrumb-item')) closeDropdowns();
}

function pickWorld(w) {
  store.selectWorld(w);
  dropdowns.world = false;
}
function pickSystem(g) {
  store.selectSystem(g);
  dropdowns.system = false;
  dropdowns.systemDetail = false;
}
function pickPlanet(p) {
  store.selectPlanet(p);
  dropdowns.planet = false;
}
function pickArea(a) {
  store.selectArea(a);
  dropdowns.area = false;
}
// 星域下拉：选一个星域 = 回世界星图并聚焦它（域内 2D 已删，星图就是这一屏）
function jumpToDomain(d) {
  store.selectDomain(d);
  dropdowns.domain = false;
  nextTick(() => window.dispatchEvent(new CustomEvent('sitian:focus-node', { detail: d })));
}

const showDomainCrumb = computed(() => !!store.currentDomain && store.viewLevel !== 'domain'
  && ['system_detail', 'planet', 'area', 'interior'].includes(store.viewLevel));
const showSystemCrumb = computed(() => !!store.currentSystem
  && ['system_detail', 'planet', 'area', 'interior'].includes(store.viewLevel));

function goSystem() {
  if (store.viewLevel !== 'system_detail' && store.currentSystem) store.selectSystem(store.currentSystem);
}

const backAction = computed(() => {
  switch (store.viewLevel) {
    case 'domain':
      return { title: '返回世界选择', run: () => store.backToWorld() };
    case 'system_detail':
      return { title: '返回世界星图', run: () => store.backToDomain() };
    case 'planet':
      return store.currentSystem
        ? { title: '返回恒星系', run: () => store.selectSystem(store.currentSystem) }
        : { title: '返回世界星图', run: () => store.backToDomain() };
    case 'area':
      if (store.currentArea && ['city', 'town', 'village'].includes(store.currentArea.layer)) {
        const parent = store.currentArea.parentId && (store.nodes || []).find((n) => n && n.id === store.currentArea.parentId);
        if (parent && parent.layer === 'region' && typeof store.selectArea === 'function') {
          return { title: '返回区域', run: () => store.selectArea(parent) };
        }
      }
      return { title: '返回行星', run: () => store.backToPlanet() };
    case 'interior':
      return { title: '返回区域', run: () => store.backToArea() };
    default:
      return null;
  }
});
const backTitle = computed(() => (backAction.value && backAction.value.title) || '返回上一层');
function goBack() {
  if (backAction.value) backAction.value.run();
}

const levelTag = computed(() => {
  switch (store.viewLevel) {
    case 'domain': return '星图';
    case 'system_detail': return '恒星系';
    case 'planet': return '行星';
    case 'area': {
      const layer = store.currentArea && store.currentArea.layer;
      return (layer === 'city' || layer === 'town' || layer === 'village') ? '城市画布' : '区域';
    }
    case 'interior': return '室内';
    default: return '世界';
  }
});

onMounted(() => document.addEventListener('click', handleClickOutside));
onUnmounted(() => document.removeEventListener('click', handleClickOutside));
</script>

<style scoped>
.app-breadcrumb {
  position: relative;
  z-index: 1300;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
  line-height: 1.2;
  color: var(--ui-muted-foreground);
}
.bc-back {
  flex: 0 0 auto;
  height: 26px;
  padding: 0 8px 0 4px;
  border: none;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--ui-muted-foreground);
  font-size: 13px;
  gap: 2px;
}
.bc-back:hover { background: var(--ui-accent); color: var(--ui-foreground); }
.bc-divider {
  flex: 0 0 auto;
  width: 1px;
  height: 14px;
  background: var(--ui-border);
}
.bc-trail {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  /* 不能 overflow:hidden —— 会裁掉面包屑的下拉菜单；长名称由各按钮自己省略 */
  overflow: visible;
  white-space: nowrap;
}
.breadcrumb-item {
  display: flex;
  align-items: center;
  gap: 0;
  position: relative;
  min-width: 0;
  flex: 0 1 auto;
}
.bc-btn {
  box-sizing: border-box;
  height: 26px;
  min-height: 26px;
  padding: 2px 8px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--ui-muted-foreground);
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 190px;
  min-width: 0;
  flex: 0 1 auto;
}
.bc-btn:hover { background: var(--ui-accent); color: var(--ui-foreground); }
.bc-btn.active {
  background: var(--ui-row-explicit);
  color: var(--ui-primary);
  font-weight: 700;
}
.bc-home { display: inline-flex; align-items: center; gap: 4px; flex: 0 0 auto; }
.bc-current { display: inline-flex; align-items: center; cursor: default; }
.separator {
  flex: 0 0 auto;
  color: var(--ui-border-soft);
  font-size: 14px;
  padding: 0 1px;
  user-select: none;
}
.dropdown-arrow {
  flex: 0 0 auto;
  border: none;
  background: transparent;
  font-size: 12px;
  line-height: 1;
  color: var(--ui-muted-foreground);
  cursor: pointer;
  height: auto;
  min-height: 0;
  padding: 2px 4px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  opacity: 0.55;
  transition: opacity 0.1s ease, background 0.1s ease;
}
.dropdown-arrow:hover { opacity: 1; color: var(--ui-primary); background: var(--ui-accent); }
.dropdown-menu {
  position: absolute;
  top: 100%;
  left: 0;
  min-width: 190px;
  max-width: 320px;
  max-height: 320px;
  overflow-y: auto;
  background: var(--ui-popover);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
  z-index: 1200;
  margin-top: 4px;
  padding: 4px;
}
.dropdown-menu div {
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 13px;
  color: var(--ui-muted-foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: background 0.1s ease;
}
.dropdown-menu div:hover { background: var(--ui-accent); color: var(--ui-foreground); }
.dropdown-menu div.current { color: var(--ui-primary); background: var(--ui-row-explicit); font-weight: 600; }
.dropdown-menu div.dropdown-empty { cursor: default; opacity: 0.6; }
.dropdown-menu div.dropdown-empty:hover { background: transparent; color: var(--ui-muted-foreground); }
.bc-level-tag {
  flex: 0 0 auto;
  margin-left: 4px;
  padding: 1px 8px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-secondary);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 18px;
  letter-spacing: 0.02em;
}
</style>
