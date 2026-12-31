<template>
  <div class="world-selector" :class="{ 'world-theme-dark': currentTheme === 'dark' }">
    <div class="header-row">
      <div>
        <h1>选择世界</h1>
        <p class="subtitle">选择一个世界观作为起点</p>
      </div>
      <div class="header-actions">
        <Button variant="outline" size="sm" class="scenario-btn" @click="$emit('open-scenarios')" title="历史剧本"><Icon name="history" :size="14"/> 历史剧本</Button>
        <Button variant="outline" size="sm" class="vault-btn" data-testid="open-vault" @click="$emit('open-vault')" title="打开 Obsidian 知识库（打不开时自动改为在文件管理器中打开库目录）"><Icon name="book" :size="14"/> 打开知识库</Button>
        <Button v-if="readOnly" variant="default" size="sm" class="create-btn" data-testid="create-project-header" :title="readOnlyHint"
                @click="$emit('create-project')">＋ 新建项目</Button>
        <Button v-else variant="default" size="sm" class="create-btn" @click="$emit('create-world')">＋ 新建世界</Button>
      </div>
    </div>
    <div v-if="worlds.length === 0" class="empty-state">
      <h2>这里还没有世界</h2>
      <p>从 Obsidian 库提取地理节点，加载示例世界观，或创建一个空世界开始绘制。</p>
      <div class="empty-actions">
        <!-- 只读态（无项目）：一切编辑入口都会被写闸门拒绝，所以首要动作必须换成新建 / 打开项目。 -->
        <template v-if="readOnly">
          <Button variant="default" size="sm" class="create-btn" data-testid="create-project-empty" :title="readOnlyHint"
                  @click="$emit('create-project')"><Icon name="plus" :size="14"/> 新建项目（从这里开始）</Button>
          <Button variant="outline" size="sm" class="vault-btn" data-testid="open-project-empty"
                  @click="$emit('open-project')"><Icon name="folder-open" :size="14"/> 打开已有项目</Button>
        </template>
        <template v-else>
          <Button v-if="projectOpen" variant="default" size="sm" class="create-btn import-primary" data-testid="import-from-vault-empty" @click="$emit('import-from-vault')"><Icon name="folder-open" :size="14"/> 导入知识库内容</Button>
          <Button variant="outline" size="sm" class="create-btn" @click="$emit('load-sample')"><Icon name="sparkles" :size="14"/> 加载示例世界观</Button>
          <Button variant="outline" size="sm" class="create-btn" @click="$emit('create-world')">＋ 新建世界</Button>
        </template>
        <Button variant="outline" size="sm" class="create-btn" data-testid="world-open-sample" @click="openSampleProject" title="自带示例地图：72 省 / 4 势力 / 两段时代；会复制一份到文档目录再打开"><Icon name="sparkles" :size="14"/> 示例地图项目</Button>
        <p v-if="sampleTip" class="sample-tip">{{ sampleTip }}</p>
        <Button variant="outline" size="sm" class="vault-btn" data-testid="open-vault-empty" @click="$emit('open-vault')"><Icon name="book" :size="14"/> 打开 Obsidian 知识库</Button>
        <Button
          v-if="!projectOpen"
          variant="outline"
          size="sm"
          class="extract-btn"
          data-testid="reextract"
          :disabled="readOnly"
          :title="readOnly ? readOnlyHint : '把知识库最新内容读进来'"
          @click="$emit('reextract')"
        ><Icon name="refresh" :size="14"/> 从 Obsidian 重新提取</Button>
      </div>
      <p v-if="readOnly" class="empty-readonly-hint">
        {{ readOnlyHint }}
      </p>
      <p v-else-if="projectOpen" class="empty-import-hint" data-testid="empty-import-hint">
        项目是空的？知识库里的既有内容可用上面的“导入知识库内容”一次性带进来 —— 新的补进来、已有的跟着笔记更新层级与上层，一条撤销可回退。
      </p>
    </div>
    <div v-else class="world-grid">
      <div
        v-for="world in worlds"
        :key="world.id"
        class="world-card"
        :style="{ '--card-accent': getWorldAccent(world.name), '--world-grad-dark': getWorldGradient(world.name) }"
        @click="$emit('select', world)"
      >
        <Button
          variant="outline"
          size="xs"
          class="rename-btn"
          data-testid="rename-world"
          title="重命名这个世界（只改名字，不动任何子节点；Ctrl+Z 可撤销）"
          @click.stop="$emit('rename-world', world)"
        ><Icon name="pencil" :size="13"/><span class="wc-btn-txt">改名</span></Button>
        <Button
          variant="outline"
          size="xs"
          class="delete-btn"
          title="删除世界（其下星域/星系将失去上级关联，可撤销）"
          @click.stop="$emit('delete-world', world)"
        ><Icon name="trash" :size="13"/><span class="wc-btn-txt">删除</span></Button>
        <div class="world-icon" :style="{ background: getWorldIconGradient(world.name) }">{{ (world.displayName || world.name).charAt(0) }}</div>
        <h3>{{ world.displayName || world.name }}</h3>
        <p class="world-desc">{{ world.tags?.filter(t => !['世界', '地理系统'].includes(t)).slice(0, 3).join(' · ') || '暂无描述' }}</p>
        <div class="world-meta">
          <span>{{ getFactionCount(world) }} 个势力</span>
          <span class="separator">·</span>
          <span>{{ getDomainCount(world.id) }} 个星域</span>
          <span class="separator">·</span>
          <span>{{ getGalaxyCount(world.id) }} 个星系</span>
        </div>
        <div class="world-meta secondary">
          <span>{{ getPlanetCount(world.id) }} 个行星级</span>
          <span class="separator">·</span>
          <span>{{ getLocationCount(world.id) }} 个场景</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import Icon from './Icon.vue';
