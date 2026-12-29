<template>
  <!-- 资料段（读料桥）——**唯一实现**：省份面板 / 标记面板 / 节点详情面板 / 剧本表单都用这一个组件。
       只做三件事：`vaultIndexSearch`（主进程只读索引、元数据命中，不读正文）+ `openNote`（阅读器）
       + **显式绑定**：实体走 `nodeId`（写 node.lore），标记/剧本走 `binding` + 父面板的写口
       （写各自的 notePath，一条 undo）。🔴 不猜、不自动建：没命中就明说“库里没有同名词条”——“认不出就进待人工”同一条纪律。 -->
  <div class="props-vault" :data-testid="testid">
    <div class="props-vault-head">
      <span>资料</span>
      <span class="pv-actions">
        <Button
          variant="ghost"
          size="xs"
          class="props-mini"
          :data-testid="testid + '-search'"
          :disabled="!q"
          :title="q ? `重新按“${q}”在库里检索（只读）` : '先给它起个名字'"
          @click="search(true)"
        >重查</Button>
        <Button
          variant="ghost"
          size="xs"
          class="props-mini"
          :data-testid="testid + '-global'"
          :disabled="!q"
          :title="q ? `在“全库资料搜索”里搜“${q}”（可搜正文；仍只读）` : '先给它起个名字'"
          @click="openGlobalSearch"
        >全库搜索</Button>
      </span>
    </div>

    <!-- 当前绑定（只在给了 nodeId / binding 时出现；省份面板完全看不到这一块 = 那边依旧纯只读） -->
    <div v-if="canBind" class="pv-bound" :data-testid="testid + '-bound'">
      <template v-if="bound">
        <span class="pv-bound-tag">已绑定</span>
        <a class="pv-bound-note" :title="bound.path" @click="openNote(bound.path)">{{ bound.title || bound.path }}</a>
        <span v-if="dangling" class="pv-dangling" :data-testid="testid + '-dangling'"
              title="绑定的这篇笔记在库里已经找不到了（可能被改名 / 移动 / 删除）—— 可以在这里重新绑一篇">· 找不到了</span>
        <Button
          variant="ghost"
          size="xs"
          class="props-mini"
          :data-testid="testid + '-unbind'"
          :disabled="readOnly"
          :title="readOnly ? readOnlyReason : `解除${bindTargetLabel}与这篇笔记的绑定（可撤销）`"
          @click="unbind"
        >解绑</Button>
      </template>
      <span v-else class="pv-bound-none" :data-testid="testid + '-unbound'">
        未绑定笔记（点下方候选右侧“绑定”，把库内笔记挂到{{ bindTargetLabel }}）
      </span>
    </div>

    <div v-if="!q" class="props-vault-dim" :data-testid="testid + '-noname'">
      还没有名字 —— 起个名字后自动按名字查资料（只读检索）
    </div>
    <div v-else-if="busy" class="props-vault-dim">查找中…</div>
    <template v-else>
      <div v-if="hits.length" class="props-vault-list">
        <div v-for="h in hits" :key="h.path" class="props-vault-row" :title="h.path">
          <a
            class="pv-main"
            :title="h.path"
            :data-testid="testid + '-hit'"
            role="button"
            tabindex="0"
            @click="openNote(h.path)"
            @keydown.enter.prevent="openNote(h.path)"
            @keydown.space.prevent="openNote(h.path)"
          >
            <span class="pv-title">{{ h.title }}</span>
            <span class="pv-path">{{ h.path }}</span>
          </a>
          <!-- 写操作只在“有归属节点”时出现：没有节点就没有可绑的对象，按钮不该占位 -->
          <span v-if="canBind" class="pv-row-actions">
            <Button
              variant="ghost"
              size="xs"
              class="props-mini"
              :class="{ 'pv-on': isBound(h) }"
              :data-testid="testid + '-bind'"
              :disabled="readOnly"
              :title="bindTitle(h)"
              @click.stop="bind(h)"
            >{{ isBound(h) ? '已绑定' : '绑定' }}</Button>
            <Button
              v-if="canImport(h)"
              variant="ghost"
              size="xs"
              class="props-mini"
              :data-testid="testid + '-import'"
              :disabled="readOnly"
              :title="importTitle(h)"
              @click.stop="importCandidate(h)"
            >导入为节点</Button>
          </span>
        </div>
      </div>
      <div v-else class="props-vault-dim" :data-testid="testid + '-empty'">
        库里没有同名词条“{{ q }}”（只读检索；不会替你新建）
      </div>
    </template>

    <!-- 写操作的**回音**：拒绝（只读 / 已导入 / 节点不存在）必须有可读原因，不许静默 -->
    <p v-if="msg" class="pv-msg" :data-testid="testid + '-msg'">{{ msg }}</p>
  </div>
