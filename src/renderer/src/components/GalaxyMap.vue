<template>
  <div class="galaxy-map-container">
    <!-- 星图页（2026-12-27 收口）：只留浏览 / 编辑。顶栏 返回 / 标题 / 编辑地图 / 星图工坊 / 筛选；
         编辑态横向工具条沿用区域图（AreaMap 的 edit-toolbar-wrap）样式。 -->
    <div v-show="!workshopPageOpen" class="galaxy-main">
      <div class="map-header">
        <div class="header-left">
          <AppBreadcrumb />
        </div>
        <div class="header-actions">
          <Button
            variant="ghost"
            size="xs"
            class="hdr-btn hdr-edit"
            data-testid="galaxy-edit-toggle"
            :class="{ active: editMode }"
            :title="editMode ? '完成编辑，回到浏览态' : '进入编辑：改归属 / 位置 / 增删 / 改名 / 航道 / 撤销'"
            @click="toggleEditMode"
          ><Icon :name="editMode ? 'check' : 'pencil'" :size="14" /> {{ editMode ? '完成编辑' : '编辑地图' }}</Button>
          <Button
            variant="ghost"
            size="xs"
            class="hdr-btn"
            data-testid="galaxy-workshop-toggle"
            title="星图工坊：按参数生成一张星图底稿，看预览与指标（不改项目）"
            @click="openWorkshopPage"
          ><Icon name="sparkles" :size="14" /> 星图工坊</Button>
          <label class="hdr-theme" title="星图专题：按什么上色（只改显示，不改数据）">
            <span class="hdr-theme-label">专题</span>
            <select class="hdr-theme-select" data-testid="galaxy-theme-select" v-model="galaxyTheme">
              <option v-for="t in GALAXY_THEMES" :key="t.key" :value="t.key">{{ t.label }}</option>
            </select>
          </label>
          <div class="hdr-filter">
            <Button
              variant="ghost"
              size="xs"
              class="hdr-btn"
              data-testid="galaxy-filter-toggle"
              :class="{ active: filterPanelOpen }"
              title="按层级 / 标签筛选要显示的节点"
              @click="filterPanelOpen = !filterPanelOpen"
            ><Icon name="filter" :size="14" /> 筛选</Button>
            <div v-if="filterPanelOpen" class="filter-panel-galaxy" @pointerdown.stop>
              <div class="filter-section">
                <div class="filter-section-title">显示</div>
                <label class="filter-chip" :class="{ active: showLanes }">
                  <input type="checkbox" data-testid="galaxy-toggle-lanes" v-model="showLanes" />
                  <span>航道</span>
                </label>
                <label class="filter-chip" :class="{ active: showStarNames }">
                  <input type="checkbox" data-testid="galaxy-toggle-star-names" v-model="showStarNames" />
                  <span>星系名</span>
                </label>
              </div>
              <div class="filter-section">
                <div class="filter-section-title">按层级显示</div>
                <label v-for="layer in availableFilterLayers" :key="layer" class="filter-chip" :class="{ active: layerFilter.includes(layer) }">
                  <input type="checkbox" :value="layer" v-model="layerFilter" />
                  <span>{{ layerLabels[layer] || layer }}</span>
                </label>
              </div>
              <div class="filter-section" v-if="availableFilterTags.length > 0">
                <div class="filter-section-title">按标签显示</div>
                <label v-for="tag in availableFilterTags" :key="tag" class="filter-chip" :class="{ active: tagFilter.includes(tag) }">
                  <input type="checkbox" :value="tag" v-model="tagFilter" />
                  <span>{{ tag }}</span>
                </label>
              </div>
              <div class="filter-section">
                <Button variant="ghost" size="xs" class="filter-reset" @click="layerFilter = []; tagFilter = []">重置</Button>
              </div>
            </div>
          </div>
          <div class="hdr-checkup">
            <Button
              variant="ghost"
              size="xs"
              class="hdr-btn"
              data-testid="galaxy-checkup-toggle"
              :class="{ active: checkupPanelOpen }"
              title="星图体检：孤立星 / 无主星域 / 重叠 + 星图指标（只读）"
              @click="checkupPanelOpen = !checkupPanelOpen"
            ><Icon name="activity" :size="14" /> 体检</Button>
            <div v-if="checkupPanelOpen" class="filter-panel-galaxy checkup-panel" data-testid="galaxy-checkup-panel" @pointerdown.stop>
              <div class="filter-section">
                <div class="filter-section-title">星图指标</div>
                <div class="checkup-grid">
                  <div v-for="m in checkupCells" :key="m.label" class="checkup-cell">
                    <span class="checkup-cell-label">{{ m.label }}</span><b class="checkup-cell-value">{{ m.value }}</b>
                  </div>
                </div>
              </div>
              <div class="filter-section">
                <div class="filter-section-title">体检结果（{{ checkup.issues.length }} 项）</div>
                <div v-if="checkup.issues.length === 0" class="checkup-ok" data-testid="galaxy-checkup-ok">没有发现问题</div>
                <template v-else>
                  <Button
                    v-for="(it, i) in checkup.issues.slice(0, 24)"
                    :key="i"
                    variant="ghost"
                    size="xs"
                    class="checkup-issue"
                    data-testid="galaxy-checkup-issue"
                    @click="focusCheckupIssue(it)"
                  >{{ it.text }}</Button>
                  <div v-if="checkup.issues.length > 24" class="checkup-more">还有 {{ checkup.issues.length - 24 }} 项…</div>
                </template>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 编辑工具栏（对齐 AreaMap 的 .edit-toolbar-wrap：横向一行，分组之间用竖线隔开） -->
      <div v-if="editMode" class="edit-toolbar-wrap" data-testid="galaxy-edit-toolbar">
        <div class="edit-toolbar">
          <div class="toolbar-group" title="工具">
            <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'pan' }" @click="interactionMode = 'pan'" title="拖手模式：拖拽空白处平移；要把恒星 / 星域改坐标，请在“移动”工具下拖拽（防误触）"><Icon name="hand" :size="13" /> 拖手</Button>
            <Button
              variant="ghost"
              size="xs"
              data-testid="galaxy-move-tool"
              :class="{ active: interactionMode === 'move' }"
              @click="interactionMode = 'move'"
              title="移动：拖拽恒星或星域调整坐标（位置会持久化；星域的恒星跟着走）"
            ><Icon name="move" :size="13" /> 移动</Button>
            <Button
              variant="ghost"
              size="xs"
              data-testid="galaxy-brush-toggle"
              :class="{ active: brushOn }"
              title="星域笔刷：选一个星域，按住拖划过恒星系即归到它（松手 = 一条撤销）"
              @click="toggleBrush"
            ><Icon name="brush" :size="13" /> 星域笔刷</Button>
            <select
              v-if="brushOn"
              v-model="brushTargetId"
              class="toolbar-select"
              data-testid="galaxy-brush-target"
              title="涂到哪个星域"
            >
              <option value="">涂到…</option>
              <option v-for="d in domains" :key="d.id" :value="d.id">{{ d.name }}</option>
            </select>
            <Button
              variant="ghost"
              size="xs"
              data-testid="galaxy-faction-brush-toggle"
              :class="{ active: factionBrushOn }"
              title="势力笔刷：选一个势力（或无主），按住拖划过恒星系即改归属（松手 = 一条撤销）"
              @click="toggleFactionBrush"
            ><Icon name="flag" :size="13" /> 势力笔刷</Button>
            <select
              v-if="factionBrushOn"
              v-model="factionBrushTarget"
              class="toolbar-select"
              data-testid="galaxy-faction-brush-target"
              title="涂到哪个势力（无主 = 清除归属）"
            >
              <option value="__unowned__">无主（清除）</option>
              <option v-for="f in factionEntries" :key="f.name" :value="f.name">{{ f.name }}</option>
            </select>
          </div>

          <div class="toolbar-group" title="新建">
            <Button variant="ghost" size="xs" @click="createGalaxy" title="在当前视图中心创建一颗恒星"><Icon name="plus" :size="13" /> 恒星</Button>
            <Button
              variant="ghost"
              size="xs"
              data-testid="galaxy-add-domain"
              :disabled="store.isReadOnly"
              @click="createDomainHere"
              title="在当前视图中心新建星域"
            ><Icon name="plus" :size="13" /> 星域</Button>
          </div>

          <div class="toolbar-group" title="新建航道的类型">
            <span class="toolbar-label">航道</span>
            <select v-model="nextHyperlaneType" class="toolbar-select hyperlane-type-select" title="选择要创建的航道类型">
              <option value="local">域内航道</option>
              <option value="cross_domain">跨域航道</option>
              <option value="hyperjump">超空间跳跃</option>
              <option value="trade">贸易路线</option>
            </select>
          </div>

          <div class="toolbar-group" v-if="selectedGalaxyForEdit" title="选中恒星归属">
            <span class="toolbar-label">归属</span>
            <select
              :value="selectedGalaxyForEdit.domainId || ''"
              class="toolbar-select"
              data-testid="galaxy-reassign-domain"
              :disabled="store.isReadOnly"
              @change="reassignSelectedGalaxy($event.target.value)"
            >
              <option v-for="d in domains" :key="d.id" :value="d.id">{{ d.name }}</option>
            </select>
          </div>

          <div class="toolbar-group" v-if="selectedGalaxyForEdit" title="选中恒星的势力归属（只记在星系上，可空）">
            <span class="toolbar-label">势力</span>
            <select
              :value="selectedGalaxyForEdit.faction || '__unowned__'"
              class="toolbar-select"
              data-testid="galaxy-reassign-faction"
              :disabled="store.isReadOnly"
              @change="reassignSelectedFaction($event.target.value)"
            >
              <option value="__unowned__">无主</option>
              <option v-for="f in factionEntries" :key="f.name" :value="f.name">{{ f.name }}</option>
            </select>
          </div>

          <div class="toolbar-group" v-if="selectedGalaxyNodes.length >= 2" data-testid="galaxy-batch-ops" title="批量操作（Shift 拖动框选）">
            <span class="toolbar-label">已选 {{ selectedGalaxyNodes.length }} 颗</span>
            <Button variant="ghost" size="xs" data-testid="batch-rotate-90" @click="rotateSelection(90)">旋转 90°</Button>
            <Button variant="ghost" size="xs" @click="rotateSelection(-90)">旋转 -90°</Button>
            <Button variant="ghost" size="xs" data-testid="batch-mirror-x" @click="mirrorSelection('x')">左右镜像</Button>
            <Button variant="ghost" size="xs" @click="mirrorSelection('y')">上下镜像</Button>
            <Button variant="ghost" size="xs" data-testid="batch-relax" title="把彼此距离 < 90 世界单位的恒星推开（质心不变）" @click="relaxSelection()">间距松弛</Button>
            <select data-testid="galaxy-batch-reassign" class="toolbar-select" :disabled="store.isReadOnly" @change="reassignSelection($event)">
              <option value="">批量归属…</option>
              <option v-for="d in domains" :key="d.id" :value="d.id">{{ d.name }}</option>
            </select>
            <select data-testid="galaxy-batch-faction" class="toolbar-select" :disabled="store.isReadOnly" @change="reassignBatchFaction($event)">
              <option value="">批量设势力…</option>
              <option value="__unowned__">无主（清除）</option>
              <option v-for="f in factionEntries" :key="f.name" :value="f.name">{{ f.name }}</option>
            </select>
          </div>

          <div class="toolbar-group" title="撤销 / 重做">
            <Button variant="ghost" size="xs" data-testid="galaxy-undo" :disabled="!store.canUndo" :title="undoTitle" @click="doUndo"><Icon name="undo" :size="13" /> 撤销</Button>
            <Button variant="ghost" size="xs" data-testid="galaxy-redo" :disabled="!store.canRedo" title="重做 (Ctrl+Y)" @click="doRedo"><Icon name="redo" :size="13" /> 重做</Button>
          </div>

          <div class="toolbar-group">
            <Button
              variant="ghost"
              size="xs"
              data-testid="galaxy-domain-list-toggle"
              :class="{ active: domainListOpen }"
              title="星域列表：改名 / 颜色 / 移除"
              @click="domainListOpen = !domainListOpen"
            ><Icon name="layers" :size="13" /> 星域（{{ domains.length }}）</Button>
          </div>
        </div>

        <!-- 星域列表（内联改名 / 颜色 / 数量 / 移除）：从工具条“星域（N）”展开 -->
        <div v-if="domainListOpen" class="domain-list-panel" data-testid="galaxy-domain-list" @pointerdown.stop>
          <div class="domain-list-head">
            <span>星域（{{ domains.length }}）</span>
            <span class="domain-list-note">改名 / 颜色 / 移除</span>
          </div>
          <div v-for="d in domains" :key="d.id" class="domain-row">
            <input
              type="color"
              class="domain-color"
              :value="toHex6(resolveDomainColor(d)) || '#8fb8e8'"
              title="改星域视图的边界线颜色（默认中性冰蓝 #8fb8e8；一条撤销）"
              @input="previewDomainColor(d, $event.target.value)"
              @change="commitDomainColor(d, $event.target.value)"
            />
            <input
              class="domain-name-input"
              :value="d.name"
              :disabled="store.isReadOnly"
              title="直接改星域名称（回车或失焦生效）"
              :data-testid="'galaxy-domain-rename-' + d.id"
              @change="renameDomain(d, $event)"
            />
            <span class="domain-count" title="该星域的恒星系数">{{ domainStarCount(d.id) }}</span>
            <Button
              variant="ghost"
              size="xs"
              class="domain-remove"
              :disabled="store.isReadOnly || domains.length <= 1"
              @click="removeDomain(d)"
            >移除</Button>
          </div>
          <p v-if="!domains.length" class="domain-list-note">还没有星域：点工具条里的“＋ 星域”。</p>
        </div>
      </div>

      <div v-if="editMode" class="edit-hint-bar" data-testid="galaxy-edit-hint">
        编辑态：点一颗恒星改它的 <b>星域 / 势力</b>；或用 <b>星域笔刷 / 势力笔刷</b> 按住拖批量涂（松手一条撤销）；
        图例里点色块改色、点名字直接改、还能新增或移除势力。改完点右上角“完成编辑”。
      </div>

      <div class="canvas-wrapper">
        <canvas ref="canvas"></canvas>
        <transition name="skeleton-fade"><canvas-skeleton v-if="!skeletonReady" /></transition>
        <eagle-eye
          :view-bounds="galaxyViewBounds"
          :elements="galaxyEyeElements"
          :world-bounds="galaxyWorldBounds"
          @navigate="handleGalaxyEagleNavigate"
        />
        <zoom-controls :renderer="renderer" :on-fit-all="fitAllGalaxy" />
        <context-menu :state="ctxMenu.state" @close="closeCtxMenu" />

        <!-- 视图框（2026-12-31 · EU4 式）：右下小地图上方，只放“势力／星域”视图切换。
             其他开关各归各位：图例就地开关、航道/星系名进顶栏“筛选”的显示区、
             回到全图用缩放条已有的“适配全部”—— 不再把所有东西塞进一个“更多”面板。 -->
        <div class="view-frame" data-testid="galaxy-view-frame" @pointerdown.stop>
          <div class="view-frame-title">视图</div>
          <div class="view-frame-modes" role="group" aria-label="视图模式">
            <Button variant="ghost" size="xs" class="view-frame-btn" :class="{ active: viewMode === 'faction' }" data-testid="view-frame-faction" @click="setViewMode('faction')">势力</Button>
            <Button variant="ghost" size="xs" class="view-frame-btn" :class="{ active: viewMode === 'domain' }" data-testid="view-frame-domain" @click="setViewMode('domain')">星域</Button>
          </div>
        </div>

        <!-- 单击星系的小卡片（2026-12-31）：不直接跳层；双击星系或点“进入恒星系”才进 -->
        <div v-if="galaxyCardInfo" class="galaxy-card" data-testid="galaxy-card" :style="galaxyCardStyle" @pointerdown.stop @click.stop>
          <div class="galaxy-card-head">
            <span class="galaxy-card-dot" :style="{ background: galaxyCardInfo.color || '#8fa3bf' }"></span>
            <b class="galaxy-card-name">{{ galaxyCardInfo.name }}</b>
          </div>
          <div class="galaxy-card-rows">
            <div class="galaxy-card-row"><span>势力</span><b :style="{ color: galaxyCardInfo.color || undefined }">{{ galaxyCardInfo.faction || '无主' }}</b></div>
            <div class="galaxy-card-row"><span>星域</span><b>{{ galaxyCardInfo.domainName || '—' }}</b></div>
          </div>
          <div class="galaxy-card-actions">
            <Button variant="default" size="xs" data-testid="galaxy-card-enter" @click="enterFromCard">进入恒星系</Button>
            <Button variant="ghost" size="xs" data-testid="galaxy-card-close" @click="closeGalaxyCard">关闭</Button>
          </div>
        </div>

        <!-- 势力图例（浮在画布左下角；2026-12-31 重做）：列的是**势力**（星系归属聚合），颜色来自世界
             factionPalette（一处定义、全图同色）；星域视图不显示图例（星域是行政级别，不是势力）。
             图例开关就地放在图例旁边（收起后只留一枚“图例 ▸”小标，不再塞进“更多”面板）。 -->
        <div v-if="viewMode === 'faction'" class="legend-dock" data-testid="galaxy-legend-dock">
          <Button variant="ghost" size="xs" class="legend-toggle" data-testid="galaxy-legend-toggle" :aria-expanded="showLegend"
                  :title="showLegend ? '收起势力图例' : '展开势力图例'" @click="showLegend = !showLegend">
            <Icon name="layers" :size="12" /> 图例 {{ showLegend ? '▾' : '▸' }}
          </Button>
          <div v-if="showLegend && (factionEntries.length || editMode)" class="faction-legend" data-testid="galaxy-legend">
          <span
            v-for="f in factionEntries"
            :key="f.name"
            class="legend-item"
            :data-faction="f.name"
            :style="{ '--faction-color': f.color }"
          >
            <span v-if="!editMode" class="legend-dot"></span>
            <template v-if="editMode">
              <input
                type="color"
                class="legend-color-picker"
                :value="toHex6(f.color) || '#4da3ff'"
                @input="previewFactionColor(f, $event.target.value)"
                @change="commitFactionColor(f, $event.target.value)"
                @click.stop
                title="点击修改势力颜色"
              />
              <input
                type="text"
                class="legend-faction-input"
                :value="f.name"
                :disabled="store.isReadOnly"
                title="改势力名（回车或失焦生效）"
                @change="commitFactionRename(f, $event)"
                @click.stop
              />
              <span class="legend-count" title="该势力的星系数量">{{ f.count }}</span>
              <Button variant="ghost" size="xs" class="legend-remove" :disabled="store.isReadOnly" title="移除势力（名下星系改回无主，可撤销）" @click.stop="commitRemoveFaction(f)">移除</Button>
            </template>
            <template v-else>
              <span class="legend-name">{{ f.name }}</span>
              <span class="legend-count">{{ f.count }}</span>
            </template>
          </span>
          <span v-if="unownedCount > 0" class="legend-unowned" data-testid="galaxy-legend-unowned" title="没有势力归属的星系：不染色">无主 {{ unownedCount }}</span>
          <span v-if="editMode" class="legend-add">
            <input
              type="text"
              class="legend-faction-input legend-add-input"
              v-model="newFactionName"
              placeholder="新势力名"
              :disabled="store.isReadOnly"
              @click.stop
              @keydown.enter="commitAddFaction"
            />
            <Button variant="ghost" size="xs" class="legend-add-btn" :disabled="store.isReadOnly || !newFactionName.trim()" @click.stop="commitAddFaction">＋势力</Button>
          </span>
          <span v-if="editMode" class="legend-edit-note">点色块改色 · 点名字直接改 · 移除 = 星系回无主</span>
          </div>
        </div>

        <!-- 空世界空态：有文案 + 两条入口（去星图工坊 / 手动开始） -->
        <div v-if="isEmptyWorld && !editMode" class="galaxy-empty" data-testid="galaxy-empty-state">
          <div class="galaxy-empty-kicker">星图</div>
          <h3 class="galaxy-empty-title">这片世界还没有星图</h3>
          <p class="galaxy-empty-text">可以从星图工坊按参数生成一张底稿，再在图上少量手改；也可以自己从零画。</p>
          <div class="galaxy-empty-actions">
            <Button variant="default" size="sm" class="empty-primary" data-testid="galaxy-empty-workshop" @click="openWorkshopPage">
              <Icon name="sparkles" :size="14" /> 去星图工坊
            </Button>
            <Button variant="outline" size="sm" class="empty-ghost" data-testid="galaxy-empty-manual" @click="startManualDrawing">
              手动开始
            </Button>
          </div>
        </div>
        <div v-if="isEmptyWorld && editMode" class="galaxy-empty-hint" data-testid="galaxy-empty-edit-hint">
          空白世界：用工具条里的“＋ 星域”放第一块星域，再“＋ 恒星”加恒星系；也可以回星图工坊生成。
        </div>
      </div>
    </div>

    <!-- 星图工坊：独立页（参数 + 同源大预览 + 指标；预览只在内存里算，不写 store / 不进撤销） -->
    <galaxy-workshop
      v-if="workshopPageOpen"
      :world="world"
      :read-only="store.isReadOnly"
      :read-only-reason="store.readOnlyReason || ''"
      @close="closeWorkshopPage"
      @applied="onWorkshopApplied"
    />
  </div>