import { ref } from 'vue';
import { Button } from './ui/button';
import { useTheme } from '../composables/useTheme';
import { useProjectStore } from '../store/projectStore';
const { currentTheme } = useTheme();
const props = defineProps({
  worlds: { type: Array, default: () => [] },
  domains: { type: Array, default: () => [] },
  galaxies: { type: Array, default: () => [] },
  planets: { type: Array, default: () => [] },
  locations: { type: Array, default: () => [] },
  // 只读态（无项目）：用于灰禁“从 Obsidian 重新提取”并给出能力说明 + 去处
  readOnly: { type: Boolean, default: false },
  readOnlyHint: { type: String, default: '' },
  // 已打开项目（画布事实源 = 项目文件）：空态时把首要动作换成“导入知识库内容”
  projectOpen: { type: Boolean, default: false },
});

defineEmits(['select', 'create-world', 'delete-world', 'rename-world', 'reextract', 'load-sample', 'open-scenarios', 'open-vault', 'import-from-vault', 'create-project', 'open-project']);

// 示例地图项目（发布门槛②，2026-11-05）：复制+打开只在 projectStore 里写一次
// （面板不许直接调 sitianAPI，见 test_48 的静态约定；项目面板走的是同一个方法）。
const proj = useProjectStore();
const sampleTip = ref('');
async function openSampleProject() {
  try {
    const res = await proj.openSampleProject();
    sampleTip.value = res && res.success
      ? `已打开示例项目：${res.path}`
      : ((res && res.error) || '打开失败');
  } catch (e) {
    sampleTip.value = '打开示例失败：' + ((e && e.message) || e);
  }
}

// ===== 世界主题色（名称哈希 → 确定性渐变，与星图风格统一） =====
function hashName(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return Math.abs(hash);
}

function getWorldGradient(name) {
  const hue = hashName(name) % 360;
  return `linear-gradient(160deg, hsl(${hue}, 38%, 20%) 0%, hsl(${(hue + 35) % 360}, 42%, 12%) 60%, #0c101c 100%)`;
}

function getWorldIconGradient(name) {
  const hue = hashName(name) % 360;
  return `linear-gradient(135deg, hsl(${hue}, 68%, 58%) 0%, hsl(${(hue + 45) % 360}, 72%, 42%) 100%)`;
}

function getWorldAccent(name) {
  const hue = hashName(name) % 360;
  return `hsl(${hue}, 70%, 60%)`;
}

function getDomainCount(worldId) {
  return props.domains.filter(d => d.parentId === worldId).length;
}

// 2026-12-31：世界卡统计换势力（势力名单在世界节点 factionPalette + 星系上实际用到的名字；去重）
function getFactionCount(world) {
  if (!world) return 0;
  const set = new Set();
  const pal = world.factionPalette;
  if (pal && typeof pal === 'object' && !Array.isArray(pal)) {
    for (const k of Object.keys(pal)) if (String(k || '').trim()) set.add(String(k).trim());
  }
  const domainIds = new Set(props.domains.filter(d => d.parentId === world.id).map(d => d.id));
  for (const g of props.galaxies) {
    if (!g || !domainIds.has(g.parentId)) continue;
    const f = typeof g.faction === 'string' ? g.faction.trim() : '';
    if (f) set.add(f);
  }
  return set.size;
}

