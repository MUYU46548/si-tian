<template>
  <!-- 简易模式（2027-01-02 用户纠偏）：点进去**直接就是地图画布**（ScenarioMap），不再弹四步向导。
       本组件只在“还没有东西可画”时出现 —— 没打开项目，或项目里还没有地图/剧本。
       🔴 三条纪律（改这个文件之前先看）：
         ① 只调用**既有**能力：新建/打开项目 = projectStore；底图/一键生成/导入 .map = store 的既有写口
            （generateWorld / importFromScenariosJson / addBaseMap）。
         ② 不碰持久化：本组件不写 localStorage、不调 window.sitianAPI、不新增 store 逻辑
            —— 零数据分叉（`unit/test_simple_mode_contract.js` 读源码守这一条）。
         ③ 状态只从 store 读，绝不预填"完成了"：做不到的动作就灰禁 + 写出原因。 -->
  <div
    class="fixed inset-0 z-[6500] flex items-center justify-center overflow-y-auto bg-[var(--ui-overlay)] p-4"
    data-testid="simple-mode"
    role="dialog"
    aria-modal="true"
    aria-label="简易模式：直接进地图画布"
  >
    <div class="w-full max-w-xl rounded-xl border border-border bg-card p-5 shadow-[var(--shadow-lg)]">
      <div class="flex flex-wrap items-start gap-3">
        <div class="min-w-0 flex-1">
          <h2 class="text-xl font-bold text-card-foreground">简易模式</h2>
          <p class="mt-1 text-xs leading-relaxed text-muted-foreground">
            不上天、不管星球 —— 进去就是一张地图，直接在画布上画省份、地形、势力。
            数据仍是同一个 <b class="text-foreground">.sitian</b> 文件，切回完整模式不会丢任何东西。
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          class="shrink-0"
          data-testid="simple-close"
          title="回完整模式（同一个项目文件，数据不变）"
          @click="emit('close')"
        >切回完整模式</Button>
      </div>

      <p
        class="mt-3 rounded-lg bg-secondary px-3 py-2 text-xs leading-relaxed text-secondary-foreground"
        data-testid="simple-status"
        role="status"
      >{{ statusLine }}</p>

      <!-- ── 没有打开项目：先新建 / 打开一个 .sitian ─────────────────────── -->
      <section
        v-if="!projectName"
        class="mt-4 rounded-lg border border-border bg-card p-4"
        data-testid="simple-step-1"
      >
        <h3 class="text-[15px] font-semibold text-card-foreground">先打开或新建一张地图</h3>
        <p class="mt-1 text-xs leading-relaxed text-muted-foreground">
          项目就是一个 .sitian 文件。没有打开项目时司天是只读的 —— 新建一个或打开已有的，随后直接进地图画布。
        </p>
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <label class="text-xs text-muted-foreground">新项目名称</label>
          <input
            v-model="newName"
            type="text"
            class="h-8 w-44 rounded-md border border-input bg-field px-2 text-xs text-foreground"
            placeholder="我的第一张地图"
            :disabled="!!busy"
            data-testid="simple-new-name"
          />
        </div>
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <Button
            variant="default"
            data-testid="simple-action-1"
            :disabled="!!busy"
            title="项目文件的新建 / 打开不受写闸门管辖（否则没有项目就永远建不了第一个项目）"
            @click="createProjectNow"
          >新建项目</Button>
          <Button
            variant="outline"
            data-testid="simple-action-open"
            :disabled="!!busy"
            title="打开已有的 .sitian 项目文件"
            @click="openProjectNow"
          >打开已有项目…</Button>
        </div>
        <p v-if="busy === 'project'" class="mt-2 text-xs text-muted-foreground">正在处理项目文件…</p>
      </section>

      <!-- ── 项目已开但还没有地图：一键生成 / 导入 .map ─────────────────────── -->
      <section
        v-else
        class="mt-4 rounded-lg border border-border bg-card p-4"
        data-testid="simple-step-2"
      >
        <h3 class="text-[15px] font-semibold text-card-foreground">开始画第一张地图</h3>
        <p class="mt-1 text-xs leading-relaxed text-muted-foreground">
          一键生成会造一块大陆并自动切成省份（一整次 = 一条 Ctrl+Z）；也可以导入 Azgaar 导出的 .map。
        </p>
        <p class="mt-2 text-xs text-secondary-foreground">
          已打开：<b class="text-primary">“{{ projectName }}”</b>
          <span class="text-muted-foreground">{{ projectFile ? `（${projectFile}）` : '（还没有落盘位置）' }}</span>
          <span v-if="provinceCount > 0"> · 已有 {{ provinceCount }} 块省份 / {{ baseScenarios.length }} 段剧本</span>
        </p>
        <div class="mt-2 flex flex-wrap items-center gap-3" data-testid="simple-gen-params">
          <label class="text-xs text-muted-foreground">省数
            <input
              type="number" min="60" max="3000" step="20" :disabled="!!busy"
              class="ml-1 h-8 w-24 rounded-md border border-input bg-field px-2 text-xs text-foreground"
              data-testid="simple-gen-provinces" v-model.number="genProvinces"
            />
          </label>
          <label class="text-xs text-muted-foreground">势力数
            <input
              type="number" min="2" max="300" step="1" :disabled="!!busy"
              class="ml-1 h-8 w-20 rounded-md border border-input bg-field px-2 text-xs text-foreground"
              data-testid="simple-gen-polities" v-model.number="genPolities"
            />
          </label>
          <span class="text-xs text-muted-foreground">默认 360 省 / 14 势力</span>
        </div>
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <Button
            variant="default"
            data-testid="simple-action-2"
            :disabled="!canGenerate"
            :title="generateReason || '造一块大陆并自动切成省份，然后直接进地图画布'"
            @click="generateNow"
          >{{ generateLabel }}</Button>
          <Button
            variant="outline"
            size="sm"
            data-testid="simple-action-import"
            :disabled="!!busy || readOnly"
            :title="readOnly ? readOnlyReason : '选一份 Azgaar（FMG）导出的 .map'"
            @click="pickMapFile"
          >导入 .map 底图…</Button>
          <input
            ref="fileInput"
            type="file"
            accept=".map"
            class="hidden"
            @change="handleMapFile"
          />
        </div>
        <p v-if="generateReason" class="mt-2 text-xs leading-relaxed text-warning">{{ generateReason }}</p>
        <p v-if="readOnly" class="mt-2 text-xs leading-relaxed text-warning">只读：{{ readOnlyReason }}</p>
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" :disabled="!!busy" @click="openProjectNow">打开另一个项目…</Button>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup>
/**
 * SimpleMode.vue —— 简易模式的**起步门**（2027-01-02 用户纠偏后的新形状）。
 *
 * 用户原话：“不画行星不用考虑各种星球进去直接从行星地图开始画，适用于世界观不上天不上太空的创作项目。”
 * 所以“简易模式”本体 = 直接挂地图画布（App.vue 的 simpleActive + ScenarioMap），
 * 本组件只在没有可画的图时出现：
 *   · 没打开项目 → 新建 / 打开（projectStore 既有动作）；
 *   · 项目已开但没有地图 → 一键生成（store.generateWorld）/ 导入 .map（同一套解析与落库写口）；
 * 做好后 emit('ready')，App 直接挂地图画布 —— 不再有“第③步进历史剧本编辑器 / 第④步去导出”的向导。
 *
 * 设计口径（不变）：
 *   · **零新增数据模型**：本组件不定义持久化状态，只读 store 的真实状态 + 调既有写口；
 *   · **同一能力只一份实现**：生成/导入/解析全部复用既有入口，绝不在这里复制几何 / 落库 / 导出逻辑；
 *   · 状态诚实：读不到就是读不到，做不到就灰禁并写出原因（不预填“已完成”）。
 */
