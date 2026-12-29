<template>
  <PanelShell
    class="project-panel"
    title="项目"
    :collapsible="true"
    :stop-mouse-down="true"
    @close="$emit('close')"
  >
    <template #title><Icon name="folder-open" :size="15" style="margin-right:8px" />项目</template>
    <template #actions>
      <Button variant="outline" size="xs" class="mini-btn" title="刷新目录中的项目列表" @click="refresh"><Icon name="refresh" :size="13" /> 刷新</Button>
    </template>

    <div class="pp-body">
      <!-- 当前状态 -->
      <div class="pp-status" :class="proj.isOpen ? 'ok' : (isReadOnly ? 'readonly' : 'none')">
        <div class="pp-status-name">{{ proj.isOpen ? proj.meta.name : '未打开项目' }}</div>
        <div class="pp-status-sub">{{ statusLine }}</div>
      </div>

      <!-- 新建项目 -->
      <div class="pp-section">
        <div class="pp-label">新建项目</div>
        <div class="pp-row pp-name-row" @click="focusNameInput">
          <input
            ref="nameInputEl"
            v-model="newName"
            class="pp-input"
            placeholder="项目名称"
            aria-label="项目名称"
            @keydown.enter="doCreate"
          />
          <Button variant="default" size="xs" class="pp-btn primary" :disabled="!canCreate" @click="doCreate">新建</Button>
        </div>
        <div class="pp-row">
          <Button
            variant="outline"
            size="xs"
            class="pp-btn"
            :disabled="!canCreate || !vaultSeed.available || seeding"
            :title="vaultSeed.hint"
            @click="doCreateFromVault"
          >{{ seeding ? '导入中…' : '新建并导入知识库内容' }}</Button>
        </div>
        <div class="pp-hint pp-seed">
          {{ vaultSeed.hint }}
        </div>
        <div class="pp-hint">
          目录：<span class="pp-path" :title="proj.projectDir">{{ proj.projectDir || '（默认：我的文档 / SiTianProjects）' }}</span>
          <Button variant="link" size="xs" class="link-btn" @click="pickDir">更改…</Button>
        </div>
      </div>

      <!-- 打开 / 当前项目操作 -->
      <div class="pp-section">
        <div class="pp-label">项目操作</div>
        <div class="pp-row wrap">
          <Button variant="outline" size="xs" class="pp-btn" @click="openExisting">打开项目…</Button>
          <Button
            variant="outline"
            size="xs"
            class="pp-btn"
            data-testid="pp-open-sample"
            title="自带示例：72 省 / 4 势力 / 两段时代；会复制一份到文档目录再打开（安装包里的原件不动）"
            @click="openSample"
          >示例项目</Button>
          <template v-if="proj.isOpen">
            <Button variant="outline" size="xs" class="pp-btn" :disabled="proj.saveStatus === 'saving'" @click="doSave">保存</Button>
            <Button variant="outline" size="xs" class="pp-btn" @click="doBackup">备份</Button>
            <Button
              variant="outline"
              size="xs"
              class="pp-btn"
              title="把项目所在目录当作 git 仓库提交一次快照。⚠️ 司天不会自动初始化 git 仓库：目录不是仓库时会跳过（如需 git 备份，请自行在项目目录 git init）"
              @click="doGitSnapshot"
            >Git 快照</Button>
            <Button variant="outline" size="xs" class="pp-btn" @click="doReveal">定位文件</Button>
            <Button variant="outline" size="xs" class="pp-btn danger" @click="doClose">关闭</Button>
          </template>
        </div>
        <!-- “导入知识库内容”（2026-09-22 用户实测反馈）：
             新建的空项目此前**没有任何入口**把知识库既有内容带进来（“新建并导入知识库内容”只管新建那条路，
             而“重新提取”在项目态被正确拒绝）→ 用户卡在"项目里空空的"。这里补上唯一的缺口。 -->
        <div v-if="proj.isOpen" class="pp-row">
          <Button
            variant="default"
            size="xs"
            class="pp-btn primary"
            data-testid="import-from-vault"
            :disabled="!vaultImport.available || importing"
            :title="vaultImport.hint"
            @click="doImportFromVault"
          >{{ importing ? '导入中…' : '导入知识库内容' }}</Button>
        </div>
        <div v-if="proj.isOpen" class="pp-hint" data-testid="import-hint">{{ vaultImport.hint }}</div>
        <div v-if="proj.isOpen" class="pp-hint pp-file">
          文件：<span class="pp-path" :title="proj.filePath">{{ proj.filePath }}</span>
        </div>

        <!-- 笔记改名 → 断线检测与重连（R15 / A-0，2026-09-27）
             项目态下知识库的 add/unlink 事件被整条拦掉（防两套事实源混流）→ 用户在 Obsidian 里
             改名/移动笔记，司天既不知道也不提示；下次“导入知识库内容”会把新名当新实体补进来、
             旧实体成孤儿。这里把它**显式化**：查一次 → 给出可读理由 → 点一下重连。
             重连保持实体 id 不变，所以坐标与编辑成果（地图/区域/建筑内部）天然全部保留。 -->
        <div v-if="proj.isOpen" class="pp-row">
          <Button
            variant="outline"
            size="xs"
            class="pp-btn"
            data-testid="check-broken-links"
            :disabled="scanning"
            title="对账“项目实体指向的笔记”与“库里现有的笔记”，找出被改名 / 移动的笔记"
            @click="doScanBrokenLinks"
          >{{ scanning ? '检查中…' : '检查笔记改名' }}</Button>
          <span
            v-if="brokenScan && brokenScan.clean"
            class="pp-broken-clean"
            data-testid="broken-clean"
          >未发现断线（{{ brokenScan.notes }} 篇笔记全部对得上）</span>
        </div>

        <div v-if="brokenScan && !brokenScan.clean" class="pp-broken" data-testid="broken-list">
          <div class="pp-hint">
            发现 <b>{{ brokenScan.dangling.length }}</b> 处断线：这些实体指向的笔记已不在库里（改名 / 移动 / 删除）
          </div>
          <div v-for="d in brokenScan.dangling" :key="d.id" class="pp-broken-item" :data-testid="'broken-' + d.id">
            <div class="pp-broken-head">
              <span class="pp-badge">{{ d.name }}</span>
              <span class="pp-path" :title="d.sourcePath">{{ d.sourcePath }}</span>
            </div>
            <div v-if="(brokenScan.suggestions[d.id] || []).length" class="pp-broken-cand">
              <select v-model="relinkChoice[d.id]" :data-testid="'relink-select-' + d.id">
                <option v-for="c in brokenScan.suggestions[d.id]" :key="c.sourcePath" :value="c.sourcePath">
                  {{ c.name }}（{{ describeCand(c) }}）{{ c.recommended ? ' — 推荐' : '' }}
                </option>
              </select>
              <Button variant="default" size="xs" class="pp-btn primary" :data-testid="'relink-' + d.id" @click="doRelink(d)">重连</Button>
            </div>
            <div v-else class="pp-hint">库里没有无主笔记可以重连（笔记可能已被删除，或改名后的笔记还没建）</div>
          </div>
        </div>

        <div v-if="tip" class="pp-tip" :class="tipKind">{{ tip }}</div>
      </div>

      <!-- 目录中的项目 -->
      <div class="pp-section">
        <div class="pp-label">
          目录中的项目（{{ proj.availableProjects.length }}）
        </div>
        <div v-if="!proj.availableProjects.length" class="pp-empty">
          这个目录里还没有 .sitian 项目文件
        </div>
        <template v-for="it in proj.availableProjects" :key="it.filePath">
          <div
            class="pp-item"
            :class="{ active: it.filePath === proj.filePath }"
            :title="it.filePath"
            @click="openAt(it)"
          >
            <div class="pp-item-main">
              <div class="pp-item-name">{{ (it.meta && it.meta.name) || it.name }}</div>
              <div class="pp-item-sub">
                {{ it.entityCount || 0 }} 实体<span v-if="it.mtime"> · {{ fmtTime(it.mtime) }}</span>
              </div>
              <!-- 2026-10-25：同名副本只显示 meta.name 时无法分辨。文件名才是目录里唯一的标识 -->
              <div v-if="fileHint(it)" class="pp-item-file" :title="it.filePath">{{ fileHint(it) }}</div>
            </div>
            <span v-if="it.error" class="pp-warn" title="文件读取失败（可能是损坏的 JSON）">!</span>
            <!-- 删除项目（2026-11-24 用户拍板：必须有，可撤回）。带文字而不是纯图标：
                 这个按钮平时隐藏（只在悬停该行时出现），纯图标 + title 在没看到按钮时毫无提示。 -->
            <Button
              variant="ghost"
              size="xs"
              class="pp-item-del"
              :data-testid="'pp-del-' + it.name"
              :title="`删除 ${(it.meta && it.meta.name) || it.name}：可撤回（进本面板的回收站）`"
              @click.stop="askDeleteProject(it)"
            ><Icon name="trash" :size="12" /><span class="pp-item-del-txt">删除</span></Button>
          </div>

          <!-- 删除确认：**紧跟被点的那一行**（不是排在列表末尾）。
               排在末尾时确认条会被面板下沿切掉半截，用户读起来就是"点了没反应"。
               v-if 按 filePath 匹配，保证同一时刻只有一条。 -->
          <div
            v-if="pendingProjectDelete && pendingProjectDelete.filePath === it.filePath"
            class="pp-confirm pp-confirm-project"
            data-testid="pp-delete-confirm"
          >
            <div>
              把 <b>{{ pendingProjectDelete.label }}</b> 删除？
              <div class="pp-confirm-sub">
                项目文件与它的备份目录（<span class="pp-path">{{ pendingProjectDelete.backupDirName }}</span>）
                会一起移进本面板的回收站，删完点"撤回"就能原样搬回来。
              </div>
            </div>
            <!-- 输入项目全名才能删（2026-11-24 用户要求，照同系列产品的做法）：
                 多打十几个字，换掉"手滑删掉整本书"这类不可逆事故。全名精确相等，不是"包含"。 -->
            <label class="pp-confirm-tic">
              <span class="pp-confirm-tic-label">
                请输入项目名 <b>{{ pendingProjectDelete.label }}</b> 以确认：
              </span>
              <input
                v-model="pendingProjectDelete.typed"
                class="pp-input"
                data-testid="pp-delete-typed-name"
                :placeholder="pendingProjectDelete.label"
                autocomplete="off"
                spellcheck="false"
                @keydown.enter="confirmDeleteProject"
              />
            </label>
            <label class="pp-confirm-opt">
              <input v-model="pendingProjectDelete.keepBackups" type="checkbox" data-testid="pp-delete-keep-backups" />
              只删项目文件，保留备份历史
            </label>
            <div class="pp-confirm-actions">
              <Button
                variant="outline"
                size="xs"
                class="pp-btn danger"
                data-testid="pp-delete-confirm-btn"
                :disabled="deletingProject || !deleteTypedOk"
                :title="deleteTypedOk ? '' : '请先输入完整的项目名'"
                @click="confirmDeleteProject"
              >{{ deletingProject ? '删除中…' : '删除（可撤回）' }}</Button>
              <Button variant="outline" size="xs" class="pp-btn" @click="pendingProjectDelete = null">取消</Button>
            </div>
          </div>
        </template>

        <!-- 撤回最近一次删除（2026-11-24 用户拍板）：
             原话：还原没做，因为司天内根本没还原按钮；难道指望用户去回收站自己找（可能有几千个文件）？
             删除改成进应用自有回收站（<项目目录>/.sitian-trash/），撤回也在应用里一点即回。
             ⚠️ 这一段必须在 v-for **外面**：删完列表变空时也必须看得见。 -->
        <div v-if="proj.lastDeleted" class="pp-restore" data-testid="pp-restore-deleted">
          <span class="pp-restore-text">
            已删除 {{ proj.lastDeleted.label }}
          </span>
          <Button
            variant="outline"
            size="xs"
            class="pp-btn"
            data-testid="pp-restore-deleted-btn"
            :disabled="restoringDeleted"
            @click="doRestoreDeleted"
          >{{ restoringDeleted ? '撤回中…' : '撤回' }}</Button>
        </div>

        <!-- 回收站清单：让用户知道"还能找回哪些"（同样在 v-for 外面） -->
        <template v-if="deletedItems.length">
          <div class="pp-label pp-label-sub">
            回收站（{{ deletedItems.length }}）—— 可撤回
          </div>
          <div
            v-for="d in deletedItems"
            :key="d.entryId"
            class="pp-item pp-item-deleted"
            :data-testid="'pp-deleted-' + d.entryId"
          >
            <div class="pp-item-main">
              <div class="pp-item-name">{{ d.base || d.filePath }}</div>
              <div class="pp-item-sub">删除于 {{ fmtTime(d.deletedAt) }}</div>
            </div>
            <Button
              variant="outline"
              size="xs"
              class="pp-btn"
              :data-testid="'pp-restore-' + d.entryId"
              :disabled="restoringDeleted"
              @click.stop="doRestoreEntry(d)"
            >撤回</Button>
          </div>
        </template>
      </div>

      <!-- 实体浏览器 -->
      <div class="pp-section">
        <div class="pp-label">
          实体（{{ proj.entityCount }}）
          <Button variant="link" size="xs" class="link-btn" :disabled="!proj.isOpen" :title="proj.isOpen ? '' : '先新建或打开项目'" @click="creatorOpen = true">+ 新建实体</Button>
        </div>
        <div v-if="!proj.isOpen" class="pp-empty">打开项目后可在这里浏览实体树</div>
        <div v-else-if="!proj.entityCount" class="pp-empty">还没有实体。点“+ 新建实体”开始。</div>
        <template v-else>
          <!-- 只看空白（A-3 补刀②）：**按层级判空白** —— 真 示例库 实测 placeType 空 45 个里 39 个是
               宇宙层（本就不携带该字段）、parentId 空 9 个里 4 个是 world（本就该顶层）；
               不分层就过滤 = 用户点开“类型为空”看到 39 行无意义噪音，过滤器等于没做。
               空白口径的唯一实现在 utils/placeTypes.js（matchesGap），这里只负责显示。 -->
          <div class="pp-gap-row">
            <select
              v-model="gapMode"
              class="pp-gap-filter"
              data-testid="gap-filter"
              :disabled="isReadOnly"
              :title="isReadOnly ? READONLY_REASON : '只显示“该填却没填”的实体；空白口径按层级判定（utils/placeTypes.js）'"
            >
              <option v-for="m in GAP_MODES" :key="m.value" :value="m.value">
                {{ m.label }}{{ m.value === 'all' ? '' : '（' + gapCount(m.value) + '）' }}
              </option>
            </select>
            <span v-if="gapMode !== 'all'" class="pp-gap-count" data-testid="gap-count">
              显示 {{ visibleRows.length }} / {{ flatTree.length }}
            </span>
          </div>
          <div
            v-if="draggingId"
            class="pp-drop-root"
            @dragover.prevent="dropTargetId = ''"
            @drop.prevent="onDropRoot"
          >松开以移到顶层</div>
          <div class="pp-tree">
            <div
              v-for="row in visibleRows"
              :key="row.id"
              :data-id="row.id"
              class="pp-node-row"
              :class="{
                sel: selectedId === row.id,
                multi: selectedIds.length > 1 && selectedIds.includes(row.id),
                drop: dropTargetId === row.id,
                dragging: draggingId === row.id,
                forbid: !!draggingId && !canDropInto(row.id),
              }"
              :style="{ paddingLeft: (8 + row.depth * 16) + 'px' }"
              :draggable="editingId !== row.id"
              title="拖动到别的行可改父级；双击名称可改名；Ctrl/⌘ 点击可多选"
              @click="select(row, $event)"
              @dragstart="onDragStart(row, $event)"
              @dragover.prevent="onDragOver(row)"
              @dragleave="onDragLeave(row)"
              @drop.prevent="onDrop(row)"
              @dragend="onDragEnd"
            >
              <span class="pp-badge">{{ row.layerLabel }}</span>
              <input
                v-if="editingId === row.id"
                :ref="el => { if (el) renameInputEl = el; }"
                v-model="editName"
                class="pp-rename"
                @keydown.enter="commitRename"
                @keydown.esc="cancelRename"
                @blur="commitRename"
                @click.stop
              />
              <span v-else class="pp-node-name" @dblclick.stop="startRename(row)">{{ row.name }}</span>
              <!-- 叙事状态徽标（2026-09-24）：**只对非 active 显示** —— 满屏“存在”是噪音。
                   背景：用户决策“毁灭只是叙事状态，不是数据删除”，实体保留 + 状态标记。 -->
              <span
                v-if="hasNonDefaultStatus(row)"
                class="pp-status-badge"
                :title="rowStatusHint(row)"
                data-testid="pp-status-badge"
              >{{ rowStatusBadge(row) }}</span>
              <!-- 地点类型下拉（A-3 中文点选糙版 + 补刀①）：
                   显示条件 = 该填的层级（facility/location/region）**或**已带值的行；
                   选项 = 8 枚举 ∪ 当前值（placeTypeOptions 单源）—— 只给 8 枚举的话，
                   笔记手写的第 9 种值一打开下拉就静默消失（与 A-2 防的静默覆盖同族）。
                   改动走 proj.updateEntity（undo 栈 + 落 .sitian），不直接改内存。 -->
              <select
                v-if="showsPlaceTypeControl(row)"
                class="pp-type"
                :data-testid="'place-type-' + row.id"
                :value="row.placeType || ''"
                :disabled="isReadOnly"
                :title="isReadOnly ? READONLY_REASON : '地点类型（决定图标配色）；改动写进 .sitian，Ctrl+Z 可撤销'"
                @click.stop
                @change="onPlaceTypeChange(row, $event)"
              >
                <option value="">未设置</option>
                <option v-for="t in placeTypeOptions(row.placeType)" :key="t" :value="t">{{ t }}</option>
              </select>
              <span v-if="editingId !== row.id" class="pp-row-actions">
                <Button variant="ghost" size="xs" class="icon-btn" title="改名" @click.stop="startRename(row)"><Icon name="pencil" :size="12" /> 改名</Button>
                <Button variant="ghost" size="xs" class="icon-btn danger" title="删除（含子实体）" @click.stop="askDelete(row)"><Icon name="trash" :size="12" /> 删除</Button>
              </span>
            </div>
          </div>
          <div v-if="gapMode !== 'all' && !visibleRows.length" class="pp-empty" data-testid="gap-empty">
            没有符合条件的实体（这项空白已经填完了）
          </div>
          <div v-if="selectedIds.length > 1" class="pp-batch" data-testid="pp-batch-bar">
            <span class="pp-batch-count">已选 {{ selectedIds.length }} 个</span>
            <!-- 批量改父级同样是写入口（一条 undo + 落 .sitian）：只读态必须灰禁，
                 与详情面板父级下拉 / 行内类型下拉 / 空白过滤器同口径（A-3 收尾，待决①）。 -->
            <select v-model="batchParentId" class="pp-parent" :disabled="isReadOnly"
                    :title="isReadOnly ? READONLY_REASON : '选择目标父级'">
              <option value="">（顶层）</option>
              <option v-for="e in batchParentOptions" :key="e.id" :value="e.id">{{ e.name }}（{{ e.layerLabel }}）</option>
            </select>
            <Button variant="default" size="xs" class="pp-btn primary" :disabled="isReadOnly" @click="doBatchMove">移到此父级</Button>
            <Button variant="outline" size="xs" class="pp-btn" @click="clearMulti">取消多选</Button>
            <div class="pp-batch-hint">把散落的设施/地点一次归入城市或区域（一条 undo）</div>
          </div>
          <div v-if="pendingDelete" class="pp-confirm">
            <span class="pp-confirm-text">
              删除“{{ pendingDelete.name }}”{{ pendingDelete.kids ? `及其 ${pendingDelete.kids} 个子实体` : '' }}？
            </span>
            <Button variant="outline" size="xs" class="pp-btn danger" @click="confirmDelete">删除</Button>
            <Button variant="outline" size="xs" class="pp-btn" @click="pendingDelete = null">取消</Button>
          </div>
        </template>
        <div v-if="selectedEntity" class="pp-detail">
          <div><span class="pp-k">id</span>{{ selectedEntity.id }}</div>
          <div><span class="pp-k">层级</span>{{ selectedEntity.layerLabel }}（{{ selectedEntity.layer }}）</div>
          <div class="pp-parent-row">
            <span class="pp-k">父级</span>
            <!-- 父级挂靠同样是写入口（走 proj.updateEntity → undo + 落 .sitian）：只读态必须灰禁
                 并给出去处，与行内类型下拉 / 空白过滤器同一口径（A-3；2026-10-01 摘取在线版增量）。 -->
            <select
              class="pp-parent"
              :value="selectedEntity.parentId || ''"
              :disabled="isReadOnly"
              :title="isReadOnly ? READONLY_REASON : '更改挂靠父级（可撤销）；列表行也可直接拖动'"
              @change="onParentChange($event)"
            >
              <option value="">（顶层）</option>
              <option v-for="e in parentOptionsForSelected" :key="e.id" :value="e.id">{{ e.name }}（{{ e.layerLabel }}）</option>
            </select>
          </div>
          <div><span class="pp-k">标签</span>{{ selectedEntity.tags.length ? selectedEntity.tags.join('、') : '—' }}</div>
          <div><span class="pp-k">坐标</span>{{ coordText(selectedEntity) }}</div>
        </div>
      </div>

      <!-- 快照 -->
      <div v-if="proj.isOpen" class="pp-section">
        <div class="pp-label">快照（保留最近 50 份 · 保存时自动生成）</div>
        <!-- 快照范围必须写明（A1/R1，2026-09-25）：高度图等重字段**不进快照**（一份 1.2 MB，
             每涂一笔就整份进 patch → 满 50 份 38 MB）。回滚不恢复它们，但也不会删掉它们。 -->
        <div data-testid="snapshot-scope-note" class="pp-note">
          快照记的是实体 / 航道 / 剧本结构（<b>含省份边界多边形</b> —— 切省切坏了可以直接回滚）；
          <b>不含地形高度图与参考图</b>（体积考量）。
          地形另有“备份”按钮的整文件副本（保留 10 份），回滚不会改动它。
        </div>
        <div v-if="snapshotSizeText" data-testid="snapshot-size-note" class="pp-note pp-note-tight">
          {{ snapshotSizeText }}
        </div>
        <div v-if="!proj.snapshots.length" class="pp-empty">还没有快照：保存一次即可生成第一份</div>
        <!-- 🔴 2026-10-09 修：原来只列最近 5 条 → 更早的快照在 UI 里**根本点不到**
             （真事故：26 份快照里，靠前的“14:33”那份才是完好版本，用户找不到只能干看着废图）。
             现在全量倒序 + 容器滚动（最新在最上）。 -->
        <div v-else class="pp-snapshot-list">
          <div v-for="s in allSnapshots" :key="s.index" class="pp-item">
            <div class="pp-item-main">
              <div class="pp-item-name">{{ s.label || ('快照 ' + (s.index + 1)) }}</div>
              <div class="pp-item-sub">{{ fmtTime(s.at) }} · {{ s.changes }} 处改动</div>
            </div>
            <Button variant="link" size="xs" class="link-btn" title="回滚到这份快照（可撤销）" @click="doRestore(s)">恢复</Button>
          </div>
        </div>
      </div>
    </div>

    <EntityCreator v-if="creatorOpen" :open="creatorOpen" @close="creatorOpen = false" @goto="onGoto" />
  </PanelShell>