function getGalaxyCount(worldId) {
  const domainIds = new Set(props.domains.filter(d => d.parentId === worldId).map(d => d.id));
  return props.galaxies.filter(g => domainIds.has(g.parentId)).length;
}

function getPlanetCount(worldId) {
  const domainIds = new Set(props.domains.filter(d => d.parentId === worldId).map(d => d.id));
  const galaxyIds = new Set(props.galaxies.filter(g => domainIds.has(g.parentId)).map(g => g.id));
  return props.planets.filter(p => galaxyIds.has(p.parentId)).length;
}

function getLocationCount(worldId) {
  const domainIds = new Set(props.domains.filter(d => d.parentId === worldId).map(d => d.id));
  const galaxyIds = new Set(props.galaxies.filter(g => domainIds.has(g.parentId)).map(g => g.id));
  return props.locations.filter(l => galaxyIds.has(l.parentId)).length;
}
</script>

<style scoped>
.sample-tip { font-size: 12px; color: var(--ui-muted-foreground); margin: 8px 0 0; }

.world-selector {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  /* 不用 justify-content: center —— 内容比容器高时 flex 居中会把顶部裁掉，改用首尾 auto 外距。 */
  justify-content: flex-start;
  height: 100%;
  padding: 40px;
  overflow-y: auto;
  background: var(--ui-background);
  color: var(--ui-foreground);
}
.world-selector > .header-row { margin-top: auto; }
.world-selector > :last-child { margin-bottom: auto; }

/* 深空星尘只在深色主题出现；浅色走 showroom 的暖纸背景 */
.world-selector::before { content: none; }
.world-selector.world-theme-dark {
  background:
    radial-gradient(ellipse at 25% 15%, color-mix(in srgb, var(--ui-info) 22%, transparent) 0%, transparent 55%),
    radial-gradient(ellipse at 75% 85%, color-mix(in srgb, var(--ui-primary) 16%, transparent) 0%, transparent 55%),
    radial-gradient(ellipse at 60% 40%, color-mix(in srgb, var(--ui-success) 10%, transparent) 0%, transparent 50%),
    var(--ui-background);
}
.world-selector.world-theme-dark::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image:
    radial-gradient(1px 1px at 20px 30px, color-mix(in srgb, var(--ui-foreground) 35%, transparent), transparent),
    radial-gradient(1px 1px at 40px 70px, color-mix(in srgb, var(--ui-foreground) 25%, transparent), transparent),
    radial-gradient(1.5px 1.5px at 50px 160px, color-mix(in srgb, var(--ui-foreground) 30%, transparent), transparent),
    radial-gradient(1px 1px at 90px 40px, color-mix(in srgb, var(--ui-foreground) 20%, transparent), transparent),
    radial-gradient(1px 1px at 130px 120px, color-mix(in srgb, var(--ui-foreground) 28%, transparent), transparent),
    radial-gradient(1.2px 1.2px at 160px 60px, color-mix(in srgb, var(--ui-foreground) 22%, transparent), transparent);
  background-size: 200px 200px;
  opacity: 0.7;
}

.header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  margin-bottom: 8px;
  width: 100%;
  max-width: 800px;
}

.header-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.header-row h1 {
  position: relative;
  padding-left: 12px;
  font-family: var(--ui-font-serif);
  font-size: 20px;
  font-weight: 600;
  color: var(--ui-foreground);
  margin-bottom: 8px;
}
.header-row h1::before {
  content: '';
  position: absolute;
  left: 0;
  top: 3px;
  bottom: 3px;
  width: 3px;
  border-radius: 2px;
  background: var(--ui-primary);
}

/* 历史剧本入口：黄铜描边 + 深色字，浅色底上不再用淡紫 */
.scenario-btn {
  border-color: var(--ui-primary);
  background: var(--ui-row-explicit);
  color: var(--ui-primary);
  font-weight: 600;
}
.scenario-btn:hover {
  background: var(--ui-accent);
  color: var(--ui-primary);
}

.subtitle {
  font-size: 13px;
  color: var(--ui-muted-foreground);
  margin-bottom: 32px;
}

.world-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 20px;
  max-width: 800px;
  width: 100%;
}