import { computed, ref } from 'vue';
import { Button } from './ui/button';
import { useGeodataStore } from '../store/geodata';
import { useProjectStore } from '../store/projectStore';
// .map 的解析与“拿到一份 .map 之后”的共用件：与 ScenarioMap / PlanetMap 同源，不另写一份
import { buildScenariosJson, parseMapFile } from '../utils/azgaar-parser';
import { backupMapSourceFile, mapNameFromFileName, readMapSourceText } from '../utils/mapImportSource';

const emit = defineEmits(['close', 'ready']);

const store = useGeodataStore();
const proj = useProjectStore();

/** 最近一次动作的**真实回执**（空 = 还没做过动作，显示摘要） */
const message = ref('');
/** '' | 'project' | 'import' | 'generate' —— 只用来禁按钮，不做假进度 */
const busy = ref('');
const newName = ref('我的第一张地图');
const fileInput = ref(null);
const genProvinces = ref(360);
const genPolities = ref(14);
function clampGenCount(v, min, max, fallback) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

const readOnly = computed(() => !!store.isReadOnly);
const readOnlyReason = computed(() => String(store.readOnlyReason || '只读：未打开项目'));

const projectName = computed(() => (
  proj.isOpen ? String((proj.meta && proj.meta.name) || '未命名项目') : ''
));
const projectFile = computed(() => {
  const p = String(proj.filePath || '');
  return p ? p.split(/[\\/]/).pop() : '';
});
const baseMapKeys = computed(() => Object.keys(store.baseMaps || {}));
const provinceCount = computed(() => {
  let n = 0;
  for (const k of baseMapKeys.value) {
    const t = store.baseMaps[k] && store.baseMaps[k].terrain;
    if (Array.isArray(t)) n += t.length;
  }
  return n;
});
const baseScenarios = computed(() => Object.keys(store.scenarios || {}));