</template>

<script setup>
// components/VaultLoreSection.vue — “按名字找库内资料”+（可选）稳定绑定 / 候选导入（2026-10-24 / N3a-3）
//
// 为什么抽成组件：这份能力有三个使用点（省份属性区 / 标记面板 / 节点详情面板）。两份实现不会报错，
// 只会"改一处另两处不变"——本仓的红线“同一能力只许一份实现”。
//
// 判据（test_143 / test_144 守旧口径，本文件不许退化）：
//   · 检索关键词**就是**使用点的名字（省名 / 标记名 / 节点名）；
//   · 连点 / 就地改名有**序号防乱序**（先到的不许盖后到的）；
//   · 没有 `nodeId` 时整段**没有任何写口**：不建笔记、不改配置、不碰项目文件
//     （省份 / 标记面板就是这个形态 —— 那里连按钮都不渲染）；
//   · 名字还没起 / 库没命中都要有**可读文字**，不能"什么都不显示"。
//
// N3a-3 加的两件（只在传了 `nodeId` 时出现）：
//   · “绑定”→ `store.bindNodeToNote`（写 `node.lore`，一条 undo；重复绑同一篇不进撤销栈）；
//   · “导入为节点”→ `store.importVaultCandidate`（建草稿节点，一条 undo；已导入过会拒绝并说原因）。
//   两者都在只读态灰禁 + 给出原因（`store.readOnlyReason`），不做"点了才知道不行"的交互。
//
// B1（2026-11-05）加的第三形态：**标记 / 剧本**的绑定（传 `binding` + `bindFn`/`unbindFn`）。
//   与实体那套的区别只在"绑到哪儿"：实体写 `node.lore`（带身份快照），标记/剧本写各自的
//   `notePath`（单个库内相对路径）。**判定漂移**（绑着的那篇还在不在）走 `utils/noteBinding.js`，
//   组件只显示结论 —— 三处（标记 / 剧本 / 将来别的）共用同一份判定，不各写一套。
//   ⚠️ 归类（"这条命中是不是地图实体"）**不在组件里判**：读主进程索引给的 `kind` / `layerHint`，
//      唯一实现是 `scripts/lib/vaultClassify.js`。组件只读结论，绝不自己再猜一次。
import { ref, computed, watch, onUnmounted } from 'vue';
import { Button } from './ui/button';
import { openNote, openNoteSearch } from '../utils/noteReader';
import { useGeodataStore } from '../store/geodata';
import { sameNoteRef } from '../utils/loreBinding';
import { normalizeNotePath, noteBasename, noteLinkState, knownPathsFrom } from '../utils/noteBinding';

const props = defineProps({
  /** 检索关键词（省名 / 标记名 / 节点名）。空串或全空白 = 还没名字 */
  query: { type: String, default: '' },
  /** 根节点的 data-testid，同时作为子元素 testid 的前缀（如 `province-vault` → `province-vault-hit`） */
  testid: { type: String, required: true },
  /** 最多取几条候选（默认 5，与 test_143 的判据一致） */
  limit: { type: Number, default: 5 },
  /** 归属节点 id。**给了才有绑定/导入能力**；不给 = 纯只读资料段（省份面板） */
  nodeId: { type: String, default: '' },
  /**
   * B1（2026-11-05）：**非实体目标**的绑定（标记 / 剧本）。给了就出现"绑定/解绑"，
   * 但组件**不写数据** —— 点击只调 `bindFn` / `unbindFn`（由父面板走各自的 store 写口）。
   * 形状：`{ path: string, label?: string }`（label 只用于按钮/提示文案，如“绑到标记”）。
   */
  binding: { type: Object, default: null },
  /** `(hit) => {ok, error?, unchanged?}` —— binding 模式下的写口（父面板决定写哪个字段） */
  bindFn: { type: Function, default: null },
  /** `() => {ok, error?}` —— binding 模式下的解绑 */
  unbindFn: { type: Function, default: null },
});

const hits = ref([]);
const busy = ref(false);
const msg = ref('');
let seq = 0;

const q = computed(() => String(props.query || '').trim());
/** 绑定模式：'node' = 实体的 lore；'binding' = 标记/剧本的 notePath；'none' = 纯只读资料段 */
const bindMode = computed(() => {
  if (props.binding) return 'binding';
  return String(props.nodeId || '').trim() ? 'node' : 'none';
});
const canBind = computed(() => bindMode.value !== 'none');
/** 绑定目标的中文说法（按钮/提示用；不写死“节点”两个字） */
const bindTargetLabel = computed(() => {
  if (bindMode.value === 'binding') return String((props.binding && props.binding.label) || '这个标记');
  return '这个节点';
});

