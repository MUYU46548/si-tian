<template>
  <PanelShell
    class="git-sync-panel"
    title="同步到远程仓库"
    :collapsible="true"
    :stop-mouse-down="true"
    @close="$emit('close')"
  >
    <template #title><Icon name="cloud" :size="15" class="gs-title-icon" />同步到远程仓库</template>

    <div class="gs-body">
      <p class="gs-lead">
        把你司天项目所在目录推到你的远程仓库（GitHub / Gitee / 自建 git 都行）。
        <b>不需要敲任何 git 命令</b>：填一次地址 → 以后只点“立即同步”。
      </p>

      <!-- 无项目：先说清去哪儿建 -->
      <div v-if="!dir" class="gs-empty">
        <div class="gs-empty-title">还没有可同步的目录</div>
        <div class="gs-empty-body">
          同步的对象是<b>项目文件所在目录</b>。请先在“项目”面板里新建或打开一个项目，再回到这里。
        </div>
        <Button variant="outline" size="sm" class="gs-btn gs-btn-ghost" @click="$emit('open-project')">去项目面板</Button>
      </div>

      <template v-else>
        <!-- 目标目录 + 状态 -->
        <div class="gs-section">
          <div class="gs-label">同步目录</div>
          <div class="gs-path" :title="dir">{{ dir }}</div>
          <div class="gs-status">
            <span v-if="loading">读取状态…</span>
            <template v-else-if="status && status.isRepo">
              <span :class="['gs-pill', status.remote ? 'ok' : 'warn']">
                {{ status.remote ? '已连接远程仓库' : '还没填仓库地址' }}
              </span>
              <span class="gs-dim">分支 {{ status.branch || 'main' }}</span>
              <span class="gs-dim">待同步 {{ status.dirty }} 项</span>
              <span :class="['gs-pill', hasToken ? 'ok' : 'warn']" data-testid="token-state">
                {{ hasToken ? '令牌已保存' : '未保存令牌' }}
              </span>
            </template>
            <span v-else class="gs-dim">这个目录还没建成仓库（第一次同步会自动建）</span>
          </div>
          <div v-if="status && status.lastCommit" class="gs-dim gs-last">
            上次同步：{{ fmtTime(status.lastCommitAt) }} · {{ status.lastCommit }}
          </div>
        </div>

        <!-- 仓库地址 -->
        <div class="gs-section">
          <div class="gs-label">远程仓库地址</div>
          <input
            ref="urlInput"
            v-model.trim="remoteUrl"
            class="gs-input"
            type="text"
            spellcheck="false"
            placeholder="https://github.com/你的用户名/你的仓库.git"
            @keyup.enter="saveRemote"
          />
          <div class="gs-row">
            <Button variant="outline" size="sm" class="gs-btn" :disabled="busy || !remoteUrl" @click="saveRemote">{{ busy === 'save' ? '保存中…' : '保存并连接' }}</Button>
            <Button variant="outline" size="sm" class="gs-btn" :disabled="busy || !remoteUrl" data-testid="test-connection" @click="testConnection">{{ busy === 'test' ? '检查中…' : '测试连接' }}</Button>
          </div>
          <div class="gs-dim gs-tip">
            地址里带了令牌（<code>https://token@github.com/…</code>）也没关系：保存时会自动抽出令牌、
            不在仓库配置里留明文。
          </div>
        </div>

        <!-- 令牌（折叠）：默认展开条件 = 还没保存令牌时 -->
        <details class="gs-adv" :open="!hasToken">
          <summary>需要登录？（私有仓库 / 提示需要令牌时填这里）</summary>
          <div class="gs-adv-body">
            <div class="gs-dim gs-token-state" data-testid="token-detail">
              {{ hasToken
                ? `已保存令牌${status && status.tokenUsername ? '（用户名 ' + status.tokenUsername + '）' : ''} —— 推送时直接使用，不需要再填`
                : '尚未保存令牌' }}
            </div>
            <div class="gs-label">用户名</div>
            <input v-model.trim="user" class="gs-input" type="text" spellcheck="false" placeholder="GitHub 用户名" />
            <div class="gs-label">访问令牌（不是密码）</div>
            <input
              v-model="token"
              class="gs-input"
              type="password"
              autocomplete="new-password"
              spellcheck="false"
              placeholder="粘贴 token，保存后本窗口不再显示"
              @keyup.enter="saveToken"
            />
            <div class="gs-row">
              <Button variant="outline" size="sm" class="gs-btn" :disabled="busy === 'token' || !token" @click="saveToken">
                {{ busy === 'token' ? '保存中…' : '保存令牌' }}
              </Button>
              <Button v-if="hasToken" variant="ghost" size="sm" class="gs-btn gs-btn-ghost" :disabled="busy === 'forget'" @click="forgetToken">清除令牌</Button>
            </div>
            <div class="gs-dim gs-tip">
              GitHub 令牌在“Settings → Developer settings → Personal access tokens”生成：
              经典令牌勾 <b>repo</b>；细粒度令牌勾 <b>Contents: Read and write</b> 并把该仓库加入授权列表。
              令牌加密保存在本机、不回显、不写日志、不写进仓库配置。
            </div>
          </div>
        </details>

        <!-- 一键同步 -->
        <div class="gs-section">
          <Button variant="default" size="lg" class="gs-btn gs-btn-primary gs-btn-lg" :disabled="busy || !canSync" @click="doSync">
            {{ busy === 'sync' ? '同步中…' : '立即同步' }}
          </Button>
          <div class="gs-dim gs-tip">
            同步 = 把当前改动提交并推到远程。本地还有 <b>10 份滚动备份 + 1 份会话基线</b>，推送失败也不会丢数据。
          </div>
        </div>

        <!-- 从远程恢复（拉取）：破坏性操作，必须有警告 + 二次确认 -->
        <div class="gs-section gs-danger-section">
          <div class="gs-label gs-danger-label">从远程恢复（拉取）</div>
          <Button variant="destructive" size="sm" class="gs-btn gs-btn-danger" :disabled="busy || !canSync" data-testid="pull-btn" @click="preparePull">
            {{ busy === 'pull' ? '处理中…' : '读取远程版本…' }}
          </Button>
          <div class="gs-warn">
            ⚠️ 恢复会<b>把本地改成与远程一致</b>：本地未同步的改动会被远端版本覆盖。
            为防意外，司天会先自动（1）保存、（2）在本地留一个<b>带名字的快照</b>（只在本机、不会被推送）、
            （3）额外备份项目文件 —— 恢复完成的提示里会告诉你这个名字，内容随时可找回。
            两台设备同时改同一个项目时，先在这台同步再恢复。
          </div>

          <!-- 二次确认条（不用原生 confirm：headless 下测不到，且会打断用户） -->
          <div v-if="pullPlan" class="gs-confirm" data-testid="pull-confirm">
            <div class="gs-confirm-text">
              远程有 <b>{{ pullPlan.behind === null ? '一批' : pullPlan.behind }}</b> 项新内容
              <template v-if="pullPlan.dirty > 0">；本地还有 <b>{{ pullPlan.dirty }}</b> 项未同步改动（会被覆盖）</template>。
              确认恢复？
            </div>
            <div class="gs-row">
              <Button variant="destructive" size="sm" class="gs-btn gs-btn-danger" :disabled="busy === 'pull'" @click="confirmPull">确认恢复</Button>
              <Button variant="ghost" size="sm" class="gs-btn gs-btn-ghost" @click="pullPlan = null">取消</Button>
            </div>
          </div>
        </div>
      </template>

      <div v-if="tipText" :class="['gs-tip-line', tipKind]">{{ tipText }}</div>
    </div>
  </PanelShell>