const canGenerate = computed(() => !readOnly.value && !busy.value);
const generateLabel = computed(() => (
  provinceCount.value > 0 ? '重新生成地图（会整张替换）' : '一键生成大陆与省份'
));
const generateReason = computed(() => {
  if (readOnly.value) return readOnlyReason.value;
  if (busy.value) return '正在处理，请稍等…';
  return '';
});

const summary = computed(() => {
  const which = projectName.value ? `“${projectName.value}”` : '未打开项目';
  return `当前：${which} · ${baseMapKeys.value.length} 张底图 · ${provinceCount.value} 块省份 · ${baseScenarios.value.length} 段剧本`;
});
const statusLine = computed(() => message.value || summary.value);

/** 项目已开且已有可画的图 → 直接通知 App 挂地图画布 */
function readyIfDrawable() {
  if (!proj.isOpen) return false;
  if (baseScenarios.value.length > 0) { emit('ready'); return true; }
  return false;
}

// ===== 项目文件的生命周期（不受写闸门管辖，只读态也能做）=====
async function flushBeforeSwitch() {
  if (!proj.isOpen) return { ok: true };
  const r = await proj.flushSave();
  if (r && r.success) return { ok: true };
  return { ok: false, error: (r && (r.error || r.reason)) || '未知原因' };
}

async function createProjectNow() {
  if (busy.value) return;
  busy.value = 'project';
  message.value = '正在新建项目…';
  try {
    const flushed = await flushBeforeSwitch();
    if (!flushed.ok) {
      message.value = `没有切换项目：当前项目还有未保存的改动，且保存失败（${flushed.error}）—— 数据仍在内存里`;
      return;
    }
    const res = await proj.createProject({ name: String(newName.value || '').trim() || '未命名项目' });
    if (res && res.success) {
      const problems = Array.isArray(res.problems) ? res.problems.filter(Boolean) : [];
      message.value = `已新建项目“${projectName.value}”`
        + (projectFile.value ? `（${projectFile.value}）` : '')
        + ' —— 点“一键生成大陆与省份”开始画'
        + (problems.length ? ` ⚠️ ${problems.join('；')}` : '');
    } else {
      message.value = `新建失败：${(res && res.error) || '未知原因'}`;
    }
  } catch (err) {
    message.value = `新建失败：${(err && err.message) || err}`;
  } finally {
    busy.value = '';
  }
}