// ===== 绑定态（只在有绑定目标时读；null = 没绑）=====
const store = useGeodataStore();
const readOnly = computed(() => !!store.isReadOnly);
const readOnlyReason = computed(() => store.readOnlyReason || '只读：未打开项目文件');
const currentNode = computed(() => {
  if (bindMode.value !== 'node') return null;
  const list = store.nodes || [];
  return list.find((n) => n && n.id === props.nodeId) || null;
});
/** 库里的笔记清单（判“绑着的那篇还在不在”）；`null` = 还没取到，不许武断说找不到 */
const knownNotes = ref(null);
const bindingPath = computed(() => normalizeNotePath(props.binding && props.binding.path));
const bindingState = computed(() => noteLinkState(bindingPath.value, knownNotes.value));
const bound = computed(() => {
  if (bindMode.value === 'node') return (currentNode.value && currentNode.value.lore) || null;
  if (bindMode.value === 'binding') {
    return bindingPath.value
      ? { path: bindingPath.value, title: noteBasename(bindingPath.value) }
      : null;
  }
  return null;
});
/** 绑定漂移：绑着但库里已经没有这篇（改名/移动/删除）—— 必须显示出来，不能装作还在 */
const dangling = computed(() => bindMode.value === 'binding' && bindingState.value.state === 'dangling');

async function loadKnownNotes() {
  if (bindMode.value !== 'binding') return;
  try {
    // 🔴 用**全库索引**的路径清单，不是 `listVaultNotes()`（那个只列扫描范围内的地图笔记，
    //    会把绑得好好的资料笔记误报成“找不到了” —— 真机第一跑踩过）
    const api = window.sitianAPI;
    const res = api && typeof api.vaultIndexPaths === 'function' ? await api.vaultIndexPaths() : null;
    knownNotes.value = knownPathsFrom(res);      // 读不到 → null（不是空数组）
  } catch (e) {
    knownNotes.value = null;
  }
}
// 换目标 / 绑定变化 → 重新判一次漂移（只读 IPC，很轻）
watch([bindMode, bindingPath, () => props.nodeId], () => { loadKnownNotes(); }, { immediate: true });

function isBound(hit) {
  if (bindMode.value === 'binding') {
    return !!bindingPath.value && normalizeNotePath(hit && hit.path) === bindingPath.value;
  }
  return !!(bound.value && sameNoteRef(bound.value, hit));
}

function bindTitle(hit) {
  if (readOnly.value) return readOnlyReason.value;
  if (isBound(hit)) return '当前绑定的就是这篇（再点一次不会重复入栈）';
  return `把${bindTargetLabel.value}绑到“${hit.title || hit.path}”上（一条撤销；只存路径，不改笔记）`;
}

function importTitle(hit) {
  if (readOnly.value) return readOnlyReason.value;
  return `按“${hit.title || hit.path}”建一个草稿节点挂到当前节点下（一条撤销；幂等，不会重复导入）`;
}

/**
 * 这条命中能不能“导入为节点”：**只认主进程的归类结论**。
 * `kind === 'map'` 是索引里的“地图实体”（`vaultClassify` 的 geo 类）；`lore`/`unknown` 不行 ——
 * 把人物/组织/事件导成地图节点正是读料桥要避免的那种"悄悄把资料当地方"。
 * `kind` 缺省（老索引 / 第三方调用）时才退回 `layerHint` 这一档。
 */
function canImport(hit) {
  if (bindMode.value !== 'node' || !hit) return false;
  if (hit.kind === 'map') return true;
  if (hit.kind == null || hit.kind === '') return !!hit.layerHint;
  return false;
}

async function search(force = false) {
  const name = q.value;
  const my = ++seq;
  msg.value = '';
  if (!name) { hits.value = []; busy.value = false; return; }
  // 没有命中时显示“查找中…”；已有候选时不闪（重查只是刷新列表）
  busy.value = !!force || hits.value.length === 0;
  try {
    const api = window.sitianAPI;
    const res = api && typeof api.vaultIndexSearch === 'function'
      ? await api.vaultIndexSearch(name, props.limit)
      : null;
    if (my !== seq) return;                        // 连点/改名：最后一次赢（先到的不许盖后到的）
    hits.value = (res && res.success && Array.isArray(res.results)) ? res.results : [];
  } catch (e) {
    if (my === seq) hits.value = [];
  } finally {
    if (my === seq) busy.value = false;
  }
}