</template>

<script setup>
// components/ProjectPanel.vue — 项目面板（Phase 2.1）
//
// 职责：`.sitian` 项目的日常操作面（新建 / 打开 / 保存 / 备份 / 关闭 / 列表）+ 实体浏览器 + 快照回滚。
// 数据全部来自 `store/projectStore.js`，本组件不直接碰 IPC / 文件系统。
//
// ⚠️ 阶段说明（2026-09-18）：Phase 2.4“接线”尚未落地 —— 打开项目只会切换写模式，
//    七层视图仍读 Obsidian 缓存。所以本面板的实体树只反映**项目文件里的实体**，
//    与当前画布内容暂时是两套。接线后二者合一。

import { computed, nextTick, onMounted, ref, watch } from 'vue';
import Icon from './Icon.vue';
import PanelShell from './PanelShell.vue';
import { Button } from './ui/button';
import EntityCreator from './EntityCreator.vue';
import { useProjectStore } from '../store/projectStore';
import { isReadOnly as gateReadOnly, writeMode as gateWriteMode } from '../store/writeGate';
import { describeCanvasBridge, gotoEntity } from '../store/canvasBridge';
// A-3 中文点选糙版：地点类型的枚举 / 选项 / 空白过滤**只有一份实现**（utils/placeTypes.js），
// 本组件与 NodeDetailPanel、geodata 都从那里取 —— 组件里再写一份 `['自然', '宗教', …]` 就是第二套事实源。
import { GAP_MODES, matchesGap, placeTypeOptions, showsPlaceTypeControl } from '../utils/placeTypes';
// R15/A-0：候选**理由**的措辞与检测实现同源（避免 UI 与计算各写一套说法）
import { describeCandidate } from '../utils/vaultRelink';
// 体积口径的唯一实现（2026-10-11）：快照字节数 / 体积上限都从 schema 取，面板不自己算一遍
import { snapshotBytes, SNAPSHOT_MAX_BYTES, SNAPSHOT_KEEP } from '../utils/projectSchema';