</template>

<script setup>
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue';
import { useGeodataStore } from '../store/geodata';
import { useLayersStore } from '../store/layers';
// 叙事状态淡化（2026-09-24）：已毁灭/荒废/封印/失联的实体在画布上降视觉权重
import { fadedAlpha } from '../utils/entityStatus';
import { withAlpha, toHex6 } from '../utils/colorUtil';
import { targetMatches } from '../utils/eventTarget';
// 布局 / 凸包 / 配色 / 航道色：与“导出 PNG(全图)”**共用同一份实现**
// （§bug 导出与画布不同源：这些原先在 App.vue 里各有一份，两边结果不一致且不报错）
import {
  getFactionColor, resolveFactionColor, DOMAIN_LINE_COLOR, resolveDomainLineColor,
  layoutDomains, layoutGalaxies, domainBorders, factionBorders as factionTerritories,
  hyperlaneColor, hyperlaneStroke, sparsifyHyperlanes,
  lanesVisibleAt, LANE_FAR_LOD, galaxyFrame,
} from '../utils/galaxyLayout';
// 星系绘制美术（**吸收自 SP-1025 原型**，2026-11-01）：背景资产 / 恒星色温与归属环 / LOD 标签。
// 🔴 这几件同时被“导出 PNG(全图)”（App.vue）调用 —— 同一份实现，不许各画一套。
import { paintGalaxySky, paintGalaxyNebulas, skySeedFor } from '../galaxy/sky';
import { paintDomainBorders, paintFactionTerritories, domainLabelBox, factionLabelBoxes, DOMAIN_LABEL_MAX_LOD, FACTION_LABEL_MAX_LOD } from '../galaxy/domainPaint';
import { distanceToLoop } from '../galaxy/territory';
import { paintStar, starTypeBySystemMap, starTintForStar } from '../galaxy/starArt';
import { paintStarIcons } from '../galaxy/starIcons';
import { rotatePoints, mirrorPoints, relaxPoints } from '../utils/galaxyBatchOps';
import { FLEET_KINDS } from '../store/geodataModules/spaceEditing';
import { collectStarLabels, cullStarLabels, paintStarLabels, labelLodFor } from '../galaxy/labels';
import { computeGalaxyCheckup } from '../utils/galaxyCheckup';
import { useCanvasRenderer } from '../composables/useCanvasRenderer';
import { useContextMenu } from '../composables/useContextMenu';
import { showStatusBar, hideStatusBar, setStatusThrottled, setStatus } from '../composables/useStatusBar';
import { useTheme } from '../composables/useTheme';
import CanvasSkeleton from './CanvasSkeleton.vue';
import EagleEye from './EagleEye.vue';
import ZoomControls from './ZoomControls.vue';
import ContextMenu from './ContextMenu.vue';
import GalaxyWorkshop from './GalaxyWorkshop.vue';
import AppBreadcrumb from './AppBreadcrumb.vue';

const props = defineProps({
  world: { type: Object, default: null },
  domains: { type: Array, default: () => [] },
  galaxies: { type: Array, default: () => [] }
});

const emit = defineEmits(['select', 'enter-system', 'back', 'dirty', 'select-node']);

const store = useGeodataStore();
const layers = useLayersStore();
// 星域色块的浓度按主题分档（深底要更亮才看得出领土，浅底要更淡才不糊）
const { currentTheme } = useTheme();

// 2026-12-27 观感方向已由用户签字选定：① 深空群星（另一方向与地址栏方向开关已删）。

const canvas = ref(null);
// U4: 骨架屏显隐——首帧渲染后淡出
const skeletonReady = ref(false);
let domainNodes = [];
const galaxyNodes = ref([]);
const selectedNodeIds = ref(new Set());
// U3: 右键菜单迁移到统一框架；ctxTarget 保存命中对象供菜单动作读取
const ctxMenu = useContextMenu();
const ctxTarget = ref(null);

function closeCtxMenu() {
  ctxMenu.close();
  ctxTarget.value = null;
}

// ===== 右键菜单 =====
function worldToScreen(wx, wy) {
  const vt = renderer.getViewTransform();
  const cvs = canvas.value;
  return {
    x: wx * vt.scale + vt.x + cvs.clientWidth / 2,
    y: wy * vt.scale + vt.y + cvs.clientHeight / 2,
  };
}

function openContextMenu(wx, wy, target) {
  ctxTarget.value = target;
  const items = [];
  if (!target || target.type === 'galaxy') {
    items.push({ key: 'create-galaxy', label: '在此创建恒星', icon: 'plus', action: () => ctxCreateGalaxyHere(wx, wy) });
  }
  if (target?.type === 'galaxy' || target?.type === 'domain') {
    // 2026-12-26 P1：把 `node.locked` 接进右键（原先只防拖动、且只有节点详情面板能切）；
    // 现在同时防重生成（generateWorldGalaxy 的 replace 会保留 locked 节点及其子树）。
    const raw = (store.nodes || []).find(n => n.id === target.node.id);
    const lockedNow = !!(raw && raw.locked);
    items.push({
      key: 'toggle-node-lock',
      label: lockedNow ? '解锁节点（允许拖动/重生成可替换）' : '锁定节点（防拖动、重生成时保留）',
      icon: lockedNow ? 'unlock' : 'lock',
      action: ctxToggleNodeLock,
    });
    items.push({ key: 'delete-node', label: '删除该节点', icon: 'trash', danger: true, action: ctxDeleteNode });
  }
  if (target?.type === 'hyperlane') {
    items.push({
      key: 'toggle-blocked',
      label: target.hyperlane.blocked ? '恢复通行（取消阻断）' : '标记为阻断（线压暗）',
      icon: target.hyperlane.blocked ? 'unlock' : 'lock',
      action: ctxToggleHyperlaneBlocked,
    });
    items.push({ key: 'delete-cp', label: '删除控制点', icon: 'scissors', action: ctxDeleteControlPoint });
    items.push({ key: 'delete-lane', label: '删除航道', icon: 'trash', danger: true, action: ctxDeleteHyperlane });
  }
  const pos = worldToScreen(wx, wy);
  ctxMenu.open(items, pos, canvas.value?.parentElement);
}

function ctxCreateGalaxyHere(wx, wy) {
  createGalaxyAt(wx, wy);
  closeCtxMenu();
}

function ctxDeleteNode() {
  const node = ctxTarget.value?.node;
  if (node) {
    store.removeNode(node.id);
    galaxyNodes.value = galaxyNodes.value.filter(g => g.id !== node.id);
    if (selectedNodeIds.value.has(node.id)) selectedNodeIds.value.delete(node.id);
    emit('dirty', true);
    renderer.requestRender();
  }
  closeCtxMenu();
}

// 2026-12-26 P1：锁定/解锁节点（走 store.toggleNodeLock；locked 同时被 generateWorldGalaxy replace 认）
function ctxToggleNodeLock() {
  const node = ctxTarget.value?.node;
  if (node) {
    store.toggleNodeLock(node.id);
    const raw = (store.nodes || []).find(n => n.id === node.id);
    applyStableLayout();
    renderer.requestRender();
    emit('dirty', true);
    setStatus(raw && raw.locked
      ? `已锁定“${node.name}”：不能拖动，重生成星图时会保留`
      : `已解锁“${node.name}”`, 'info');
  }
  closeCtxMenu();
}

function ctxDeleteHyperlane() {
  const hl = ctxTarget.value?.hyperlane;
  if (hl) {
    store.removeHyperlane(hl.id);
    emit('dirty', true);
    renderer.requestRender();
  }
  closeCtxMenu();
}

// 2026-12-25 ① 尾巴：航道“阻断”标记（编辑入口 = 右键航道；唯一写口仍是 store.updateHyperlane → 一条 undo）。
// 取消时写 undefined（JSON 不落该键，守“空值不落盘”），不是 false。
function ctxToggleHyperlaneBlocked() {
  const hl = ctxTarget.value?.hyperlane;
  if (hl) {
    store.updateHyperlane(hl.id, { blocked: hl.blocked ? undefined : true });
    emit('dirty', true);
    renderer.requestRender();
  }
  closeCtxMenu();
}

function ctxDeleteControlPoint() {
  const hl = ctxTarget.value?.hyperlane;
  const cpIndex = ctxTarget.value?.controlPointIndex;
  if (hl && cpIndex !== undefined && hl.controlPoints && hl.controlPoints.length > 0) {
    hl.controlPoints.splice(cpIndex, 1);
    store.updateHyperlane(hl.id, { controlPoints: hl.controlPoints });
    emit('dirty', true);
    renderer.requestRender();
  }
  closeCtxMenu();
}

// U2: 适配全部 —— 以**银河画幅**（含银河盘与四周深空余量）适屏，而不是只框住节点包围盒：
// 群星 `星域视图1` 的远景是“整片银河盘 + 外面一圈纯黑深空”，节点贴边会让盘被裁掉。
function fitAllGalaxy() {
  const f = galaxyFrame(domainNodes, galaxyNodes.value);
  renderer.fitView({
    minX: f.cx - f.radius, maxX: f.cx + f.radius,
    minY: f.cy - f.radius, maxY: f.cy + f.radius,
  }, 0.02);
}

// ===== 框选状态 =====
let isBoxSelecting = false;
let boxSelectStart = { x: 0, y: 0 };
let boxSelectEnd = { x: 0, y: 0 };
let isDraggingMultiple = false;
let dragMultipleStart = { x: 0, y: 0 };
// 正在被拖动的星域 id（拖动期让布局认它的实时坐标 —— 见 applyStableLayout 的注释）
let draggingDomainId = null;

// ===== 航道编辑状态 =====
const editMode = ref(false);
// ===== 视图框（2026-12-31 · EU4 式）：只切换 势力／星域；其他显示开关各归各位 =====
const viewMode = ref('faction');           // 'faction' 势力视图（默认） | 'domain' 星域视图（只边界线 + 名字，不填色）
const showLegend = ref(true);
const showLanes = ref(true);
const showStarNames = ref(true);
function setViewMode(mode) {
  if (mode !== 'faction' && mode !== 'domain') return;
  viewMode.value = mode;
  renderer.requestRender();
  setStatus(mode === 'domain' ? '星域视图：只看星域边界线 + 名字（不填色）' : '势力视图：按星系归属聚合的势力版图', 'info');
}
// 浏览态的拖拽语义：'pan'（默认，防误触）/ 'move'（拖恒星改坐标）。
// 与 SystemView / SystemDetailView 同一套语义（那两处早就有，只有这里漏了 ——
// 而提示文案却一直写着"拖拽恒星编辑坐标"，属"文案承诺了不存在的能力"）。
const interactionMode = ref('pan');

// ===== 2026-12-26 P1-A · 星域笔刷涂成员（问卷 sitian-星系编辑器P1-20261226 · S2 选 A）=====
// 选一个目标星域 → 在星域图上按住拖，划过的恒星系归到它（松手 = 一条 undo，走 store.reparentNodesBatch）
const brushOn = ref(false);
const brushTargetId = ref('');
let isBrushing = false;
let brushIds = new Set();
const BRUSH_RADIUS_PX = 18;   // 笔刷半径（屏幕像素 → 世界半径 = px / scale）
function brushAddAt(wx, wy) {
  const scale = renderer.viewTransform.scale || 1;
  const r = BRUSH_RADIUS_PX / scale;
  let added = false;
  for (const g of galaxyNodes.value) {
    if (brushIds.has(g.id)) continue;
    if (Math.hypot(g.x - wx, g.y - wy) <= r) { brushIds.add(g.id); added = true; }
  }
  return added;
}
function toggleBrush() {
  brushOn.value = !brushOn.value;
  isBrushing = false;
  brushIds = new Set();
  if (brushOn.value) { factionBrushOn.value = false; isFactionBrushing = false; factionBrushIds = new Set(); }
  if (brushOn.value && !brushTargetId.value && props.domains.length) brushTargetId.value = props.domains[0].id;
  setStatus(brushOn.value
    ? '星域笔刷：先在“涂到…”选目标星域，再按住拖 —— 划过的恒星系归到它（松手一条 undo）'
    : '已退出星域笔刷', 'info');
  renderer.requestRender();
}