// 换了名字（切省 / 就地改名 / 换标记 / 换节点）→ 重新查。只读检索很轻，不必防抖。
watch(q, () => { search(); }, { immediate: true });

function openGlobalSearch() {
  if (!q.value) return;
  openNoteSearch(q.value);                          // 带名字预填，面板自己会搜
}

// ===== 写操作（各一条 undo；全部经 store 的写口，组件不直接改数据）=====
function bind(hit) {
  if (!canBind.value) return;
  if (bindMode.value === 'binding') {
    // 标记 / 剧本：组件不写数据 —— 交给父面板的写口（各自一条 undo + 自己的白名单）
    if (typeof props.bindFn !== 'function') { msg.value = '这里没有绑定写口（父面板没接上）'; return; }
    const r = props.bindFn(hit);
    msg.value = r && r.ok
      ? (r.unchanged
        ? `“${hit.title || hit.path}”已经是当前绑定`
        : `已把“${hit.title || hit.path}”绑到${bindTargetLabel.value}（可 Ctrl+Z 撤回）`)
      : ((r && r.error) || '绑定失败');
    return;
  }
  const res = store.bindNodeToNote(props.nodeId, hit);
  msg.value = res && res.ok
    ? (res.unchanged ? `“${hit.title || hit.path}”已经是当前绑定` : `已绑定“${hit.title || hit.path}”`)
    : ((res && res.error) || '绑定失败');
}

function unbind() {
  if (!canBind.value) return;
  if (bindMode.value === 'binding') {
    if (typeof props.unbindFn !== 'function') { msg.value = '这里没有解绑写口（父面板没接上）'; return; }
    const r = props.unbindFn();
    msg.value = r && r.ok ? '已解绑（可 Ctrl+Z 撤回）' : ((r && r.error) || '解绑失败');
    return;
  }
  const res = store.unbindNodeNote(props.nodeId);
  msg.value = res && res.ok ? '已解绑（可撤销）' : ((res && res.error) || '解绑失败');
}

function importCandidate(hit) {
  if (!canBind.value) return;
  const res = store.importVaultCandidate(hit, { parentId: props.nodeId });
  msg.value = res && res.ok
    ? `已导入为草稿节点“${res.node.name}”（虚线边框；确认后可在画布上编辑/转正）`
    : ((res && res.error) || '导入失败');
}

onUnmounted(() => { seq += 1; });                   // 卸载后回来的结果一律作废
</script>

<style scoped>
/* 归属：本组件自带样式 —— 父面板（ScenarioMap）的 scoped 样式只能命中子组件**根节点**，
   内部节点拿不到。这些规则与父面板里同名规则视觉一致（同一份设计，非两套口径）。 */
/* 2026-12-27 showroom 迁移：token 化、字号 12/13、基座 Button */
.props-vault {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--ui-border-soft);
}
.props-vault-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  margin-bottom: 4px;
}
.pv-actions { display: flex; gap: 4px; }
.props-vault-dim {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  line-height: 1.5;
}
.props-vault-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 140px;
  overflow: auto;
}
/* 行变成“左边标题/路径（可点开）+ 右边绑定/导入按钮”；标题与路径的排布与旧版一致 */
.props-vault-row {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  background: var(--ui-field);
}
.props-vault-row:hover { background: var(--ui-row-hover); }
.pv-main {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
  min-width: 0;
  cursor: pointer;
}
.pv-main:focus-visible { outline: 2px solid var(--ui-ring); outline-offset: 1px; }
.props-vault-row .pv-title { font-size: 13px; color: var(--ui-foreground); }
.props-vault-row .pv-path {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pv-row-actions { display: flex; gap: 4px; flex-shrink: 0; }
/* 绑定块（只在有 nodeId 时渲染） */
.pv-bound {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 4px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  min-width: 0;
}
.pv-bound-tag {
  flex-shrink: 0;
  padding: 0 4px;
  border-radius: var(--radius-sm);
  color: var(--ui-success);
  background: var(--ui-row-explicit);
}
.pv-bound-note {
  flex: 1;
  min-width: 0;
  color: var(--ui-secondary-foreground);
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pv-bound-note:hover { text-decoration: underline; }
.pv-bound-none { color: var(--ui-muted-foreground); line-height: 1.5; }
/* 绑定漂移：绑着的那篇在库里没了 —— 必须看得见（不许装作还在） */
.pv-dangling { flex-shrink: 0; color: var(--ui-warning); }
.pv-msg {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-warning);
}
.props-mini {
  white-space: nowrap;
}
.props-mini.pv-on { box-shadow: inset 0 0 0 1px var(--ui-success); color: var(--ui-success); }
</style>