// ⚠️ 挂载语义：本面板由 App.vue 用 `v-if="panelsStore.isOpen('project')"` 控制**挂载**，
//    所以**不要**再传 `open` —— PanelShell 的 `open` 默认 true，传了反而会因父级未传值而默认 false
//    导致整个面板不渲染（实测坑：App.vue 只挂载不传 open → PanelShell 根节点 v-if 恒假、静默空白）。
//    `title` 是 PanelShell 的必填 prop（不传会有 Vue 警告），图标用 title 具名插槽覆盖。
defineEmits(['close']);

const proj = useProjectStore();
const isReadOnly = gateReadOnly;
const writeMode = gateWriteMode;

const newName = ref('');
const nameInputEl = ref(null);
const tip = ref('');
const tipKind = ref('ok');
const selectedId = ref('');
// 多选（2026-09-21）：Ctrl/⌘ 点击加选 → 出现“批量改父级”操作条。
// 用途：把散落在行星下的设施/地点一次性归入城市或区域（用户反馈“建筑物散落在行星地图上”）。
const selectedIds = ref([]);
const batchParentId = ref('');
const creatorOpen = ref(false);

/**
 * 面板一挂载就把焦点放进“项目名称”输入框。
 *
 * 为什么必须这样（用户实测反馈：打开面板后**点不进**这个输入框，乱点一通才偶然能输入）：
 * 面板是 `defineAsyncComponent` + `v-if` 挂载的，从点工具栏按钮到 DOM 出现之间有加载窗口，
 * 这期间的点击落到底下的画布/世界选择视图上（用户看到的就是“点不了”）。
 * 自动聚焦让这个入口**不依赖点击**：面板一出现就能直接打字。同理 `.pp-name-row` 整行可点。
 */