// ===== 2026-12-31 · 势力笔刷（编辑态）：按住拖划过恒星系 → 松手一条 undo 改星系 faction =====
const factionBrushOn = ref(false);
const factionBrushTarget = ref('__unowned__');
let isFactionBrushing = false;
let factionBrushIds = new Set();
function factionBrushAddAt(wx, wy) {
  const scale = renderer.viewTransform.scale || 1;
  const r = BRUSH_RADIUS_PX / scale;
  let added = false;
  for (const g of galaxyNodes.value) {
    if (factionBrushIds.has(g.id)) continue;
    if (Math.hypot(g.x - wx, g.y - wy) <= r) { factionBrushIds.add(g.id); added = true; }
  }
  return added;
}
function toggleFactionBrush() {
  factionBrushOn.value = !factionBrushOn.value;
  isFactionBrushing = false;
  factionBrushIds = new Set();
  if (factionBrushOn.value) {
    brushOn.value = false; isBrushing = false; brushIds = new Set();
    const names = factionEntries.value.map(f => f.name);
    if (!names.includes(factionBrushTarget.value)) factionBrushTarget.value = names.length ? names[0] : '__unowned__';
  }
  setStatus(factionBrushOn.value
    ? '势力笔刷：先在“涂到…”选势力（或无主），再按住拖 —— 划过的恒星系改势力归属（松手一条 undo）'
    : '已退出势力笔刷', 'info');
  renderer.requestRender();
}
function applyFactionBrush(ids, targetRaw) {
  const name = targetRaw === '__unowned__' ? '' : String(targetRaw || '');
  const res = store.setGalaxyFactionBatch(ids, name);
  if (res && res.ok) {
    applyStableLayout();
    renderer.requestRender();
    emit('dirty', true);
    setStatus(name ? `势力笔刷：${res.moved} 颗恒星归“${name}” —— Ctrl+Z 可撤回` : `势力笔刷：${res.moved} 颗恒星改回无主 —— Ctrl+Z 可撤回`, 'info');
  } else if (res) {
    setStatus(res.reason || '势力笔刷没有改动任何恒星', 'warn');
  }
  return res;
}
let dragSourceNode = null;
let dragMousePos = { x: 0, y: 0 };
let hoveredHyperlane = null;
let targetNode = null;
const nextHyperlaneType = ref('local');
const filterPanelOpen = ref(false);
// ===== 星图专题模式（G4 · 2026-12-30）=====
// 按什么上色：默认（势力色）/ 恒星类型（光谱）/ 航道度 / 星域规模。
// 只覆盖星点的归属色（光晕底衬 + 归属细环），不改数据、不改导出、默认 '' 时与旧图逐像素一致。
const GALAXY_THEMES = [
  { key: '', label: '默认（势力色）' },
  { key: 'spectral', label: '恒星类型' },
  { key: 'degree', label: '航道度' },
  { key: 'domain', label: '星域规模' },
];
const galaxyTheme = ref('');
// ===== 星图体检（2026-12-29 · 其他建议卡 ③）=====
// 把星图工坊 8 格指标的口径用到**已建成的星图**上，再点名 孤立星 / 无主星域 / 重叠。
// 纯计算在 utils/galaxyCheckup.js（单测 scripts/tests/unit/test_galaxy_checkup.js）。
const checkupPanelOpen = ref(false);
const checkupPlanetCount = computed(() => {
  const set = new Set(galaxyNodes.value.map((g) => g.id));
  return (store.nodes || []).filter((n) => n.layer === 'planet' && set.has(n.parentId)).length;
});
const checkup = computed(() => computeGalaxyCheckup({
  domains: props.domains || [],
  galaxies: galaxyNodes.value,
  hyperlanes: store.hyperlanes || [],
  planetCount: checkupPlanetCount.value,
  minDistance: Number(props.world && props.world.genParams && props.world.genParams.minDistance) || undefined,
}));
const checkupCells = computed(() => {
  const c = checkup.value;
  return [
    { label: '星域', value: c.domainCount },
    { label: '恒星', value: c.starCount },
    { label: '行星', value: c.planetCount },
    { label: '航道', value: c.laneCount },
    { label: '重叠对', value: c.overlapPairs },
    { label: '平均度', value: Number.isFinite(c.avgDegree) ? c.avgDegree.toFixed(2) : '—' },
    { label: '最大度', value: c.maxDegree },
    { label: '连通分量', value: c.components },
  ];
});
function focusCheckupIssue(it) {
  if (!it || !it.id) return;
  const g = galaxyNodes.value.find((x) => x.id === it.id);
  if (g) { renderer.focusOn(g.x, g.y, 1.5); showFocusHighlight(g); return; }
  const d = domainNodes.find((x) => x.id === it.id);
  if (d) { renderer.focusOn(d.x, d.y, 1.2); showFocusHighlight(d); }
}
// ===== 星图工坊页（2026-12-27）：独立页（参数 + 同源预览 + 指标），不再在画布上浮 248px 生成器面板 =====
const workshopPageOpen = ref(false);
/** 编辑态“星域（N）”展开的星域列表（改名 / 颜色 / 移除） */
const domainListOpen = ref(false);
const layerFilter = ref([]);
const tagFilter = ref([]);
const factionColorOverrides = ref({});
let draggedHyperlaneMidpoint = null;
let draggedControlPoint = null;

// ===== 可用过滤选项 =====
const availableFilterLayers = computed(() => {
  const layers = new Set();
  galaxyNodes.value.forEach(g => { if (g.layer) layers.add(g.layer); });
  return Array.from(layers).sort();
});

const availableFilterTags = computed(() => {
  const tags = new Set();
  galaxyNodes.value.forEach(g => (g.tags || []).forEach(t => tags.add(t)));
  return Array.from(tags).sort();
});

const layerLabels = {
  world: '世界', star_domain: '星域', galaxy: '星系', star: '恒星',
  planet: '行星', moon: '卫星', region: '区域', city: '城市',
  town: '城镇', village: '村庄', facility: '设施', location: '地点', unknown: '未知'
};

// ===== 过滤后的节点列表 =====
const filteredGalaxyNodes = computed(() => {
  return galaxyNodes.value.filter(g => {
    if (layerFilter.value.length > 0 && !layerFilter.value.includes(g.layer)) return false;
    if (tagFilter.value.length > 0 && !tagFilter.value.some(t => g.tags?.includes(t))) return false;
    return true;
  });
});

// ===== G4（2026-12-30）：千星帧预算 —— 每帧重算的三张派生表改 computed 缓存 =====
// 1000 星实测（probe_galaxy_frames.py）：starTypeMap 1.06ms / degreeMap 0.52ms / planetParents 0.22ms
// 每帧白算；它们只依赖 store.nodes / store.hyperlanes / store.planets —— 变了才重算。
const galaxyDegreeMap = computed(() => hyperlaneDegreeMap());
const galaxyPlanetParents = computed(() => new Set((store.planets || []).map(p => p.parentId).filter(Boolean)));
const galaxyStarTypeMap = computed(() => starTypeBySystemMap(store.nodes));

// ===== 势力边界编辑 =====
// ⚠️ `getBorderPoints`（读覆盖点）已删：读取现在由 `utils/galaxyLayout.js#factionBorders` 统一做
//    （`overrides` 传进去），组件里再留一个读口就是第二份口径。

/**
 * 提交边界覆盖点 —— **必须走 store 的唯一写口**（§2026-10-18 第十一修）。
 *
 * 旧写法是 `store.domainBorderOverrides[domainId] = points`（组件直接改 store 的 ref）：
 * 没有闸门、没有 undo —— 只读态拖顶点会**静默改内存**（看着生效，保存时才被拒），而且撤不回来。
 * 现在 `setDomainBorderPoints` 里有 `guardWrite` + `execute`（一条 undo），被拒时返回 null。
 * @param {boolean} [preview] 拖动期的起始快照（过闸门但不进 undo 栈，见 store 里该函数的注释）
 * @returns {boolean} 是否真的写入（false = 被拒/参数非法）
 */
function setBorderPoints(domainId, points, preview) {
  const r = store.setDomainBorderPoints(domainId, points, preview ? { preview: true } : undefined);
  if (!r) {
    setStatus('编辑势力边界被拒：当前是只读态（打开项目后可编辑）', 'warn');
    return false;
  }
  return true;
}

// ===== 势力边界编辑状态 =====
const editingBoundary = ref(null);
const hoveredBoundaryVertex = ref(null);

// ===== 时间 =====
let animationTime = 0;

// ===== 势力颜色 =====
// ⚠️ `FACTION_COLORS` / `getFactionColor` 现在只有一份实现（`utils/galaxyLayout.js`），
//    import 在上面 —— 本组件与“导出 PNG(全图)”共用它（原先两处各有一份同形表）。

// ===== 势力配色 / 名单（2026-12-31 重做）=====
// 势力归属只记在星系节点 `faction`（可空 = 无主，不染色）；颜色一处定义：世界节点 `factionPalette`。
// factionColorOverrides 只是拖动色板时的运行期预览（按势力名存），真相在 store.setFactionColor。
const factionPalette = computed(() => {
  const w = props.world || (store.nodes || []).find(n => n.id === (props.world && props.world.id));
  const pal = w && w.factionPalette;
  return pal && typeof pal === 'object' && !Array.isArray(pal) ? pal : {};
});
const effectivePalette = computed(() => ({ ...factionPalette.value, ...factionColorOverrides.value }));
function factionColorOf(name) {
  const nm = typeof name === 'string' ? name.trim() : '';
  if (!nm) return '';
  const ov = factionColorOverrides.value[nm];
  if (ov) return ov;
  return resolveFactionColor(nm, factionPalette.value);
}
const factionEntries = computed(() => {
  const pal = factionPalette.value;
  const names = [];
  const seen = new Set();
  for (const n of Object.keys(pal)) { if (n && !seen.has(n)) { seen.add(n); names.push(n); } }
  const counts = new Map();
  // 2026-12-31：只数当前世界的星系（`galaxyNodes` 是 layoutGalaxies 按当前世界星域过滤后的结果）——
  // `props.galaxies` 是 store 全世界的星系（多世界项目里会把别世界的势力/无主也塞进图例，已复现）。
  for (const g of galaxyNodes.value || []) {
    const f = typeof g.faction === 'string' ? g.faction.trim() : '';
    if (!f) continue;
    counts.set(f, (counts.get(f) || 0) + 1);
    if (!seen.has(f)) { seen.add(f); names.push(f); }
  }
  return names.map(name => ({ name, color: factionColorOf(name), count: counts.get(name) || 0 }));
});
const unownedCount = computed(() => (galaxyNodes.value || []).filter(g => !(typeof g.faction === 'string' && g.faction.trim())).length);

// 星域边界线颜色（星域视图用）：默认中性冰蓝 #8fb8e8；允许在编辑态按星域自定义（存 domainColor）。
// domainColorOverrides 只是拖动取色器时的运行期预览（按星域 id 存），真相在 store.setDomainColor。
const domainColorOverrides = ref({});
/** 星域当前线色（星域列表色块 / 星域视图细线 / 鹰眼共用；与势力配色彻底分家） */
function resolveDomainColor(domain) {
  if (!domain) return DOMAIN_LINE_COLOR;
  const ov = domainColorOverrides.value[domain.id];
  return ov || resolveDomainLineColor(domain);
}
function previewDomainColor(domain, color) {
  if (!domain) return;
  domainColorOverrides.value = { ...domainColorOverrides.value, [domain.id]: color };
  renderer.requestRender();
}
function commitDomainColor(domain, color) {
  if (!domain) return;
  const r = store.setDomainColor(domain.id, color);
  if (!r || !r.ok) { setStatus((r && r.reason) || '改星域颜色没生效', 'warn'); return; }
  const ov = { ...domainColorOverrides.value }; delete ov[domain.id]; domainColorOverrides.value = ov;
  renderer.requestRender(); emit('dirty', true);
  setStatus(`星域“${domain.name}”边界色已更新（默认冰蓝可随时改回；Ctrl+Z 可撤销）`, 'info');
}

/** 预览（`input` 事件，频繁）：只改内存 + 重排 + 重绘，**不落库、不进 undo** */
function previewFactionColor(f, color) {
  if (!f) return;
  factionColorOverrides.value = { ...factionColorOverrides.value, [f.name]: color };
  applyStableLayout();
  renderer.requestRender();
}
function commitFactionColor(f, color) {
  if (!f || !props.world) return;
  const r = store.setFactionColor(props.world.id, f.name, color);
  if (!r || !r.ok) { setStatus((r && r.reason) || '改势力颜色没生效', 'warn'); return; }
  const ov = { ...factionColorOverrides.value }; delete ov[f.name]; factionColorOverrides.value = ov;
  applyStableLayout(); renderer.requestRender(); emit('dirty', true);
  setStatus(`势力“${f.name}”配色已更新（一次 Ctrl+Z 可撤销）`, 'info');
}
const newFactionName = ref('');
function commitAddFaction() {
  if (!props.world) return;
  const name = String(newFactionName.value || '').trim();
  if (!name) return;
  const r = store.addFaction(props.world.id, name);
  if (!r || !r.ok) { setStatus((r && r.reason) || '新增势力失败', 'warn'); return; }
  newFactionName.value = '';
  applyStableLayout(); renderer.requestRender(); emit('dirty', true);
  setStatus(`已新增势力“${name}”：用势力笔刷把星系涂给它`, 'info');
}
function commitFactionRename(f, ev) {
  if (!f || !props.world) return;
  const input = ev && ev.target;
  const next = String(input ? input.value : '').trim();
  if (next === f.name) return;
  const r = store.renameFaction(props.world.id, f.name, next);
  if (!r || !r.ok) { if (input) input.value = f.name; setStatus((r && r.reason) || '势力改名没生效', 'warn'); return; }
  applyStableLayout(); renderer.requestRender(); emit('dirty', true);
  setStatus(`势力已改名为“${next}”（一次 Ctrl+Z 可撤销）`, 'info');
}
function commitRemoveFaction(f) {
  if (!f || !props.world) return;
  const r = store.removeFaction(props.world.id, f.name);
  if (!r || !r.ok) { setStatus((r && r.reason) || '移除势力没生效', 'warn'); return; }
  applyStableLayout(); renderer.requestRender(); emit('dirty', true);
  setStatus(`已移除势力“${f.name}”，${r.unowned || 0} 颗星系改回无主（可撤销）`, 'info');
}

// ===== 布局计算 =====
// 具体数学在 `utils/galaxyLayout.js`（与“导出 PNG(全图)”共用同一份 —— §bug 导出与画布不同源）。
// 本函数只负责：把"当前组件的输入"喂进去 + 把结果存进组件的布局副本。
function applyStableLayout() {
  // 星域：只有 `userMoved`（或正在拖动）才采信 `coordinate`——遗留 coordinate 会让老项目全部错位（§bug3）
  domainNodes = layoutDomains(props.domains, {
    draggingId: draggingDomainId,
    overrides: factionColorOverrides.value,
  });

  // 星系：按 parentId 一次分组摆进各自星域（O(n)；原先每星系 filter 是 O(n²)）
  galaxyNodes.value = layoutGalaxies(props.galaxies, domainNodes, { factionPalette: effectivePalette.value });
}

// ===== 星域（行政）边界：星域视图只画细线 + 名字，不填色 =====
// 同样走共享实现：**星系数 < 3 的星域也必须画**（导出原先在这里 `continue` → 星域凭空消失）
function computeDomainBorders() {
  return domainBorders({
    domainNodes,
    galaxyNodes: galaxyNodes.value,
    overrides: store.domainBorderOverrides,
  });
}

// ===== 势力版图（2026-12-31 · 按星系归属聚合；无主星系不进任何势力 → 无色块）=====
const _factionTerritoryCache = { key: '', list: [] };
function computeFactionTerritories() {
  const g = galaxyNodes.value;
  const pal = effectivePalette.value;
  const key = g.map(n => `${n.id}:${n.faction || ''}@${Math.round(n.x)},${Math.round(n.y)}`).join('|')
    + '##' + Object.entries(pal).map(([k, v]) => `${k}=${v}`).join(',');
  if (_factionTerritoryCache.key === key) return _factionTerritoryCache.list;
  const list = factionTerritories({
    galaxyNodes: g,
    domainNodes,
    factionPalette: pal,
    colorOf: (name) => factionColorOf(name),
  });
  _factionTerritoryCache.key = key;
  _factionTerritoryCache.list = list;
  return list;
}

// ===== 布局计算（旧实现已删：数学搬进 utils/galaxyLayout.js，见上）=====
void 0;

// ===== 命中测试 =====
function hitTest(wx, wy) {
  if (!layers.isVisible('domain', 'nodes')) return null;
  
  const nodes = filteredGalaxyNodes.value;
  for (const galaxy of nodes) {
    const dx = wx - galaxy.x;
    const dy = wy - galaxy.y;
    if (dx * dx + dy * dy < 16 * 16) return { type: 'galaxy', node: galaxy };
  }
  
  // 星域名称标签命中（非编辑模式）→ 点击在星域地图上聚焦该星域（2026-12-26 起域内 2D 已删）
  // 2026-12-26：命中框走共享 `domainLabelBox`（与画出来的徽标+白字同口径）；近景不画星域名也不可点。
  if (!editMode.value) {
    const scale = renderer.getViewTransform().scale;
    const lod = Math.min(1, Math.max(0, (scale - 0.3) / 0.7));
    if (viewMode.value === 'domain' && lod < DOMAIN_LABEL_MAX_LOD) {
      for (const border of computeDomainBorders()) {
        if (border.points.length < 3) continue;
        const box = domainLabelBox(border, { scale });
        if (wx >= box.x1 && wx <= box.x2 && wy >= box.y1 && wy <= box.y2) {
          const d = domainNodes.find(dd => dd.id === border.domainId);
          if (d) return { type: 'domain-label', node: d };
        }
      }
    }
    // 2026-12-26：移动工具下整片领土都算星域手柄（星域名现在画在腹地锚点、不一定是领土几何中心，
    // 只认小字框会导致“拖领土中心拖不动”）。拖手模式保持原语义（点领土 = 点空白）。
    if (interactionMode.value === 'move') {
      for (const border of computeDomainBorders()) {
        if (border.points.length >= 3 && pointInPolygon(wx, wy, border.points)) {
          const d = domainNodes.find(dd => dd.id === border.domainId);
          if (d) return { type: 'domain', node: d, border };
        }
      }
    }
  }

  if (editMode.value) {
    const borders = computeDomainBorders();
    // 命中半径一律**屏幕恒定**（÷scale）：软轮廓的手柄在远景只有几个像素，
    // 用固定的 12 世界单位会出现“看得见的点拖不动、看不见的地方反而拖得动”。
    const scale = renderer.getViewTransform().scale || 1;
    const hitR = 12 / Math.max(0.2, scale);
    for (const border of borders) {
      for (let i = 0; i < border.points.length; i++) {
        const p = border.points[i];
        const dx = wx - p.x;
        const dy = wy - p.y;
        if (dx * dx + dy * dy < hitR * hitR) {
          return { type: 'boundary-vertex', border, vertexIndex: i };
        }
      }
    }
    // 软轮廓（场派生、用户还没接管）：**点在边界线上**也算命中 —— 以最近的手柄接管。
    // 没有这条，14 个稀疏手柄里必须先精确点中一个才能开始改边界（旧凸包 5~10 点时代的老问题）。
    const lineR = 8 / Math.max(0.2, scale);
    for (const border of borders) {
      if (!border.soft) continue;
      const loop = border.loops && border.loops.length ? border.loops[0] : border.points;
      if (distanceToLoop(loop, wx, wy) > lineR) continue;
      let bi = 0;
      let bd = Infinity;
      border.points.forEach((p, i) => {
        const d = Math.hypot(p.x - wx, p.y - wy);
        if (d < bd) { bd = d; bi = i; }
      });
      return { type: 'boundary-vertex', border, vertexIndex: bi, soft: true };
    }
    // 🔴 星域本身必须**可命中**（§bug5）：`domain-label` 那条分支被 `!editMode` 门控，
    //    而编辑模式下又只判边界顶点 → 星域在编辑模式里"看得见、点不到"，
    //    连带 `type === 'domain'` 的四处消费（锁定判断 / 选中 / 右键目标 / 删除菜单项）**全是死代码**。
    //    这里按"点落在势力边界多边形内"补一条 → 四处一起复活。
    for (const border of borders) {
      if (border.points.length >= 3 && pointInPolygon(wx, wy, border.points)) {
        const d = domainNodes.find(dd => dd.id === border.domainId);
        if (d) return { type: 'domain', node: d, border };
      }
    }
  }
  
  return null;
}