</template>

<script setup>
/**
 * GitSyncPanel —— “傻瓜式”远程同步面板（用户需求 2026-09-21）。
 *
 * 设计原则：
 *   · 用户只需要两件事：填一次仓库地址 → 点“立即同步”。不出现 push/branch/commit 这些词。
 *   · 同步目录 = 当前项目的目录（projectDir / 项目文件所在目录），面板只读展示，不给用户选路径的负担。
 *   · 令牌是可选的进阶项，默认折叠；面板**不回显**令牌（保存即清空输入框）。
 *   · 所有错误文案来自主进程的人话化处理（gitSyncHandler.humanize），面板只负责显示。
 *
 * 与 ProjectPanel 的关系：本面板只依赖 projectStore（拿同步目录）+ sitianAPI（git 通道），
 * 不 import geodata、不改项目数据 —— 与面板/向导的既有约束一致。
 */
import { ref, computed, onMounted, nextTick } from 'vue';
import PanelShell from './PanelShell.vue';
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { useProjectStore } from '../store/projectStore';

const emit = defineEmits(['close', 'open-project']);

const proj = useProjectStore();
const urlInput = ref(null);
const remoteUrl = ref('');
const user = ref('');
const token = ref('');
const status = ref(null);
const loading = ref(false);
const busy = ref('');
const tipText = ref('');
const tipKind = ref('ok');
/** 拉取的二次确认计划（非空 = 显示确认条） */
const pullPlan = ref(null);