async function openProjectNow() {
  if (busy.value) return;
  busy.value = 'project';
  message.value = '正在打开项目…';
  try {
    const flushed = await flushBeforeSwitch();
    if (!flushed.ok) {
      message.value = `没有切换项目：当前项目还有未保存的改动，且保存失败（${flushed.error}）—— 数据仍在内存里`;
      return;
    }
    const res = await proj.openProject();
    if (res && res.success) {
      message.value = `已打开“${projectName.value}”`
        + (projectFile.value ? `（${projectFile.value}）` : '')
        + ' —— 数据就是原来那份，没有复制';
      if (!readyIfDrawable() && baseScenarios.value.length === 0) {
        message.value += '；项目里还没有地图 —— 点“一键生成大陆与省份”或导入 .map';
      }
    } else if (res && res.canceled) {
      message.value = '已取消打开项目（当前项目没有变化）';
    } else {
      message.value = `打开失败：${(res && res.error) || '未知原因'}`;
    }
  } catch (err) {
    message.value = `打开失败：${(err && err.message) || err}`;
  } finally {
    busy.value = '';
  }
}

// ===== 地图：一键生成 / 导入 .map =====
function newBaseMapKey() {
  const base = `${projectName.value || '我的'} 底图`;
  let key = base;
  let i = 2;
  while (store.baseMaps && store.baseMaps[key]) {
    key = `${base} ${i}`;
    i += 1;
  }
  return key;
}

async function generateNow() {
  if (!canGenerate.value) return;
  busy.value = 'generate';
  message.value = '正在生成大陆与省份…';
  try {
    const key = newBaseMapKey();
    if (readOnly.value) { message.value = readOnlyReason.value; return; }
    store.addBaseMap(key, { name: key });
    if (!store.baseMaps || !store.baseMaps[key]) {
      message.value = '底图没有建出来（请看右上角的保存提示）';
      return;
    }
    // 世界生成**只走 cells**（2026-12-03 用户拍板"把 cells 作为唯一生成器"）：统一走 store.generateWorld。
    const r = await store.generateWorld(key, {
      provinces: clampGenCount(genProvinces.value, 60, 3000, 360),
      polities: clampGenCount(genPolities.value, 2, 300, 14),
      onProgress: (p) => { message.value = (p && p.message) || '正在生成…'; },
    });
    if (!r || r.ok === false) {
      message.value = `生成没有完成：${(r && (r.message || r.rejected)) || '未知原因'}`;
      return;
    }
    message.value = `${r.message || '已生成'} —— 数据已经在这张底图里`;
    emit('ready');
  } catch (err) {
    message.value = `生成失败：${(err && err.message) || err}`;
  } finally {
    busy.value = '';
  }
}

function pickMapFile() {
  if (readOnly.value || busy.value) return;
  fileInput.value?.click();
}

async function handleMapFile(event) {
  const input = event && event.target;
  const file = input && input.files ? input.files[0] : null;
  if (input) input.value = '';   // 允许再次选同一个文件
  if (!file || busy.value) return;
  busy.value = 'import';
  message.value = `正在解析“${file.name}”…`;
  try {
    const text = await readMapSourceText(file);
    const srcNote = await backupMapSourceFile(file.name, text);
    let parsed;
    try {
      parsed = parseMapFile(text);
    } catch (err) {
      message.value = `解析失败：${(err && err.message) || err}（文件可能不是 Azgaar 导出的 .map）${srcNote}`;
      return;
    }
    const name = mapNameFromFileName(file.name) || '导入的底图';
    if (store.baseMaps && store.baseMaps[name]) {
      message.value = `“${name}”这张底图已经存在 —— 这里不重导，免得盖掉你已经切好的省份。`
        + '请到完整模式的剧本工具栏点“+ 导入 .map 底图”：那边会先给你看映射与冲突。'
        + srcNote;
      return;
    }
    const json = buildScenariosJson(parsed, name, '当前');
    const r = store.importFromScenariosJson(json);
    if (!r || r.ok === false) {
      message.value = `导入没有完成：${(r && (r.error || r.message)) || (readOnly.value ? readOnlyReason.value : '未知原因')}${srcNote}`;
      return;
    }
    message.value = `已导入“${name}”：共 ${baseScenarios.value.length} 段剧本` + srcNote;
    emit('ready');
  } catch (err) {
    message.value = `导入失败：${(err && err.message) || err}`;
  } finally {
    busy.value = '';
  }
}
</script>