onMounted(() => {
  nextTick(() => nameInputEl.value?.focus?.());
  // 回收站列表：面板一打开就拉一次，用户才知道"有东西能撤回"
  refreshDeletedList();
});

/** 点“项目名称”这一行的空白处也聚焦输入框（扩大命中区；点到按钮时不抢焦点） */
function focusNameInput(e) {
  if (e && e.target && e.target.tagName === 'BUTTON') return;
  nameInputEl.value?.focus?.();
}

// 实体树交互状态（改名 / 删除 / 拖动改父级）
const editingId = ref('');          // 正在内联改名的行
const editName = ref('');
const renameInputEl = ref(null);
const draggingId = ref('');         // 拖动中的实体（HTML5 DnD）
const dropTargetId = ref('');
const pendingDelete = ref(null);    // { id, name, kids } —— 两段式删除确认（不用原生 confirm：headless 下会被自动拒绝）

const canCreate = computed(() => !!newName.value.trim());   // 项目文件的新建不受“世界观数据落盘”闸门管辖：
                                                            // 无项目=只读时若也灰禁，就永远打不开第一个项目（死锁）

const seeding = ref(false);
const importing = ref(false);

// ── 删除项目（2026-11-24 用户拍板：必须有，默认进回收站）────────────────────
// 两段式确认再删 —— 删项目文件是不可撤销的（不进 undo.js 的撤销栈，回收站才是后悔药）。
// `pendingProjectDelete` 只存"待确认的那一条"，确认后清空。
const pendingProjectDelete = ref(null);   // { filePath, label, backupDirName, keepBackups }
const deletingProject = ref(false);

function backupDirNameOf(filePath) {
  // 与主进程 `backupDirFor` 同一口径：`<name>.sitian.backups`
  const name = String(filePath || '').split(/[\\/]/).pop() || '';
  return `${name}.backups`;
}

function askDeleteProject(it) {
  pendingProjectDelete.value = {
    filePath: it.filePath,
    label: (it.meta && it.meta.name) || it.name || it.filePath,
    backupDirName: backupDirNameOf(it.filePath),
    keepBackups: false,
    typed: '',            // 用户输入的项目名（必须与 label 完全一致才允许删）
  };
  setTip('请确认：删除后可在本面板的回收站里一键撤回');
  // 🔴 必须把确认条**滚进视野**（2026-11-24 实测）：
  //    确认条紧跟在被点的那一行之后。若那一行本来就在面板可视区靠下的位置
  //    （或者用户是从列表底部往上点的），确认条会被面板下沿切掉半截、甚至完全在可视区外 ——
  //    用户点完"删除"什么都没看见，读起来就是"点了没反应"，
  //    然后他会去点**原来那个位置**（现在是一行项目，直接打开了别的项目）。
  //    这不是美观问题，是"二次确认形同虚设"。
  nextTick(() => {
    const el = document.querySelector('[data-testid=pp-delete-confirm]');
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  });
}

/**
 * 「输入项目全名才能删」的判据（2026-11-24 用户要求）。
 * 严格相等：前后空白去掉后逐字符比较 —— 不用"包含"，因为包含会被
 * 「测试」两个字删掉「测试项目」这种事绕过去。
 */
const deleteTypedOk = computed(() => {
  const pd = pendingProjectDelete.value;
  if (!pd) return false;
  return String(pd.typed || '').trim() === String(pd.label || '').trim();
});

async function confirmDeleteProject() {
  const pd = pendingProjectDelete.value;
  if (!pd || deletingProject.value) return;
  // 双保险：按钮 disabled 只是 UI，这里再判一次（程序化触发也拦得住）
  if (!deleteTypedOk.value) {
    setTip(`请先输入完整的项目名“${pd.label}”再删除`, 'err');
    return;
  }
  deletingProject.value = true;
  setTip('正在删除…');
  try {
    const res = await proj.deleteProject(pd.filePath, { keepBackups: pd.keepBackups });
    if (!res || res.success !== true) {
      setTip((res && res.error) || '删除失败', 'err');
      return;
    }
    pendingProjectDelete.value = null;
    const kept = (res.keptBackups || []).length ? '（备份历史已保留）' : '';
    setTip(`已删除“${pd.label}”${kept} —— 可在上方或下方回收站点“撤回”找回`, 'ok');
    await refreshDeletedList();
  } finally {
    deletingProject.value = false;
  }
}

// ── 撤回删除（2026-11-24）────────────────────────────────────────────────
// 原话：难道指望用户去回收站自己找（可能有几千个文件）？—— 撤回必须在应用里一键可达。
const restoringDeleted = ref(false);
const deletedItems = ref([]);

async function refreshDeletedList() {
  try {
    const res = await proj.listDeletedProjects();
    deletedItems.value = (res && res.success && Array.isArray(res.items)) ? res.items : [];
  } catch (e) {
    deletedItems.value = [];
  }
}

async function doRestoreEntry(d) {
  if (!d || restoringDeleted.value) return;
  restoringDeleted.value = true;
  setTip('正在撤回…');
  try {
    const res = await proj.restoreDeletedProject(d.filePath);
    if (!res || res.success !== true) {
      setTip((res && res.error) || '撤回失败', 'err');
      return;
    }
    setTip(`已撤回“${(d.base || d.filePath)}”到原位置`, 'ok');
    await refreshDeletedList();
  } finally {
    restoringDeleted.value = false;
  }
}

async function doRestoreDeleted() {
  const ld = proj.lastDeleted;
  if (!ld || restoringDeleted.value) return;
  restoringDeleted.value = true;
  setTip('正在撤回…');
  try {
    const res = await proj.restoreDeletedProject(ld.filePath);
    if (!res || res.success !== true) {
      setTip((res && res.error) || '撤回失败', 'err');
      return;
    }
    setTip(`已撤回“${ld.label}”到原位置`, 'ok');
    await refreshDeletedList();
  } finally {
    restoringDeleted.value = false;
  }
}

// ── R15/A-0：笔记改名断线检测（2026-09-27）──────────────────────────────
const scanning = ref(false);
const brokenScan = ref(null);        // proj.scanBrokenLinks() 的只读结果；null = 还没查过
const relinkChoice = ref({});        // { [entityId]: sourcePath } —— 每条断线当前选中的候选

/**
 * “新建并导入知识库内容”的可用性与说明。
 * 走画布桥的 describe()（本面板不直接依赖 geodata，test_48 有静态断言守），
 * ⚠️ canvasBridge 是命令式注册表、自身不响应式 → 显式依赖 proj.isOpen 触发重算。
 */
const vaultSeed = computed(() => {
  void proj.isOpen;
  const d = describeCanvasBridge();
  const available = d.attached === true && d.source === 'vault' && (d.nodes || 0) > 0;
  let hint;
  if (!d.attached) hint = '画布桥未就绪，暂不能导入知识库内容';
  else if (d.source !== 'vault') hint = '已打开项目 —— 先关闭项目，才能以知识库为基底新建';
  else if (available) hint = `以当前知识库为基底：${d.nodes} 个词条 / ${d.hyperlanes || 0} 条航道 / ${d.maps || 0} 张行星图（导入可用 Ctrl+Z 撤销）`;
  else hint = '当前知识库里没有可导入的内容';
  return { available, hint };
});

/**
 * “导入知识库内容”的可用性与说明（2026-09-22）。
 * 项目态下画布是项目自己的节点，所以可用性看的是**打开项目时留下的知识库留底**（vaultNodes）。
 * 同样只经 canvasBridge 描述（本面板不直接依赖 geodata，test_48 有静态断言守）。
 */
const vaultImport = computed(() => {
  void proj.isOpen;
  const d = describeCanvasBridge();
  const available = !!proj.isOpen && d.attached === true && d.hasVaultSnapshot === true && (d.vaultNodes || 0) > 0;
  let hint;
  if (!proj.isOpen) hint = '先新建或打开一个项目，才能把知识库内容导入进来';
  else if (!d.attached) hint = '画布桥未就绪，暂不能导入知识库内容';
  else if (!d.hasVaultSnapshot) hint = '这次打开项目时知识库是空的（没有留底）—— 先关闭项目，确认知识库有内容后再打开';
  else if ((d.vaultNodes || 0) === 0) hint = '这次打开项目时知识库是空的（没有留底）—— 先关闭项目，确认知识库有内容后再打开';
  else hint = `把知识库现有内容合并进当前项目：约 ${d.vaultNodes} 个词条 / ${d.vaultHyperlanes || 0} 条航道 / ${d.vaultMaps || 0} 张行星图`
    + '（导入时新的补进来；已有的按笔记更新层级与上层，名字和画布位置保留；可用 Ctrl+Z 撤销）';
  return { available, hint };
});