const dir = computed(() => {
  // ⚠️ 没有打开的项目 = 没有可同步目录：不能只看 projectDir（它在关闭项目后仍保留上次的目录，
  //    会让面板误以为有东西可同步，用户点了同步才发现同步的是个空壳）
  if (!proj.isOpen) return '';
  if (proj.projectDir) return proj.projectDir;
  const fp = proj.filePath || '';
  return fp ? fp.replace(/[\\/][^\\/]+$/, '') : '';
});
const canSync = computed(() => !!(status.value && status.value.isRepo && status.value.remote));
/** 令牌是否已保存（主进程回答，渲染层只拿布尔值；令牌本身永不过界） */
const hasToken = computed(() => !!(status.value && status.value.hasToken));

function setTip(text, kind = 'ok') {
  tipText.value = text;
  tipKind.value = kind;
}

function fmtTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('zh-CN');
  } catch (e) {
    return iso;
  }
}

async function refresh() {
  if (!dir.value) {
    status.value = null;
    return;
  }
  loading.value = true;
  try {
    const res = await window.sitianAPI?.gitSyncStatus?.(dir.value);
    status.value = res && res.success !== false ? res : null;
    if (res && res.remote && !remoteUrl.value) remoteUrl.value = res.remote;
  } catch (e) {
    status.value = null;
  } finally {
    loading.value = false;
  }
}

async function saveRemote() {
  if (!dir.value || !remoteUrl.value) return;
  busy.value = 'save';
  pullPlan.value = null;
  try {
    const res = await window.sitianAPI?.gitSyncConfigure?.({ dir: dir.value, remoteUrl: remoteUrl.value });
    if (res && res.success) {
      // 主进程会把地址里内嵌的凭据抽出来，所以我们显示的是干净地址
      if (res.remoteUrl) remoteUrl.value = res.remoteUrl;
      setTip(res.note ? `已保存仓库地址（${res.note}）` : '已保存仓库地址', 'ok');
    } else {
      setTip((res && res.error) || '保存失败', 'err');
    }
  } finally {
    busy.value = '';
    await refresh();
  }
}

/** 测试连接：立刻验证地址 + 令牌能不能用（用户最需要的确定性反馈） */
async function testConnection() {
  if (!dir.value) return;
  busy.value = 'test';
  setTip('正在访问远程仓库…', 'ok');
  try {
    const res = await window.sitianAPI?.gitSyncTest?.({ dir: dir.value, remoteUrl: remoteUrl.value });
    if (res && res.success) setTip(res.note || '连接成功', 'ok');
    else setTip((res && res.error) || '连接失败', 'err');
  } finally {
    busy.value = '';
    await refresh();
  }
}

async function doSync() {
  if (!dir.value) return;
  busy.value = 'sync';
  setTip('正在同步…', 'ok');
  try {
    const res = await window.sitianAPI?.gitSyncNow?.({ dir: dir.value });
    if (res && res.success) {
      setTip(res.changed > 0 ? `已同步（${res.changed} 项改动）` : '已是最新，无需同步', 'ok');
    } else {
      setTip((res && res.error) || '同步失败', 'err');
    }
  } finally {
    busy.value = '';
    await refresh();
  }
}

async function saveToken() {
  if (!token.value) return;
  busy.value = 'token';
  try {
    const res = await window.sitianAPI?.gitSyncCredential?.({
      dir: dir.value, remoteUrl: remoteUrl.value, username: user.value, token: token.value,
    });
    if (res && res.success) {
      token.value = '';           // 不回显：保存后立刻清空
      setTip(res.note || '令牌已保存', res.persistent === false ? 'err' : 'ok');
    } else {
      setTip((res && res.error) || '令牌保存失败', 'err');
    }
  } finally {
    busy.value = '';
    await refresh();
  }
}

async function forgetToken() {
  busy.value = 'forget';
  try {
    const res = await window.sitianAPI?.gitSyncForget?.({ remoteUrl: remoteUrl.value });
    setTip(res && res.success ? '已清除本机保存的令牌' : ((res && res.error) || '清除失败'), res && res.success ? 'ok' : 'err');
  } finally {
    busy.value = '';
    await refresh();
  }
}

/**
 * 第一步：只探测（主进程 fetch 后回报差异，不改工作区），拿到差异再给用户确认。
 */