/* 空状态：浅色暖纸卡 + 虚线框 */
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 40px 28px;
  border: 1px dashed var(--ui-border);
  border-radius: var(--radius-xl);
  background: var(--ui-card);
  max-width: 560px;
  width: 100%;
  text-align: center;
}
.empty-state h2 { font-size: 15px; color: var(--ui-foreground); margin: 0; }
.empty-state p { font-size: 13px; color: var(--ui-muted-foreground); margin: 0 0 8px; }
.empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  max-width: 100%;
}
.empty-actions .create-btn,
.empty-actions .extract-btn { flex: 0 1 auto; max-width: 100%; }

/* 只读态说明（空状态卡片内）：说明“为什么被禁 + 去哪儿” */
.empty-readonly-hint {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--ui-warning);
  line-height: 1.6;
}

/* 项目态空项目：“导入知识库内容”提为首要动作，加粗与并列项区分。 */
.empty-actions .import-primary { font-weight: 600; }

/* 项目态空项目说明行：指明唯一入口与语义（只补缺 / 可撤销） */
.empty-import-hint {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--ui-muted-foreground);
  line-height: 1.6;
}

/* 浅色：暖纸卡 + 世界色淡晕；深色：保留原深空渐变 */
.world-card {
  position: relative;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-lg);
  padding: 24px;
  cursor: pointer;
  transition: all 0.25s;
  text-align: center;
  background:
    radial-gradient(120% 80% at 50% 0%, color-mix(in srgb, var(--card-accent) 14%, transparent), transparent 68%),
    var(--ui-card);
  box-shadow: var(--shadow-sm);
  color: var(--ui-foreground);
}
.world-card:hover {
  border-color: var(--ui-primary);
  transform: translateY(-4px);
  box-shadow: 0 0 20px color-mix(in srgb, var(--card-accent) 22%, transparent), var(--shadow-md);
}
.world-theme-dark .world-card {
  background: var(--world-grad-dark, var(--ui-card));
  border-color: color-mix(in srgb, var(--card-accent) 30%, transparent);
  box-shadow: var(--shadow-md);
}
.world-theme-dark .world-card:hover {
  border-color: var(--card-accent);
  box-shadow: 0 0 22px color-mix(in srgb, var(--card-accent) 30%, transparent), var(--shadow-lg);
}

/* 卡片上的两个常驻行内操作（改名 / 删除）：≥28×28，浅色卡上也看得清 */
.delete-btn,
.rename-btn {
  position: absolute;
  top: 8px;
  height: 28px;
  padding: 0 8px;
  gap: 4px;
  border-radius: 14px;
  border-color: var(--ui-border);
  background: color-mix(in srgb, var(--ui-card) 85%, transparent);
  color: var(--ui-foreground);
  font-size: 12px;
  line-height: 1;
}
.delete-btn { right: 8px; }
.rename-btn { right: 76px; }
.delete-btn:hover {
  background: color-mix(in srgb, var(--ui-destructive) 12%, transparent);
  color: var(--ui-destructive);
  border-color: var(--ui-destructive);
}
.rename-btn:hover {
  background: var(--ui-row-explicit);
  color: var(--ui-primary);
  border-color: var(--ui-primary);
}
.wc-btn-txt { white-space: nowrap; }

.world-icon {
  width: 56px;
  height: 56px;
  border-radius: 50%;
  color: var(--ui-primary-foreground);
  font-size: 20px;
  font-weight: bold;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 auto 16px;
  box-shadow: var(--shadow-sm), 0 0 14px color-mix(in srgb, var(--card-accent) 45%, transparent);
  border: 1px solid color-mix(in srgb, var(--ui-foreground) 18%, transparent);
}
.world-theme-dark .world-icon { color: var(--ui-foreground); }

.world-card h3 {
  font-family: var(--ui-font-serif);
  font-size: 15px;
  font-weight: 600;
  color: var(--ui-foreground);
  margin-bottom: 8px;
}

.world-desc {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  margin-bottom: 16px;
  line-height: 1.4;
}

.world-meta {
  font-size: 12px;
  color: var(--ui-primary);
  padding-top: 12px;
  border-top: 1px solid var(--ui-border);
  display: flex;
  gap: 4px;
  align-items: center;
}

.world-meta.secondary {
  color: var(--ui-muted-foreground);
  border-top: none;
  padding-top: 4px;
}

.separator {
  color: var(--ui-border);
  margin: 0 2px;
}
</style>