const statusLine = computed(() => {
  if (proj.isOpen) {
    const st = proj.saveStatus;
    if (st === 'saving') return '保存中…';
    if (st === 'saved') return '已保存';
    if (st === 'error') return `保存失败：${proj.lastError || '未知错误'}`;
    return proj.dirty ? '有未保存改动' : '已是最新';
  }
  if (isReadOnly.value) return '只读：编辑已停用（在上面新建项目，或从下方打开已有项目）';
  return `未打开项目（写模式：${writeMode.value} — 当前编辑仍写入知识库缓存）`;
});

const flatTree = computed(() => {
  const out = [];
  const walk = (list, depth) => {
    for (const n of list) {
      out.push({ ...n, depth });
      if (n.children && n.children.length) walk(n.children, depth + 1);
    }
  };
  walk(proj.entityTree, 0);
  return out;
});

const selectedEntity = computed(() => (selectedId.value ? proj.getEntity(selectedId.value) : null));

// ── 只看空白（A-3）＋ 行内类型下拉 ──────────────────────────────────────────
// 空白口径（matchesGap）在 utils/placeTypes.js 单源；这里只做显示与写入。
const gapMode = ref('all');
const READONLY_REASON = '只读：当前没有打开项目 —— 先在上方“新建项目”或“打开已有项目”再编辑';

const visibleRows = computed(() =>
  (gapMode.value === 'all' ? flatTree.value : flatTree.value.filter(r => matchesGap(r, gapMode.value))));

/** 过滤器选项后面括号里的计数（不含 all —— 那个数字随时都在，写成“全部”即可） */
function gapCount(mode) {
  if (mode === 'all') return flatTree.value.length;
  return flatTree.value.filter(r => matchesGap(r, mode)).length;
}

/**
 * 行内改地点类型：**只走 proj.updateEntity**（undo 栈 + 落 .sitian），绝不直接改内存 ——
 * 直接改内存 = 撤不掉、且与“项目为准”的读优先级打架。
 * 失败（只读 / 实体不存在）时回滚下拉显示并把原因说出来，不静默。
 */
function onPlaceTypeChange(row, ev) {
  const next = ev.target.value || null;
  const prev = row.placeType || null;
  if (next === prev) return;
  const res = proj.updateEntity(row.id, { placeType: next });
  if (!res.success) {
    ev.target.value = prev || '';
    setTip(res.error || '设置地点类型失败', 'err');
    return;
  }
  setTip(next
    ? `已把“${row.name}”的地点类型设为“${next}”（写入 .sitian，Ctrl+Z 可撤销）`
    : `已清除“${row.name}”的地点类型（Ctrl+Z 可撤销）`, 'ok');
}

// 选中实体的合法父级候选（`parentCandidates` 已排除自身与全部后代 —— 防循环）
const parentOptionsForSelected = computed(() =>
  selectedEntity.value ? proj.parentCandidates(selectedEntity.value.id) : []);

// 🔴 2026-10-09 修：原来 `slice(-5)` 只给 5 条 —— 更早的快照在 UI 里**无法访问**。
//    真事故：26 份快照里，从末尾数第 6 条靠前的“14:33”那份才是完好版本，用户找不到 →
//    只能拿废图继续用。现在**全量倒序**（最新在最上），高度由容器滚动承载；
//    保留上限（KEEP=50）仍由主进程 `pushSnapshot` 控制。
const allSnapshots = computed(() => proj.snapshots.slice().reverse());
// 快照体积回执（2026-10-11）：体积这件事**必须让用户看得见** —— 暮雨的项目曾达 39.9 MB
// 正文 + 356 MB 备份，而界面上没有任何地方提过一个字。上限与口径都从 schema 取。
const snapshotSizeText = computed(() => {
  const snaps = proj.snapshots || [];
  if (!snaps.length) return '';
  const bytes = snapshotBytes(snaps);
  const used = (bytes / 1048576).toFixed(2);
  const cap = (SNAPSHOT_MAX_BYTES / 1048576).toFixed(0);
  const over = bytes > SNAPSHOT_MAX_BYTES
    ? `　⚠️ 已超过 ${cap} MB：下次保存会自动丢掉最旧的几份（最新那份永远保留）`
    : '';
  return `本文件快照共 ${snaps.length} 份 / ${used} MB（上限 ${SNAPSHOT_KEEP} 份 且 ${cap} MB）${over}`;
});

function setTip(text, kind = 'ok') {
  tip.value = text;
  tipKind.value = kind;
}

function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * 列表里第二个身份标识：**文件名**（只有当它和显示名不一致时才给）。
 * 复制出来的副本 meta.name 仍叫“示例项目”，但文件名是“示例项目-终验.sitian”——
 * 只显示 meta.name 时两条目一模一样，用户没法选。
 */
function fileHint(it) {
  const base = String(it.name || '').replace(/\.sitian$/i, '');
  const shown = String((it.meta && it.meta.name) || it.name || '');
  return base && base !== shown ? String(it.name) : '';
}

function coordText(e) {
  const c = e.coordinate || {};
  if (c.x === null && c.y === null) return '未落位';
  return `${c.x ?? '—'}, ${c.y ?? '—'}`;
}

async function refresh() {
  const res = await proj.refreshProjectList();
  if (!res.success) setTip(res.error || '刷新失败', 'err');
}

async function doCreate() {
  if (!canCreate.value) return;
  const res = await proj.createProject({ name: newName.value.trim() });
  if (res.success) {
    newName.value = '';
    setTip(`已新建项目“${proj.meta.name}”`, 'ok');
    await refresh();
  } else {
    setTip(res.error || '新建失败', 'err');
  }
}

/** 以当前知识库为基底新建项目（实体树 / 航道 / 地图 / 编辑器容器 / 剧本一并带进来） */
async function doCreateFromVault() {
  if (!canCreate.value || seeding.value) return;
  seeding.value = true;
  try {
    const res = await proj.createProjectFromVault({ name: newName.value.trim() });
    if (res.success) {
      const s = res.seeded || {};
      newName.value = '';
      setTip(`已新建“${proj.meta.name}”并导入知识库：${s.entities || 0} 个词条 / ${s.hyperlanes || 0} 条航道 / ${s.maps || 0} 张行星图（Ctrl+Z 可撤销导入）`, 'ok');
      await refresh();
    } else {
      setTip(res.error || '导入知识库失败', 'err');
    }
  } finally {
    seeding.value = false;
  }
}

/** “导入知识库内容”：把知识库（打开项目时的留底）合并进**当前**项目，一条 undo */
async function doImportFromVault() {
  if (!vaultImport.available || importing.value) return;
  importing.value = true;
  try {
    const res = await proj.importFromVault();
    if (res.success && res.nothingNew) {
      setTip('项目里已经有知识库的全部内容了，无需重复导入', 'ok');
    } else if (res.success) {
      const m = res.merged || {};
      setTip(`已导入：${m.entities || 0} 个词条 / ${m.hyperlanes || 0} 条航道 / ${m.maps || 0} 张行星图`
        + `${(m.baseMaps || m.scenarios) ? ` / ${m.baseMaps || 0} 张底图 / ${m.scenarios || 0} 个剧本` : ''}`
        + '（Ctrl+Z 可撤销导入）', 'ok');
      await refresh();
    } else {
      setTip(res.error || '导入知识库内容失败', 'err');
    }
  } finally {
    importing.value = false;
  }
}

/**
 * 查一次断线（R15/A-0）。**只读**：不改任何数据，只把对账结果摆出来。
 *
 * 检查后**立刻回一句话**（“未发现断线”也算回音）—— 静默是这条缺陷的本体：
 * 旧行为是"改名之后什么都不说"，所以修复的第一半必须是**每次检查都有可见结论**。
 *
 * @param {{silent?: boolean}} opts silent=true 时只刷新清单、**不动提示条**
 *   （重连成功后要留着重连回执，不能被这次重查的“发现 N 处断线”盖掉 —— 实测踩到）
 */
async function doScanBrokenLinks({ silent = false } = {}) {
  if (scanning.value) return;
  scanning.value = true;
  try {
    const res = await proj.scanBrokenLinks();
    if (!res.success) {
      brokenScan.value = null;
      if (!silent) setTip(res.error || '断线检查失败', 'err');
      return;
    }
    brokenScan.value = res;
    // 默认选中：推荐项优先，否则分最高的一条（分数已由纯函数排好序）
    const pick = {};
    for (const d of res.dangling) {
      const list = res.suggestions[d.id] || [];
      const best = list.find(c => c.recommended) || list[0];
      if (best) pick[d.id] = best.sourcePath;
    }
    relinkChoice.value = pick;
    if (silent) return;
    if (res.clean) setTip(`未发现断线：${res.notes} 篇笔记全部对得上`, 'ok');
    else setTip(`发现 ${res.dangling.length} 处断线，确认候选后点“重连”`, 'warn');
  } finally {
    scanning.value = false;
  }
}