async function preparePull() {
  if (!dir.value) return;
  busy.value = 'pull';
  setTip('正在读取远程版本…', 'ok');
  try {
    const res = await window.sitianAPI?.gitSyncPull?.({ dir: dir.value, confirm: false });
    if (res && res.success && res.pulled === false) {
      pullPlan.value = null;
      setTip(res.message || '远程没有新内容，本地不必恢复', 'ok');
    } else if (res && res.needsConfirm) {
      pullPlan.value = { behind: (res.behind === undefined ? null : res.behind), ahead: res.ahead || 0, dirty: res.dirty || 0 };
      setTip(res.error || '远程有新内容，请确认后恢复', 'err');
    } else {
      pullPlan.value = null;
      setTip((res && res.error) || '读取远程版本失败', 'err');
    }
  } finally {
    busy.value = '';
    await refresh();
  }
}

/**
 * 第二步（用户已确认）：真正恢复。
 * 🔴 顺序是安全的关键：
 *   ① flushSave —— 先把内存改动落盘（否则恢复后可能被内存里的旧状态写回）
 *   ② backupNow —— 项目文件额外留一份（`.backups/`，不进 git）
 *   ③ 主进程 reset --hard（主进程侧还会先把本地状态提交进 git 历史）
 *   ④ openProject(filePath) 重新装载 —— 必须做：否则画布上还是旧数据，下一次自动保存会把旧数据写回去
 */
async function confirmPull() {
  if (!dir.value) return;
  busy.value = 'pull';
  const filePath = proj.filePath;
  try {
    const flush = await proj.flushSave();
    if (flush && flush.success === false) {
      setTip(`本地还有改动没保存成功，已中止恢复：${flush.error}`, 'err');
      return;
    }
    try { await proj.backupNow(); } catch (e) { /* 额外备份失败不阻断（主进程 reset 前还会提交一次本地状态） */ }

    const res = await window.sitianAPI?.gitSyncPull?.({ dir: dir.value, confirm: true });
    if (!res || !res.success) {
      setTip((res && res.error) || '恢复失败', 'err');
      return;
    }
    const files = Array.isArray(res.changedFiles) ? res.changedFiles.length : 0;

    const reopened = filePath ? await proj.openProject(filePath) : null;
    if (filePath && (!reopened || reopened.success !== true)) {
      setTip(`已恢复到远程版本（更新 ${files} 个文件），但重新载入项目失败：`
        + `${(reopened && reopened.error) || '未知原因'}｜请在“项目”面板手动打开：${filePath}`, 'err');
    } else {
      const rescue = res.rescueBranch
        ? `；恢复前的本地内容已留底（本地快照 ${res.rescueBranch}，不会被推送上去）`
        : '';
      setTip(`已从远程恢复${files ? `（更新 ${files} 个文件）` : ''}${rescue}，项目已重新载入`, 'ok');
    }
    pullPlan.value = null;
  } finally {
    busy.value = '';
    await refresh();
  }
}

onMounted(async () => {
  await refresh();
  // 输入框可用性（§130.2 同款教训）：面板是异步挂载的，先给焦点，用户不必“点得准”
  await nextTick();
  if (!remoteUrl.value) urlInput.value?.focus?.();
});
</script>

<style scoped>
/* 面板定位与滚动保持原布局；颜色、字号、圆角全部走界面基座的语义 token。 */
.git-sync-panel {
  position: absolute;
  top: 60px;
  right: 20px;
  width: 390px;
  max-height: calc(100% - 112px);
  z-index: 200;
  display: flex;
  flex-direction: column;
  font-family: var(--ui-font-sans);
}
.gs-title-icon { margin-right: 8px; }
.gs-body {
  padding: 12px 16px 16px;
  overflow-y: auto;
  color: var(--ui-foreground);
  font-size: 13px;
  line-height: 1.65;
}
.gs-lead {
  margin: 0 0 12px;
  color: var(--ui-muted-foreground);
  font-size: 13px;
}
.gs-lead b { color: var(--ui-primary); font-weight: 600; }

.gs-empty {
  padding: 16px;
  border: 1px dashed var(--ui-border);
  border-radius: var(--radius-md);
  background: var(--ui-field);
  text-align: left;
}
.gs-empty-title {
  margin-bottom: 8px;
  color: var(--ui-warning);
  font-size: 15px;
  font-weight: 600;
}
.gs-empty-body {
  margin-bottom: 12px;
  color: var(--ui-muted-foreground);
  font-size: 13px;
}
.gs-empty-body b { color: var(--ui-foreground); font-weight: 600; }