/**
 * 点是否在多边形内（射线法；边界上的点按内处理）。
 * ⚠️ 只读几何判定、只用于命中：星域边界是凸包或用户覆盖点（几十个点），
 *    与 `utils/coastline.js#pointInRing` 同法；这里不参与任何数据写入。
 */
function pointInPolygon(x, y, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const xi = points[i].x, yi = points[i].y;
    const xj = points[j].x, yj = points[j].y;
    if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

// ===== 当前视图可见航道 =====
// 注意：不能依赖 store.currentDomainHyperlanes —— 它在 domain 视图下 currentDomain 为 null 时返回空数组，
// 导致首次进入星域总览不显示任何航道（用户需离开再回来才显示）。
// 这里直接基于本视图的 galaxyNodes 过滤：两端节点都在当前视图内才显示。
const visibleHyperlanes = computed(() => {
  const ids = new Set(galaxyNodes.value.map(g => g.id));
  return store.hyperlanes.filter(h => ids.has(h.fromId) && ids.has(h.toId));
});

/**
 * **真正画出来的**航道（2026-11-02 稀疏化）。
 * 画与命中必须用同一份 —— 否则“看得见的点不到 / 看不见的反而点得到”。
 * 稀疏化只改渲染，不改 `store.hyperlanes`（数据一条不删）。
 */
const _laneCache = { key: '', list: [] };
const _EMPTY_LANES = [];
function hyperlanesToDraw() {
  const vt = renderer.getViewTransform();
  const scale = vt.scale || 1;
  const lod = Math.min(1, Math.max(0, (scale - 0.3) / 0.7));
  // 远景整批不画（群星全景没有连接线）。画与命中吃同一份，所以这里返回空 → 点也点不到。
  if (!lanesVisibleAt(lod, { editMode: editMode.value, hovered: !!hoveredHyperlane })) return _EMPTY_LANES;
  // 远景但悬停了一条：**只画那一条** —— 否则一碰鼠标，整张网突然抖出来（实测 15 条）。
  if (!editMode.value && lod < LANE_FAR_LOD && hoveredHyperlane) {
    return visibleHyperlanes.value.filter(h => h.id === hoveredHyperlane);
  }
  const key = `${Math.round(scale * 100)}:${editMode.value}:${store.hyperlanes.length}:${hoveredHyperlane}:${visibleHyperlanes.value.length}`;
  if (_laneCache.key === key) return _laneCache.list;
  const list = sparsifyHyperlanes(visibleHyperlanes.value, {
    nodeById: new Map(galaxyNodes.value.map(g => [g.id, g])),
    domainOf: new Map(galaxyNodes.value.map(g => [g.id, g.domainId])),
    lod,
    editMode: editMode.value,
    pinned: new Set(hoveredHyperlane ? [hoveredHyperlane] : []),
  });
  _laneCache.key = key;
  _laneCache.list = list;
  return list;
}

function hitTestHyperlane(wx, wy) {
  const hyperlanes = hyperlanesToDraw();
  const nodeMap = new Map(galaxyNodes.value.map(g => [g.id, g]));
  
  let closest = null;
  let closestDist = 10;
  
  for (const h of hyperlanes) {
    const from = nodeMap.get(h.fromId);
    const to = nodeMap.get(h.toId);
    if (!from || !to) continue;
    
    if (editMode.value && h.controlPoints && h.controlPoints.length > 0) {
      for (let i = 0; i < h.controlPoints.length; i++) {
        const cp = h.controlPoints[i];
        const dx = wx - cp.x;
        const dy = wy - cp.y;
        if (dx * dx + dy * dy < 10 * 10) {
          return { hyperlane: h, controlPointIndex: i };
        }
      }
    }
    
    const dist = pointToSegmentDist(wx, wy, from.x, from.y, to.x, to.y);
    if (dist < closestDist) {
      closestDist = dist;
      closest = { hyperlane: h };
    }
  }
  return closest;
}

function getHyperlaneMidpoint(h) {
  const nodeMap = new Map(galaxyNodes.value.map(g => [g.id, g]));
  const from = nodeMap.get(h.fromId);
  const to = nodeMap.get(h.toId);
  if (!from || !to) return null;
  return { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
}

function pointToSegmentDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const closestX = x1 + t * dx;
  const closestY = y1 + t * dy;
  return Math.hypot(px - closestX, py - closestY);
}

// ===== 绘制逻辑 =====
function onRender(ctx, w, h) {
  const scale = renderer.getViewTransform().scale;
  const lod = Math.min(1, Math.max(0, (scale - 0.3) / 0.7));
  animationTime = performance.now() / 1000;
  
  drawStarfield(ctx, w, h);
  
  if (layers.isVisible('domain', 'background')) {
    if (viewMode.value === 'domain') drawDomainView(ctx, lod);
    else drawFactionView(ctx, lod);
  }
  // 星云层（V5）：挪到领土填充之上（填充 42% 近黑会把压在底下的星云吃掉），仍压在航道 / 星点之下
  drawSkyNebulas(ctx);
  
  if (showLanes.value && layers.isVisible('domain', 'hyperlanes')) {
    drawHyperlanes(ctx);
  }
  
  if (layers.isVisible('domain', 'nodes')) {
    drawGalaxyNodes(ctx, lod);
  }
  
  if (layers.isVisible('domain', 'editHelpers')) {
    drawDragPreview(ctx);
    drawBoundaryEditHelpers(ctx);
    drawBoxSelect(ctx);
  }
  
  // 绘制选中节点高亮
  drawSelectedNodes(ctx);

  // 绘制定位高亮
  if (focusHighlightNode) {
    drawFocusHighlight(ctx, focusHighlightNode);
  }
}

// ===== 背景 =====
// 2026-12-26：银河背景改成“深空底 + 跟着布局走的银河盘（旋臂密星 + 亮核 + 尘带）”。
// 画幅来自共享 `galaxyFrame`（与领土边界 / 适屏 / 导出同一份）；先铺满可见视口的纯深空，再画银河盘方形。
function drawStarfield(ctx, w, h) {
  // 按**世界 id** 派生种子（同世界恒同、换世界换一片），与 App 的“导出 PNG(全图)”同源。
  const vt = renderer.getViewTransform();
  const scale = vt.scale || 1;
  const hw = (w || 1) / 2 / scale;
  const hh = (h || 1) / 2 / scale;
  const cx = -vt.x / scale;
  const cy = -vt.y / scale;
  const frame = galaxyFrame(domainNodes, galaxyNodes.value);
  // 放大后压暗底图，远景保持满亮度让旋臂读得出来
  // V5：近景 0.30 → 0.50（原先压得太黑，背景盘形态在近景完全读不到）
  const dim = scale >= 1.0 ? 0.50 : scale >= 0.75 ? 0.58 : scale >= 0.5 ? 0.68 : 1;
  const rect = { x: cx - hw, y: cy - hh, w: hw * 2, h: hh * 2 };
  const seed = skySeedFor(props.world && props.world.id);
  // V5：背景盘随生成器形态（椭圆 / 环带 / 棒旋 / 星爆 / 车轮 / 轮辐…）
  const gp = (props.world && props.world.genParams) || {};
  paintGalaxySky(ctx, rect, {
    seed,
    frame,
    dim,
    shape: gp.shape,
    arms: gp.arms,
  });
  _skyLayer = { rect, frame, dim, seed };
}
let _skyLayer = null;
// 星云层（G4，V5 起改在领土填充之后画）：盘内 1~2 团可读星云（同 seed 恒同）
function drawSkyNebulas(ctx) {
  if (!_skyLayer) return;
  paintGalaxyNebulas(ctx, _skyLayer.rect, { seed: _skyLayer.seed, frame: _skyLayer.frame, dim: _skyLayer.dim });
}
// ===== 势力视图（2026-12-31）：半透明亮块 + 粗边界带 + 势力名；无主星系不进任何势力 → 无色块 =====
function drawFactionView(ctx, lod) {
  paintFactionTerritories(ctx, computeFactionTerritories(), {
    scale: renderer.getViewTransform().scale,
    isDark: currentTheme.value !== 'light',
    lod,
    labelAlpha: 1,
  });
}
// ===== 星域视图（2026-12-31）：只有边界线 + 星域名，不填色、不画徽标 =====
function drawDomainView(ctx, lod) {
  const borders = computeDomainBorders().map(b => ({
    ...b,
    color: resolveDomainColor(domainNodes.find(d => d.id === b.domainId)),
  }));
  paintDomainBorders(ctx, borders, {
    scale: renderer.getViewTransform().scale,
    isDark: currentTheme.value !== 'light',
    lod,
    editingId: editingBoundary.value?.domainId || null,
    hoveredId: hoveredBoundaryVertex.value?.domainId || null,
    labelAlpha: 1,
    fill: false,
    emblem: false,
  });
}

// ===== 航道（静态线段：无阴影、无动画，保证性能与对比度） =====
function drawHyperlanes(ctx) {
  const hyperlanes = hyperlanesToDraw();
  const nodeMap = new Map(galaxyNodes.value.map(g => [g.id, g]));

  // 批次C2：视口裁剪——端点+控制点的包围盒与视口不相交的航道整条跳过
  // （bezier/quadratic 曲线必在控制点凸包内，此测试不会漏画穿屏曲线）
  const vt = renderer.getViewTransform();
  const lod = Math.min(1, Math.max(0, ((vt.scale || 1) - 0.3) / 0.7));
  // 2026-12-30 V6：千星（≥400 星）近景航道密 —— 线宽 / 亮度再降一档（悬停那条仍满亮度）
  const denseLanes = galaxyNodes.value.length >= 400;
  const cvs = canvas.value;
  let vp = null;
  if (cvs) {
    const hw = cvs.clientWidth / 2 / vt.scale;
    const hh = cvs.clientHeight / 2 / vt.scale;
    const cx = -vt.x / vt.scale;
    const cy = -vt.y / vt.scale;
    vp = { minX: cx - hw, minY: cy - hh, maxX: cx + hw, maxY: cy + hh };
  }

  // 2026-12-31（性能）：全图档（scale<0.5、非编辑、无悬停）把航道按 (颜色|线宽|虚线) 分组，
  // 每组一条 Path 一次 stroke —— 与逐条画同像素口径（同一份 hyperlaneColor / hyperlaneStroke /
  // laneAlpha 0.62 / 屏幕恒定线宽），只省掉 1000 次 beginPath+stroke 的固定开销。
  // 实测（probe_galaxy_frames 1000 星）：fit 平移帧 26.6ms → 见本轮读数。
  if (vt.scale < 0.5 && !editMode.value && !hoveredHyperlane) {
    const px = 1 / (vt.scale || 1);
    const groups = new Map();
    for (const h of hyperlanes) {
      const from = nodeMap.get(h.fromId);
      const to = nodeMap.get(h.toId);
      if (!from || !to) continue;
      const color = hyperlaneColor(h, { isDark: true, hovered: false });
      const stroke = hyperlaneStroke(h, { hovered: false });
      const lineWidth = stroke.width * (denseLanes ? 0.78 : 1);
      const dash = stroke.dash;
      const key = `${color}|${lineWidth}|${dash ? dash.join(',') : ''}`;
      let g = groups.get(key);
      if (!g) { g = { color, lineWidth, dash, segs: [] }; groups.set(key, g); }
      g.segs.push({ from, to, cps: h.controlPoints });
    }
    for (const g of groups.values()) {
      ctx.save();
      ctx.strokeStyle = g.color;
      ctx.globalAlpha = 0.62;
      ctx.lineWidth = g.lineWidth * px;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (g.dash) ctx.setLineDash(g.dash.map(d => d * px));
      ctx.beginPath();
      for (const s of g.segs) {
        ctx.moveTo(s.from.x, s.from.y);
        if (s.cps && s.cps.length === 1) {
          ctx.quadraticCurveTo(s.cps[0].x, s.cps[0].y, s.to.x, s.to.y);
        } else if (s.cps && s.cps.length >= 2) {
          ctx.bezierCurveTo(s.cps[0].x, s.cps[0].y, s.cps[1].x, s.cps[1].y, s.to.x, s.to.y);
        } else {
          ctx.lineTo(s.to.x, s.to.y);
        }
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
    return;
  }

  hyperlanes.forEach(h => {
    const from = nodeMap.get(h.fromId);
    const to = nodeMap.get(h.toId);
    if (!from || !to) return;

    if (vp && h.controlPoints?.length) {
      let minX = Math.min(from.x, to.x), maxX = Math.max(from.x, to.x);
      let minY = Math.min(from.y, to.y), maxY = Math.max(from.y, to.y);
      for (const cp of h.controlPoints) {
        if (cp.x < minX) minX = cp.x;
        if (cp.x > maxX) maxX = cp.x;
        if (cp.y < minY) minY = cp.y;
        if (cp.y > maxY) maxY = cp.y;
      }
      if (maxX < vp.minX || minX > vp.maxX || maxY < vp.minY || minY > vp.maxY) return;
    } else if (vp) {
      if ((from.x < vp.minX && to.x < vp.minX) || (from.x > vp.maxX && to.x > vp.maxX)
        || (from.y < vp.minY && to.y < vp.minY) || (from.y > vp.maxY && to.y > vp.maxY)) return;
    }

    const isHovered = hoveredHyperlane === h.id;
    
    // 单层静态样式：类型区分靠颜色 + 虚线样式，hover 提亮加粗
    // ⚠️ 颜色取自 `utils/galaxyLayout.js` 的 `hyperlaneColor`、线型取自 `hyperlaneStroke`（**唯一实现**）——
    //    导出 PNG(全图) 也调这两份，否则"画布 4 类 / 导出 3 类"（§bug 导出与画布不同源）
    const color = hyperlaneColor(h, { isDark: true, hovered: isHovered });
    // 线宽收细（2026-11-01）：原先跨域线 2px 紫虚线在远景把整幅图铺成"紫色乱麻"（原型 README 点名过的病）。
    // 2026-12-25：线宽/虚线改走共享 `hyperlaneStroke`（普通航道 = 实线、贸易路线 = 细虚线，画布与导出同一份）。
    const stroke = hyperlaneStroke(h, { hovered: isHovered });
    const lineWidth = stroke.width * (denseLanes && !isHovered ? 0.78 : 1);
    const dash = stroke.dash;
    // 远景再压一档透明度：`scale < 0.5` 时线是背景，不该比星还抢眼
    const laneAlpha = isHovered ? 1 : vt.scale < 0.5 ? 0.62 : denseLanes ? 0.78 : 1;
    
    // 🔴 线宽/虚线一律**屏幕像素 ÷ scale**（原型口径“缩放不变粗”）：
    //    旧实现写死世界单位 → 放大后航道变成粗管子、缩小后细到看不见。
    const px = 1 / (vt.scale || 1);
    ctx.save();
    // 光晕底衬（原型做法：单独一条更宽的半透明线，比 shadowBlur 便宜得多）——
    // 2026-12-31：全图档（scale<0.5）不画底衬（千星全图 1062 条航道时底衬=第二遍全量描边，
    // 实测把 1000 星 fit 平移帧从 22.6ms 抬到 26.6ms）；细亮单线在全图已够读出“青蓝骨架”。
    if (vt.scale >= 0.5 || isHovered) {
      ctx.strokeStyle = color;
      ctx.globalAlpha = denseLanes && !isHovered ? 0.10 : 0.16;
      ctx.lineWidth = Math.max(1.5 * px, lineWidth * px + 3 * px);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      if (h.controlPoints && h.controlPoints.length === 1) {
        ctx.quadraticCurveTo(h.controlPoints[0].x, h.controlPoints[0].y, to.x, to.y);
      } else if (h.controlPoints && h.controlPoints.length >= 2) {
        ctx.bezierCurveTo(
          h.controlPoints[0].x, h.controlPoints[0].y,
          h.controlPoints[1].x, h.controlPoints[1].y,
          to.x, to.y
        );
      } else {
        ctx.lineTo(to.x, to.y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = laneAlpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth * px;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (dash) ctx.setLineDash(dash.map(d => d * px));
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    if (h.controlPoints && h.controlPoints.length === 1) {
      ctx.quadraticCurveTo(h.controlPoints[0].x, h.controlPoints[0].y, to.x, to.y);
    } else if (h.controlPoints && h.controlPoints.length >= 2) {
      ctx.bezierCurveTo(
        h.controlPoints[0].x, h.controlPoints[0].y,
        h.controlPoints[1].x, h.controlPoints[1].y,
        to.x, to.y
      );
    } else {
      ctx.lineTo(to.x, to.y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.restore();

    // ── 端点小圆点（2026-11-03，群星的航道两端有这么一颗点）────────────────────
    // 只在中/近景画（远景整批线都不画了，点也没意义）；直径 ≈4.4 屏幕像素、与线同色。
    // 画在**节点层之前**：恒星会盖住半个点 —— 正是要的效果（线看起来"接进"星球）。
    if (lod >= 0.3) {
      const dotR = 2.2 * px;
      ctx.save();
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = color;
      for (const p of [from, to]) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 阻断标记（2026-12-31 重做 spec：阻断压暗 + 小叉）：中/近景在航道中点画一颗小叉；
    // 颜色走同一条线的压暗色，线本身已由 hyperlaneColor 压到 0.38 alpha。
    if (h.blocked && lod >= 0.3 && !isHovered) {
      const midX = (from.x + to.x) / 2;
      const midY = (from.y + to.y) / 2;
      const s = 3.2 * px;
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 150, 130, 0.9)';
      ctx.lineWidth = 1.2 * px;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(midX - s, midY - s); ctx.lineTo(midX + s, midY + s);
      ctx.moveTo(midX + s, midY - s); ctx.lineTo(midX - s, midY + s);
      ctx.stroke();
      ctx.restore();
    }

    if (editMode.value && isHovered) {
      const midX = (from.x + to.x) / 2;
      const midY = (from.y + to.y) / 2;
      
      if (!h.controlPoints || h.controlPoints.length === 0) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
        ctx.beginPath();
        ctx.arc(midX, midY, 6, 0, Math.PI * 2);
        ctx.fill();
      }
      
      if (h.controlPoints && h.controlPoints.length > 0) {
        h.controlPoints.forEach((cp, i) => {
          ctx.fillStyle = 'rgba(255, 200, 50, 0.95)';
          ctx.beginPath();
          ctx.arc(cp.x, cp.y, 7, 0, Math.PI * 2);
          ctx.fill();
          
          ctx.strokeStyle = 'rgba(255, 200, 50, 0.5)';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.beginPath();
          if (i === 0) {
            ctx.moveTo(from.x, from.y);
          } else {
            ctx.moveTo(h.controlPoints[i-1].x, h.controlPoints[i-1].y);
          }
          ctx.lineTo(cp.x, cp.y);
          ctx.stroke();
          ctx.setLineDash([]);
        });
        
        if (h.controlPoints.length === 1) {
          ctx.strokeStyle = 'rgba(255, 200, 50, 0.5)';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.beginPath();
          ctx.moveTo(h.controlPoints[0].x, h.controlPoints[0].y);
          ctx.lineTo(to.x, to.y);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }
  });
}

// ===== 恒星节点 =====
// 每个节点连了几条航道（枢纽判据：度数 ≥ 4 在近景出四向短芒 / 中景也留名字）
function hyperlaneDegreeMap() {
  const m = new Map();
  for (const h of store.hyperlanes || []) {
    m.set(h.fromId, (m.get(h.fromId) || 0) + 1);
    m.set(h.toId, (m.get(h.toId) || 0) + 1);
  }
  return m;
}

// ===== 恒星节点（吸收自 SP-1025 `nodes.ts`：色温分级 + 光晕 + 归属环 + LOD 图元）=====
// 与旧实现的差别（用户 2026-11-01 报障“星域总览还是一坨”）：
//   · 旧：统一白色=势力色圆点 + 白核，远景与近景一样糊；名字一律挂深色底框。
//   · 新：色温按 id 哈希分五档（同一颗星恒定）、归属色退成细环 + 低透明光晕底衬、
//        远景只留点、枢纽才出短芒、名字走 LOD + 贪心避让（无底框）。
function drawGalaxyNodes(ctx, lod) {
  const nodes = filteredGalaxyNodes.value;
  const scale = renderer.getViewTransform().scale;
  const degreeOf = galaxyDegreeMap.value;
  const hit = renderer.getCurrentHit();
  const hoveredId = hit && hit.node ? hit.node.id : null;
  const stars = [];
  // 2026-12-25 星名灰度分级（群星）：已殖民 = 有行星（子节点）或有据点（capital/station 标签）
  const planetParents = galaxyPlanetParents.value;
  const isDeveloped = (g) => planetParents.has(g.id)
    || (g.tags || []).includes('capital') || (g.tags || []).includes('station');
  // 2026-12-25（Starsector 远行星号）：星色 ← 主恒星光谱型（只认显式设过 starType 的恒星子节点）
  const starTypeBySystem = galaxyStarTypeMap.value;
  // 2026-12-26 舰队图标：与 SystemView 同一数据口径（store.fleetCards 按 systemId 汇总），
  // 颜色取 FLEET_KINDS（唯一来源；两种都有时按数量多者上色）
  const fleetBySystem = new Map();
  for (const c of store.fleetCards || []) {
    if (!c || !c.systemId) continue;
    let rec = fleetBySystem.get(c.systemId);
    if (!rec) { rec = { total: 0, fleet: 0, army: 0 }; fleetBySystem.set(c.systemId, rec); }
    rec.total += 1;
    if (c.kind === 'army') rec.army += 1; else rec.fleet += 1;
  }
  const fleetColorOf = (rec) => {
    if (!rec) return '';
    const k = FLEET_KINDS.find(x => x.key === (rec.army > rec.fleet ? 'army' : 'fleet')) || FLEET_KINDS[0];
    return k.color;
  };

  // 星图专题（G4）：按专题算一颗星点的“归属色”（空串 = 默认势力色）
  const theme = galaxyTheme.value;
  const domainSize = new Map();
  if (theme === 'domain') {
    for (const g of galaxyNodes.value) domainSize.set(g.parentId, (domainSize.get(g.parentId) || 0) + 1);
  }
  const sizeVals = theme === 'domain' ? [...domainSize.values()] : [];
  const sizeMin = sizeVals.length ? Math.min(...sizeVals) : 0;
  const sizeMax = sizeVals.length ? Math.max(...sizeVals) : 1;
  const themeColorOf = (galaxy) => {
    if (theme === 'spectral') {
      return starTintForStar({ id: galaxy.id, starType: starTypeBySystem.get(galaxy.id) || '' });
    }
    if (theme === 'degree') {
      const d = degreeOf.get(galaxy.id) || 0;
      const t = Math.max(0, Math.min(1, d / 8));
      return `hsl(${Math.round(210 - 190 * t)}, 85%, 62%)`;
    }
    if (theme === 'domain') {
      const n = domainSize.get(galaxy.parentId) || 0;
      const t = sizeMax > sizeMin ? (n - sizeMin) / (sizeMax - sizeMin) : 0;
      return `hsl(${Math.round(210 - 190 * t)}, 85%, 62%)`;
    }
    return '';
  };
  nodes.forEach(galaxy => {
    const isSource = editMode.value && dragSourceNode && dragSourceNode.id === galaxy.id;
    const isTarget = editMode.value && targetNode && targetNode.id === galaxy.id;
    const matched = store.isNodeMatched(galaxy.id);
    const isCurrent = store.isCurrentMatch(galaxy.id);
    // 叙事状态淡化（2026-09-24）：**降视觉权重，不隐藏、不删数据**
    const fade = fadedAlpha(galaxy.status, { focused: isSource || isTarget || matched });
    const tags = galaxy.tags || [];
    const capital = tags.includes('capital');
    const fleetRec = fleetBySystem.get(galaxy.id) || null;
    const star = {
      id: galaxy.id,
      x: galaxy.x,
      y: galaxy.y,
      name: galaxy.displayName || galaxy.name,
      factionColor: themeColorOf(galaxy) || galaxy.factionColor || factionColorOf(galaxy.faction),
      degree: degreeOf.get(galaxy.id) || 0,
      matched,
      current: isCurrent,
      developed: isDeveloped(galaxy),
      hasPlanets: planetParents.has(galaxy.id),
      capital,
      major: capital,
      tags,
      fleetCount: fleetRec ? fleetRec.total : 0,
      fleetColor: fleetColorOf(fleetRec),
      starType: starTypeBySystem.get(galaxy.id) || '',
      hovered: hoveredId === galaxy.id,
      selected: selectedNodeIds.value.has(galaxy.id) || brushIds.has(galaxy.id) || factionBrushIds.has(galaxy.id),
      fade,
    };
    paintStar(ctx, star, { scale, lod, time: animationTime, exportMode: false });
    stars.push(star);
  });

  // 2026-12-26 图标层（群星）：首府星 / 殖民地 / 空间站 / 星门 —— 画在星点之上、标签之下
  paintStarIcons(ctx, stars, { scale, lod, exportMode: false });

  // 标签最后画（压在所有星点之上）：远景不出名字，中景留枢纽/首府/已殖民，近景全量 + 避让
  const { band, fontPx } = labelLodFor(scale);
  if (band && showStarNames.value) {
    // 2026-12-31：避让要跟绘制同一坐标口径（scale 换算屏幕像素→世界单位），否则中景的碰撞盒只有
    // 应有宽度的 1/2~1/3（星名互相压）。势力视图里再把势力名的包围盒预占位 —— 星名不得压势力名。
    let avoid = [];
    if (viewMode.value === 'faction' && lod < FACTION_LABEL_MAX_LOD) {
      avoid = factionLabelBoxes(computeFactionTerritories(), { scale });
    } else if (viewMode.value === 'domain' && lod < DOMAIN_LABEL_MAX_LOD) {
      // 2026-12-31 晚：星域视图里星域名同样是“主角标签”—— 星名不得压星域名（与势力视图同一套避让）。
      // 星域视图不画徽标（emblem:false）→ 包围盒按纯文字算；太小的星域本来就不画名字（同 paintDomainBorders）。
      avoid = computeDomainBorders()
        .filter(b => b && (b.labelPos || b.center) && (b.fadeRadius || 360) * scale >= 26)
        .map(b => domainLabelBox(b, { scale, emblem: false }));
    }
    const kept = cullStarLabels(collectStarLabels(stars, { scale }), ctx, { fontPx, scale, avoid });
    paintStarLabels(ctx, kept, { scale, fontPx, isDark: true });
  }
}
function drawDragPreview(ctx) {
  if (!editMode.value || !dragSourceNode) return;
  
  ctx.save();
  ctx.shadowColor = 'rgba(100, 255, 180, 0.6)';
  ctx.shadowBlur = 15;
  ctx.strokeStyle = 'rgba(100, 255, 180, 0.8)';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(dragSourceNode.x, dragSourceNode.y);
  ctx.lineTo(dragMousePos.x, dragMousePos.y);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
  
  ctx.save();
  ctx.shadowColor = 'rgba(100, 255, 180, 0.9)';
  ctx.shadowBlur = 20;
  ctx.strokeStyle = 'rgba(100, 255, 180, 1.0)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(dragSourceNode.x, dragSourceNode.y, 14, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
  
  if (targetNode) {
    ctx.save();
    ctx.shadowColor = 'rgba(100, 255, 180, 0.9)';
    ctx.shadowBlur = 20;
    ctx.strokeStyle = 'rgba(100, 255, 180, 1.0)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(targetNode.x, targetNode.y, 14, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

function drawBoundaryEditHelpers(ctx) {
  // 编辑辅助（锚点/手柄）仅编辑模式绘制，避免"看得到却拖不动"的困惑
  if (!editMode.value) return;
  const borders = computeDomainBorders();
  const editingId = editingBoundary.value?.domainId || null;
  const hoveredId = hoveredBoundaryVertex.value?.domainId || null;
  const scale = renderer.getViewTransform().scale;

  for (const border of borders) {
    // 软轮廓（场派生）有 14 个手柄，但它**还没被用户接管** —— 只在鼠标靠近这条边界
    // 或正在编辑它时才亮手柄，否则编辑态满屏都是圆点（14 × 星域数）。
    const active = editingId === border.domainId || hoveredId === border.domainId;
    if (border.soft && !active) continue;
    // 手柄一律屏幕恒定（÷scale），缩放时不变胖
    const r = 6.5 / Math.max(0.2, scale);
    const rHover = 9 / Math.max(0.2, scale);
    for (let i = 0; i < border.points.length; i++) {
      const p = border.points[i];
      const isHovered = hoveredBoundaryVertex.value?.domainId === border.domainId
        && hoveredBoundaryVertex.value?.vertexIndex === i;
      const rr = isHovered ? rHover : r;

      ctx.save();
      ctx.shadowColor = isHovered ? '#FF6B6B' : border.color;
      ctx.shadowBlur = isHovered ? 15 : 8;
      ctx.fillStyle = isHovered ? '#FF6B6B' : border.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, rr, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.6 / Math.max(0.2, scale);
      ctx.beginPath();
      ctx.arc(p.x, p.y, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}

function drawBoxSelect(ctx) {
  if (!isBoxSelecting) return;
  
  const minX = Math.min(boxSelectStart.x, boxSelectEnd.x);
  const maxX = Math.max(boxSelectStart.x, boxSelectEnd.x);
  const minY = Math.min(boxSelectStart.y, boxSelectEnd.y);
  const maxY = Math.max(boxSelectStart.y, boxSelectEnd.y);
  
  ctx.save();
  ctx.strokeStyle = 'rgba(88, 166, 255, 0.8)';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 4]);
  ctx.strokeRect(minX, minY, maxX - minX, maxY - minY);
  ctx.setLineDash([]);
  
  ctx.fillStyle = 'rgba(88, 166, 255, 0.1)';
  ctx.fillRect(minX, minY, maxX - minX, maxY - minY);
  ctx.restore();
}

function drawSelectedNodes(ctx) {
  if (selectedNodeIds.value.size === 0) return;
  
  galaxyNodes.value.forEach(g => {
    if (!selectedNodeIds.value.has(g.id)) return;
    
    ctx.save();
    ctx.strokeStyle = '#58a6ff';
    ctx.lineWidth = 2;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.arc(g.x, g.y, 18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  });
}

function drawFocusHighlight(ctx, node) {
  const x = node.x;
  const y = node.y;
  const time = Date.now() / 1000;
  const pulse = Math.sin(time * 4) * 0.5 + 0.5;

  ctx.save();
  ctx.strokeStyle = '#FFD700';
  ctx.lineWidth = 3;
  ctx.shadowColor = '#FFD700';
  ctx.shadowBlur = 10 + pulse * 10;
  ctx.beginPath();
  ctx.arc(x, y, 20 + pulse * 8, 0, Math.PI * 2);
  ctx.stroke();

  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(255, 215, 0, 0.3)';
  ctx.beginPath();
  ctx.arc(x, y, 16, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#FFD700';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - 24, y);
  ctx.lineTo(x - 12, y);
  ctx.moveTo(x + 12, y);
  ctx.lineTo(x + 24, y);
  ctx.moveTo(x, y - 24);
  ctx.lineTo(x, y - 12);
  ctx.moveTo(x, y + 12);
  ctx.lineTo(x, y + 24);
  ctx.stroke();
  ctx.restore();
}

// ===== Canvas Renderer =====
const renderer = useCanvasRenderer(canvas, {
  // 2026-11-03 用户实测（B3）：“能放大的倍数太小了，不够看，还想再放大已经滚不动了。”
  // 默认上限 3 倍对星域总览太紧：120 颗恒星铺在 4 个星域里时，3 倍下相邻恒星仍会叠在一起。
  // 画布内的线宽/手柄本来就按 `1/scale` 折算成屏幕像素，放大不会把线拖粗；放到 8 倍仍可读。
  // 2026-12-26：下限从 0.2 放到 0.08 —— 8 星域 fixture 的画幅（r≈2100）在 0.2 下适屏不足，被裁掉上下。
  maxScale: 8,
  minScale: 0.08,
  onRender,
  onHitTest: (wx, wy) => hitTest(wx, wy),
  onPointerMove: (wx, wy) => {
    // E11: 状态栏坐标/缩放/选中数（rAF 节流，不进渲染循环）
    setStatusThrottled({
      mouseWorld: { x: wx, y: wy },
      zoom: renderer.viewTransform.scale * 100,
      selectionCount: selectedNodeIds.value.size,
    });
  },
  onHover: (hit, wx, wy) => {
    if (editMode.value) {
      const prevHovered = hoveredHyperlane;
      const hitResult = hitTestHyperlane(wx, wy);
      hoveredHyperlane = hitResult?.hyperlane?.id || null;
      if (prevHovered !== hoveredHyperlane) {
        canvas.value.style.cursor = hoveredHyperlane ? 'pointer' : 'default';
      }
    }
    
    // 浏览态光标反馈（与 SystemView 同语义）：移动工具下可拖的恒星显示 move，拖手模式显示 grab
    if (!editMode.value && canvas.value) {
      if (interactionMode.value === 'move' && hit?.type === 'galaxy') {
        canvas.value.style.cursor = 'move';
      } else if (interactionMode.value === 'move') {
        canvas.value.style.cursor = 'default';
      } else {
        canvas.value.style.cursor = 'grab';
      }
    }
    // 编辑态移动工具下：可拖的恒星 / 星域显示 move 光标
    if (editMode.value && interactionMode.value === 'move' && canvas.value
      && (hit?.type === 'galaxy' || hit?.type === 'domain' || hit?.type === 'domain-label')) {
      canvas.value.style.cursor = 'move';
    }

    if (hit?.type === 'boundary-vertex') {
      hoveredBoundaryVertex.value = { domainId: hit.border.domainId, vertexIndex: hit.vertexIndex };
      canvas.value.style.cursor = 'pointer';
    } else if (hit?.type !== 'galaxy') {
      hoveredBoundaryVertex.value = null;
    }
  },
  onDragStart: (wx, wy, button, shiftKey, ctrlKey, panTry) => {
    if (button !== 0) return true;
    
    // panTry=true：pan 模式的顶点试探，本组件无顶点拖拽，直接允许平移
    if (panTry) return true;
    
    // 2026-12-31 · 势力笔刷：按住拖，划过的恒星系改势力归属（松手一条 undo）
    if (factionBrushOn.value) {
      isFactionBrushing = true;
      factionBrushIds = new Set();
      factionBrushAddAt(wx, wy);
      renderer.requestRender();
      return false;
    }

    // 2026-12-26 P1-A · 归属笔刷：按住拖，划过的恒星系归到目标星域（松手一条 undo）
    if (brushOn.value) {
      if (!brushTargetId.value) { setStatus('星域笔刷：先在“涂到…”选一个目标星域', 'warn'); return true; }
      isBrushing = true;
      brushIds = new Set();
      brushAddAt(wx, wy);
      renderer.requestRender();
      return false;
    }
    
    // 控制点拖拽（最高优先级）
    if (editMode.value) {
      const hit = hitTestHyperlane(wx, wy);
      if (hit?.controlPointIndex !== undefined) {
        draggedControlPoint = { hyperlaneId: hit.hyperlane.id, cpIndex: hit.controlPointIndex, startX: wx, startY: wy };
        // 🔴 这里原有一句 `panSuppressed = true;` —— 该变量**全文件只有这两处赋值、没有任何读取**
        //    （由 test_93 的静态守卫抓出）。模块作用域是严格模式，赋值一个未声明标识符会当场
        //    `ReferenceError`，即“一拖航道控制点就报错”。抑制平移的语义已经由紧邻的
        //    `return false`（= 本组件接管这次拖动）完整表达，所以删除死赋值而不是补声明。
        return false;
      }
      
      // 拖拽航道中点生成控制点
      if (hit?.hyperlane) {
        const mid = getHyperlaneMidpoint(hit.hyperlane);
        if (mid) {
          const dx = wx - mid.x;
          const dy = wy - mid.y;
          if (dx * dx + dy * dy < 12 * 12) {
            draggedHyperlaneMidpoint = { hyperlaneId: hit.hyperlane.id, startX: wx, startY: wy };
            return false;
          }
        }
      }
    }
    
    const hit = hitTest(wx, wy);
    if (!hit) {
      // Shift+拖动触发框选，默认空白处拖动为平移（2026-12-26 P1：编辑态也可 Shift 框选 → 批量操作）
      if (shiftKey) {
        isBoxSelecting = true;
        boxSelectStart = { x: wx, y: wy };
        boxSelectEnd = { x: wx, y: wy };
        return false;
      }
      return true;
    }
    
    // 锁定节点不可拖拽（仍可选中）
    if ((hit.type === 'galaxy' || hit.type === 'domain' || hit.type === 'domain-label') && hit.node.locked) {
      return true;
    }
    
    if (editMode.value && hit.type === 'boundary-vertex') {
      // 先落"起始覆盖点"（走 store 唯一写口：只读态会被拒 → 这次编辑**根本不开始**，
      // 而不是先把 override 写进内存、拖完才在保存时被拒）
      if (!store.domainBorderOverrides[hit.border.domainId]) {
        if (!setBorderPoints(hit.border.domainId, [...hit.border.points], true)) return true;  // 被拒 = 归画布平移
      }
      editingBoundary.value = { domainId: hit.border.domainId, vertexIndex: hit.vertexIndex };
      return false;
    }
    
    const isDomainHandle = hit.type === 'domain' || hit.type === 'domain-label';
    const moveTool = interactionMode.value === 'move';
    if (editMode.value) {
      // 2026-12-27：编辑态工具条上的“拖手 / 移动 / 归属笔刷”各有其职 ——
      //   移动工具下拖恒星 / 星域 = 改坐标（与浏览态同一段路径）；拖手模式保持编辑态原语义（拖星到星 = 建航道）。
      if (!(moveTool && (hit.type === 'galaxy' || isDomainHandle))) {
        if (hit.type === 'galaxy') {
          dragSourceNode = hit.node;
          dragMousePos = { x: wx, y: wy };
          return false;
        }
        return true;
      }
    } else {
      // 浏览态：先按旧语义选中（防误触），是否**移动**由工具决定（浏览态没有工具条 → 拖动归画布平移）。
      if (hit.type === 'galaxy' || hit.type === 'domain') {
        if (!selectedNodeIds.value.has(hit.node.id)) {
          selectedNodeIds.value.clear();
          selectedNodeIds.value.add(hit.node.id);
        }
        emit('select-node', hit.node);
      }
      if (!moveTool) return true;   // 拖手模式：本次拖动仍归画布平移
    }
    // “移动”工具（§bug1 的接通）：拖恒星 / 星域 = 改坐标。
    // ✅ 星域**现在也能拖**了（§bug3 落地）：拖动写 `coordinate` 并在松手时置 `userMoved`，
    //    布局从此认它；星域的**恒星**由 `applyStableLayout` 按父星域位置重算（未手动摆过的会跟着走）。
    // 星域手柄：浏览态是中心名称标签（`domain-label`），编辑态是多边形命中（`domain`）—— 两个都接。
    if (hit.type !== 'galaxy' && !isDomainHandle) return true;
    if (!hit.node.coordinate || !Number.isFinite(hit.node.coordinate.x)) {
      setStatus('这个节点还没有坐标，先“编辑地图”里点一次“完成编辑”让它落到布局上', 'info');
      return true;
    }
    // 多选状态下的拖动 = 整批移动（一次 undo）—— 这也是 `isDraggingMultiple` 这条死分支的接活点
    const ids = (selectedNodeIds.value.has(hit.node.id) && selectedNodeIds.value.size > 1)
      ? [...selectedNodeIds.value] : [hit.node.id];
    if (ids.length > 1) {
      store.beginMultiNodePositionCapture(ids);
      isDraggingMultiple = true;
    } else {
      store.beginNodePositionCapture(hit.node.id);
    }
    if (isDomainHandle) draggingDomainId = hit.node.id;
    dragMultipleStart = { x: wx, y: wy };
    return { mode: 'node', nodeId: hit.node.id };
  },
  onDragMove: (wx, wy, dragInfo) => {
    if (isFactionBrushing) {
      factionBrushAddAt(wx, wy);
      renderer.requestRender();
      return;
    }
    // 2026-12-26 P1-A · 归属笔刷：沿着拖动路径把划过的恒星收进本次笔刷
    if (isBrushing) {
      brushAddAt(wx, wy);
      renderer.requestRender();
      return;
    }
    // 星域边界顶点拖拽（最高优先级：拖住锚点时其他拖拽逻辑全部短路）
    if (editingBoundary.value) {
      const points = store.domainBorderOverrides[editingBoundary.value.domainId];
      if (points && points[editingBoundary.value.vertexIndex]) {
        points[editingBoundary.value.vertexIndex] = { x: wx, y: wy };
        renderer.requestRender();
      }
      return;
    }
    
    if (isBoxSelecting) {
      boxSelectEnd = { x: wx, y: wy };
      renderer.requestRender();
      return;
    }
    
    if (isDraggingMultiple) {
      const dx = wx - dragMultipleStart.x;
      const dy = wy - dragMultipleStart.y;
      
      selectedNodeIds.value.forEach(nodeId => {
        const galaxy = galaxyNodes.value.find(g => g.id === nodeId);
        if (galaxy) {
          galaxy.x += dx;
          galaxy.y += dy;
          store.updateNodePosition(nodeId, galaxy.x, galaxy.y);
        }
      });
      
      dragMultipleStart = { x: wx, y: wy };
      renderer.requestRender();
      return;
    }
    
    if (draggedControlPoint) {
      const h = store.getHyperlaneById(draggedControlPoint.hyperlaneId);
      if (h && h.controlPoints && h.controlPoints[draggedControlPoint.cpIndex]) {
        h.controlPoints[draggedControlPoint.cpIndex] = { x: wx, y: wy };
        renderer.requestRender();
      }
      return;
    }
    
    if (draggedHyperlaneMidpoint) {
      const h = store.getHyperlaneById(draggedHyperlaneMidpoint.hyperlaneId);
      if (h) {
        if (!h.controlPoints) h.controlPoints = [];
        if (h.controlPoints.length === 0) {
          h.controlPoints.push({ x: wx, y: wy });
        } else {
          h.controlPoints[0] = { x: wx, y: wy };
        }
        renderer.requestRender();
      }
      return;
    }
    
    if (dragInfo?.mode === 'node') {
      const galaxy = galaxyNodes.value.find(g => g.id === dragInfo.nodeId);
      if (galaxy) {
        galaxy.x = wx;
        galaxy.y = wy;
        store.updateNodePosition(dragInfo.nodeId, wx, wy);
        return;
      }
      // 星域拖动：写 store 坐标 → **重排**（它的恒星按父星域位置重算，于是整簇跟着走）
      if (draggingDomainId === dragInfo.nodeId) {
        store.updateNodePosition(dragInfo.nodeId, wx, wy);
        applyStableLayout();
        const dn = domainNodes.find(d => d.id === dragInfo.nodeId);
        if (dn) { dn.x = wx; dn.y = wy; }   // 双保险：props 回流前也画在对的位置
        renderer.requestRender();
      }
      return;
    }
    
    if (editMode.value && dragSourceNode) {
      dragMousePos = { x: wx, y: wy };
      const hit = hitTest(wx, wy);
      targetNode = (hit && hit.type === 'galaxy' && hit.node.id !== dragSourceNode.id) ? hit.node : null;
    }
  },
  onDragEnd: (wx, wy, dragInfo) => {
    // 2026-12-31 · 势力笔刷收笔：划过的恒星系一次性改势力（一条 undo）
    if (isFactionBrushing) {
      isFactionBrushing = false;
      const ids = [...factionBrushIds];
      factionBrushIds = new Set();
      renderer.requestRender();
      if (!ids.length) return;
      applyFactionBrush(ids, factionBrushTarget.value);
      return;
    }
    // 2026-12-26 P1-A · 归属笔刷收笔：划过的恒星系一次性归到目标星域（一条 undo）
    if (isBrushing) {
      isBrushing = false;
      const ids = [...brushIds];
      brushIds = new Set();
      renderer.requestRender();
      if (!ids.length) return;
      const targetId = brushTargetId.value;
      const res = store.reparentNodesBatch(ids, targetId);
      if (res && res.ok) {
        const d = props.domains.find(x => x.id === targetId);
        emit('dirty', true);
        setStatus(`星域笔刷：${res.moved} 颗恒星归到“${d ? d.name : '目标星域'}” —— Ctrl+Z 可撤回`, 'info');
      } else if (res) {
        setStatus(res.reason || '笔刷没有改动任何恒星', 'warn');
      }
      return;
    }
    // 拖动期预览开关先清掉：此后布局一律以 `userMoved`（由 endNodePositionCapture 写入）为准
    draggingDomainId = null;
    // 星域边界顶点拖拽结束：提交 override 并标记脏
    if (editingBoundary.value) {
      const domainId = editingBoundary.value.domainId;
      const points = store.domainBorderOverrides[domainId];
      if (points) {
        setBorderPoints(domainId, points.map(p => ({ ...p })));
        emit('dirty', true);
      }
      editingBoundary.value = null;
      return;
    }
    
    if (isBoxSelecting) {
      isBoxSelecting = false;
      // 选择框内所有节点
      const minX = Math.min(boxSelectStart.x, boxSelectEnd.x);
      const maxX = Math.max(boxSelectStart.x, boxSelectEnd.x);
      const minY = Math.min(boxSelectStart.y, boxSelectEnd.y);
      const maxY = Math.max(boxSelectStart.y, boxSelectEnd.y);
      
      galaxyNodes.value.forEach(g => {
        if (g.x >= minX && g.x <= maxX && g.y >= minY && g.y <= maxY) {
          selectedNodeIds.value.add(g.id);
        }
      });
      
      renderer.requestRender();
      return;
    }
    
    if (isDraggingMultiple) {
      isDraggingMultiple = false;
      store.endMultiNodePositionCapture();
      emit('dirty', true);
      return;
    }
    
    if (draggedControlPoint) {
      const h = store.getHyperlaneById(draggedControlPoint.hyperlaneId);
      if (h) {
        const cp = h.controlPoints[draggedControlPoint.cpIndex];
        if (cp) {
          store.updateHyperlane(h.id, { controlPoints: h.controlPoints });
          emit('dirty', true);
        }
      }
      draggedControlPoint = null;
      return;
    }
    
    if (draggedHyperlaneMidpoint) {
      const h = store.getHyperlaneById(draggedHyperlaneMidpoint.hyperlaneId);
      if (h) {
        if (!h.controlPoints || h.controlPoints.length === 0) {
          const mid = getHyperlaneMidpoint(h);
          if (mid) {
            h.controlPoints = [{ x: mid.x, y: mid.y - 50 }];
          }
        }
        store.updateHyperlane(h.id, { controlPoints: h.controlPoints });
        emit('dirty', true);
      }
      draggedHyperlaneMidpoint = null;
      return;
    }
    
    if (dragInfo?.mode === 'node') {
      store.endNodePositionCapture();
      emit('dirty', true);
      return;
    }
    
    if (editMode.value && dragSourceNode) {
      const hit = hitTest(wx, wy);
      if (hit && hit.type === 'galaxy' && hit.node.id !== dragSourceNode.id) {
        const result = store.addHyperlane(dragSourceNode.id, hit.node.id, nextHyperlaneType.value);
        if (result) {
          emit('dirty', true);
        }
      }
      dragSourceNode = null;
      targetNode = null;
    }
  },
  onClick: (hit) => {
    closeCtxMenu();
    // 2026-12-31 · 编辑态势力笔刷：单击一颗恒星也直接改势力（一条 undo）
    if (editMode.value && factionBrushOn.value && hit?.type === 'galaxy') {
      applyFactionBrush([hit.node.id], factionBrushTarget.value);
      return;
    }
    if (hit?.node) {
      // 点击节点 → 清空旧选择并单选（多选由 Shift 框选产生）
      if (!selectedNodeIds.value.has(hit.node.id)) {
        selectedNodeIds.value.clear();
        selectedNodeIds.value.add(hit.node.id);
      }
      emit('select-node', hit.node);
      renderer.requestRender();
    } else if (!hit) {
      // 点击空白 → 清空多选
      if (selectedNodeIds.value.size > 0) {
        selectedNodeIds.value.clear();
        renderer.requestRender();
      }
    }
    
    // 编辑模式下不自动进入下一级地图（防止误操作）
    if (editMode.value) return;
    
    if (hit?.type === 'galaxy') {
      // 2026-12-31：单击星系不再直接跳层 → 选中出小卡片；双击或卡片上的“进入恒星系”才进
    } else if (hit?.type === 'domain-label') {
      // 2026-12-26（问卷 sitian-域内2D-SystemView-20261226-v2 · S1 选 A）：域内 2D（SystemView）已删 →
      // 点星域名称不再换屏，改为在星域地图上聚焦这个星域（放大看它的全部恒星系）；currentDomain 照旧记下
      emit('select', hit.node);
      if (hit.node && hit.node.x != null && hit.node.y != null) {
        renderer.focusOn(hit.node.x, hit.node.y, 1.2);
      }
    } else if (hit?.type === 'boundary-vertex') {
      editingBoundary.value = { domainId: hit.border.domainId, vertexIndex: hit.vertexIndex };
    }
  },
  onContextMenu: (wx, wy) => {
    // 🔴 浏览态不许弹菜单（§bug6）：菜单里的“在此创建恒星 / 删除该节点 / 删除航道 / 删除控制点”
    //    全是**写操作**。此前没有这道门 → 浏览态右键就能改数据（与“编辑地图”这个显式入口自相矛盾）。
    //    写法照抄 `SystemDetailView.vue` 的既有闸门（那一层早就修好了，这里是漏网的之一）。
    if (!editMode.value) return;
    const hit = hitTest(wx, wy);
    let target = null;
    if (hit?.type === 'galaxy' || hit?.type === 'domain') {
      target = { type: hit.type, node: hit.node };
    } else if (hit?.type === 'boundary-vertex') {
      // 边界顶点右键 → 保留原编辑语义（进入顶点编辑）；起始覆盖点同样走 store 写口（只读态被拒则不进入）
      if (editMode.value) {
        if (!store.domainBorderOverrides[hit.border.domainId]) {
          if (!setBorderPoints(hit.border.domainId, [...hit.border.points], true)) return;
        }
        editingBoundary.value = { domainId: hit.border.domainId, vertexIndex: hit.vertexIndex };
      }
      return;
    } else {
      const h = hitTestHyperlane(wx, wy);
      if (h) {
        target = {
          type: 'hyperlane',
          hyperlane: h.hyperlane,
          controlPointIndex: h.controlPointIndex,
        };
      }
    }
    openContextMenu(wx, wy, target);
  },
  // 2026-12-31：双击星系 = 进入恒星系（单击只出小卡片，不直接跳层）
  onDblClick: (hit) => {
    if (editMode.value) return;
    if (hit?.type === 'galaxy' && hit.node) emit('enter-system', hit.node);
  },
});

// ===== 单击星系的小卡片（2026-12-31）：显示名字 / 势力 / 星域 + “进入恒星系”按钮 =====
const galaxyCardInfo = computed(() => {
  if (editMode.value || selectedNodeIds.value.size !== 1) return null;
  const id = [...selectedNodeIds.value][0];
  const g = galaxyNodes.value.find(x => x.id === id);
  if (!g) return null;
  const d = domainNodes.find(dd => dd.id === g.parentId);
  return {
    id: g.id,
    name: g.displayName || g.name,
    faction: typeof g.faction === 'string' ? g.faction.trim() : '',
    color: factionColorOf(g.faction),
    domainName: d ? d.name : '',
  };
});
const galaxyCardStyle = computed(() => {
  const info = galaxyCardInfo.value;
  if (!info) return {};
  const cvs = canvas.value;
  const g = galaxyNodes.value.find(x => x.id === info.id);
  if (!cvs || !g) return {};
  const vt = renderer.viewTransform;
  const x = g.x * vt.scale + vt.x + cvs.clientWidth / 2;
  const y = g.y * vt.scale + vt.y + cvs.clientHeight / 2;
  const left = Math.max(8, Math.min(cvs.clientWidth - 212, x + 18));
  const top = Math.max(8, Math.min(cvs.clientHeight - 132, y - 20));
  return { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` };
});
function enterFromCard() {
  const info = galaxyCardInfo.value;
  if (!info) return;
  const g = galaxyNodes.value.find(x => x.id === info.id);
  if (g) emit('enter-system', g);
}
function closeGalaxyCard() {
  selectedNodeIds.value.clear();
  renderer.requestRender();
}

// ===== 监听聚焦节点事件 =====
let focusHighlightNode = null;
let focusHighlightTimer = null;

function onFocusNode(e) {
  const node = e.detail;
  if (!node) return;
  const galaxy = galaxyNodes.value.find(g => g.id === node.id);
  if (galaxy) {
    renderer.focusOn(galaxy.x, galaxy.y, 1.5);
    showFocusHighlight(galaxy);
    return;
  }
  const domain = domainNodes.find(d => d.id === node.id);
  if (domain) {
    renderer.focusOn(domain.x, domain.y, 1.2);
    showFocusHighlight(domain);
    return;
  }
}

function showFocusHighlight(node) {
  focusHighlightNode = node;
  if (focusHighlightTimer) clearTimeout(focusHighlightTimer);
  focusHighlightTimer = setTimeout(() => {
    focusHighlightNode = null;
    renderer.requestRender();
  }, 2000);
  renderer.requestRender();
}

// ===== 监听节点移除事件（NodeDetailPanel 删除后同步布局） =====
// 注意：store.nodes 变化会触发下方 deep watch → applyStableLayout 重建布局，
// 这里只需过滤本地缓存并请求渲染，避免二次布局重算。
function onNodeRemovedFromMap(e) {
  const nodeId = e.detail;
  if (!nodeId) return;
  const removedCount = galaxyNodes.value.length;
  galaxyNodes.value = galaxyNodes.value.filter(g => g.id !== nodeId);
  if (galaxyNodes.value.length !== removedCount) {
    renderer.requestRender();
  }
}

// ===== 键盘删除选中节点（Delete 键，多选时批量删除） =====
function handleGlobalKeydown(e) {
  // `e.target` 在程序化派发（`window.dispatchEvent(new KeyboardEvent(...))`）时是 `window`，
  // 没有 `closest` → 直接调会 TypeError 并弹错误面板。统一走 utils/eventTarget.js。
  if (targetMatches(e.target, 'input, textarea, select')) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedNodeIds.value.size > 0) {
    e.preventDefault();
    const ids = [...selectedNodeIds.value];
    const msg = ids.length === 1
      ? `确定从地图移除该节点吗？（可撤销）`
      : `确定从地图移除选中的 ${ids.length} 个节点吗？（可撤销）`;
    if (!confirm(msg)) return;
    ids.forEach(id => {
      store.removeNode(id);
      galaxyNodes.value = galaxyNodes.value.filter(g => g.id !== id);
    });
    selectedNodeIds.value.clear();
    emit('dirty', true);
    renderer.requestRender();
  }
}

// ===== 生命周期 =====
// E2: 撤销历史跳转后重绘画布（历史面板广播）
function onHistoryJump() {
  renderer.requestRender();
}

onMounted(() => {
  renderer.initCanvas();
  applyStableLayout();
  renderer.requestRender();
  // 2026-12-31：默认进入 = fit-all 全图（不再落在 scale=1 的局部）
  nextTick(() => { fitAllGalaxy(); renderer.requestRender(); });
  requestAnimationFrame(() => requestAnimationFrame(() => { skeletonReady.value = true; }));
  showStatusBar('星域地图');
  setStatus({ toolLabel: '浏览' });
  window.addEventListener('sitian:focus-node', onFocusNode);
  window.addEventListener('sitian:history-jump', onHistoryJump);
  window.addEventListener('sitian:node-removed-from-map', onNodeRemovedFromMap);
  window.addEventListener('keydown', handleGlobalKeydown);
});

onUnmounted(() => {
  renderer.cleanupCanvas();
  hideStatusBar();
  window.removeEventListener('sitian:focus-node', onFocusNode);
  window.removeEventListener('sitian:history-jump', onHistoryJump);
  window.removeEventListener('sitian:node-removed-from-map', onNodeRemovedFromMap);
  window.removeEventListener('keydown', handleGlobalKeydown);
});

// props 数组来自 store computed（节点更新是对象替换 → computed 重算 → 数组引用变化），
// 浅 watch 即可触发重布局；deep 遍历全部节点对象属无谓开销（批次A3）
watch([() => props.galaxies, () => props.domains], () => {
  applyStableLayout();
  renderer.requestRender();
});

// 换世界 = 换一片天（背景种子按世界 id 派生）：不重绘的话新世界会顶着上一个世界的那片天。
watch(() => props.world && props.world.id, () => {
  workshopPageOpen.value = false;
  domainListOpen.value = false;
  factionColorOverrides.value = {};
  viewMode.value = 'faction';
  domainColorOverrides.value = {};
  applyStableLayout();
  nextTick(() => { fitAllGalaxy(); renderer.requestRender(); });
});

watch(visibleHyperlanes, () => {
  renderer.requestRender();
});

// 2026-12-26：部队卡片变化 → 重绘（舰队小三角 + 数字按 fleetCards 汇总，与 SystemView 同一口径）
watch(() => store.fleetCards, () => {
  renderer.requestRender();
}, { deep: true });

// 叙事状态变更 → 重绘（2026-09-24）。
// ⚠️ 必须走这个指纹：`updateNode` 是 `Object.assign(node, …)` **就地改字段** —— 既不换数组引用、
//    也不换节点对象，所以基于“数组/对象引用”的浅 watch 全都捕捉不到 status 变化。
// 这里 extra 要重建布局：`galaxyNodes` 是**本地副本**（`{...galaxy, x, y}` 展开而来），
// 副本里的 status 是拷贝时的旧值 —— 只 requestRender 会一直画旧状态。
watch(() => store.statusRevision, () => {
  applyStableLayout();
  renderer.requestRender();
});

// ===== 编辑模式切换 =====
function toggleEditMode() {
  editMode.value = !editMode.value;
  dragSourceNode = null;
  targetNode = null;
  hoveredHyperlane = null;
  editingBoundary.value = null;
  hoveredBoundaryVertex.value = null;
  // 2026-12-26 P1-A：退出编辑时把归属笔刷一并收掉（笔刷只在编辑态用）
  if (!editMode.value) {
    brushOn.value = false; isBrushing = false; brushIds = new Set();
    factionBrushOn.value = false; isFactionBrushing = false; factionBrushIds = new Set();
    domainListOpen.value = false;
  }
  if (editMode.value) {
    setStatus('编辑态：点恒星改星域 / 势力；或用 星域笔刷 / 势力笔刷 按住拖批量涂；图例里可改色 / 改名 / 新增 / 移除势力。改完点“完成编辑”', 'info');
  } else {
    setStatus('已退出编辑', 'info');
  }
  if (canvas.value) canvas.value.style.cursor = 'default';
  renderer.requestRender();
}

// ===== 星图工坊页 / 空态入口（2026-12-27）=====
// store.galaxies 是**全项目**的星系列表（不止当前世界）→ 空态只认挂在本世界 / 本世界星域下的星系
const isEmptyWorld = computed(() => {
  if ((props.domains || []).length > 0) return false;
  const worldId = props.world && props.world.id;
  const domainIds = new Set((props.domains || []).map(d => d.id));
  return !(props.galaxies || []).some(g => g && (g.parentId === worldId || domainIds.has(g.parentId)));
});

function openWorkshopPage() {
  filterPanelOpen.value = false;
  domainListOpen.value = false;
  workshopPageOpen.value = true;
}

function closeWorkshopPage() {
  workshopPageOpen.value = false;
  // 画布在 v-show 后台保持尺寸；回来时重排一次再重绘（防止隐藏期间 store 有变化）
  applyStableLayout();
  nextTick(() => renderer.requestRender());
}

/** 工坊“用这张 / 重新生成”成功落库后：关工坊页 → 进星图编辑态 → 重排取景 → 状态栏回执 */
function onWorkshopApplied(res) {
  workshopPageOpen.value = false;
  domainListOpen.value = false;
  if (!editMode.value) toggleEditMode();
  applyStableLayout();
  nextTick(() => {
    applyStableLayout();
    fitAllGalaxy();
    renderer.requestRender();
    if (!res) return;
    const parts = [
      `${res.replaced > 0 ? '已重新生成' : '已生成'}星图：${res.domains} 星域 / ${res.stars} 恒星 / ${res.planets} 行星 / ${res.lanes} 航道`,
      res.mode === 'append' ? '追加到现有星图' : '',
      res.keptLocked ? `保留锁定 ${res.keptLocked} 个节点` : '',
      res.mergedEdits ? `带回 ${res.mergedEdits} 个节点的手改` : '',
      '一条撤销可撤回',
    ].filter(Boolean);
    setStatus({ snap: parts.join(' · ') });
  });
}

/** 空世界 →“手动开始”：进编辑态，用工具条的 ＋星域 / ＋恒星 从零画（不生成也能用） */
function startManualDrawing() {
  if (!editMode.value) toggleEditMode();
  setStatus(store.isReadOnly
    ? (store.readOnlyReason || '只读：打开项目后才能编辑星图')
    : '手动开始：用工具条里的“＋ 星域”放第一块星域，再“＋ 恒星”加恒星系', store.isReadOnly ? 'warn' : 'info');
}

// ===== 创建恒星 =====
function createGalaxyAt(wx, wy) {
  // 归属到最近的星域（保证恒星进入星域聚簇，可点击进入 system 视图）
  let targetDomain = null;
  let minDist = Infinity;
  for (const d of domainNodes) {
    const dist = Math.hypot(wx - d.x, wy - d.y);
    if (dist < minDist) { minDist = dist; targetDomain = d; }
  }
  const parentDomain = targetDomain || props.world;
  
  const id = `galaxy_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  const newGalaxy = {
    id,
    name: `新恒星_${Date.now() % 1000}`,
    layer: 'galaxy',
    parentId: parentDomain?.id || null,
    tags: ['新创建'],
    sourcePath: '',
    coordinate: { x: Math.round(wx), y: Math.round(wy) },
    userMoved: true, // 创建位置即用户意图，布局重算时保留
  };
  store.addNode(newGalaxy);
  galaxyNodes.value.push({
    ...newGalaxy,
    x: wx,
    y: wy,
    domainId: parentDomain?.id || null,
    factionColor: parentDomain?.factionColor || '#4a90d9',
  });
  selectedNodeIds.value.clear();
  selectedNodeIds.value.add(newGalaxy.id);
  emit('dirty', true);
  renderer.requestRender();
}

function createGalaxy() {
  const vt = renderer.getViewTransform();
  createGalaxyAt(-vt.x / vt.scale, -vt.y / vt.scale);
}

const selectedGalaxyForEdit = computed(() => {
  if (!editMode.value || selectedNodeIds.value.size !== 1) return null;
  const id = [...selectedNodeIds.value][0];
  return galaxyNodes.value.find(g => g.id === id) || null;
});

// ===== 2026-12-26 P1：编辑态批量操作 + 撤销/重做 + 内联改名 =====
/** 框选（Shift+拖动）出来的 ≥2 颗恒星（批量操作区的输入） */
const selectedGalaxyNodes = computed(() => {
  if (!editMode.value || selectedNodeIds.value.size < 2) return [];
  return galaxyNodes.value.filter(g => selectedNodeIds.value.has(g.id));
});

const undoTitle = computed(() => {
  const label = store.undoLabel;
  return label ? `撤销: ${label} (Ctrl+Z)` : '撤销 (Ctrl+Z)';
});

// undo/redo 是**就地回填**（store 的节点/坐标不换数组引用）→ 组件自己重排 + 重绘
function doUndo() {
  store.undo();
  applyStableLayout();
  renderer.requestRender();
}
function doRedo() {
  store.redo();
  applyStableLayout();
  renderer.requestRender();
}

/** 星域内联改名（工坊列表的 input）；走 store.updateNode = 一条 undo */
function renameDomain(domain, ev) {
  if (!domain) return;
  const input = ev && ev.target;
  const next = String(input ? input.value : '').trim();
  if (!next) { if (input) input.value = domain.name; setStatus('星域名称不能为空', 'warn'); return; }
  if (next === domain.name) return;
  if (store.isReadOnly) { if (input) input.value = domain.name; setStatus('只读：打开项目后才能改名', 'warn'); return; }
  const r = store.updateNode(domain.id, { name: next });
  if (!r) { if (input) input.value = domain.name; setStatus('改名没生效：只读态或节点不存在', 'warn'); return; }
  applyStableLayout();
  renderer.requestRender();
  emit('dirty', true);
  setStatus(`星域已改名为“${next}”（一次 Ctrl+Z 可撤销）`, 'info');
}

/** 批量变换的公共骨架：纯函数算 after → store.applyNodePositionsBatch（一条 undo） */
function applyBatchMoves(label, compute) {
  if (store.isReadOnly) { setStatus('只读：打开项目后才能批量调整', 'warn'); return; }
  const pts = selectedGalaxyNodes.value.map(g => ({ id: g.id, x: g.x, y: g.y }));
  if (pts.length < 2) return;
  const next = compute(pts);
  const n = store.applyNodePositionsBatch(next, label);
  if (!n) { setStatus('批量调整没生效（只读或没有可改的节点）', 'warn'); return; }
  applyStableLayout();
  renderer.requestRender();
  emit('dirty', true);
  setStatus(`已${label}：${n} 颗恒星（一次 Ctrl+Z 可撤销）`, 'info');
}

function rotateSelection(deg) {
  applyBatchMoves(`旋转 ${deg}°`, pts => rotatePoints(pts, deg));
}
function mirrorSelection(axis) {
  applyBatchMoves(axis === 'x' ? '左右镜像' : '上下镜像', pts => mirrorPoints(pts, axis));
}
function relaxSelection() {
  applyBatchMoves('间距松弛', pts => relaxPoints(pts, { minDist: 90, iterations: 40 }));
}
/** 批量改归属（一条 undo）；select 处理完清回“改到…”占位 */
function reassignSelection(ev) {
  const sel = ev && ev.target;
  const targetId = sel ? sel.value : '';
  if (sel) sel.value = '';
  if (!targetId) return;
  const ids = selectedGalaxyNodes.value.map(g => g.id);
  if (ids.length < 2) return;
  const res = store.reparentNodesBatch(ids, targetId);
  if (!res || !res.ok) { setStatus((res && res.reason) || '批量改归属失败', 'warn'); return; }
  applyStableLayout();
  renderer.requestRender();
  emit('dirty', true);
  const d = (props.domains || []).find(x => x.id === targetId);
  setStatus(`已把 ${res.moved} 颗恒星划入${d ? d.name : '所选星域'}（一次 Ctrl+Z 可撤销）`, 'info');
}

function domainStarCount(domainId) {
  return (props.galaxies || []).filter(g => g && g.parentId === domainId).length;
}

function createDomainHere() {
  if (store.isReadOnly) {
    setStatus('只读：打开项目后才能新建星域', 'warn');
    return;
  }
  const vt = renderer.getViewTransform();
  const wx = Math.round(-(vt.x || 0) / (vt.scale || 1));
  const wy = Math.round(-(vt.y || 0) / (vt.scale || 1));
  const existing = new Set((props.domains || []).map(d => d.name));
  let n = (props.domains || []).length + 1;
  let name = `新星域${n}`;
  while (existing.has(name)) { n += 1; name = `新星域${n}`; }
  const id = `domain_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  store.addNode({
    id,
    name,
    layer: 'star_domain',
    parentId: props.world?.id || null,
    coordinate: { x: wx, y: wy },
    userMoved: true,
    tags: ['新创建'],
    sourcePath: '',
  });
  applyStableLayout();
  selectedNodeIds.value.clear();
  selectedNodeIds.value.add(id);
  emit('dirty', true);
  renderer.requestRender();
  setStatus(`已新建星域“${name}”（一次 Ctrl+Z 可撤销）`, 'info');
}

function reassignSelectedGalaxy(targetId) {
  const g = selectedGalaxyForEdit.value;
  if (!g || !targetId || g.domainId === targetId) return;
  if (store.isReadOnly) {
    setStatus('只读：打开项目后才能调整恒星归属', 'warn');
    return;
  }
  const res = store.reparentNode(g.id, targetId);
  if (res && res.success === false) {
    setStatus(res.reason || '调整恒星归属失败', 'warn');
    return;
  }
  applyStableLayout();
  renderer.requestRender();
  emit('dirty', true);
  const d = (props.domains || []).find(x => x.id === targetId);
  setStatus(`已把“${g.name}”划入${d ? d.name : '所选星域'}（一次 Ctrl+Z 可撤销）`, 'info');
}

/** 2026-12-31：选中恒星的势力归属（无主 / 势力名）→ 一条 undo */
function reassignSelectedFaction(value) {
  const g = selectedGalaxyForEdit.value;
  if (!g) return;
  const name = value === '__unowned__' ? '' : String(value || '');
  const res = store.setGalaxyFactionBatch([g.id], name);
  if (!res || !res.ok) { setStatus((res && res.reason) || '调整势力归属失败', 'warn'); return; }
  applyStableLayout();
  renderer.requestRender();
  emit('dirty', true);
  setStatus(name ? `已把“${g.name}”归到势力“${name}”（一次 Ctrl+Z 可撤销）` : `已把“${g.name}”改回无主（一次 Ctrl+Z 可撤销）`, 'info');
}

/** 2026-12-31：批量设势力（框选 ≥2 颗）→ 一条 undo */
function reassignBatchFaction(ev) {
  const sel = ev && ev.target;
  const raw = sel ? sel.value : '';
  if (sel) sel.value = '';
  if (!raw) return;
  const ids = selectedGalaxyNodes.value.map(g => g.id);
  if (ids.length < 2) return;
  const name = raw === '__unowned__' ? '' : raw;
  const res = store.setGalaxyFactionBatch(ids, name);
  if (!res || !res.ok) { setStatus((res && res.reason) || '批量设势力失败', 'warn'); return; }
  applyStableLayout();
  renderer.requestRender();
  emit('dirty', true);
  setStatus(name ? `已把 ${res.moved} 颗恒星归到势力“${name}”（一次 Ctrl+Z 可撤销）` : `已把 ${res.moved} 颗恒星改回无主（一次 Ctrl+Z 可撤销）`, 'info');
}

function removeDomain(domain) {
  if (store.isReadOnly) {
    setStatus('只读：打开项目后才能移除星域', 'warn');
    return;
  }
  const otherLayouts = domainNodes.filter(d => d.id !== domain.id);
  if (!otherLayouts.length) {
    setStatus('至少保留一个星域', 'warn');
    return;
  }
  // 先把星域里的恒星就近并入其他星域（否则它们会变成没父级的孤儿，画布上直接消失）
  const children = galaxyNodes.value.filter(g => g.domainId === domain.id);
  for (const g of children) {
    let best = otherLayouts[0];
    let bestD = Infinity;
    for (const o of otherLayouts) {
      const dist = Math.hypot(g.x - o.x, g.y - o.y);
      if (dist < bestD) { bestD = dist; best = o; }
    }
    store.reparentNode(g.id, best.id);
  }
  store.removeNode(domain.id);
  applyStableLayout();
  selectedNodeIds.value.delete(domain.id);
  renderer.requestRender();
  emit('dirty', true);
  setStatus(`已移除星域“${domain.name}”，${children.length} 颗恒星就近并入其他星域（可逐次 Ctrl+Z 撤销）`, 'info');
}

// ===== 鹰眼导航 =====
// 2026-12-26：鹰眼覆盖**整片银河画幅**（含深空余量），与适屏/背景同一口径；没数据时给空画幅。
const galaxyWorldBounds = computed(() => {
  if (!domainNodes.length && !galaxyNodes.value.length) {
    return { minX: -500, maxX: 500, minY: -500, maxY: 500 };
  }
  const f = galaxyFrame(domainNodes, galaxyNodes.value);
  return {
    minX: f.cx - f.radius,
    maxX: f.cx + f.radius,
    minY: f.cy - f.radius,
    maxY: f.cy + f.radius,
  };
});

const galaxyViewBounds = computed(() => {
  const vt = renderer.viewTransform;
  const cvs = canvas.value;
  if (!cvs) return galaxyWorldBounds.value;
  
  const w = cvs.clientWidth / vt.scale;
  const h = cvs.clientHeight / vt.scale;
  const cx = -vt.x / vt.scale;
  const cy = -vt.y / vt.scale;
  
  return {
    minX: cx - w / 2,
    maxX: cx + w / 2,
    minY: cy - h / 2,
    maxY: cy + h / 2,
  };
});

const galaxyEyeElements = computed(() => {
  const elements = [];
  
  for (const g of filteredGalaxyNodes.value) {
    elements.push({
      type: 'node',
      x: g.x,
      y: g.y,
      r: 5,
      color: g.factionColor || '#8fa3bf',
      glow: true,
    });
  }
  
  const hyperlanes = visibleHyperlanes.value;
  const nodeMap = new Map(galaxyNodes.value.map(g => [g.id, g]));

  for (const h of hyperlanes) {
    const from = nodeMap.get(h.fromId);
    const to = nodeMap.get(h.toId);
    if (!from || !to) continue;

    elements.push({
      type: 'line',
      from: { x: from.x, y: from.y },
      to: { x: to.x, y: to.y },
      color: h.type === 'cross_domain' ? 'rgba(200,140,255,0.6)' : 'rgba(100,200,255,0.5)',
      lineWidth: 1.5,
      dashed: h.type === 'cross_domain',
    });
  }
  
  if (viewMode.value === 'domain') {
    for (const border of computeDomainBorders()) {
      if (border.points.length < 3) continue;
      const d = domainNodes.find(x => x.id === border.domainId);
      elements.push({ type: 'polygon', points: border.points, color: resolveDomainColor(d), id: border.domainId });
    }
  } else {
    // 势力视图：小地图只显示有主的势力版图（无主星系不产生色块）
    for (const border of computeFactionTerritories()) {
      if (!border.points || border.points.length < 3) continue;
      elements.push({ type: 'polygon', points: border.points, color: border.color, id: border.faction });
    }
  }
  
  return elements;
});

function handleGalaxyEagleNavigate(world) {
  // 修复：getViewTransform() 返回浅拷贝，改 vt 无效。改为 focusOn 直接设置内部 viewTransform
  renderer.focusOn(world.x, world.y, renderer.getViewTransform().scale);
}

defineExpose({ canvas, renderer });
</script>

<style scoped>
/* ────────────────────────────────────────────────────────────────────────────
   2026-12-27 星图页外壳：深空群星（用户 2026-12-27 签字选定；另一方向已删）
   2026-12-28：按 showroom 样板房套 UI 基座 —— 自建 --gx-* 色板退役，
              颜色 / 圆角 / 阴影全部走 tailwind.css 的 --ui-* / --radius-* / --shadow-*；
              字号收到 12 / 13 / 15 / 20 四档
   ──────────────────────────────────────────────────────────────────────────── */
.galaxy-map-container {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--ui-background);
  color: var(--ui-foreground);
  font-size: 13px;
}


.galaxy-main {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  height: 100%;
}

/* ===== 顶栏：返回 / 标题 / 编辑地图 / 星图工坊 / 筛选 ===== */
.map-header {
  flex: 0 0 50px;
  min-height: 50px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 14px;
  background: var(--ui-card);
  border-bottom: 1px solid var(--ui-border-soft);
}
.header-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.back-btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 28px;
  padding: 0 8px 0 4px;
  border: none;
  border-radius: var(--radius-md);
  background: none;
  color: var(--ui-muted-foreground);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
}
.back-btn:hover { color: var(--ui-foreground); background: var(--ui-accent); }
.galaxy-title {
  margin: 0;
  font-family: var(--ui-font-serif);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: 0.02em;
  color: var(--ui-foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.title-dot { margin: 0 6px; color: var(--ui-muted-foreground); font-weight: 400; }
.title-sub { font-weight: 400; color: var(--ui-muted-foreground); }

.header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
}
.hdr-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  background: var(--ui-secondary);
  color: var(--ui-foreground);
  font: inherit;
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}
.hdr-btn:hover { background: var(--ui-accent); border-color: var(--ui-border); }
.hdr-btn.active { background: var(--ui-row-explicit); border-color: var(--ui-primary); color: var(--ui-primary); }
.hdr-edit { font-weight: 600; }
.hdr-edit {
  border-color: var(--ui-primary);
  color: var(--ui-primary);
}
.hdr-edit.active {
  background: color-mix(in srgb, var(--ui-success) 14%, transparent);
  border-color: color-mix(in srgb, var(--ui-success) 50%, transparent);
  color: var(--ui-success);
}
.hdr-filter { position: relative; }
.hdr-theme { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--ui-muted-foreground); }
.hdr-theme-select { height: 24px; padding: 0 4px; font-size: 12px; font-family: inherit; color: var(--ui-foreground); background: var(--ui-field); border: 1px solid var(--ui-input); border-radius: var(--radius-sm); }
.hdr-theme-select:focus-visible { outline: 2px solid var(--ui-ring); outline-offset: 1px; }
.hdr-checkup { position: relative; }

/* ===== 星图体检面板（2026-12-29 · 其他建议卡 ③）===== */
.checkup-panel { min-width: 280px; }
.checkup-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 12px; }
.checkup-cell { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; font-size: 12px; }
.checkup-cell-label { color: var(--ui-muted-foreground); }
.checkup-cell-value { font-variant-numeric: tabular-nums; }
.checkup-ok { font-size: 12px; color: var(--ui-muted-foreground); }
.checkup-issue { display: flex; width: 100%; justify-content: flex-start; text-align: left; font-size: 12px; }
.checkup-more { padding-top: 2px; font-size: 12px; color: var(--ui-muted-foreground); }

/* ===== 筛选面板（从筛选按钮向下展开）===== */
.filter-panel-galaxy {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 220;
  min-width: 220px;
  max-height: 360px;
  overflow-y: auto;
  padding: 10px 12px;
  background: var(--ui-popover);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-lg);
  color: var(--ui-foreground);
}
.filter-section { margin-bottom: 10px; }
.filter-section:last-child { margin-bottom: 0; }
.filter-section-title {
  margin-bottom: 6px;
  font-size: 12px;
  letter-spacing: 0.06em;
  color: var(--ui-muted-foreground);
}
.filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 2px 10px;
  margin: 2px;
  border-radius: 999px;
  background: var(--ui-secondary);
  border: 1px solid var(--ui-border);
  color: var(--ui-foreground);
  font-size: 13px;
  cursor: pointer;
  user-select: none;
}
.filter-chip:hover { background: var(--ui-accent); }
.filter-chip.active { background: var(--ui-row-explicit); border-color: var(--ui-primary); color: var(--ui-primary); }
.filter-chip input { display: none; }
.filter-reset {
  width: 100%;
  min-height: 28px;
  background: none;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  color: var(--ui-muted-foreground);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.filter-reset:hover { border-color: var(--ui-primary); color: var(--ui-primary); }

/* ===== 编辑态横向工具条（对齐 AreaMap 的 .edit-toolbar-wrap / .toolbar-group）===== */
.edit-toolbar-wrap {
  position: relative;
  flex: 0 0 auto;
  padding: 5px 12px;
  background: var(--ui-card);
  border-bottom: 1px solid var(--ui-border-soft);
  /* 星域列表面板挂在工具条下方（top:100%）：这里必须可见，横向滚动交给内层工具条 */
  overflow: visible;
}
.edit-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  overflow-x: auto;
  overflow-y: hidden;
}
.toolbar-group { flex: 0 0 auto; display: flex; align-items: center; gap: 4px; }
.toolbar-group + .toolbar-group { padding-left: 10px; border-left: 1px solid var(--ui-border-soft); }
.toolbar-group button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 9px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  background: var(--ui-secondary);
  color: var(--ui-foreground);
  font: inherit;
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
}
.toolbar-group button:hover:not(:disabled) { background: var(--ui-accent); }
.toolbar-group button.active {
  background: var(--ui-row-explicit);
  border-color: var(--ui-primary);
  color: var(--ui-primary);
}
.toolbar-group button:disabled { opacity: 0.4; cursor: not-allowed; }
.toolbar-select:focus-visible { outline: 2px solid var(--ui-ring); outline-offset: 1px; }
.toolbar-label { font-size: 12px; color: var(--ui-muted-foreground); white-space: nowrap; }
.toolbar-select {
  height: 28px;
  padding: 0 4px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  background: var(--ui-secondary);
  color: var(--ui-foreground);
  font: inherit;
  font-size: 13px;
  outline: none;
  cursor: pointer;
}
.toolbar-select:disabled { opacity: 0.45; cursor: not-allowed; }

/* 编辑态一句话提示条（2026-12-31：新用户进编辑态不知道先点哪） */
.edit-hint-bar {
  flex: 0 0 auto;
  padding: 4px 14px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted-foreground);
  background: color-mix(in srgb, var(--ui-card) 78%, transparent);
  border-bottom: 1px solid var(--ui-border-soft);
}
.edit-hint-bar b { color: var(--ui-foreground); font-weight: 600; }
.legend-edit-note { font-size: 12px; color: var(--ui-muted-foreground); }

/* 编辑态“星域（N）”展开的星域列表（内联改名 / 颜色 / 数量 / 移除） */
.domain-list-panel {
  position: absolute;
  left: 12px;
  top: calc(100% + 4px);
  z-index: 210;
  width: 320px;
  padding: 8px 10px;
  background: var(--ui-popover);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-lg);
}
.domain-list-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 4px;
  font-size: 12px;
  color: var(--ui-foreground);
}
.domain-list-note { font-size: 12px; color: var(--ui-muted-foreground); }
.domain-row { display: flex; align-items: center; gap: 8px; min-height: 32px; }
.domain-color {
  width: 28px;
  height: 28px;
  padding: 6px;
  flex: 0 0 28px;
  border: none;
  border-radius: 50%;
  background: none;
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
  overflow: hidden;
}
.domain-color::-webkit-color-swatch-wrapper { padding: 0; }
.domain-color::-webkit-color-swatch { border: none; border-radius: 50%; }
.domain-name-input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 6px;
  font: inherit;
  font-size: 13px;
  color: var(--ui-foreground);
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
}
.domain-name-input:hover,
.domain-name-input:focus { background: var(--ui-accent); border-color: var(--ui-border); outline: none; }
.domain-count {
  min-width: 24px;
  text-align: right;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  font-variant-numeric: tabular-nums;
}
.domain-remove {
  height: 28px;
  padding: 0 8px;
  font: inherit;
  font-size: 13px;
  color: var(--ui-muted-foreground);
  background: none;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  cursor: pointer;
}
.domain-remove:hover:not(:disabled) { color: var(--ui-destructive); border-color: var(--ui-destructive); }
.domain-remove:disabled { opacity: 0.4; cursor: not-allowed; }

/* ===== 画布 ===== */
.canvas-wrapper {
  flex: 1;
  min-height: 0;
  position: relative;
  overflow: hidden;
}
canvas {
  display: block;
  width: 100%;
  height: 100%;
  background: var(--ui-background);
}

/* ===== 势力图例（浮在画布左下角）＋ 就地开关（2026-12-31 从“更多”迁回）===== */
.legend-dock {
  position: absolute;
  left: 12px;
  bottom: 12px;
  z-index: 15;
  display: flex;
  align-items: flex-end;
  gap: 6px;
  /* 2026-12-31：给右下小地图（200px + 12 边距）让位 —— 窄窗口（960）下编辑态图例
     不再钻到小地图下面；宽度不够时由 .faction-legend 的 flex-wrap 换行。 */
  max-width: min(86%, 920px, calc(100% - 250px));
}
.legend-toggle {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--ui-border-soft);
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-card) 86%, transparent);
  color: var(--ui-muted-foreground);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  backdrop-filter: blur(8px);
  box-shadow: var(--shadow-md);
}
.legend-toggle:hover { color: var(--ui-foreground); border-color: var(--ui-primary); }
.faction-legend {
  position: static;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 2px 14px;
  max-width: 100%;
  padding: 5px 12px;
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--ui-card) 86%, transparent);
  backdrop-filter: blur(8px);
  box-shadow: var(--shadow-lg);
  font-size: 12px;
  color: var(--ui-foreground);
}
.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  font-weight: 500;
}
.legend-color-picker {
  width: 28px;
  height: 28px;
  padding: 7px;
  flex: 0 0 28px;
  border: none;
  border-radius: 50%;
  background: none;
  cursor: pointer;
  overflow: hidden;
  -webkit-appearance: none;
  appearance: none;
}
.legend-color-picker::-webkit-color-swatch-wrapper { padding: 0; }
.legend-color-picker::-webkit-color-swatch { border: none; border-radius: 50%; }
.legend-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--faction-color);
  box-shadow: 0 0 8px var(--faction-color);
}
.legend-faction-input {
  width: 72px;
  height: 28px;
  padding: 0 4px;
  font: inherit;
  font-size: 12px;
  color: var(--ui-foreground);
  background: var(--ui-secondary);
  border: 1px solid var(--ui-border);
  border-radius: 4px;
}
.legend-faction-input::placeholder { color: var(--ui-muted-foreground); opacity: 0.7; }
.legend-faction-input:hover { border-color: var(--ui-border); }
.legend-faction-input:focus { outline: none; border-color: var(--ui-primary); }
.legend-name { color: var(--ui-foreground); white-space: nowrap; }
.legend-faction-text { color: var(--ui-muted-foreground); white-space: nowrap; }

/* ===== 空世界空态：文案 + 两条入口 ===== */
.galaxy-empty {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  z-index: 30;
  width: min(440px, calc(100% - 48px));
  padding: 24px 28px 22px;
  text-align: center;
  background: color-mix(in srgb, var(--ui-popover) 90%, transparent);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-lg);
  backdrop-filter: blur(10px);
}
.galaxy-empty-kicker {
  margin-bottom: 8px;
  font-size: 12px;
  letter-spacing: 0.22em;
  color: var(--ui-primary);
}
.galaxy-empty-title {
  margin: 0 0 8px;
  font-size: 20px;
  font-weight: 600;
  color: var(--ui-foreground);
}
.galaxy-empty-text {
  margin: 0 0 18px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--ui-muted-foreground);
}
.galaxy-empty-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
}
.empty-primary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 16px;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: var(--ui-primary);
  color: var(--ui-primary-foreground);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.empty-primary:hover { filter: brightness(1.08); }
.empty-ghost {
  height: 32px;
  padding: 0 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--ui-foreground);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.empty-ghost:hover { background: var(--ui-accent); }
.galaxy-empty-hint {
  position: absolute;
  left: 50%;
  top: 14px;
  transform: translateX(-50%);
  z-index: 16;
  max-width: calc(100% - 32px);
  padding: 6px 12px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  background: color-mix(in srgb, var(--ui-popover) 88%, transparent);
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-md);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ===== 视图框（2026-12-31 · EU4 式）：右下小地图上方 ===== */
.view-frame {
  position: absolute;
  right: 12px;
  bottom: 372px;
  z-index: 24;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px;
  min-width: 132px;
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
}
.view-frame-title { font-size: 12px; color: var(--ui-muted-foreground); padding: 0 2px; }
.view-frame-modes { display: flex; gap: 4px; }
.view-frame-btn {
  flex: 1;
  height: 26px;
  padding: 0 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--ui-border);
  background: transparent;
  color: var(--ui-foreground);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}
.view-frame-btn:hover { border-color: var(--ui-primary); }
.view-frame-btn.active {
  background: var(--ui-primary);
  border-color: var(--ui-primary);
  color: var(--ui-primary-foreground);
  font-weight: 600;
}

/* ===== 单击星系小卡片（2026-12-31） ===== */
.galaxy-card {
  position: absolute;
  z-index: 26;
  width: 196px;
  padding: 8px 10px;
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
  font-size: 12px;
  color: var(--ui-foreground);
}
.galaxy-card-head { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
.galaxy-card-dot { width: 8px; height: 8px; border-radius: 50%; flex: 0 0 auto; }
.galaxy-card-name { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.galaxy-card-rows { display: flex; flex-direction: column; gap: 3px; margin-bottom: 8px; }
.galaxy-card-row { display: flex; justify-content: space-between; gap: 8px; color: var(--ui-muted-foreground); }
.galaxy-card-row b { color: var(--ui-foreground); font-weight: 600; }
.galaxy-card-actions { display: flex; gap: 6px; }

.legend-count { font-size: 12px; color: var(--ui-muted-foreground); }
.legend-unowned { font-size: 12px; color: var(--ui-muted-foreground); padding: 0 4px; }
.legend-remove {
  height: 22px;
  padding: 0 6px;
  font-size: 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--ui-border);
  background: transparent;
  color: var(--ui-muted-foreground);
  cursor: pointer;
}
.legend-remove:hover { color: var(--ui-destructive); border-color: currentColor; }
.legend-add { display: inline-flex; align-items: center; gap: 4px; }
.legend-add-input { width: 84px; }
.legend-add-btn {
  height: 24px;
  padding: 0 6px;
  font-size: 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--ui-border);
  background: transparent;
  color: var(--ui-foreground);
  cursor: pointer;
}
.legend-add-btn:disabled { opacity: 0.5; cursor: not-allowed; }

</style>