/** 把一条断线重连到选中的笔记（id 不变 → 坐标与编辑成果保留），完成后刷新清单并保留回执 */
async function doRelink(d) {
  const target = relinkChoice.value[d.id];
  if (!target) return;
  const res = proj.relinkEntity(d.id, { sourcePath: target });
  if (res.success) {
    // 先静默重查（把刚处理掉的那条从清单里去掉），再写回执 —— 顺序反了回执就被覆盖
    await doScanBrokenLinks({ silent: true });
    setTip(`已把“${d.name}”重连到 ${res.to}（id 与坐标、地图/区域/建筑内部数据都保留；Ctrl+Z 可撤销）`, 'ok');
  } else {
    setTip(res.error || '重连失败', 'err');
  }
}

/** 候选理由文案（走纯函数单源，UI 不另写一套措辞） */
function describeCand(c) {
  return describeCandidate(c);
}

// 示例项目（2026-11-05）：复制+打开**只在 projectStore 里写一次**（面板不直接碰 preload 接口，
// 见 test_48 的静态约定；世界选择页走的是同一个方法）
async function openSample() {
  try {
    const res = await proj.openSampleProject();
    if (res.success) {
      setTip(`已打开示例项目（${res.path}）`, 'ok');
      await refresh();
    } else {
      setTip(res.error || '打开示例失败', 'err');
    }
  } catch (e) {
    setTip('打开示例失败：' + ((e && e.message) || e), 'err');
  }
}

async function openExisting() {
  const res = await proj.openProject();
  if (res.canceled) return;
  if (res.success) {
    setTip(`已打开“${proj.meta.name}”`, 'ok');
    await refresh();
  } else {
    setTip(res.error || '打开失败', 'err');
  }
}

async function openAt(item) {
  if (item.error) return setTip('该文件读取失败，请检查是否为损坏的 JSON', 'err');
  const res = await proj.openProject(item.filePath);
  if (res.success) setTip(`已打开“${proj.meta.name}”`, 'ok');
  else setTip(res.error || '打开失败', 'err');
}

async function doSave() {
  const res = await proj.saveProject({ label: '手动保存' });
  if (res.success) setTip(`已保存（${res.bytes ?? 0} 字节）`, 'ok');
  else setTip(res.error || '保存失败', 'err');
}

async function doBackup() {
  const res = await proj.backupNow();
  setTip(res && res.backedUp ? '已备份到 <项目文件>.backups/' : (res.error || '备份失败'), res && res.backedUp ? 'ok' : 'err');
}

/**
 * Git 快照（显式触发，从不自动提交）。
 * ⚠️ 司天**不会**替用户 `git init`：把整个项目目录变成仓库要额外维护一套仓库与提交历史，
 *    属用户自己的选择（后期也可以装 Obsidian/司天 的 git 备份插件）。目录不是 git 仓库时，
 *    主进程返回 skipped + 原因，这里原样告诉用户“怎么才能用”。
 */
async function doGitSnapshot() {
  const res = await proj.gitSnapshot('司天快照');
  if (res && res.success) setTip('已提交一次 git 快照', 'ok');
  else if (res && res.skipped) setTip(`${res.reason} —— 如需 git 备份：在项目目录里自行 git init（司天不会自动初始化仓库）`, 'err');
  else setTip((res && res.error) || 'Git 快照失败', 'err');
}

async function doReveal() {
  const res = await proj.revealProject();
  if (!res || !res.success) setTip((res && res.error) || '定位失败', 'err');
}

/**
 * 关闭项目。**先保存、再关闭**（数据安全）：
 * 未落盘的改动若被静默丢弃，用户无从知道那些手绘时间去哪了 —— 所以
 * ① 有改动 → 先保存（projectStore 内部 flush），保存成功才关；
 * ② 保存失败 → **拒绝关闭**并把原因显示出来（数据仍在内存，可重试保存 / 先备份）。
 */
async function doClose() {
  setTip('正在保存并关闭…');
  const res = await proj.closeProject();
  if (!res || res.success !== true) {
    setTip((res && res.error) || '关闭失败（未保存的改动已保留）', 'err');
    return;
  }
  selectedId.value = '';
  cancelRename();
  pendingDelete.value = null;
  setTip(res.saved ? '已保存并关闭项目' : '项目已关闭', 'ok');
}

// ── 实体树：选中 / 改名 / 删除 / 拖动改父级 ────────────────────────────────
// 三个操作全部走 `projectStore`（内部走 undo.js 的 execute），因此都可用 Ctrl+Z 撤销，
// 且本组件不碰 IPC / 文件系统（接线属 Phase 2.4）。

function select(row, ev) {
  const additive = !!(ev && (ev.ctrlKey || ev.metaKey));
  if (additive) {
    const list = selectedIds.value.includes(row.id)
      ? selectedIds.value.filter(id => id !== row.id)
      : [...selectedIds.value, row.id];
    selectedIds.value = list;
    selectedId.value = list.includes(row.id) ? row.id : (list[list.length - 1] || '');
  } else {
    selectedIds.value = [row.id];
    selectedId.value = row.id;
  }
  pendingDelete.value = null;
}

function clearMulti() {
  selectedIds.value = selectedId.value ? [selectedId.value] : [];
  batchParentId.value = '';
}

/** 批量改父级的候选父级：对所有选中实体取“合法父级”的交集 */
const batchParentOptions = computed(() => {
  if (selectedIds.value.length < 2) return [];
  let cand = null;
  for (const id of selectedIds.value) {
    const ids = proj.parentCandidates(id).map(e => e.id);
    cand = cand === null ? new Set(ids) : new Set([...cand].filter(x => ids.includes(x)));
  }
  return cand ? proj.entityList.filter(e => cand.has(e.id)) : [];
});

/** 批量改父级（一条 undo）：把选中的多个实体挂到同一父级下 */
function doBatchMove() {
  const ids = selectedIds.value.slice();
  if (ids.length < 2) return;
  const target = batchParentId.value;
  const targetName = target ? (proj.getEntity(target)?.name || target) : '顶层';
  const res = proj.moveEntities(ids, target || null);
  if (!res.success) return setTip(res.error || '批量改父级失败', 'err');
  const moved = (res.moved || []).length;
  setTip(moved
    ? `已把 ${moved} 个实体移到“${targetName}”（Ctrl+Z 可撤销）`
    : `这 ${ids.length} 个实体已经在“${targetName}”下了`, 'ok');
}

// ── 叙事状态徽标（2026-09-24）────────────────────────────────────────────────
// 用户决策：毁灭只是叙事状态，实体保留 + 状态标记（不建实体的情况走“底图自持高度图”）。
// 只对非 active 显示徽标：正常状态满屏标一遍是噪音。
import { resolveStatus, statusBadge, statusMeta, DEFAULT_STATUS } from '../utils/entityStatus';

function hasNonDefaultStatus(row) {
  return !!(row && resolveStatus(row.status) !== DEFAULT_STATUS);
}
function rowStatusBadge(row) { return statusBadge(row && row.status); }
function rowStatusHint(row) { return statusMeta(row && row.status).hint; }

function startRename(row) {
  editingId.value = row.id;
  editName.value = row.name;
  nextTick(() => renameInputEl.value?.focus?.());
}

function cancelRename() {
  editingId.value = '';
  editName.value = '';
}

function commitRename() {
  const id = editingId.value;
  const next = editName.value.trim();
  const before = id ? proj.getEntity(id) : null;
  cancelRename();
  if (!id || !before || !next || before.name === next) return;
  const res = proj.renameEntity(id, next);
  setTip(res.success
    ? `已把“${before.name}”改名为“${next}”（Ctrl+Z 可撤销）`
    : (res.error || '改名失败'), res.success ? 'ok' : 'err');
}

function askDelete(row) {
  const kids = proj.descendantsOf(row.id).length;
  selectedId.value = row.id;
  pendingDelete.value = { id: row.id, name: row.name, kids };
}

function confirmDelete() {
  const pd = pendingDelete.value;
  pendingDelete.value = null;
  if (!pd) return;
  const res = proj.deleteEntity(pd.id, { cascade: true });
  if (res.success) {
    if (selectedId.value === pd.id) selectedId.value = '';
    // R7：连带清掉的地图 / 区域 / 建筑内部数据要**说出来**（静默删数据是本项目最忌讳的一类）
    const cleaned = res.cleanedData
      ? `，并清理了它名下的 ${res.cleanedData} 份地图/区域/内部数据` : '';
    setTip(`已删除“${pd.name}”${pd.kids ? `及 ${pd.kids} 个子实体` : ''}${cleaned}（Ctrl+Z 可撤销）`, 'ok');
  } else {
    setTip(res.error || '删除失败', 'err');
  }
}