.gs-section {
  padding: 12px 0;
  border-top: 1px solid var(--ui-border-soft);
}
.gs-section:first-of-type { border-top: none; }
.gs-label {
  margin-bottom: 4px;
  color: var(--ui-primary);
  font-size: 13px;
  font-weight: 600;
}
.gs-path {
  padding: 4px 8px;
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-sm);
  background: var(--ui-field);
  color: var(--ui-foreground);
  font-family: Consolas, Menlo, monospace;
  font-size: 12px;
  word-break: break-all;
}
.gs-status {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}
.gs-pill {
  display: inline-flex;
  align-items: center;
  min-height: 20px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
}
.gs-pill.ok {
  border-color: color-mix(in srgb, var(--ui-success) 40%, var(--ui-border));
  background: color-mix(in srgb, var(--ui-success) 14%, transparent);
  color: var(--ui-foreground);
}
.gs-pill.warn {
  border-color: color-mix(in srgb, var(--ui-warning) 40%, var(--ui-border));
  background: color-mix(in srgb, var(--ui-warning) 14%, transparent);
  color: var(--ui-foreground);
}
.gs-dim {
  color: var(--ui-muted-foreground);
  font-size: 12px;
}
.gs-last { margin-top: 4px; }

.gs-input {
  box-sizing: border-box;
  width: 100%;
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-md);
  background: var(--ui-field);
  color: var(--ui-foreground);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.5;
  transition: border-color 0.15s ease;
}
.gs-input::placeholder { color: var(--ui-muted-foreground); }
.gs-input:focus { border-color: var(--ui-ring); }
.gs-input:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
}

.gs-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}

.gs-btn { font-weight: 600; }
.gs-btn-primary { letter-spacing: 0.04em; }
.gs-btn-ghost { font-weight: 500; }
.gs-btn-danger { letter-spacing: 0.02em; }
.gs-btn-lg { width: 100%; }

.gs-tip { margin-top: 8px; }
.gs-tip b { color: var(--ui-foreground); }
.gs-tip code {
  padding: 0 4px;
  border-radius: var(--radius-sm);
  background: var(--ui-muted);
  color: var(--ui-foreground);
  font-family: Consolas, Menlo, monospace;
  font-size: 12px;
}

.gs-adv {
  padding: 12px 0 0;
  border-top: 1px solid var(--ui-border-soft);
}
.gs-adv summary {
  cursor: pointer;
  color: var(--ui-primary);
  font-size: 13px;
  font-weight: 600;
}
.gs-adv summary:focus-visible {
  border-radius: var(--radius-sm);
  outline: 2px solid var(--ui-ring);
  outline-offset: 2px;
}
.gs-adv-body { padding-top: 8px; }
.gs-adv-body .gs-label { margin-top: 8px; }

.gs-tip-line {
  margin-top: 12px;
  padding: 8px 12px;
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-sm);
  font-size: 12px;
  line-height: 1.6;
}
.gs-tip-line.ok {
  border-left: 3px solid var(--ui-success);
  background: color-mix(in srgb, var(--ui-success) 12%, transparent);
  color: var(--ui-foreground);
}
.gs-tip-line.err {
  border-left: 3px solid var(--ui-destructive);
  background: color-mix(in srgb, var(--ui-destructive) 12%, transparent);
  color: var(--ui-foreground);
}

/* 从远程恢复（拉取）：破坏性操作用危险色独立成块，避免和“同步”混在一起误点 */
.gs-danger-section {
  margin-top: 4px;
  padding: 12px;
  border: 1px solid color-mix(in srgb, var(--ui-destructive) 35%, var(--ui-border));
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--ui-destructive) 6%, transparent);
}
.gs-danger-label { color: var(--ui-destructive); }
.gs-warn {
  margin-top: 8px;
  padding: 8px 12px;
  border: 1px solid color-mix(in srgb, var(--ui-destructive) 25%, transparent);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--ui-destructive) 8%, transparent);
  color: var(--ui-foreground);
  font-size: 12px;
  line-height: 1.65;
}
.gs-warn b { color: var(--ui-foreground); font-weight: 700; }
.gs-confirm {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed color-mix(in srgb, var(--ui-destructive) 40%, transparent);
}
.gs-confirm-text {
  margin-bottom: 8px;
  color: var(--ui-foreground);
  font-size: 12px;
}
.gs-confirm-text b { color: var(--ui-destructive); }
.gs-token-state { margin-bottom: 8px; }
</style>