/** 拖动目标是否合法（不能落到自己或自己的后代下 —— 会形成循环） */
function canDropInto(targetId) {
  if (!draggingId.value) return true;
  return proj.parentCandidates(draggingId.value).some(e => e.id === targetId);
}

function onDragStart(row, e) {
  draggingId.value = row.id;
  try {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', row.id);
  } catch (_) { /* 合成事件下 dataTransfer 可能为 null —— 状态已记在 draggingId */ }
}

function onDragEnd() {
  draggingId.value = '';
  dropTargetId.value = '';
}

function onDragOver(row) {
  if (!draggingId.value || draggingId.value === row.id || !canDropInto(row.id)) return;
  dropTargetId.value = row.id;
}

function onDragLeave(row) {
  if (dropTargetId.value === row.id) dropTargetId.value = '';
}

function onDrop(row) {
  if (!draggingId.value) return;
  if (draggingId.value === row.id) return onDragEnd();
  if (!canDropInto(row.id)) {
    const src = proj.getEntity(draggingId.value);
    onDragEnd();
    setTip(`不能把“${src ? src.name : draggingId.value}”移到它自己或它的后代下（会形成循环）`, 'err');
    return;
  }
  reparent(draggingId.value, row.id);
}

function onDropRoot() {
  if (!draggingId.value) return;
  reparent(draggingId.value, null);
}

function reparent(id, parentId) {
  const src = proj.getEntity(id);
  onDragEnd();
  if (!src) return;
  const res = proj.moveEntity(id, parentId);
  const toName = parentId ? ((proj.getEntity(parentId) || {}).name || parentId) : '顶层';
  setTip(res.success
    ? `已把“${src.name}”移到“${toName}”（Ctrl+Z 可撤销）`
    : (res.error || '移动失败'), res.success ? 'ok' : 'err');
}

function onParentChange(e) {
  if (!selectedEntity.value) return;
  const target = e.target.value || null;
  if ((selectedEntity.value.parentId || null) === target) return;
  reparent(selectedEntity.value.id, target);
}

/** 向导“前往编辑”落到本面板：选中新实体并滚到可见处 */
function onGoto(entity) {
  creatorOpen.value = false;
  pendingDelete.value = null;
  if (!entity) return;
  selectedId.value = entity.id;
  selectedIds.value = [entity.id];
  nextTick(() => {
    const row = document.querySelector('.project-panel .pp-node-row.sel');
    if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
  });
  // 直达画布：项目面板不 import geodata（test_48 静态守），经 canvasBridge 的注册口请求画布切视图
  const nav = gotoEntity(entity.id);
  if (nav && nav.ok) {
    setTip(`已选中“${entity.name}”并把画布切到${nav.viewLabel || nav.view}：可在下方改父级、用行内铅笔改名或删除`, 'ok');
  } else {
    setTip(`已选中“${entity.name}”（画布未能定位：${(nav && nav.error) || '未知原因'}）`
      + '；可在下方改父级、用行内铅笔改名或删除', 'err');
  }
}

function doRestore(s) {
  const res = proj.restoreProjectSnapshot(s.index);
  setTip(res.success ? `已回滚到“${s.label || '快照 ' + (s.index + 1)}”（可用 Ctrl+Z 撤销；地形高度图不在快照范围内，未被改动）` : (res.error || '回滚失败'),
    res.success ? 'ok' : 'err');
}

async function pickDir() {
  const res = await proj.chooseProjectDir();
  if (res.success) setTip(`项目目录已切换`, 'ok');
}

// 面板打开时拉一次列表（未打开项目也能看到目录里有什么）
watch(() => proj.isOpen, (v) => { if (v) refresh(); });
refresh();
</script>

<style scoped>
/* 定位与宽度由本类提供；外观/拖拽/关闭由 PanelShell 统一处理（--ui-* token） */
.project-panel {
  position: absolute;
  top: 60px;
  right: 16px;
  width: 340px;
  max-height: calc(100% - 110px);
  z-index: 200;
  background: var(--ui-card);
  border-color: var(--ui-border);
  display: flex;
  flex-direction: column;
  font-family: var(--ui-font-sans);
}
.pp-body {
  padding: 12px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.mini-btn {
  font-size: 12px;
  color: var(--ui-muted-foreground);
}
.mini-btn:hover:not(:disabled) {
  color: var(--ui-foreground);
}
.pp-status {
  border: 1px solid var(--ui-border);
  border-left-width: 3px;
  border-radius: var(--radius-sm);
  padding: 8px;
  background: var(--ui-muted);
}
.pp-status.ok { border-left-color: var(--ui-success); }
.pp-status.none { border-left-color: var(--ui-muted-foreground); }
.pp-status.readonly { border-left-color: var(--ui-warning); }
.pp-status-name {
  color: var(--ui-foreground);
  font-weight: 600;
  font-size: 13px;
}
.pp-status-sub {
  color: var(--ui-muted-foreground);
  font-size: 12px;
  margin-top: 4px;
}
.pp-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pp-label {
  color: var(--ui-muted-foreground);
  font-size: 12px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.pp-row {
  display: flex;
  gap: 8px;
  align-items: center;
}
.pp-row.wrap { flex-wrap: wrap; }
/* “项目名称”整行都是点击区（面板刚打开时用户不用精确点中 28px 高的输入框） */
.pp-name-row { cursor: text; }
.pp-input {
  flex: 1;
  min-width: 0;
  height: 28px;
  box-sizing: border-box;
  padding: 0 8px;
  font-family: inherit;
  font-size: 12px;
  color: var(--ui-foreground);
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
}
.pp-input::placeholder { color: var(--ui-muted-foreground); }
/* 聚焦必须**看得见**：浅色卡面上只改 border 颜色太弱（用户会以为没点中）→ 加深色描边 */
.pp-input:focus,
.pp-input:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
  border-color: var(--ui-ring);
  background: var(--ui-field);
}
.pp-btn {
  flex: none;
}
.pp-btn.danger {
  color: var(--ui-destructive);
  border-color: color-mix(in srgb, var(--ui-destructive) 45%, transparent);
}
.pp-btn.danger:hover:not(:disabled) {
  color: var(--ui-destructive);
  background: color-mix(in srgb, var(--ui-destructive) 12%, transparent);
  border-color: color-mix(in srgb, var(--ui-destructive) 65%, transparent);
}
.link-btn {
  font-size: 12px;
  padding: 0 4px;
}
.link-btn:disabled {
  color: var(--ui-muted-foreground);
  cursor: not-allowed;
  opacity: 0.55;
}
.pp-hint, .pp-path {
  color: var(--ui-muted-foreground);
  font-size: 12px;
}
/* “新建并导入知识库内容”的说明：要写清“会导入什么”，不能只留一个按钮 */
.pp-seed {
  white-space: normal;
  line-height: 1.5;
  margin: 4px 0;
  color: var(--ui-info);
}
.pp-path {
  word-break: break-all;
  font-family: ui-monospace, Consolas, monospace;
}
.pp-note {
  margin: 4px 0 8px;
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1.5;
}
.pp-note-tight { margin: 0 0 8px; }
.pp-tip {
  font-size: 12px;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--ui-border);
  background: var(--ui-card);
}
.pp-tip.ok { color: var(--ui-success); border-color: color-mix(in srgb, var(--ui-success) 45%, transparent); }
.pp-tip.err { color: var(--ui-destructive); border-color: color-mix(in srgb, var(--ui-destructive) 45%, transparent); }
.pp-tip.warn { color: var(--ui-warning); border-color: color-mix(in srgb, var(--ui-warning) 45%, transparent); }

/* ── R15/A-0：笔记改名断线清单 ─────────────────────────────────────────
   每条断线 = 一块（实体名 + 原路径 + 候选下拉 + “重连”按钮）。
   候选的**理由**直接写在下拉选项文本里（措辞与纯函数同源），不另加小字 —— 面板本来就窄。 */
.pp-broken-clean { font-size: 12px; color: var(--ui-success); }
.pp-broken {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  border: 1px solid color-mix(in srgb, var(--ui-warning) 45%, transparent);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--ui-warning) 8%, transparent);
}
.pp-broken-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px;
  border-left: 3px solid var(--ui-warning);
  border-radius: var(--radius-sm);
  background: var(--ui-muted);
}
.pp-broken-head { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.pp-broken-cand { display: flex; gap: 8px; align-items: center; }
.pp-broken-cand select {
  flex: 1;
  min-width: 0;
  height: 28px;
  box-sizing: border-box;
  padding: 0 8px;
  font-family: inherit;
  font-size: 12px;
  color: var(--ui-foreground);
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
}
.pp-broken-cand select:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
  border-color: var(--ui-ring);
}
.pp-empty {
  color: var(--ui-muted-foreground);
  font-size: 12px;
  padding: 8px 4px;
}
.pp-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  cursor: pointer;
}
.pp-item:hover { background: var(--ui-row-hover); }
.pp-item.active { border-color: var(--ui-primary); }
.pp-item-main { min-width: 0; }
.pp-item-name {
  color: var(--ui-foreground);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pp-item-sub { color: var(--ui-muted-foreground); font-size: 12px; }
/* 删除项目：只在悬停/聚焦该行时出现（平时不抢“点开项目”这一下的命中区）。
   必须可见文字之外还有 title —— 纯图标按钮由 test_icon_buttons 闸门管，
   `title` 是它的可读性判据（同 2026-11-08 顶栏收口的做法）。 */
.pp-item-del {
  flex: none;
  display: none;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 28px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ui-muted-foreground);
  font-size: 12px;
}
.pp-item-del-txt { white-space: nowrap; }
.pp-item:hover .pp-item-del,
.pp-item:focus-within .pp-item-del { display: inline-flex; }
.pp-item-del:hover {
  background: color-mix(in srgb, var(--ui-destructive) 14%, transparent);
  border-color: color-mix(in srgb, var(--ui-destructive) 45%, transparent);
  color: var(--ui-destructive);
}
.pp-confirm-project {
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
}
.pp-confirm-sub {
  margin-top: 4px;
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1.5;
}
.pp-confirm-opt {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--ui-muted-foreground);
  font-size: 12px;
  cursor: pointer;
}
.pp-confirm-opt input[type="checkbox"] {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--ui-primary);
}
.pp-confirm-opt input[type="checkbox"]:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 2px;
}
.pp-confirm-actions { display: flex; gap: 8px; justify-content: flex-end; }
.pp-confirm-tic { display: flex; flex-direction: column; gap: 4px; }
.pp-confirm-tic-label { font-size: 12px; color: var(--ui-muted-foreground); line-height: 1.5; }
.pp-confirm-tic .pp-input { width: 100%; box-sizing: border-box; }
/* 撤回条 + 回收站列表（2026-11-24）：删除之后必须有一条“就在手边”的撤回路径 */
.pp-restore {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  margin: 4px 0;
  border: 1px solid color-mix(in srgb, var(--ui-info) 45%, transparent);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--ui-info) 8%, transparent);
}
.pp-restore-text { flex: 1; min-width: 0; color: var(--ui-foreground); font-size: 12px; }
.pp-label-sub { margin-top: 8px; font-size: 12px; }
.pp-item-deleted { opacity: 0.9; }
/* 文件名（只在显示名与文件名不一致时出现，用来分辨同名副本）；等宽 + 可换行，路径尾巴不能看丢 */
.pp-item-file {
  color: var(--ui-muted-foreground);
  font-size: 12px;
  font-family: ui-monospace, Consolas, monospace;
  word-break: break-all;
}
/* 快照列表：全量时可滚动 —— 面板高度有限，但**不许再靠截断**来解决（见 allSnapshots 注释） */
.pp-snapshot-list { max-height: 300px; overflow-y: auto; overscroll-behavior: contain; }
.pp-warn { color: var(--ui-warning); font-weight: 700; }
.pp-tree {
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  max-height: 192px;
  overflow-y: auto;
  padding: 4px 0;
}
.pp-node-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  cursor: pointer;
}
.pp-node-row:hover { background: var(--ui-row-hover); }
.pp-node-row.sel { background: color-mix(in srgb, var(--ui-primary) 12%, transparent); }
/* 多选（Ctrl/⌘ 点击）：比单选更明显的整体高亮，方便确认“要归位的是哪几个” */
.pp-node-row.multi {
  background: color-mix(in srgb, var(--ui-primary) 16%, transparent);
  box-shadow: inset 2px 0 0 var(--ui-primary);
}
.pp-batch {
  margin: 8px 0 0;
  padding: 8px;
  border: 1px solid color-mix(in srgb, var(--ui-primary) 45%, transparent);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--ui-primary) 8%, transparent);
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.pp-batch-count { font-size: 12px; color: var(--ui-primary); font-weight: 600; }
.pp-batch-hint { flex-basis: 100%; font-size: 12px; color: var(--ui-primary); }
.pp-node-row.dragging { opacity: 0.45; }
.pp-node-row.drop {
  outline: 1px solid var(--ui-primary);
  background: color-mix(in srgb, var(--ui-primary) 16%, transparent);
}
.pp-node-row.forbid { cursor: no-drop; }
.pp-badge {
  flex-shrink: 0;
  font-size: 12px;
  padding: 0 4px;
  border-radius: var(--radius-sm);
  color: var(--ui-muted-foreground);
  border: 1px solid var(--ui-border);
}
.pp-node-name {
  color: var(--ui-foreground);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* 2026-11-05：行内操作以前是 opacity:0（悬停才出现）—— 与 ObjectListPanel 同一条用户反馈
   （“分不清删还是复制、也找不到”）。现在默认淡显 0.45，悬停 / 选中 / 键盘聚焦才变实。 */
.pp-row-actions {
  margin-left: auto;
  display: flex;
  gap: 4px;
  opacity: 0.45;
  transition: opacity 0.12s;
}
.pp-node-row:hover .pp-row-actions,
.pp-node-row:focus-within .pp-row-actions,
.pp-node-row.sel .pp-row-actions { opacity: 1; }
/* 2026-11-05：加了“改名 / 删除”文字，按钮不能再是无边框无内边距的图标位（会挤成一团字）。 */
.icon-btn {
  height: 28px;
  padding: 0 4px;
  gap: 4px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
}
.icon-btn:hover:not(:disabled) { color: var(--ui-foreground); background: var(--ui-accent); }
.icon-btn.danger:hover:not(:disabled) {
  color: var(--ui-destructive);
  border-color: color-mix(in srgb, var(--ui-destructive) 45%, transparent);
  background: color-mix(in srgb, var(--ui-destructive) 12%, transparent);
}
.pp-rename {
  flex: 1;
  min-width: 0;
  height: 28px;
  box-sizing: border-box;
  padding: 0 8px;
  font-family: inherit;
  font-size: 12px;
  color: var(--ui-foreground);
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
}
.pp-rename:focus,
.pp-rename:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
  border-color: var(--ui-ring);
}
.pp-drop-root {
  border: 1px dashed var(--ui-primary);
  border-radius: var(--radius-sm);
  padding: 4px 8px;
  font-size: 12px;
  color: var(--ui-primary);
  background: color-mix(in srgb, var(--ui-primary) 8%, transparent);
  text-align: center;
}
.pp-confirm {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px;
  border: 1px solid color-mix(in srgb, var(--ui-destructive) 45%, transparent);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--ui-destructive) 8%, transparent);
}
.pp-confirm-text {
  flex: 1;
  min-width: 0;
  color: var(--ui-destructive);
  font-size: 12px;
}
.pp-detail {
  border: 1px dashed var(--ui-border);
  border-radius: var(--radius-sm);
  padding: 8px;
  font-size: 12px;
  color: var(--ui-foreground);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.pp-parent-row { display: flex; align-items: center; gap: 4px; }
.pp-parent {
  flex: 1;
  min-width: 0;
  height: 28px;
  box-sizing: border-box;
  font-family: inherit;
  font-size: 12px;
  color: var(--ui-foreground);
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  padding: 0 4px;
}
.pp-parent:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
  border-color: var(--ui-ring);
}
.pp-k {
  display: inline-block;
  width: 48px;
  color: var(--ui-muted-foreground);
}
/* 叙事状态徽标（2026-09-24）
   类名必须与既有的 `.pp-status`（当前项目状态区）**错开** ——
   同名会让我的 padding/边框/背景套到那个区块上，把 `.pp-status-sub` 的对比度打下去（test_58 抓到）。
   面板是**浅色卡面**：强调色必须用深色 —— 浅色系在白底上对比度只有 1.4~1.6 = 看不见 */
.pp-status-badge {
  margin-left: 8px;
  padding: 0 8px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ui-warning);
  background: color-mix(in srgb, var(--ui-warning) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--ui-warning) 45%, transparent);
  white-space: nowrap;
  flex-shrink: 0;
}
/* ── A-3 中文点选糙版：行内类型下拉 + 只看空白过滤 ─────────────────────────
   面板是浅色卡面：控件底色用主题变量、文字继承主题文本色（与 .pp-parent 同一套） */
.pp-gap-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 4px;
}
.pp-gap-filter {
  flex: 1;
  min-width: 0;
  height: 28px;
  box-sizing: border-box;
  font-family: inherit;
  font-size: 12px;
  color: var(--ui-foreground);
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  padding: 0 4px;
}
.pp-gap-filter:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
  border-color: var(--ui-ring);
}
.pp-gap-count {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  white-space: nowrap;
}
.pp-type {
  flex: 0 1 auto;
  min-width: 44px;
  max-width: 88px;
  height: 28px;
  box-sizing: border-box;
  font-family: inherit;
  font-size: 12px;
  color: var(--ui-foreground);
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  padding: 0 4px;
}
.pp-type:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
  border-color: var(--ui-ring);
}
.pp-type:disabled,
.pp-gap-filter:disabled,
.pp-parent:disabled,
.pp-broken-cand select:disabled { opacity: 0.55; cursor: not-allowed; }
</style>
