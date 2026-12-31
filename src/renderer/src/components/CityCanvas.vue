<template>
  <div class="city-canvas" data-testid="city-canvas">
    <!-- 顶部细条（覆盖在画布上，不挤矮画布） -->
    <div class="cc-topbar">
      <div class="cc-tb-left">
        <Button variant="ghost" size="xs" class="cc-btn" data-testid="city-back" @click="goBack" title="返回上一层">← 返回</Button>
        <strong class="cc-title">{{ cityName }}</strong>
        <span class="cc-sub">{{ eraLabel }} · {{ authored ? '手改稿' : '生成底稿' }}</span>
      </div>
      <div class="cc-modes">
        <Button variant="ghost" size="xs" data-testid="city-mode-browse" :class="{ active: mode === 'browse' }" @click="setMode('browse')">浏览</Button>
        <Button variant="ghost" size="xs" data-testid="city-mode-generate" :class="{ active: mode === 'generate' }" @click="setMode('generate')">生成</Button>
        <Button variant="ghost" size="xs" data-testid="city-mode-edit" :class="{ active: mode === 'edit' }" @click="setMode('edit')"
                :disabled="readOnly" :title="readOnly ? readOnlyReason : '进入编辑模式：画路 / 房屋 / 标注 / POI …'">编辑</Button>
      </div>
      <div class="cc-tb-right">
        <div v-if="mode !== 'generate'" class="cc-search-wrap">
          <input v-model="searchQuery" class="cc-search" data-testid="city-search"
                 placeholder="搜索地名 / 店铺 / 路名…" @focus="searchOpen = true" @input="searchOpen = true"
                 @keyup.enter="focusFirstMatch" @keyup.esc="searchOpen = false" />
          <div v-if="searchOpen && searchQuery.trim()" class="cc-search-drop" data-testid="city-search-panel">
            <Button variant="ghost" size="xs" v-for="(m, i) in searchMatches" :key="m.key" class="cc-search-item"
                    :data-testid="'city-search-item-' + i" @click="pickSearch(m)">
              <span class="cc-si-kind">{{ m.kindLabel }}</span>
              <span class="cc-si-name">{{ m.name }}</span>
              <span class="cc-si-extra">{{ m.extra }}</span>
            </Button>
            <div v-if="!searchMatches.length" class="cc-empty">没有匹配的地点或路名</div>
          </div>
        </div>
        <Button variant="ghost" size="xs" v-if="mode === 'edit'" class="cc-btn" data-testid="city-drawer-toggle" @click="drawerOpen = !drawerOpen"
                :title="drawerOpen ? '收起图层与属性抽屉' : '展开图层与属性抽屉'">{{ drawerOpen ? '收起属性' : '图层属性' }}</Button>
        <span v-if="saveHint" class="cc-save-hint" data-testid="city-save-hint">{{ saveHint }}</span>
        <Button variant="ghost" size="xs" class="cc-btn" data-testid="city-export-png" @click="exportPng" title="把整座城导出成 PNG 图片">导出 PNG</Button>
      </div>
    </div>

    <div ref="stageRef" class="cc-stage">
      <!-- 城市底图：MapLibre GL（现代城 Bright / 古城纸面制图；2026-12-31 起古城四档也走这一层） -->
      <div ref="mapWrapRef" class="cc-map-wrap" data-testid="city-modern-map" v-show="mapActive"></div>
      <canvas ref="canvas" class="cc-canvas" data-testid="city-canvas-el"
              @wheel.prevent="onWheel" @pointerdown="onPointerDown" @pointermove="onPointerMove"
              @pointerup="onPointerUp" @pointerleave="onPointerUp" @dblclick="onDblClick"
              @contextmenu.prevent></canvas>

      <!-- 浏览态：选中信息卡 + 名字当桥入口 -->
      <div v-if="mode === 'browse' && selected && selInfo" class="cc-panel cc-info-card" data-testid="city-info-card">
        <div class="cc-card-head">
          <span class="cc-badge">{{ selInfo.kindLabel }}</span>
          <Button variant="ghost" size="xs" class="cc-x" @click="clearSelection" title="关闭">×</Button>
        </div>
        <div class="cc-card-name" data-testid="city-info-name">{{ selInfo.name }}</div>
        <div v-if="selInfo.coords" class="cc-card-meta">{{ selInfo.coords }}</div>
        <div v-if="selInfo.description" class="cc-card-desc">{{ selInfo.description }}</div>
        <div class="cc-card-actions">
          <Button variant="ghost" size="xs" class="cc-btn primary" data-testid="city-bridge-open" @click="openBridge(selInfo.name)">名字当桥 · 查三处文字</Button>
        </div>
      </div>

      <!-- 生成面板（浮在画布上） -->
      <aside v-if="mode === 'generate'" class="cc-panel cc-gen-panel" data-testid="city-gen-panel">
        <div class="cc-panel-head">
          <strong>生成城市底稿</strong>
          <span class="cc-sub">同种子 + 同参数 = 同一座城</span>
        </div>
        <div class="cc-row">
          <label>时代</label>
          <select v-model="genForm.era" data-testid="city-gen-era">
            <option value="stone">砖石城（城墙 + 水壕 + 宫城）</option>
            <option value="earth">土城（厚夯土墙 + 干壕 + 木栅）</option>
            <option value="ruin">残城（断墙残段 + 遗址路）</option>
            <option value="open">开城（无墙 + 环城林荫道）</option>
            <option value="modern">现代/未来城（无墙无壕 + 宽路大街区 + 平顶楼/高层）</option>
          </select>
        </div>
        <div class="cc-row">
          <label>城市半径</label>
          <input v-model.number="genForm.extent" type="range" min="150" max="600" step="10"
                 data-testid="city-gen-extent" />
          <span class="cc-val">{{ genForm.extent }}m（直径 {{ genForm.extent * 2 }}m）</span>
        </div>
        <div class="cc-row">
          <label>街巷间距</label>
          <input v-model.number="genForm.roadSep" type="range" min="30" max="100" step="5"
                 data-testid="city-gen-roadsep" />
          <span class="cc-val">{{ genForm.roadSep }}（越小越密）</span>
        </div>
        <div class="cc-row">
          <label>人口</label>
          <input v-model.number="genForm.pop" type="range" min="0.15" max="1" step="0.05"
                 data-testid="city-gen-pop" />
          <span class="cc-val">{{ Math.round(genForm.pop * 100) }}%</span>
        </div>
        <div class="cc-row">
          <label>种子</label>
          <input v-model="genForm.seed" type="text" class="cc-input" spellcheck="false"
                 placeholder="留空 = 用城市 id" data-testid="city-gen-seed" />
          <Button variant="ghost" size="xs" class="cc-btn" data-testid="city-gen-dice" @click="rollSeed">换一个</Button>
        </div>
        <div class="cc-row" :class="{ dim: genForm.era !== 'modern' }">
          <label>建筑风格库</label>
          <select v-model="genForm.style" data-testid="city-gen-style" :disabled="genForm.era !== 'modern'">
            <option value="auto">自动（按街区性格配）</option>
            <option value="china">中式住宅（OFMP）</option>
            <option value="north-america">北美住宅（OFMP）</option>
            <option value="europe">欧式住宅（OFMP）</option>
            <option value="japan">日式町屋（OFMP）</option>
            <option value="office">高层办公（OFMP）</option>
            <option value="industrial">工业（OFMP）</option>
            <option value="commercial">商业街区（OFMP）</option>
            <option value="mixed-residential">混合住宅（OFMP）</option>
          </select>
        </div>
        <div v-if="lockSummary.total" class="cc-warn" data-testid="city-gen-locks">
          已锁定：{{ lockSummary.objects }} 个对象 / {{ lockSummary.blocks }} 个街区 / {{ lockSummary.layers }} 个图层。
          重生成只改没锁的；绕不开的位置留空并在图上标出。
        </div>
        <div v-else class="cc-note" data-testid="city-gen-locks">
          没有锁定内容：重生成会整份按新参数重算。手改过的内容可先回编辑态锁住（新建对象会自动上锁）。
        </div>
        <div v-if="backupAt" class="cc-note" data-testid="city-gen-backup">
          已备份上次重生成前的城市（{{ backupAt }}）
          <Button variant="ghost" size="xs" class="cc-btn tiny" data-testid="city-gen-restore-backup" @click="restoreBackup">恢复备份</Button>
        </div>
        <div v-if="regenReport" class="cc-report" data-testid="city-gen-report">{{ regenReport }}</div>
        <div class="cc-gen-actions">
          <Button variant="ghost" size="xs" class="cc-btn primary" data-testid="city-gen-apply" :disabled="genBusy || readOnly"
                  @click="applyGenerate">{{ genBusy ? '生成中…' : '生成 / 重生成' }}</Button>
          <Button variant="ghost" size="xs" class="cc-btn" data-testid="city-gen-blank" :disabled="genBusy || readOnly"
                  title="清空成一张空白城市，从零开始手画" @click="startBlank">从空白起手</Button>
          <Button variant="ghost" size="xs" class="cc-btn" data-testid="city-gen-restore-generated" :disabled="genBusy || readOnly || !authored"
                  title="丢掉手改，回到按当前参数生成的底稿">还原为生成底稿</Button>
          <Button variant="ghost" size="xs" class="cc-btn" data-testid="city-gen-cancel" @click="setMode('browse')">收起</Button>
        </div>
        <div class="cc-note">
          城市底图统一用 MapLibre GL 渲染：现代城走 Bright 改写样式（纯虚构生成器出数据，不含真实 OSM 数据）；
          古城四档（砖石 / 土城 / 残城 / 开城）走纸面制图矢量样式（沿用原制图色板与图层）。
          生成的底稿自动含路名、地标、POI 与地名标注（按 MapLibre 避让出字，放大后逐步露出）。
        </div>
      </aside>

      <!-- 编辑态：左工具条 -->
      <div v-if="mode === 'edit'" class="cc-edit-tools" data-testid="city-edit-tools">
        <div class="cc-tools-title">工具</div>
        <Button variant="ghost" size="xs" v-for="t in tools" :key="t.key" class="cc-tool" :class="{ active: editTool === t.key }"
                :data-testid="'tool-' + t.key" :title="t.hint" @click="chooseTool(t.key)">
          <span class="cc-tool-ico">{{ t.icon }}</span><span>{{ t.label }}</span>
        </Button>
        <div v-if="editTool === 'poi'" class="cc-tool-extra">
          <select v-model.number="poiPresetIdx" data-testid="tool-poi-preset">
            <option v-for="(p, i) in poiPresets" :key="p.kind + i" :value="i">{{ p.name }}</option>
          </select>
        </div>
        <div v-if="editTool === 'label'" class="cc-tool-extra">
          <input v-model="labelText" class="cc-input" data-testid="tool-label-text" placeholder="标注文字" />
        </div>
        <div v-if="editTool === 'house'" class="cc-tool-extra">
          <label class="cc-mini">层数 <input v-model.number="houseFloors" type="number" min="1" max="80" data-testid="tool-house-floors" /></label>
        </div>
        <div v-if="draft" class="cc-tool-extra">
          <div class="cc-note">已点 {{ draft.pts.length }} 个点（双击或点“完成”）</div>
          <Button variant="ghost" size="xs" class="cc-btn tiny primary" data-testid="tool-finish" @click="finishDraft">完成</Button>
          <Button variant="ghost" size="xs" class="cc-btn tiny" @click="cancelDraft">取消</Button>
        </div>
        <div class="cc-tools-hint">{{ currentToolHint }}</div>
      </div>

      <!-- 编辑态：右抽屉（图层 + 属性 + 历史） -->
      <aside v-if="mode === 'edit' && drawerOpen" class="cc-panel cc-drawer" data-testid="city-edit-drawer">
        <div class="cc-panel-head">
          <strong>图层与属性</strong>
          <div class="cc-hist">
            <Button variant="ghost" size="xs" class="cc-btn tiny" data-testid="city-undo" :disabled="!undoStack.length" @click="undo">撤销</Button>
            <Button variant="ghost" size="xs" class="cc-btn tiny" data-testid="city-redo" :disabled="!redoStack.length" @click="redo">重做</Button>
          </div>
        </div>
        <div class="cc-sec">图层（显隐 / 锁定）</div>
        <div v-for="l in layerDefs" :key="l.key" class="cc-layer-row">
          <label class="cc-check">
            <input type="checkbox" v-model="vis[l.key]" :data-testid="'layer-toggle-' + l.key"
                   @change="onLayerVisibility" />
            <span>{{ l.label }}</span>
            <span class="cc-count">{{ layerCount(l) }}</span>
          </label>
          <Button variant="ghost" size="xs" class="cc-lockbtn" :class="{ on: isLayerLocked(locks, l.key) }"
                  :data-testid="'layer-lock-' + l.key" :title="isLayerLocked(locks, l.key) ? '解锁图层' : '锁定图层（重生成不动）'"
                  @click="toggleLayerLock(l.key)">{{ isLayerLocked(locks, l.key) ? '已锁' : '锁定' }}</Button>
        </div>
        <div class="cc-sec">选中对象</div>
        <div v-if="!selected || !selObj" class="cc-empty">在画布上点选道路 / 房屋 / 标注 / POI / 街区 / 城门 / 河流 / 地标</div>
        <template v-else>
          <div class="cc-sel-head">
            <span class="cc-badge">{{ selInfo.kindLabel }}</span>
            <span class="cc-sel-id">{{ selected.id }}</span>
          </div>
          <div class="cc-row">
            <label>锁定</label>
            <Button variant="ghost" size="xs" class="cc-btn tiny" :class="{ primary: isSelLocked }" data-testid="prop-lock" @click="toggleSelLock">
              {{ isSelLocked ? '已锁定（重生成不动）' : '锁定此对象' }}
            </Button>
          </div>
          <div v-if="selected.layer === 'label'" class="cc-row">
            <label>文字</label>
            <input class="cc-input" :value="selObj.text" data-testid="prop-text" @change="onProp('text', $event.target.value)" />
          </div>
          <div v-if="selected.layer === 'label'" class="cc-row">
            <label>类型</label>
            <select :value="selObj.kind" data-testid="prop-kind" @change="onProp('kind', $event.target.value)">
              <option value="custom">自定义</option><option value="city">城名</option><option value="ward">坊/片区</option>
              <option value="street">路名</option><option value="poi">POI 标注</option><option value="landmark">地标</option>
            </select>
          </div>
          <div v-if="selected.layer === 'poi' || selected.layer === 'landmark'" class="cc-row">
            <label>名称</label>
            <input class="cc-input" :value="selObj.name" data-testid="prop-name" @change="onProp('name', $event.target.value)" />
          </div>
          <div v-if="selected.layer === 'poi'" class="cc-row">
            <label>图标</label>
            <select :value="selObj.icon" data-testid="prop-icon" @change="onProp('icon', $event.target.value)">
              <option v-for="ic in poiIcons" :key="ic" :value="ic">{{ ic }}</option>
            </select>
            <input type="color" :value="selObj.color || '#c9704a'" data-testid="prop-color" @change="onProp('color', $event.target.value)" />
          </div>
          <div v-if="selected.layer === 'poi' || selected.layer === 'landmark' || selected.layer === 'house'" class="cc-row col">
            <label>描述 / 备注</label>
            <textarea class="cc-textarea" :value="selObj.description || ''" data-testid="prop-description"
                      placeholder="写点关于这个地方的文字（名字当桥会搜它）"
                      @change="onProp('description', $event.target.value)"></textarea>
          </div>
          <div v-if="selected.layer === 'road'" class="cc-row">
            <label>等级</label>
            <select :value="selObj.grade" data-testid="prop-grade" @change="onProp('grade', $event.target.value)">
              <option value="arterial">主干道</option><option value="main">主街</option>
              <option value="lane">巷</option><option value="river">滨河路</option>
              <option value="outer">郊野路</option><option value="highway">官道/高速</option>
            </select>
          </div>
          <div v-if="selected.layer === 'road' || selected.layer === 'river'" class="cc-row">
            <label>线型</label>
            <label class="cc-check">
              <input type="checkbox" :checked="!!selObj.smooth" data-testid="prop-smooth"
                     @change="onProp('smooth', $event.target.checked)" />
              <span>平滑曲线（弯道，落点当控制点）</span>
            </label>
          </div>
          <div v-if="selected.layer === 'road' || selected.layer === 'river' || selected.layer === 'house'" class="cc-note">
            顶点：拖白点改形状 · 双击线上加点 · Alt+点顶点（或选中顶点后按 Delete）删点
          </div>
          <div v-if="selected.layer === 'house'" class="cc-row">
            <label>层数</label>
            <input type="number" min="1" max="80" class="cc-input" :value="selObj.floors || 1" data-testid="prop-floors"
                   @change="onProp('floors', Math.max(1, Number($event.target.value) || 1))" />
          </div>
          <div v-if="selected.layer === 'house' && (selObj.flat || selObj.style)" class="cc-row">
            <label>风格</label>
            <select :value="selObj.style || 'auto'" data-testid="prop-style" @change="onProp('style', $event.target.value)">
              <option value="auto">自动</option><option value="china">中式住宅</option>
              <option value="north-america">北美住宅</option><option value="europe">欧式住宅</option>
              <option value="japan">日式町屋</option><option value="office">高层办公</option>
              <option value="industrial">工业</option><option value="commercial">商业街区</option>
              <option value="mixed-residential">混合住宅</option>
            </select>
          </div>
          <div v-if="selected.layer === 'block'" class="cc-row">
            <label>用地</label>
            <select :value="selObj.cover || 'built'" data-testid="prop-cover" @change="onProp('cover', $event.target.value)">
              <option value="built">建成</option><option value="park">公园</option>
              <option value="orchard">园圃</option><option value="green">绿地</option>
            </select>
          </div>
          <div class="cc-card-actions">
            <Button variant="ghost" size="xs" class="cc-btn tiny" data-testid="prop-bridge" @click="openBridge(selInfo.name)">名字当桥</Button>
            <Button variant="ghost" size="xs" class="cc-btn tiny danger" data-testid="prop-delete" @click="deleteSelected">删除</Button>
          </div>
        </template>
        <div class="cc-sec">备选</div>
        <Button variant="ghost" size="xs" class="cc-btn tiny" :disabled="!backupAt || readOnly" data-testid="city-drawer-restore-backup" @click="restoreBackup">恢复重生成前的备份</Button>
      </aside>

      <!-- 编辑态：底部选中条 -->
      <div v-if="mode === 'edit' && selected && selInfo" class="cc-selbar" data-testid="city-selection-bar">
        <span class="cc-badge">{{ selInfo.kindLabel }}</span>
        <span class="cc-selbar-name">{{ selInfo.name }}</span>
        <span class="cc-selbar-hint">{{ selHint }}</span>
        <Button variant="ghost" size="xs" class="cc-btn tiny" :class="{ primary: isSelLocked }" data-testid="sel-lock" @click="toggleSelLock">
          {{ isSelLocked ? '已锁定' : '锁定' }}
        </Button>
        <Button variant="ghost" size="xs" class="cc-btn tiny danger" data-testid="sel-delete" @click="deleteSelected">删除</Button>
        <Button variant="ghost" size="xs" class="cc-x" @click="clearSelection" title="取消选中">×</Button>
      </div>

      <!-- 名字当桥面板（只读全文检索三源） -->
      <aside v-if="bridgeOpen" class="cc-panel cc-bridge" data-testid="city-bridge-panel">
        <div class="cc-panel-head">
          <strong>名字当桥 · “{{ bridgeQuery }}”</strong>
          <Button variant="ghost" size="xs" class="cc-x" @click="bridgeOpen = false" title="关闭">×</Button>
        </div>
        <div class="cc-note">
          只读全文检索三处：Obsidian 知识库 + 司天文字（实体/节点/地点备注）+ 外部文稿。
          同名只认字面，不自动认同名/别名；不写回任何笔记。
        </div>
        <div class="cc-bridge-q">
          <input v-model="bridgeQuery" class="cc-input" data-testid="city-bridge-query"
                 @keyup.enter="runBridgeSearch()" />
          <Button variant="ghost" size="xs" class="cc-btn tiny primary" data-testid="city-bridge-search" @click="runBridgeSearch()">{{ bridgeBusy ? '搜索中…' : '搜索' }}</Button>
        </div>
        <div class="cc-bridge-tools">
          <input ref="ronghuaInput" type="file" webkitdirectory directory multiple class="cc-hidden"
                 data-testid="city-ronghua-input" @change="onRonghuaFolder" />
          <Button variant="ghost" size="xs" class="cc-btn tiny" data-testid="city-ronghua-pick" @click="pickRonghuaFolder">
            {{ ronghuaLabel || '选择外部文稿文件夹（只读）' }}
          </Button>
          <span v-if="ronghuaNote" class="cc-note inline">{{ ronghuaNote }}</span>
        </div>
        <div v-for="grp in bridgeGroups" :key="grp.key" class="cc-bridge-group" :data-testid="'city-bridge-group-' + grp.key">
          <div class="cc-sec">{{ grp.label }} <span class="cc-count">{{ grp.items.length }}</span></div>
          <div v-if="grp.note" class="cc-note">{{ grp.note }}</div>
          <div v-if="!grp.items.length && !grp.note" class="cc-empty">没有命中</div>
          <Button variant="ghost" size="xs" v-for="(r, i) in grp.items" :key="grp.key + i" class="cc-bridge-item"
                  :data-testid="'city-bridge-result-' + grp.key + '-' + i" @click="openBridgeDetail(grp, r)">
            <span class="cc-bi-title">{{ r.title }}</span>
            <span class="cc-bi-snippet">{{ r.snippet }}</span>
          </Button>
        </div>
        <div v-if="bridgeDetail" class="cc-bridge-detail" data-testid="city-bridge-detail">
          <div class="cc-sec">原文 · {{ bridgeDetail.title }}</div>
          <div class="cc-bridge-text" v-html="bridgeDetailHtml"></div>
        </div>
      </aside>

      <div v-if="msg" class="cc-msg" :class="{ err: msgErr }" data-testid="city-msg">{{ msg }}</div>
      <div class="cc-help-hint">
        滚轮缩放 · 拖空白平移 · {{ mode === 'edit' ? '点选后可拖动；Delete 删除' : '点击 POI / 地标 / 标注可看信息' }}
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, shallowRef, watch, onMounted, onBeforeUnmount, nextTick, toRaw } from 'vue';
import { useGeodataStore } from '../store/geodata';
import { useProjectStore } from '../store/projectStore';
import { Button } from './ui/button';
import { generateCityDoc, normalizeCityDoc } from '../utils/cityDoc';
import { fitCityDocView, bakeCityBaseLayer, drawCityDoc, paintCityDecor, paintCityTerrain, cityDocBg } from '../utils/cityDocRender';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  buildModernStyle, cameraForView, updateModernSources, addModernMapIcons, applyModernVisibility, docToLngLat,
} from '../utils/cityModernMap';
import { buildAncientImageStyle, ancientBaseCorners } from '../utils/cityAncientMap';
import { OFMP_STYLE_LABELS } from '../utils/ofmpStyles';
import {
  normalizeLocks, setLock, isLayerLocked, isObjectLocked, isBlockLocked, locksCount, mergeRegenerated,
} from '../utils/cityLock';
import {
  hitTestCity, addRoad, addHouse, addLabel, addPoi, addLandmark, addGate, addRiver, addLake, addGreen, addBridge,
  translateObjectInPlace, updateObject, deleteObject, findObject, emptyEditableCityDoc, describeObject,
  editableVertices, setVertexInPlace, insertVertexInPlace, removeVertexInPlace, nearestEdge,
} from '../utils/cityEdit';
import { normalizeCityParams, resolveCityDoc, citySaveReading, isDefaultCityParams } from '../utils/cityProject';

const props = defineProps({ cityNode: { type: Object, default: null } });
const emit = defineEmits(['back', 'dirty']);

const store = useGeodataStore();
const projectStore = useProjectStore();

const cityId = computed(() => String((props.cityNode && props.cityNode.id) || 'city'));
const cityName = computed(() => (props.cityNode && (props.cityNode.name || props.cityNode.displayName)) || cityId.value);
const readOnly = computed(() => store.isReadOnly || !projectStore.isOpen);
const readOnlyReason = computed(() => store.readOnlyReason || (projectStore.isOpen ? '当前只读' : '先打开或新建一个项目，才能保存城市修改'));

const stageRef = ref(null);
const mapWrapRef = ref(null);
const mapActive = ref(false);
const canvas = ref(null);
const doc = shallowRef(null);
const docRev = ref(0);
const authored = ref(false);
const mode = ref('browse');
const editTool = ref('select');
const drawerOpen = ref(true);
const selected = ref(null);
const locks = ref(normalizeLocks(null));
const params = reactive({ seed: '', extent: 260, roadSep: 60, era: 'stone', pop: 1, style: 'auto' });
const genForm = reactive({ seed: '', extent: 260, roadSep: 60, era: 'stone', pop: 1, style: 'auto' });

const vis = reactive({ roads: true, blocks: true, parcels: true, labels: true, pois: true, water: true, walls: true, bridges: true, landmarks: true, country: true });
const layerDefs = [
  { key: 'roads', label: '道路' }, { key: 'parcels', label: '房屋' }, { key: 'blocks', label: '街区/绿地' },
  { key: 'labels', label: '标注/路名' }, { key: 'pois', label: 'POI 圆标' }, { key: 'water', label: '河湖桥' },
  { key: 'walls', label: '城墙与门' }, { key: 'landmarks', label: '地标院落' }, { key: 'country', label: '郊野/背景' },
];
const tools = [
  { key: 'select', label: '选择/移动', icon: '选', hint: '点选对象；拖白点改形状 · 双击边加点 · Alt+点顶点删点 · 拖空白平移' },
  { key: 'road', label: '画道路', icon: '路', hint: '连续点击落点，双击或点“完成”结束（画完可勾“平滑曲线”变弯道）' },
  { key: 'house', label: '画房屋', icon: '屋', hint: '按住拖一个矩形（太小则按默认尺寸放一栋）' },
  { key: 'label', label: '加标注', icon: '字', hint: '点一下放一条文字标注（文字在左侧改）' },
  { key: 'poi', label: '加 POI', icon: '点', hint: '点一下放一个彩色 POI 圆标' },
  { key: 'gate', label: '开门', icon: '门', hint: '点城墙附近，在最近墙段上开一座门' },
  { key: 'river', label: '画河', icon: '河', hint: '连续点击落点画河，双击结束（画完可勾“平滑曲线”）' },
  { key: 'bridge', label: '画桥', icon: '桥', hint: '在河 / 湖上按住从一岸拖到另一岸架一座桥' },
  { key: 'lake', label: '画湖', icon: '湖', hint: '点一下放一个湖' },
  { key: 'green', label: '画绿地', icon: '园', hint: '按住拖一个矩形作为公园/绿地' },
  { key: 'landmark', label: '加地标', icon: '标', hint: '点一下放一座地标（名称在右侧改）' },
  { key: 'erase', label: '橡皮', icon: '删', hint: '点对象删除' },
];
const poiPresets = [
  { kind: 'cafe', name: '咖啡馆', icon: 'table', color: '#8b5e3c' },
  { kind: 'restaurant', name: '餐馆', icon: 'table', color: '#e07a5f' },
  { kind: 'shop', name: '店铺', icon: 'store', color: '#d08a3e' },
  { kind: 'tea', name: '茶馆', icon: 'shop', color: '#4f9a6a' },
  { kind: 'inn', name: '客栈', icon: 'bed', color: '#7d6dc0' },
  { kind: 'apothecary', name: '药铺', icon: 'package', color: '#3c8d8a' },
  { kind: 'temple', name: '寺观', icon: 'church', color: '#b5651d' },
  { kind: 'hospital', name: '医院', icon: 'shield', color: '#d9534f' },
  { kind: 'school', name: '学校', icon: 'layers', color: '#5b8def' },
  { kind: 'park', name: '公园', icon: 'tree', color: '#4e9a51' },
  { kind: 'dock', name: '码头', icon: 'anchor', color: '#2a8fb8' },
];
const poiIcons = ['map-pin', 'store', 'building', 'home', 'table', 'bed', 'package', 'church', 'shield', 'layers', 'tree', 'anchor', 'factory', 'star', 'flame'];
const poiPresetIdx = ref(0);
const labelText = ref('新标注');
const houseFloors = ref(1);
const searchQuery = ref('');
const searchOpen = ref(false);
const msg = ref('');
const msgErr = ref(false);
let msgTimer = 0;
const saveHint = computed(() => {
  if (!projectStore.isOpen) return '未打开项目（不保存）';
  if (projectStore.saveStatus === 'saving') return '正在写入磁盘…';
  if (projectStore.saveStatus === 'error') return '保存失败';
  if (projectStore.dirty) return '有改动，稍后自动保存…';
  return '';
});
const regenReport = ref('');
const backupAt = ref('');
const lastBackup = ref('');
const genBusy = ref(false);
const lastGenerateMs = ref(0);
const lastExport = ref(null);

const view = reactive({ k: 1, ox: 0, oy: 0 });
let dpr = 1;
let baseCache = null;
let baseBakeMs = 0;
let frameMs = 0;
let rafId = 0;
const undoStack = ref([]);
const redoStack = ref([]);
const isPanning = ref(false);
let panStart = null;
const drag = ref(null); // { kind, id, startDoc, delta, live, snap, moved }
const draft = ref(null); // { tool:'road'|'river', pts:[] }
const boxDraft = ref(null); // { tool, x0,y0,x1,y1 }
const bridgeDraft = ref(null); // { a:[x,y], b:[x,y] }
const activeVertex = ref(null); // 当前高亮的顶点下标（选中路/河/房屋后可拖、可删）
let vertexDrag = null; // { kind, id, index, snap, moved }

const hoverDoc = ref(null);

function setMsg(text, isErr = false) {
  msg.value = text; msgErr.value = isErr;
  if (msgTimer) clearTimeout(msgTimer);
  if (text) msgTimer = window.setTimeout(() => { if (!isErr) msg.value = ''; }, 4200);
}

const eraLabel = computed(() => {
  const map = { stone: '砖石城', earth: '土城', ruin: '残城', open: '开城', modern: '现代城' };
  const e = (doc.value && doc.value.params && doc.value.params.era) || params.era || 'stone';
  const style = doc.value && doc.value.params && doc.value.params.style;
  const sl = e === 'modern' && style && style !== 'auto' ? ` · ${OFMP_STYLE_LABELS[style] || style}` : '';
  return (map[e] || e) + sl;
});

const lockSummary = computed(() => locksCount(locks.value));

const selObj = computed(() => {
  void docRev.value;
  if (!selected.value || !doc.value) return null;
  return findObject(doc.value, selected.value.layer, selected.value.id);
});
const selInfo = computed(() => {
  void docRev.value;
  const o = selObj.value;
  if (!o || !selected.value) return null;
  const layer = selected.value.layer;
  const d = describeObject(layer, o);
  let description = '';
  if (layer === 'poi' || layer === 'landmark' || layer === 'house') description = o.description || '';
  else if (layer === 'road') description = o.name || (o.grade ? `等级：${o.grade}` : '');
  else if (layer === 'block') description = `${o.cover === 'park' ? '公园' : o.cover === 'green' ? '绿地' : o.cover === 'orchard' ? '园圃' : '建成街区'} · 面积约 ${Math.round(o.area || 0)} m²`;
  else if (layer === 'gate') description = '城墙上的门（可拖动改位置）';
  else if (layer === 'river') description = `河宽 ${Math.round((o.w || 10))} m`;
  else if (layer === 'lake') description = `湖面半径约 ${Math.round(o.r || 10)} m`;
  let coords = '';
  if (['poi', 'label', 'landmark', 'gate'].includes(layer) && Number.isFinite(o.x)) coords = `坐标 (${Math.round(o.x)}, ${Math.round(o.y)}) m`;
  return { kindLabel: d.kindLabel, name: d.name, description, coords };
});
const isSelLocked = computed(() => {
  if (!selected.value) return false;
  const lk = locks.value;
  if (selected.value.layer === 'block') return isBlockLocked(lk, selected.value.id);
  return isObjectLocked(lk, selected.value.id);
});

const currentToolHint = computed(() => (tools.find((t) => t.key === editTool.value) || tools[0]).hint);
const selHint = computed(() => {
  if (editTool.value !== 'select') return currentToolHint.value;
  const l = selected.value && selected.value.layer;
  if (l === 'road' || l === 'river' || l === 'house') return '拖白点改形状 · 双击线加点 · Alt+点删点 · 拖对象移动';
  return '拖动可移动 · Delete 删除';
});

const searchMatches = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q || !doc.value) return [];
  const out = [];
  const L = doc.value.layers || {};
  for (const p of L.pois || []) if (p && p.name && p.name.toLowerCase().includes(q)) out.push({ key: 'poi:' + p.id, kind: 'poi', id: p.id, layer: 'poi', name: p.name, kindLabel: 'POI', extra: p.kind || '', x: p.x, y: p.y });
  for (const m of L.landmarks || []) if (m && m.name && m.name.toLowerCase().includes(q)) out.push({ key: 'lm:' + m.id, kind: 'landmark', id: m.id, layer: 'landmark', name: m.name, kindLabel: '地标', extra: '', x: m.x, y: m.y });
  for (const l of L.labels || []) if (l && l.text && l.text.toLowerCase().includes(q)) out.push({ key: 'lb:' + l.id, kind: 'label', id: l.id, layer: 'label', name: l.text, kindLabel: l.kind === 'street' ? '路名' : l.kind === 'city' ? '城名' : '地名', extra: '', x: l.x, y: l.y });
  for (const r of L.roads || []) if (r && r.name && r.name.toLowerCase().includes(q)) out.push({ key: 'rd:' + r.id, kind: 'road', id: r.id, layer: 'road', name: r.name, kindLabel: '道路', extra: r.grade || '', x: r.pts?.[0]?.[0] || 0, y: r.pts?.[0]?.[1] || 0 });
  return out.slice(0, 30);
});

// ===== 图层 / 渲染 =====
function layerOpts() {
  return { roads: vis.roads, blocks: vis.blocks, parcels: vis.parcels, labels: vis.labels, pois: vis.pois, water: vis.water, walls: vis.walls, bridges: vis.bridges, landmarks: vis.landmarks, country: vis.country };
}
let terrainCache = null;   // { key, canvas }：地形/山体晕渲（按 seed + 尺寸缓存；编辑重烘底图不再重算）
let highResTimer = 0;
function lowResPx() { return Math.max(1.25, Math.min(1.7, 720 / Math.max(100, (doc.value && doc.value.frame.w) || 600))); }
function highResPx() { return Math.max(2.0, Math.min(2.8, 1450 / Math.max(100, (doc.value && doc.value.frame.w) || 600))); }
function ensureTerrain() {
  const d = doc.value;
  const key = [d.meta && d.meta.seedInt, d.frame.w, d.frame.h, d.meta && d.meta.generator].join(':');
  if (terrainCache && terrainCache.key === key) return terrainCache.canvas;
  if (d.meta && d.meta.generator === 'blank') { terrainCache = { key, canvas: null }; return null; }
  // 地形/晕渲是低频背景：固定 1.0px/m 缓存（600px 宽），底图重烘/放大时直接放大复用，不重算
  const tpx = 1.0;
  const cw = Math.max(1, Math.ceil(d.frame.w * tpx)), ch = Math.max(1, Math.ceil(d.frame.h * tpx));
  const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
  const ctx = cv.getContext('2d');
  ctx.setTransform(tpx, 0, 0, -tpx, cw / 2, ch / 2);
  paintCityTerrain(ctx, d);
  terrainCache = { key, canvas: cv };
  return cv;
}
function rebuildBase(pxOverride) {
  // 2026-12-31 修正：古城保留原 Canvas2D 手绘底稿观感，但交给 MapLibre 图片源出图（栈是 MapLibre）
  // 所以古城仍要烘 baseCache；烘好后同步热换 MapLibre 的 anc-base 图源。底图没起来（失败兜底）时也直接用它兜底。
  if (!doc.value || isModernDoc(doc.value)) { baseCache = null; return; }
  const t0 = performance.now();
  try {
    const pxPerM = pxOverride || (baseCache && baseCache.pxPerM) || lowResPx();
    const sig = docRev.value + ':' + pxPerM.toFixed(2) + ':' + JSON.stringify(vis);
    if (baseCache && baseCache.sig === sig) { pushAncientBaseToMap(); return; }
    const cw = Math.max(1, Math.ceil(doc.value.frame.w * pxPerM)), ch = Math.max(1, Math.ceil(doc.value.frame.h * pxPerM));
    const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = cityDocBg(doc.value); ctx.fillRect(0, 0, cw, ch);
    const tc = ensureTerrain();
    if (tc) { ctx.imageSmoothingEnabled = true; ctx.drawImage(tc, 0, 0, cw, ch); }
    ctx.save();
    ctx.setTransform(pxPerM, 0, 0, -pxPerM, cw / 2, ch / 2);
    drawCityDoc(ctx, doc.value, { k: pxPerM, ox: cw / 2, oy: ch / 2 }, {
      layers: layerOpts(), decorate: false, showConflicts: false, skipTerrain: true, skipBg: true, pxPerM,
    });
    ctx.restore();
    baseCache = { canvas: cv, w: doc.value.frame.w, h: doc.value.frame.h, pxPerM, sig };
    pushAncientBaseToMap();
  } catch (e) {
    baseCache = null;
  }
  baseBakeMs = Math.round((performance.now() - t0) * 10) / 10;
}
function scheduleHighRes() {
  if (highResTimer) clearTimeout(highResTimer);
  highResTimer = window.setTimeout(() => {
    highResTimer = 0;
    if (!doc.value || isModernDoc(doc.value)) return;
    const target = highResPx();
    if (!baseCache || baseCache.pxPerM < target - 0.05) {
      rebuildBase(target);
      requestRender();
    }
  }, 240);
}
const BLANK_GEN = (d) => d && d.meta && d.meta.generator === 'blank';
function drawStageBase(ctx, w, h) {
  const d = doc.value;
  if (!d) return;
  ctx.fillStyle = cityDocBg(d);
  ctx.fillRect(0, 0, w, h);
  const fw = d.frame.w, fh = d.frame.h;
  if (baseCache && baseCache.canvas) {
    const sx = view.ox - (fw / 2) * view.k, sy = view.oy - (fh / 2) * view.k;
    const sw = fw * view.k, sh = fh * view.k;
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(baseCache.canvas, sx, sy, sw, sh);
    return;
  }
  const vm = { k: view.k, ox: view.ox, oy: view.oy };
  ctx.save();
  ctx.setTransform(dpr * view.k, 0, 0, -dpr * view.k, dpr * view.ox, dpr * view.oy);
  drawCityDoc(ctx, d, vm, { layers: layerOpts(), selection: null, showLocks: false, showConflicts: false, decorate: false, pxPerM: view.k });
  ctx.restore();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawGhost(ctx) {
  const dr = drag.value;
  if (!dr || dr.live || !doc.value) return;
  const g = findObject(doc.value, dr.kind, dr.id);
  if (!g) return;
  const obj = (g.obj && g.owner) ? g.obj : g;
  const dx = dr.delta[0], dy = dr.delta[1];
  const lw = 2.2 / Math.max(0.3, view.k);
  ctx.save();
  ctx.strokeStyle = '#1e88ff'; ctx.fillStyle = 'rgba(30,136,255,0.16)';
  ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const poly = (pts, close) => {
    if (!Array.isArray(pts) || pts.length < 2) return;
    ctx.beginPath(); ctx.moveTo(pts[0][0] + dx, pts[0][1] + dy);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0] + dx, pts[i][1] + dy);
    if (close) { ctx.closePath(); ctx.fill(); }
    ctx.stroke();
  };
  if (dr.kind === 'road' || dr.kind === 'river' || dr.kind === 'bridge') {
    const pts = obj.pts || (obj.a && obj.b ? [obj.a, obj.b] : null);
    if (pts) poly(pts, false);
  } else if (dr.kind === 'house' || dr.kind === 'parcel' || dr.kind === 'block' || dr.kind === 'landmark') {
    if (Array.isArray(obj.poly)) poly(obj.poly, true);
    else { ctx.beginPath(); ctx.arc((obj.x || 0) + dx, (obj.y || 0) + dy, 9 / Math.max(0.3, view.k), 0, Math.PI * 2); ctx.stroke(); }
  } else if (dr.kind === 'wall') {
    poly(obj.loop, true);
  } else if (dr.kind === 'lake') {
    if (Array.isArray(obj.poly)) poly(obj.poly, true);
  } else if (dr.kind === 'gate') {
    ctx.beginPath(); ctx.arc(obj.x + dx, obj.y + dy, 9 / Math.max(0.3, view.k), 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
}

function drawToolPreview(ctx) {
  const k = Math.max(0.3, view.k);
  if (draft.value && draft.value.pts.length) {
    const pts = draft.value.pts.slice();
    if (hoverDoc.value && draft.value.pts.length) pts.push(hoverDoc.value.slice());
    ctx.save();
    ctx.strokeStyle = draft.value.tool === 'river' ? '#2a8fb8' : '#1e88ff';
    ctx.lineWidth = 2.2 / k; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([6 / k, 4 / k]);
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
    for (const p of draft.value.pts) { ctx.beginPath(); ctx.arc(p[0], p[1], 3 / k, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke(); }
    ctx.restore();
  }
  if (bridgeDraft.value) {
    const b = bridgeDraft.value;
    ctx.save();
    ctx.strokeStyle = '#8a6a3a';
    ctx.lineWidth = 5 / k; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(b.a[0], b.a[1]); ctx.lineTo(b.b[0], b.b[1]); ctx.stroke();
    ctx.strokeStyle = '#fdfbf3'; ctx.lineWidth = 3 / k;
    ctx.beginPath(); ctx.moveTo(b.a[0], b.a[1]); ctx.lineTo(b.b[0], b.b[1]); ctx.stroke();
    for (const q of [b.a, b.b]) { ctx.beginPath(); ctx.arc(q[0], q[1], 4 / k, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = '#8a6a3a'; ctx.lineWidth = 1.5 / k; ctx.stroke(); }
    ctx.restore();
  }
  if (boxDraft.value) {
    const b = boxDraft.value;
    const x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1), y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
    ctx.save();
    ctx.fillStyle = b.tool === 'green' ? 'rgba(110,170,90,0.28)' : 'rgba(30,136,255,0.18)';
    ctx.strokeStyle = b.tool === 'green' ? '#4e9a51' : '#1e88ff';
    ctx.lineWidth = 2 / k;
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([6 / k, 4 / k]);
    ctx.fillRect(x0, y0, Math.max(0.01, x1 - x0), Math.max(0.01, y1 - y0));
    ctx.strokeRect(x0, y0, Math.max(0.01, x1 - x0), Math.max(0.01, y1 - y0));
    ctx.restore();
  }
}

function renderNow() {
  const cvs = canvas.value;
  if (!cvs || !doc.value) return;
  const t0 = performance.now();
  const ctx = cvs.getContext('2d');
  if (!ctx) return;
  const w = cvs.width / dpr, h = cvs.height / dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  // 2026-12-31：现代城与古城都走 MapLibre 底图；底图没起来时退回 Canvas2D 烘焙兜底
  const mapBacked = !!(mapActive.value && modernMap && modernMapLoaded && doc.value);
  if (mapBacked) syncModernCamera();
  else drawStageBase(ctx, w, h);
  // 装饰层：现代城 POI/路名由 MapLibre 出（mapBase=true）；
  // 古城保留原 Canvas2D 装饰层（圆标/描边字/沿路排字都照旧，观感不变；mapBase=false）
  ctx.save();
  ctx.setTransform(dpr * view.k, 0, 0, -dpr * view.k, dpr * view.ox, dpr * view.oy);
  paintCityDecor(ctx, doc.value, {
    pxPerM: view.k, layers: layerOpts(), selection: selected.value, activeVertex: activeVertex.value,
    showLocks: mode.value === 'edit' || lockSummary.value.total > 0, showConflicts: true,
    mapBase: mapBacked && isModernDoc(doc.value),
  });
  if (mode.value === 'edit') { drawGhost(ctx); drawToolPreview(ctx); }
  ctx.restore();
  frameMs = performance.now() - t0;
}

function requestRender() {
  if (rafId) return;
  rafId = requestAnimationFrame(() => { rafId = 0; renderNow(); });
}
function bump(mutated = false) {
  docRev.value += 1;
  // 2026-12-31 修正：现代城由 MapLibre 矢量源直出；古城底图是 MapLibre 图片源（旧手绘烘焙），
  // 文档一变就重烘低清底稿并热换图片源（高清在空闲时补烘）。
  mapActive.value = true;
  const d = doc.value;
  const modern = isModernDoc(d);
  if (modernMap && modernMapLoaded && d && modernMapEra === docEraKind(d)) {
    try {
      if (modern) {
        syncMapSources(modernMap, d);
        syncMapVisibility(modernMap);
        syncModernCamera();
      }
    } catch (e) { /* ignore */ }
  }
  nextTick(() => { ensureMap(); });
  if (d && !modern) { rebuildBase(lowResPx()); scheduleHighRes(); }
  else if (mutated && !(modernMap && modernMapLoaded)) rebuildBase(lowResPx());
  requestRender();
}

// ===== 视口 =====
function canvasCssSize() {
  const cvs = canvas.value;
  return { w: (cvs && cvs.clientWidth) || 1, h: (cvs && cvs.clientHeight) || 1 };
}
function resizeCanvas() {
  const cvs = canvas.value;
  if (!cvs) return;
  const rect = cvs.getBoundingClientRect();
  dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.round(rect.width * dpr)), h = Math.max(1, Math.round(rect.height * dpr));
  if (cvs.width !== w || cvs.height !== h) { cvs.width = w; cvs.height = h; }
  if (modernMap) { try { modernMap.resize(); } catch (e) { /* ignore */ } }
}
function fitView() {
  if (!doc.value) return;
  const { w, h } = canvasCssSize();
  const v = fitCityDocView(doc.value, w, h, 28);
  view.k = v.k; view.ox = v.ox; view.oy = v.oy;
  requestRender();
}
function focusOn(x, y, k) {
  const { w, h } = canvasCssSize();
  if (Number.isFinite(k)) view.k = k;
  view.ox = w / 2 - x * view.k;
  view.oy = h / 2 + y * view.k;
  requestRender();
}
function screenToDoc(sx, sy) { return [(sx - view.ox) / view.k, (view.oy - sy) / view.k]; }
function eventDocPos(ev) {
  const cvs = canvas.value;
  const r = cvs.getBoundingClientRect();
  return screenToDoc(ev.clientX - r.left, ev.clientY - r.top);
}

// ===== 存档 / 读取 =====
function syncLocksToDoc() {
  if (!doc.value) return;
  doc.value.locks = normalizeLocks(locks.value);
}
function persistParams() {
  if (!projectStore.isOpen || readOnly.value) return;
  const norm = normalizeCityParams(params);
  // 未手改 + 参数全默认 → 连 entry 都不留（.sitian 里这座城市 0 字节）
  if (isDefaultCityParams(norm, cityId.value)) {
    const entry = projectStore.getCityEntry(cityId.value);
    if (entry && !entry.doc && locksCount(locks.value).total === 0) projectStore.deleteCityEntry(cityId.value);
    else if (entry) projectStore.saveCityParams(cityId.value, norm);
    return;
  }
  projectStore.saveCityParams(cityId.value, norm);
}
function persistLocks() {
  syncLocksToDoc();
  if (!projectStore.isOpen || readOnly.value) return;
  if (authored.value) projectStore.saveCityDoc(cityId.value, doc.value, normalizeLocks(locks.value));
  else {
    const lc = locksCount(locks.value);
    if (lc.total) projectStore.saveCityLocks(cityId.value, normalizeLocks(locks.value));
  }
}
function persistDoc() {
  syncLocksToDoc();
  if (!projectStore.isOpen || readOnly.value) return;
  if (!authored.value) return;
  const r = projectStore.saveCityDoc(cityId.value, doc.value, normalizeLocks(locks.value));
  if (r && r.success === false) setMsg(r.error || '保存失败', true);
}

function loadCity() {
  const id = cityId.value;
  const entry = projectStore.isOpen ? projectStore.getCityEntry(id) : null;
  const rawProj = { cities: entry ? { [id]: entry } : {} };
  Object.assign(params, normalizeCityParams(entry && entry.params, { seed: id }));
  params.seed = params.seed || id;
  Object.assign(genForm, { ...params });
  const resolved = resolveCityDoc(rawProj, id, cityName.value);
  doc.value = resolved.doc;
  authored.value = resolved.authored;
  locks.value = normalizeLocks((entry && entry.locks) || resolved.locks || null);
  syncLocksToDoc();
  selected.value = null;
  undoStack.value = []; redoStack.value = [];
  regenReport.value = ''; backupAt.value = ''; lastBackup.value = '';
  draft.value = null; boxDraft.value = null; drag.value = null;
  bridgeDraft.value = null; activeVertex.value = null; vertexDrag = null;
  terrainCache = null; baseCache = null;
  bump(false);
  nextTick(() => {
    resizeCanvas();
    fitView();
    rebuildBase(lowResPx());
    requestRender();
  });
}

// ===== 三态 =====
function setMode(m) {
  if (m === 'edit' && readOnly.value) { setMsg(readOnlyReason.value, true); return; }
  cancelDraft();
  mode.value = m;
  if (m === 'generate') { Object.assign(genForm, { ...params }); }
  requestRender();
}
function goBack() {
  const parentId = props.cityNode && props.cityNode.parentId;
  const parent = parentId && (store.nodes || []).find((n) => n && n.id === parentId);
  if (parent && parent.layer === 'region' && typeof store.selectArea === 'function') store.selectArea(parent);
  else if (typeof store.backToPlanet === 'function') store.backToPlanet();
  else store.backToWorld();
}

// ===== 撤销 / 重做 =====
function pushUndoSnap(snap, label) {
  undoStack.value.push({ label: label || '', snap });
  if (undoStack.value.length > 20) undoStack.value.shift();
  redoStack.value = [];
}
function beginEdit(label) {
  const snap = JSON.stringify(doc.value);
  return { snap, label };
}
function commitDoc(newDoc, label, snapIn) {
  const snap = snapIn !== undefined ? snapIn : JSON.stringify(doc.value);
  const before = snap === undefined ? null : snap;
  doc.value = newDoc;
  if (before !== null) pushUndoSnap(before, label);
  authored.value = true;
  bump(true);
  persistDoc();
}
function applyHistorySnap(snap) {
  const sel = selected.value;
  const next = normalizeCityDoc(JSON.parse(snap));
  doc.value = next;
  locks.value = normalizeLocks(next.locks || locks.value);
  authored.value = true;
  // 撤销/重做保留选中（对象还在的话），避免底部选中条突然消失
  if (sel && !findObject(next, sel.layer, sel.id)) selected.value = null;
  bump(true);
  persistDoc();
}
function undo() {
  if (!undoStack.value.length) return;
  const cur = JSON.stringify(doc.value);
  const entry = undoStack.value.pop();
  redoStack.value.push({ snap: cur, label: entry.label });
  applyHistorySnap(entry.snap);
  setMsg(`已撤销：${entry.label || '上一步'}`);
}
function redo() {
  if (!redoStack.value.length) return;
  const cur = JSON.stringify(doc.value);
  const entry = redoStack.value.pop();
  undoStack.value.push({ snap: cur, label: entry.label });
  applyHistorySnap(entry.snap);
  setMsg(`已重做：${entry.label || '下一步'}`);
}

// ===== 生成 / 重生成 / 空白 =====
function rollSeed() {
  genForm.seed = String(Math.floor(Math.random() * 1000000)).padStart(6, '0');
  params.seed = genForm.seed;
}
function applyGenerate() {
  if (genBusy.value) return;
  if (readOnly.value) { setMsg(readOnlyReason.value, true); return; }
  genBusy.value = true;
  const t0 = performance.now();
  try {
    Object.assign(params, normalizeCityParams(genForm, { seed: cityId.value }));
    params.seed = params.seed || cityId.value;
    const oldDoc = doc.value;
    const oldSnap = JSON.stringify(oldDoc);
    const lk = normalizeLocks(locks.value);
    const lc = locksCount(lk);
    const newDoc = generateCityDoc({ ...params, id: cityId.value, name: cityName.value });
    const genMs = Math.round((performance.now() - t0) * 10) / 10;
    let finalDoc = newDoc;
    let report = null;
    if (lc.total) {
      const merged = mergeRegenerated(oldDoc, newDoc, lk);
      finalDoc = merged.doc;
      report = merged.report;
    }
    if (finalDoc !== newDoc) finalDoc = normalizeCityDoc(finalDoc);
    finalDoc.locks = lk;
    // 备份
    lastBackup.value = oldSnap;
    backupAt.value = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    // 有锁定内容 → 合并结果必须整份存（否则重开参数会丢掉锁定旧物）；没有锁定 → 未手改只存参数
    doc.value = finalDoc;
    authored.value = lc.total > 0;
    locks.value = lk;
    selected.value = null;
    undoStack.value = []; redoStack.value = [];
    persistParams();
    if (authored.value) projectStore.saveCityDoc(cityId.value, finalDoc, lk);
    else {
      if (projectStore.isOpen) projectStore.clearCityDoc(cityId.value);
      if (lc.total) projectStore.saveCityLocks(cityId.value, lk);
      if (projectStore.isOpen && isDefaultCityParams(normalizeCityParams(params), cityId.value) && lc.total === 0) {
        const entry = projectStore.getCityEntry(cityId.value);
        if (entry && !entry.doc) projectStore.deleteCityEntry(cityId.value);
      }
    }
    bump(false);
    fitView();
    rebuildBase(lowResPx());
    requestRender();
    // 进画布后的总耗时（新生成 + 合并 + 首张底图烘焙；高清底图稍后在后台补烘）
    const totalMs = Math.round((performance.now() - t0) * 10) / 10;
    lastGenerateMs.value = totalMs;
    regenReport.value = report
      ? `已重生成：保留锁定 街区 ${report.preserved.blocks} / 对象 ${report.preserved.objects} / 宗地 ${report.preserved.parcels}；绕不开留空 ${report.conflictCount} 处（图上已标出）`
      : `已生成：${finalDoc.layers.roads.length} 条路 / ${finalDoc.layers.blocks.length} 个街区 / ${finalDoc.layers.parcels.length} 栋房屋 / ${finalDoc.layers.pois.length} 个 POI · 耗时 ${totalMs}ms`;
    emit('dirty', true);
    setMsg(regenReport.value);
  } catch (e) {
    setMsg(`生成失败：${(e && e.message) || e}`, true);
  } finally {
    genBusy.value = false;
  }
}
function startBlank() {
  if (readOnly.value) { setMsg(readOnlyReason.value, true); return; }
  const oldSnap = doc.value ? JSON.stringify(doc.value) : '';
  if (oldSnap) { lastBackup.value = oldSnap; backupAt.value = new Date().toLocaleTimeString('zh-CN', { hour12: false }); }
  Object.assign(params, normalizeCityParams(genForm, { seed: cityId.value }));
  const blank = emptyEditableCityDoc({ id: cityId.value, name: cityName.value, extent: params.extent, era: params.era, seed: params.seed || cityId.value });
  blank.locks = normalizeLocks(locks.value);
  doc.value = blank;
  authored.value = true;
  selected.value = null; undoStack.value = []; redoStack.value = [];
  mode.value = 'edit';
  persistParams();
  projectStore.saveCityDoc(cityId.value, blank, locks.value);
  bump(true);
  nextTick(() => { fitView(); });
  setMsg('已清空成空白城市：用左侧工具画路 / 房屋 / 标注 / POI…');
}
function restoreBackup() {
  if (!lastBackup.value || readOnly.value) return;
  const cur = JSON.stringify(doc.value);
  const restored = normalizeCityDoc(JSON.parse(lastBackup.value));
  doc.value = restored;
  locks.value = normalizeLocks(restored.locks || locks.value);
  undoStack.value.push({ snap: cur, label: '恢复备份前' });
  redoStack.value = [];
  authored.value = true;
  selected.value = null;
  bump(true); fitView();
  persistDoc();
  setMsg('已恢复上次重生成前的备份（可撤销）');
}
function restoreGenerated() {
  if (readOnly.value) return;
  lastBackup.value = JSON.stringify(doc.value);
  backupAt.value = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  Object.assign(params, normalizeCityParams(genForm, { seed: cityId.value }));
  if (projectStore.isOpen) projectStore.clearCityDoc(cityId.value);
  const resolved = resolveCityDoc({ cities: {} }, cityId.value, cityName.value);
  doc.value = resolved.doc;
  authored.value = false;
  locks.value = normalizeLocks(null);
  syncLocksToDoc();
  selected.value = null; undoStack.value = []; redoStack.value = [];
  bump(true); fitView();
  persistParams();
  setMsg('已丢弃手改，回到按当前参数生成的底稿');
}

// ===== 选中 / 搜索 =====
function select(kind, id) {
  if (!selected.value || selected.value.layer !== kind || selected.value.id !== id) activeVertex.value = null;
  selected.value = { layer: kind, id };
  docRev.value += 1;
  requestRender();
}
function clearSelection() { selected.value = null; activeVertex.value = null; requestRender(); }
function pickSearch(m) {
  searchOpen.value = false;
  select(m.layer, m.id);
  focusOn(m.x, m.y, Math.max(view.k, 1.6));
  setMsg(`已定位：${m.name}`);
}
function focusFirstMatch() { if (searchMatches.value.length) pickSearch(searchMatches.value[0]); }

// ===== 工具与绘制 =====
function chooseTool(key) {
  if (key !== editTool.value) cancelDraft();
  editTool.value = key;
  activeVertex.value = null;
  if (key !== 'select') selected.value = null;
}
function cancelDraft() { draft.value = null; boxDraft.value = null; drag.value = null; bridgeDraft.value = null; vertexDrag = null; requestRender(); }
function finishDraft() {
  const dr = draft.value;
  if (!dr) return;
  const pts = [];
  for (const p of dr.pts) {
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(last[0] - p[0], last[1] - p[1]) > 0.6) pts.push(p);
  }
  draft.value = null;
  if (pts.length < 2) { requestRender(); return; }
  const snap = JSON.stringify(doc.value);
  if (dr.tool === 'road') {
    const res = addRoad(doc.value, pts, 'main');
    if (res) { lockNew(res.kind, res.id); commitDoc(res.doc, '画道路', snap); select('road', res.id); }
  } else if (dr.tool === 'river') {
    const res = addRiver(doc.value, pts, 12);
    if (res) { lockNew(res.kind, res.id); commitDoc(res.doc, '画河', snap); select('river', res.id); }
  }
  requestRender();
}
function lockNew(kind, id) {
  if (kind === 'block' || kind === 'green') locks.value = setLock(locks.value, 'blocks', id, true);
  else locks.value = setLock(locks.value, 'objects', id, true);
  syncLocksToDoc();
}
function rectPoly(x0, y0, x1, y1) {
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]);
}
function buildHouse(p, poly) {
  const snap = JSON.stringify(doc.value);
  const modern = doc.value.params && doc.value.params.era === 'modern';
  const res = addHouse(doc.value, poly, { floors: houseFloors.value || (modern ? 4 : 1), style: modern ? (params.style !== 'auto' ? params.style : 'auto') : undefined });
  if (!res) return;
  lockNew(res.kind, res.id);
  commitDoc(res.doc, '画房屋', snap);
  select('house', res.id);
  editTool.value = 'select';
}

// ===== 顶点手柄（选中路 / 河 / 房屋后可拖点、加点、删点；勾“平滑曲线”变弯道）=====
const VERTEX_HANDLE_KINDS = new Set(['road', 'river', 'house']);
function selVertices() {
  if (!doc.value || !selected.value) return null;
  if (!VERTEX_HANDLE_KINDS.has(selected.value.layer)) return null;
  return editableVertices(doc.value, selected.value.layer, selected.value.id);
}
function handleHit(p) {
  const v = selVertices();
  if (!v) return -1;
  const tol = 8 / view.k;
  let best = -1, bd = tol;
  for (let i = 0; i < v.pts.length; i++) {
    const q = v.pts[i];
    if (!Array.isArray(q)) continue;
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d <= bd) { bd = d; best = i; }
  }
  return best;
}
function removeVertexAt(index) {
  if (!selected.value || !doc.value) return;
  const snap = JSON.stringify(doc.value);
  const ok = removeVertexInPlace(doc.value, selected.value.layer, selected.value.id, index);
  if (!ok) { setMsg('顶点已经是最少数量，不能再删', true); return; }
  activeVertex.value = null;
  commitDoc(doc.value, '删顶点', snap);
  setMsg('已删一个顶点（可撤销）');
}
function insertVertexAtPoint(p) {
  const v = selVertices();
  if (!v || !selected.value) return false;
  const e = nearestEdge(v.pts, p[0], p[1], v.closed);
  if (!e || e.dist > 10 / view.k) return false;
  const snap = JSON.stringify(doc.value);
  const idx = insertVertexInPlace(doc.value, selected.value.layer, selected.value.id, e.seg, e.px, e.py);
  if (idx < 0) return false;
  activeVertex.value = idx;
  commitDoc(doc.value, '加点', snap);
  setMsg('已在边上加一个顶点（拖它改形状）');
  return true;
}

// ===== 指针事件 =====
function startPan(ev, cvs) {
  const r = cvs.getBoundingClientRect();
  panStart = { sx: ev.clientX - r.left, sy: ev.clientY - r.top, ox: view.ox, oy: view.oy, moved: false };
  isPanning.value = true;
}
function onPointerDown(ev) {
  if (!doc.value) return;
  const cvs = canvas.value;
  if (!cvs) return;
  try { cvs.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
  if (ev.button === 2) return;
  const p = eventDocPos(ev);
  if (ev.button === 1) { startPan(ev, cvs); return; }
  if (mode.value !== 'edit') { startPan(ev, cvs); return; }
  const tool = editTool.value;
  if (tool === 'select') {
    // 顶点手柄优先：命中选中对象的顶点 → 拖点（Alt+点 = 删点）
    const hi = handleHit(p);
    if (hi >= 0 && selected.value) {
      if (ev.altKey) { removeVertexAt(hi); return; }
      activeVertex.value = hi;
      vertexDrag = { kind: selected.value.layer, id: selected.value.id, index: hi, snap: JSON.stringify(doc.value), moved: false };
      requestRender();
      return;
    }
    activeVertex.value = null;
    const hit = hitTestCity(doc.value, p[0], p[1], 7 / view.k, { hidden: hiddenLayers() });
    if (hit) {
      select(hit.kind, hit.id);
      const live = hit.kind === 'poi' || hit.kind === 'label';
      const o = (hit.obj && hit.obj.owner) ? hit.obj.obj : hit.obj;
      drag.value = {
        kind: hit.kind, id: hit.id, startDoc: p, delta: [0, 0], live,
        snap: JSON.stringify(doc.value), moved: false,
        orig: live ? { x: (o || hit.obj).x, y: (o || hit.obj).y } : null,
      };
      return;
    }
    selected.value = null;
    startPan(ev, cvs);
    return;
  }
  if (tool === 'road' || tool === 'river') {
    if (!draft.value || draft.value.tool !== tool) draft.value = { tool, pts: [] };
    draft.value.pts.push([Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]);
    requestRender();
    return;
  }
  if (tool === 'house' || tool === 'green') {
    boxDraft.value = { tool, x0: p[0], y0: p[1], x1: p[0], y1: p[1] };
    return;
  }
  if (tool === 'bridge') {
    bridgeDraft.value = { a: [p[0], p[1]], b: [p[0], p[1]] };
    requestRender();
    return;
  }
  if (tool === 'label') {
    const snap = JSON.stringify(doc.value);
    const res = addLabel(doc.value, p[0], p[1], (labelText.value || '').trim() || '新标注', 'custom');
    if (res) { lockNew(res.kind, res.id); commitDoc(res.doc, '加标注', snap); select('label', res.id); }
    return;
  }
  if (tool === 'poi') {
    const preset = poiPresets[Math.max(0, Math.min(poiPresets.length - 1, poiPresetIdx.value))] || poiPresets[0];
    const snap = JSON.stringify(doc.value);
    const res = addPoi(doc.value, p[0], p[1], { kind: preset.kind, name: preset.name, icon: preset.icon, color: preset.color });
    if (res) { lockNew(res.kind, res.id); commitDoc(res.doc, '加 POI', snap); select('poi', res.id); }
    return;
  }
  if (tool === 'gate') {
    const snap = JSON.stringify(doc.value);
    const res = addGate(doc.value, p[0], p[1]);
    if (res) { lockNew(res.kind, res.id); commitDoc(res.doc, '开城门', snap); select('gate', res.id); }
    else setMsg('附近没有城墙：先在生成态生成一座有墙的城（现代/开城无墙）', true);
    return;
  }
  if (tool === 'lake') {
    const snap = JSON.stringify(doc.value);
    const res = addLake(doc.value, p[0], p[1], 16);
    if (res) { lockNew(res.kind, res.id); commitDoc(res.doc, '画湖', snap); select('lake', res.id); }
    return;
  }
  if (tool === 'landmark') {
    const snap = JSON.stringify(doc.value);
    const res = addLandmark(doc.value, p[0], p[1], { name: '新地标', icon: 'building' });
    if (res) { lockNew(res.kind, res.id); commitDoc(res.doc, '加地标', snap); select('landmark', res.id); }
    return;
  }
  if (tool === 'erase') {
    const hit = hitTestCity(doc.value, p[0], p[1], 8 / view.k, { hidden: hiddenLayers() });
    if (hit) eraseHit(hit);
    return;
  }
}
function hiddenLayers() {
  const out = [];
  if (!vis.pois) out.push('pois');
  if (!vis.labels) out.push('labels');
  if (!vis.parcels) out.push('parcels');
  if (!vis.roads) out.push('roads');
  if (!vis.blocks) out.push('blocks');
  if (!vis.walls) out.push('walls');
  if (!vis.water) out.push('water');
  if (!vis.landmarks) out.push('landmarks');
  return out;
}
function eraseHit(hit) {
  const snap = JSON.stringify(doc.value);
  const next = deleteObject(doc.value, hit.kind, hit.id);
  if (next === doc.value) return;
  locks.value = normalizeLocks({
    ...locks.value,
    objects: (locks.value.objects || []).filter((x) => x !== hit.id),
    blocks: (locks.value.blocks || []).filter((x) => x !== hit.id),
  });
  if (hit.kind === 'block') {
    for (const p of doc.value.layers.parcels || []) if (p && p.blockId === hit.id) locks.value = setLock(locks.value, 'objects', p.id, false);
  }
  selected.value = null;
  commitDoc(next, '删除对象', snap);
  setMsg(`已删除${describeObject(hit.kind, hit.obj).kindLabel}`);
}
function deleteSelected() {
  if (!selected.value || !doc.value) return;
  const hit = { kind: selected.value.layer, id: selected.value.id, obj: selObj.value };
  eraseHit(hit);
}

function onPointerMove(ev) {
  if (!doc.value) return;
  const p = eventDocPos(ev);
  hoverDoc.value = p;
  if (isPanning.value && panStart) {
    const cvs = canvas.value, r = cvs.getBoundingClientRect();
    const dx = (ev.clientX - r.left) - panStart.sx, dy = (ev.clientY - r.top) - panStart.sy;
    if (Math.abs(dx) + Math.abs(dy) > 2) panStart.moved = true;
    view.ox = panStart.ox + dx; view.oy = panStart.oy + dy;
    requestRender();
    return;
  }
  if (vertexDrag) {
    const vd = vertexDrag;
    if (setVertexInPlace(doc.value, vd.kind, vd.id, vd.index, p[0], p[1])) {
      vd.moved = true;
      docRev.value += 1;
    }
    requestRender();
    return;
  }
  if (bridgeDraft.value) {
    bridgeDraft.value.b = [p[0], p[1]];
    requestRender();
    return;
  }
  if (drag.value) {
    const dr = drag.value;
    const dx = p[0] - dr.startDoc[0], dy = p[1] - dr.startDoc[1];
    if (Math.abs(dx) + Math.abs(dy) > 1 / view.k) dr.moved = true;
    dr.delta = [dx, dy];
    if (dr.live) {
      const f = findObject(doc.value, dr.kind, dr.id);
      const o = (f && f.obj && f.owner) ? f.obj : f;
      if (o) {
        o.x = Math.round((dr.orig.x + dx) * 100) / 100;
        o.y = Math.round((dr.orig.y + dy) * 100) / 100;
        docRev.value += 1;
      }
    }
    requestRender();
    return;
  }
  if (boxDraft.value) {
    boxDraft.value.x1 = p[0]; boxDraft.value.y1 = p[1];
    requestRender();
    return;
  }
  if (draft.value) requestRender();
}
function onPointerUp(ev) {
  if (isPanning.value) {
    const wasClick = panStart && !panStart.moved;
    isPanning.value = false;
    const ps = panStart; panStart = null;
    if (wasClick && mode.value === 'browse' && doc.value) {
      // 浏览态点击：命中 POI/地标/标注 → 信息卡；点空白 → 取消选中
      const p = eventDocPos(ev);
      const hit = hitTestCity(doc.value, p[0], p[1], 8 / view.k, { hidden: hiddenLayers() });
      if (hit) select(hit.kind, hit.id); else clearSelection();
    }
    return;
  }
  if (vertexDrag) {
    const vd = vertexDrag; vertexDrag = null;
    if (vd.moved) {
      pushUndoSnap(vd.snap, '改顶点');
      authored.value = true;
      bump(true);
      persistDoc();
    }
    requestRender();
    return;
  }
  if (bridgeDraft.value) {
    const bd = bridgeDraft.value; bridgeDraft.value = null;
    const len = Math.hypot(bd.b[0] - bd.a[0], bd.b[1] - bd.a[1]);
    if (len < 3 / view.k) { requestRender(); return; }
    const snap = JSON.stringify(doc.value);
    const res = addBridge(doc.value, bd.a, bd.b, { grade: 'main' });
    if (res) {
      lockNew(res.kind, res.id);
      commitDoc(res.doc, '画桥', snap);
      select('bridge', res.id);
      setMsg('已架一座桥（两端点可拖；选中后拖动可整体挪）');
    }
    requestRender();
    return;
  }
  if (drag.value) {
    const dr = drag.value; drag.value = null;
    if (!dr.moved) { requestRender(); return; }
    if (dr.live) {
      // POI / 标注：位置已原地更新；补一条 undo 快照并保存
      pushUndoSnap(dr.snap, dr.kind === 'poi' ? '移动 POI' : '移动标注');
      authored.value = true;
      syncLocksToDoc();
      bump(false);
      persistDoc();
    } else {
      const dx = dr.delta[0], dy = dr.delta[1];
      const ok = translateObjectInPlace(doc.value, dr.kind, dr.id, dx, dy);
      if (ok) {
        pushUndoSnap(dr.snap, `移动${describeObject(dr.kind, {}).kindLabel || '对象'}`);
        authored.value = true;
        bump(true);
        persistDoc();
      }
    }
    requestRender();
    return;
  }
  if (boxDraft.value) {
    const b = boxDraft.value; boxDraft.value = null;
    const x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1), y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
    let poly;
    if (x1 - x0 < 4 || y1 - y0 < 4) {
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const w = b.tool === 'green' ? 26 : 14, h = b.tool === 'green' ? 20 : 10;
      poly = rectPoly(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2);
    } else poly = rectPoly(x0, y0, x1, y1);
    if (b.tool === 'house') buildHouse(null, poly);
    else {
      const snap = JSON.stringify(doc.value);
      const res = addGreen(doc.value, poly, 'park');
      if (res) { lockNew(res.kind, res.id); commitDoc(res.doc, '画绿地', snap); select('block', res.id); }
    }
    requestRender();
  }
}
function onDblClick(ev) {
  if (draft.value && draft.value.pts.length >= 2) { finishDraft(); return; }
  if (mode.value !== 'edit' || editTool.value !== 'select' || !doc.value) return;
  if (ev && typeof ev.clientX === 'number' && insertVertexAtPoint(eventDocPos(ev))) return;
}
function onWheel(ev) {
  const cvs = canvas.value; if (!cvs) return;
  const r = cvs.getBoundingClientRect();
  const sx = ev.clientX - r.left, sy = ev.clientY - r.top;
  const before = screenToDoc(sx, sy);
  const fitK = fitCityDocView(doc.value, r.width, r.height, 28).k || 0.5;
  const factor = Math.exp(-ev.deltaY * 0.0014);
  const k2 = Math.max(fitK * 0.6, Math.min(14, view.k * factor));
  view.k = k2;
  view.ox = sx - before[0] * k2;
  view.oy = sy + before[1] * k2;
  requestRender();
  // 放大到高倍才值得补一张高清底图（空闲时烘一次，不拖慢编辑）
  if (view.k > 1.75) scheduleHighRes();
}

// ===== 属性 / 锁定 =====
function onProp(key, value) {
  if (!selected.value || readOnly.value) return;
  const next = updateObject(doc.value, selected.value.layer, selected.value.id, { [key]: value });
  if (next === doc.value) return;
  commitDoc(next, '改属性');
}
function toggleSelLock() {
  if (!selected.value) return;
  const id = selected.value.id;
  if (selected.value.layer === 'block') {
    locks.value = setLock(locks.value, 'blocks', id, !isBlockLocked(locks.value, id));
  } else {
    locks.value = setLock(locks.value, 'objects', id, !isObjectLocked(locks.value, id));
  }
  syncLocksToDoc();
  persistLocks();
  docRev.value += 1;
  requestRender();
  setMsg(isSelLocked.value ? '已锁定：重生成不会动它' : '已解锁：重生成可重算它');
}
function toggleLayerLock(key) {
  locks.value = setLock(locks.value, 'layers', key, !isLayerLocked(locks.value, key));
  syncLocksToDoc();
  persistLocks();
  docRev.value += 1;
  requestRender();
}
function onLayerVisibility() {
  if (modernMap && modernMapLoaded && doc.value && isModernDoc(doc.value)) {
    try { syncMapVisibility(modernMap, vis); } catch (e) { /* ignore */ }
  } else if (doc.value && !isModernDoc(doc.value)) {
    // 古城图层开关：重烘底图（图源热换），观感与旧版一致
    rebuildBase();
  }
  requestRender();
}
function layerCount(l) {
  void docRev.value;
  if (!doc.value) return 0;
  const L = doc.value.layers || {};
  if (l.key === 'water') return ((L.water && L.water.rivers) || []).length + ((L.water && L.water.lakes) || []).length + (L.bridges || []).length;
  if (l.key === 'walls') return (L.walls || []).length ? 1 + (L.walls[0].gates || []).length : 0;
  return (L[l.key] || []).length;
}

// ===== 导出 PNG =====
async function buildExportDataUrl() {
  const d = doc.value;
  if (!d) return null;
  if (isModernDoc(d)) {
    try {
      const url = await buildMapExportDataUrl(d);
      if (url) return url;
    } catch (e) { /* MapLibre 取图失败时退回 Canvas2D 烘焙，不让导出整个不可用 */ }
  }
  // 古城：直接走 Canvas2D 全量烘焙（含 POI 圆标/描边字/沿路路名，和旧版导出完全一致）
  const baked = bakeCityBaseLayer(d, {
    pxPerM: Math.max(2, Math.min(4, 1800 / Math.max(100, d.frame.w))),
    layers: layerOpts(), decorate: true, showLocks: false, showConflicts: true,
    createCanvas: () => document.createElement('canvas'),
  });
  return baked && baked.canvas ? baked.canvas.toDataURL('image/png') : null;
}
async function exportPng() {
  try {
    const dataUrl = await buildExportDataUrl();
    if (!dataUrl) { setMsg('导出失败：画布不可用', true); return; }
    lastExport.value = { at: Date.now(), bytes: dataUrl.length, prefix: dataUrl.slice(0, 32) };
    const api = window.sitianAPI;
    const fileName = `${cityName.value}-城市地图.png`.replace(/[\\/:*?"<>|]/g, '_');
    if (api && typeof api.saveExportFile === 'function') {
      const r = await api.saveExportFile({ dataUrl, defaultName: fileName });
      if (r && r.success) setMsg(`已导出 PNG：${r.path || fileName}`);
      else if (r && r.canceled) setMsg('已取消导出');
      else setMsg(`导出失败：${(r && r.error) || '未知错误'}`, true);
    } else {
      const a = document.createElement('a'); a.href = dataUrl; a.download = fileName; a.click();
      setMsg('已导出 PNG（浏览器下载）');
    }
  } catch (e) {
    setMsg(`导出失败：${(e && e.message) || e}`, true);
  }
}

// ===== 名字当桥（只读三源全文检索） =====
const bridgeOpen = ref(false);
const bridgeQuery = ref('');
const bridgeBusy = ref(false);
const bridgeResults = reactive({
  obsidian: { label: 'Obsidian 知识库', items: [], note: '' },
  sitian: { label: '司天文字（实体 / 节点 / 地点备注）', items: [], note: '' },
  ronghua: { label: '外部文稿', items: [], note: '' },
});
const bridgeDetail = ref(null);
const ronghuaFiles = ref([]);
const ronghuaLabel = ref('');
const ronghuaNote = ref('');
const ronghuaInput = ref(null);
const bridgeGroups = computed(() => ['obsidian', 'sitian', 'ronghua'].map((k) => ({ key: k, ...bridgeResults[k] })));

function snippetAround(text, q, radius = 46) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  const i = s.toLowerCase().indexOf(String(q || '').toLowerCase());
  if (i < 0) return s.slice(0, radius * 2);
  const from = Math.max(0, i - radius), to = Math.min(s.length, i + q.length + radius);
  return (from > 0 ? '…' : '') + s.slice(from, to) + (to < s.length ? '…' : '');
}
function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const bridgeDetailHtml = computed(() => {
  const d = bridgeDetail.value;
  if (!d) return '';
  const text = escapeHtml(d.full || d.snippet || '');
  const q = bridgeQuery.value.trim();
  if (!q) return text;
  const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  return text.replace(re, (m) => `<mark>${m}</mark>`);
});
function openBridge(name) {
  bridgeQuery.value = String(name || '').trim();
  bridgeOpen.value = true;
  if (bridgeQuery.value) runBridgeSearch();
}
async function runBridgeSearch() {
  const q = bridgeQuery.value.trim();
  if (!q) return;
  bridgeBusy.value = true;
  bridgeDetail.value = null;
  // 1) Obsidian 知识库
  const ob = bridgeResults.obsidian;
  ob.items = []; ob.note = '';
  try {
    const api = window.sitianAPI;
    if (api && typeof api.vaultNoteSearch === 'function') {
      const r = await api.vaultNoteSearch(q, 20);
      if (r && r.success !== false && Array.isArray(r.results)) {
        ob.items = r.results.slice(0, 12).map((hit) => ({
          title: hit.title || hit.path || '未命名笔记',
          path: hit.path || '',
          snippet: hit.snippet || (hit.matchedIn === 'meta' ? '（标题/属性命中）' : ''),
          text: hit.snippet || '',
          full: '',
        }));
        if (!ob.items.length) ob.note = '知识库里没有提到这个名字的笔记';
      } else {
        ob.note = (r && r.error) || '知识库检索不可用（未设置知识库或索引未建立）';
      }
    } else ob.note = '当前环境没有知识库检索接口';
  } catch (e) { ob.note = `知识库检索失败：${(e && e.message) || e}`; }
  // 2) 司天文字：项目实体字段 + 当前城市地点/标注备注
  const si = bridgeResults.sitian;
  si.items = []; si.note = '';
  try {
    const low = q.toLowerCase();
    const push = (title, full, where) => {
      const text = String(full || '');
      if (!text.toLowerCase().includes(low)) return;
      si.items.push({ title, where, snippet: snippetAround(text, q), full: text });
    };
    const proj = projectStore.isOpen ? projectStore.project : null;
    if (proj && proj.entities) {
      for (const e of Object.values(proj.entities)) {
        if (!e) continue;
        for (const k of ['name', 'description', 'notes', 'note', 'summary', 'content', 'excerpt', 'loreText']) {
          if (typeof e[k] === 'string' && e[k].toLowerCase().includes(low)) {
            push(`${e.name || e.id}（实体 · ${k}）`, e[k], `实体 ${e.id}`);
          }
        }
      }
    }
    const d = doc.value;
    if (d) {
      for (const k of ['pois', 'landmarks']) {
        for (const it of (d.layers && d.layers[k]) || []) {
          if (!it) continue;
          if (typeof it.name === 'string' && it.name.toLowerCase().includes(low)) push(`城市地点：${it.name}`, it.description || it.name, k === 'pois' ? 'POI' : '地标');
          if (typeof it.description === 'string' && it.description.toLowerCase().includes(low)) push(`城市地点：${it.name || it.id}`, it.description, '地点备注');
        }
      }
      for (const lb of (d.layers && d.layers.labels) || []) {
        if (lb && typeof lb.text === 'string' && lb.text.toLowerCase().includes(low)) push(`城市标注：${lb.text}`, lb.text, '城市标注');
      }
    }
    si.items = si.items.slice(0, 30);
    if (!si.items.length) si.note = '司天文字里没有提到这个名字的实体或地点备注';
  } catch (e) { si.note = `司天文字检索失败：${(e && e.message) || e}`; }
  // 3) 外部文稿（只读：外部接口或本会话选过的文稿文件夹）
  const rh = bridgeResults.ronghua;
  rh.items = []; rh.note = '';
  try {
    const api = window.sitianAPI;
    if (api && typeof api.ronghuaSearch === 'function') {
      const r = await api.ronghuaSearch(q, 20);
      if (r && r.success !== false && Array.isArray(r.results)) {
        rh.items = r.results.slice(0, 12).map((x) => ({ title: x.title || x.path || '文稿', snippet: x.snippet || '', full: x.full || x.snippet || '' }));
      } else rh.note = (r && r.error) || '外部文稿检索失败';
    } else if (ronghuaFiles.value.length) {
      const low = q.toLowerCase();
      for (const f of ronghuaFiles.value) {
        const text = f.text || '';
        if (!text.toLowerCase().includes(low)) continue;
        rh.items.push({ title: f.name, snippet: snippetAround(text, q), full: text });
        if (rh.items.length >= 12) break;
      }
      if (!rh.items.length) rh.note = `已读取 ${ronghuaFiles.value.length} 篇文稿，没有命中`;
    } else {
      rh.note = '未选择外部文稿文件夹（只读本地读取，不写回、不上传）';
    }
  } catch (e) { rh.note = `外部文稿检索失败：${(e && e.message) || e}`; }
  bridgeBusy.value = false;
}
function pickRonghuaFolder() { if (ronghuaInput.value) ronghuaInput.value.click(); }
async function onRonghuaFolder(ev) {
  const files = Array.from((ev.target && ev.target.files) || []);
  ev.target.value = '';
  if (!files.length) return;
  ronghuaNote.value = '正在只读读取…';
  const out = [];
  let total = 0;
  const accepted = files.filter((f) => /\.(md|markdown|txt|json)$/i.test(f.name)).slice(0, 400);
  for (const f of accepted) {
    if (f.size > 2 * 1024 * 1024) continue;
    try {
      const text = await f.text();
      out.push({ name: f.name, text });
      total += text.length;
      if (total > 12 * 1024 * 1024) break;
    } catch (e) { /* 跳过读不了的 */ }
  }
  ronghuaFiles.value = out;
  const dir = (accepted[0] && accepted[0].webkitRelativePath ? accepted[0].webkitRelativePath.split('/')[0] : '已选文件夹');
  ronghuaLabel.value = `外部文稿：${dir}（${out.length} 篇）`;
  ronghuaNote.value = out.length ? '' : '文件夹里没有可读的 .md / .txt 文稿';
  if (bridgeQuery.value.trim()) runBridgeSearch();
}
async function openBridgeDetail(grp, r) {
  let full = r.full || r.snippet || '';
  if (grp.key === 'obsidian' && r.path) {
    try {
      const api = window.sitianAPI;
      if (api && typeof api.vaultNoteRead === 'function') {
        const res = await api.vaultNoteRead(r.path);
        if (res && res.success !== false && res.data) {
          const data = res.data;
          const raw = typeof data === 'string' ? data : (data.content || data.text || '');
          if (raw) full = raw;
        }
      }
    } catch (e) { /* 读不到就展示 snippet */ }
  }
  bridgeDetail.value = { title: r.title, where: grp.label, snippet: r.snippet, full, path: r.path || '' };
}

// ===== 键盘 =====
function onKeyDown(e) {
  const t = e.target;
  const tag = t && t.tagName ? String(t.tagName).toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    if (e.shiftKey) redo(); else undo();
    e.preventDefault(); return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { redo(); e.preventDefault(); return; }
  if (e.key === 'Escape') { cancelDraft(); if (bridgeOpen.value) bridgeOpen.value = false; else clearSelection(); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && mode.value === 'edit' && selected.value) {
    e.preventDefault();
    if (activeVertex.value !== null && selVertices()) { removeVertexAt(activeVertex.value); return; }
    deleteSelected(); return;
  }
  if (e.key === 'Enter' && draft.value) { finishDraft(); return; }
}

// ===== 渲染器接口（App / 演练用） =====
const renderer = {
  requestRender,
  renderNow,
  getViewTransform: () => ({ x: view.ox, y: view.oy, scale: view.k }),
  focusOn,
  screenToWorld: (sx, sy) => { const p = screenToDoc(sx, sy); return { x: p[0], y: p[1] }; },
  lastFrameMs: () => frameMs,
};

// ===== 城市 MapLibre 底图（现代城 Bright / 古城纸面制图；2026-12-31 古城四档也迁进同一渲染栈）=====
// 双层结构：MapLibre 负责底图（建筑/路网/水系/城墙/图标与文字），
// 上层 Canvas2D 透明画布负责选中框 / 顶点手柄 / 草稿 / 拖拽 ghost / 锁定与冲突标记。
// 所有指针交互仍由本组件的 canvas 接管，再把 view（k/ox/oy）同步成 MapLibre 相机。
let maplibreLib = null;
let maplibreLoading = null;
let modernMap = null;
let modernMapLoaded = false;
let modernMapBusy = false;
let modernMapEra = null;          // 'modern' | 'ancient'：当前地图实例是哪套样式

function isModernDoc(d) { return !!(d && d.params && d.params.era === 'modern'); }
function docEraKind(d) { return isModernDoc(d) ? 'modern' : 'ancient'; }
function ancientBaseDataUrl() {
  return baseCache && baseCache.canvas ? baseCache.canvas.toDataURL('image/png') : '';
}
function mapStyleFor(d) {
  if (isModernDoc(d)) return buildModernStyle(d);
  // 古城：旧 Canvas2D 手绘底图烘焙成位图 → MapLibre 图片源（观感 100% 保留，栈是 MapLibre）
  let url = ancientBaseDataUrl();
  if (!url) { try { rebuildBase(lowResPx()); } catch (e) { /* ignore */ } url = ancientBaseDataUrl(); }
  return buildAncientImageStyle(d, window.location, url);
}
// 现代城的源/图标/显隐同步；古城底图是整张位图，随文档变化走 rebuildBase → 图片源热换（见 pushAncientBaseToMap）
function syncMapSources(map, d) { if (isModernDoc(d)) updateModernSources(map, d); }
function syncMapIcons(map, d) { if (isModernDoc(d)) addModernMapIcons(map); }
function syncMapVisibility(map) { if (doc.value && isModernDoc(doc.value)) applyModernVisibility(map, vis); }
function pushAncientBaseToMap() {
  if (!modernMap || !modernMapLoaded || modernMapEra !== 'ancient' || !baseCache || !baseCache.canvas) return;
  try {
    const url = baseCache.canvas.toDataURL('image/png');
    const src = modernMap.getSource('anc-base');
    if (src && typeof src.updateImage === 'function') {
      src.updateImage({ url });
    } else {
      try { modernMap.removeLayer('anc-base'); } catch (e) { /* ignore */ }
      try { modernMap.removeSource('anc-base'); } catch (e) { /* ignore */ }
      modernMap.addSource('anc-base', { type: 'image', url, coordinates: ancientBaseCorners(doc.value) });
      modernMap.addLayer({ id: 'anc-base', type: 'raster', source: 'anc-base', paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' } });
    }
  } catch (e) { /* 图片源热换失败不打断画布 */ }
}

function ensureMapLibre() {
  if (maplibreLib) return Promise.resolve(maplibreLib);
  if (!maplibreLoading) {
    maplibreLoading = import('maplibre-gl').then((mod) => {
      maplibreLib = mod.default || mod;
      return maplibreLib;
    }).catch((e) => { maplibreLoading = null; throw e; });
  }
  return maplibreLoading;
}

function modernMapOptions(container, style, cam) {
  return {
    container,
    style,
    center: cam.center,
    zoom: cam.zoom,
    interactive: false,
    attributionControl: false,
    preserveDrawingBuffer: true,
    fadeDuration: 0,
    renderWorldCopies: false,
    maxPitch: 0,
    pixelRatio: Math.min(2, window.devicePixelRatio || 1),
    // 中文由本机字体即时栅格化（本地字形 PBF 只带拉丁/标点/半角区段）
    localIdeographFontFamily: '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Noto Sans CJK SC", sans-serif',
  };
}

function syncModernCamera() {
  if (!modernMap || !doc.value) return;
  const cvs = canvas.value;
  if (!cvs) return;
  const w = cvs.clientWidth || 1, h = cvs.clientHeight || 1;
  const cam = cameraForView(doc.value, { k: view.k, ox: view.ox, oy: view.oy }, w, h);
  try { modernMap.jumpTo({ center: cam.center, zoom: cam.zoom, bearing: 0, pitch: 0 }); } catch (e) { /* 地图实例未就绪 */ }
}

async function ensureMap() {
  const d0 = doc.value;
  if (!d0) { mapActive.value = false; return; }
  mapActive.value = true;
  if (!mapWrapRef.value) return;
  const kind = docEraKind(d0);
  // 时代切换（现代 ↔ 古城四档）→ 换样式/换源：销毁旧实例重建
  if (modernMap && modernMapEra !== kind) destroyModernMap();
  if (modernMap) {
    try { modernMap.resize(); } catch (e) { /* ignore */ }
    if (modernMapLoaded && doc.value) {
      try {
        syncMapSources(modernMap, doc.value);
        syncMapIcons(modernMap, doc.value);
        syncMapVisibility(modernMap);
      } catch (e) { /* ignore */ }
    }
    syncModernCamera();
    return;
  }
  if (modernMapBusy) return;
  modernMapBusy = true;
  try {
    const maplibregl = await ensureMapLibre();
    const d = doc.value;
    if (modernMap || !d || !mapWrapRef.value) return;
    await nextTick();
    const cvs = canvas.value;
    const w = Math.max(1, (cvs && cvs.clientWidth) || 1), h = Math.max(1, (cvs && cvs.clientHeight) || 1);
    const cam = cameraForView(d, { k: view.k, ox: view.ox, oy: view.oy }, w, h);
    const map = new maplibregl.Map(modernMapOptions(mapWrapRef.value, mapStyleFor(d), cam));
    modernMap = map;
    modernMapEra = docEraKind(d);
    modernMapLoaded = false;
    map.on('load', () => {
      if (modernMap !== map) return;
      modernMapLoaded = true;
      try {
        if (doc.value) syncMapSources(map, doc.value);
        if (doc.value) syncMapIcons(map, doc.value);
        syncMapVisibility(map);
        map.resize();
      } catch (e) { /* ignore */ }
      syncModernCamera();
      requestRender();
    });
    map.on('error', () => { /* 单个资源/图标缺失只告警，不打断画布 */ });
  } catch (e) {
    // MapLibre 起不来：退回 Canvas2D 烘焙（古城老路径仍在；现代城会退化为无底图只画叠加层）
    mapActive.value = false;
    setMsg(`城市底图初始化失败：${(e && e.message) || e}`, true);
    try { rebuildBase(lowResPx()); } catch (e2) { /* ignore */ }
    requestRender();
  } finally {
    modernMapBusy = false;
  }
}

function destroyModernMap() {
  if (modernMap) { try { modernMap.remove(); } catch (e) { /* ignore */ } }
  modernMap = null;
  modernMapLoaded = false;
  modernMapEra = null;
}

/** 现代城整城导出：离屏建一张同款 MapLibre 地图，适配全城后取 canvas（古城导出走 Canvas2D 全量烘焙） */
async function buildMapExportDataUrl(d) {
  const maplibregl = await ensureMapLibre();
  const W = 1600;
  const H = Math.max(2, Math.round((W * d.frame.h) / d.frame.w));
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${W}px;height:${H}px;pointer-events:none;`;
  document.body.appendChild(host);
  let tmp = null;
  try {
    const v = fitCityDocView(d, W, H, 28);
    const cam = cameraForView(d, v, W, H);
    tmp = new maplibregl.Map(modernMapOptions(host, buildModernStyle(d), cam));
    await new Promise((resolve) => {
      let finished = false;
      const finish = () => { if (!finished) { finished = true; clearTimeout(timer); resolve(); } };
      const timer = setTimeout(finish, 8000);
      tmp.once('load', () => {
        try { addModernMapIcons(tmp); } catch (e) { /* ignore */ }
        try {
          tmp.once('idle', finish);
          tmp.triggerRepaint();
          tmp.redraw();
        } catch (e) { finish(); }
      });
      tmp.on('error', () => { /* 资源告警忽略 */ });
    });
    return tmp.getCanvas().toDataURL('image/png');
  } finally {
    if (tmp) { try { tmp.remove(); } catch (e) { /* ignore */ } }
    if (host.parentNode) host.parentNode.removeChild(host);
  }
}

let resizeObs = null;
onMounted(() => {
  loadCity();
  window.addEventListener('keydown', onKeyDown);
  if (typeof ResizeObserver === 'function' && stageRef.value) {
    resizeObs = new ResizeObserver(() => { resizeCanvas(); requestRender(); });
    resizeObs.observe(stageRef.value);
  }
  window.addEventListener('resize', onWindowResize);
});
function onWindowResize() { resizeCanvas(); requestRender(); }
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('resize', onWindowResize);
  if (resizeObs) { try { resizeObs.disconnect(); } catch (e) { /* ignore */ } }
  if (rafId) cancelAnimationFrame(rafId);
  if (msgTimer) clearTimeout(msgTimer);
  if (highResTimer) clearTimeout(highResTimer);
  destroyModernMap();
});
watch(() => props.cityNode && props.cityNode.id, (n, o) => { if (n !== o) loadCity(); });

defineExpose({
  canvas, renderer, doc, view, params, locks, authored, mode, selected, undoStack, redoStack,
  genForm, lastExport, lastGenerateMs, baseBakeMs: () => baseBakeMs, lastFrameMs: () => frameMs,
  buildExportDataUrl, exportPng, rebuildBase, loadCity,
  modernMapInfo: () => {
    const era = modernMapEra || (doc.value ? docEraKind(doc.value) : null);
    const info = {
      active: mapActive.value, loaded: modernMapLoaded,
      ready: !!(modernMap && modernMap.loaded && modernMap.loaded()),
      era,
      center: modernMap ? modernMap.getCenter().toArray() : null,
      zoom: modernMap ? modernMap.getZoom() : null,
      poiVisible: null, buildingCount: null, roadVisible: null,
    };
    if (modernMap && modernMapLoaded) {
      try {
        if (era === 'modern') {
          const layers = modernMap.getStyle().layers || [];
          const poiL = layers.find((l) => l.source === 'src-poi');
          const roadL = layers.find((l) => l.source === 'src-transportation');
          if (poiL) info.poiVisible = modernMap.getLayoutProperty(poiL.id, 'visibility') !== 'none';
          if (roadL) info.roadVisible = modernMap.getLayoutProperty(roadL.id, 'visibility') !== 'none';
          const src = modernMap.getSource('src-building');
          const data = src && (src._data || (src.serialize && src.serialize().data));
          if (data && data.features) info.buildingCount = data.features.length;
        } else {
          // 古城：底图是 MapLibre 图片源（旧手绘烘焙），POI/路名在 Canvas2D 装饰层；数量/显隐按文档与图层开关报
          const d = doc.value;
          info.buildingCount = d && d.layers && d.layers.parcels ? d.layers.parcels.length : 0;
          info.poiVisible = vis.pois !== false;
          info.roadVisible = vis.roads !== false;
          info.baseSourceReady = !!modernMap.getSource('anc-base');
        }
      } catch (e) { /* ignore */ }
    }
    return info;
  },
  status: () => ({
    mode: mode.value, authored: authored.value, tool: editTool.value, selected: selected.value,
    locks: locksCount(locks.value), undo: undoStack.value.length, redo: redoStack.value.length,
    params: { ...params }, saved: citySaveReading(projectStore.project || { cities: {} }, cityId.value),
  }),
});
</script>

﻿<style scoped>
.city-canvas { position: relative; display: flex; flex-direction: column; height: 100%; width: 100%; overflow: hidden; background: var(--ui-background); color: var(--ui-foreground); font-size: 13px; }
.cc-topbar { position: absolute; z-index: 20; top: 0; left: 0; right: 0; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 6px 12px; background: color-mix(in srgb, var(--ui-card) 92%, transparent); border-bottom: 1px solid var(--ui-border); backdrop-filter: blur(4px); }
.cc-tb-left { display: flex; align-items: center; gap: 10px; min-width: 0; }
.cc-title { font-size: 15px; font-weight: 700; color: var(--ui-foreground); white-space: nowrap; }
.cc-sub { font-size: 12px; color: var(--ui-muted-foreground); white-space: nowrap; }
.cc-modes { display: flex; gap: 2px; padding: 2px; border-radius: var(--radius-md); background: var(--ui-muted); }
.cc-modes button { border: none; background: transparent; padding: 5px 14px; border-radius: var(--radius-sm); cursor: pointer; font-size: 13px; color: var(--ui-muted-foreground); }
.cc-modes button.active { background: var(--ui-card); color: var(--ui-foreground); font-weight: 700; box-shadow: var(--shadow-sm); }
.cc-modes button:disabled { opacity: 0.45; cursor: not-allowed; }
.cc-tb-right { display: flex; align-items: center; gap: 8px; }
.cc-search-wrap { position: relative; }
.cc-search { width: 200px; min-height: 28px; box-sizing: border-box; padding: 5px 9px; border-radius: var(--radius-sm); border: 1px solid var(--ui-input); background: var(--ui-field); color: var(--ui-foreground); font-size: 12px; }
.cc-search-drop { position: absolute; top: 32px; right: 0; width: 300px; max-height: 320px; overflow-y: auto; background: var(--ui-card); border: 1px solid var(--ui-border); border-radius: var(--radius-lg); box-shadow: var(--shadow-lg); z-index: 30; padding: 4px; }
.cc-search-item { display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; border: none; background: transparent; padding: 6px 8px; border-radius: var(--radius-sm); cursor: pointer; font-size: 12px; }
.cc-search-item:hover { background: var(--ui-accent); }
.cc-si-kind { flex: none; font-size: 12px; padding: 1px 5px; border-radius: var(--radius-sm); background: var(--ui-muted); color: var(--ui-muted-foreground); }
.cc-si-name { flex: 1; font-weight: 600; color: var(--ui-foreground); }
.cc-si-extra { font-size: 12px; color: var(--ui-muted-foreground); }
.cc-save-hint { font-size: 12px; color: var(--ui-muted-foreground); }
.cc-btn { border: 1px solid var(--ui-border); background: var(--ui-field); color: var(--ui-foreground); padding: 5px 10px; border-radius: var(--radius-sm); cursor: pointer; font-size: 12px; white-space: nowrap; min-height: 28px; }
.cc-btn:hover { background: var(--ui-accent); }
.cc-btn.primary { background: var(--ui-primary); color: var(--ui-primary-foreground); border-color: var(--ui-primary); font-weight: 600; }
.cc-btn.primary:hover { background: color-mix(in srgb, var(--ui-primary) 86%, var(--ui-foreground)); }
.cc-btn.danger { color: var(--ui-destructive); border-color: var(--ui-destructive); }
.cc-btn.tiny { padding: 3px 8px; font-size: 12px; }
.cc-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.cc-stage { position: relative; flex: 1; min-height: 0; overflow: hidden; }
.cc-map-wrap { position: absolute; inset: 0; z-index: 1; pointer-events: none; }
.cc-canvas { position: absolute; inset: 0; z-index: 2; display: block; width: 100%; height: 100%; cursor: grab; touch-action: none; }
.cc-panel { position: absolute; z-index: 15; background: color-mix(in srgb, var(--ui-card) 96%, transparent); border: 1px solid var(--ui-border); border-radius: var(--radius-lg); box-shadow: var(--shadow-md); padding: 12px 14px; }
.cc-panel-head { display: flex; align-items: center; gap: 10px; justify-content: space-between; margin-bottom: 8px; }
.cc-x { border: none; background: transparent; cursor: pointer; font-size: 20px; line-height: 1; color: var(--ui-muted-foreground); padding: 0 4px; min-width: 28px; min-height: 28px; }
.cc-info-card { left: 16px; top: 54px; width: 260px; }
.cc-card-head { display: flex; justify-content: space-between; align-items: center; }
.cc-badge { display: inline-block; font-size: 12px; padding: 2px 6px; border-radius: var(--radius-sm); background: color-mix(in srgb, var(--ui-primary) 14%, transparent); color: var(--ui-primary); font-weight: 600; }
.cc-card-name { font-size: 15px; font-weight: 700; margin: 6px 0 2px; color: var(--ui-foreground); }
.cc-card-meta { font-size: 12px; color: var(--ui-muted-foreground); margin-bottom: 4px; }
.cc-card-desc { font-size: 12px; color: var(--ui-foreground); line-height: 1.5; margin: 6px 0 8px; white-space: pre-wrap; }
.cc-card-actions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
.cc-gen-panel { left: 14px; top: 52px; width: 372px; max-height: calc(100% - 96px); overflow-y: auto; }
.cc-row { display: flex; align-items: center; gap: 8px; margin-bottom: 7px; }
.cc-row.col { flex-direction: column; align-items: stretch; gap: 4px; }
.cc-row > label { flex: none; width: 86px; font-size: 12px; color: var(--ui-muted-foreground); }
.cc-row input[type="range"] { flex: 1; }
.cc-val { font-size: 12px; color: var(--ui-muted-foreground); min-width: 112px; text-align: right; }
.cc-input { flex: 1; min-width: 0; min-height: 28px; box-sizing: border-box; padding: 4px 8px; border-radius: var(--radius-sm); border: 1px solid var(--ui-input); background: var(--ui-field); color: var(--ui-foreground); font-size: 12px; }
.cc-row select { flex: 1; min-height: 28px; padding: 4px 6px; border-radius: var(--radius-sm); border: 1px solid var(--ui-input); background: var(--ui-field); color: var(--ui-foreground); font-size: 12px; }
.cc-textarea { min-height: 62px; padding: 5px 8px; border-radius: var(--radius-sm); border: 1px solid var(--ui-input); background: var(--ui-field); color: var(--ui-foreground); font-size: 12px; font-family: inherit; resize: vertical; }
.cc-row.dim { opacity: 0.55; }
.cc-warn { font-size: 12px; color: var(--ui-warning); background: color-mix(in srgb, var(--ui-warning) 14%, transparent); border: 1px solid var(--ui-warning); border-radius: var(--radius-sm); padding: 6px 8px; margin: 6px 0; }
.cc-note { font-size: 12px; color: var(--ui-muted-foreground); line-height: 1.5; margin: 4px 0; }
.cc-note.inline { display: inline; margin-left: 6px; }
.cc-report { font-size: 12px; color: var(--ui-success); background: color-mix(in srgb, var(--ui-success) 12%, transparent); border: 1px solid var(--ui-success); border-radius: var(--radius-sm); padding: 6px 8px; margin: 6px 0; }
.cc-gen-actions { display: flex; gap: 8px; flex-wrap: wrap; margin: 10px 0 6px; }
.cc-edit-tools { position: absolute; z-index: 15; left: 14px; top: 52px; width: 146px; background: color-mix(in srgb, var(--ui-card) 96%, transparent); border: 1px solid var(--ui-border); border-radius: var(--radius-lg); box-shadow: var(--shadow-md); padding: 8px; display: flex; flex-direction: column; gap: 4px; max-height: calc(100% - 120px); overflow-y: auto; }
.cc-tools-title { font-size: 12px; color: var(--ui-muted-foreground); padding: 2px 4px; }
.cc-tool { display: flex; align-items: center; gap: 7px; border: 1px solid transparent; background: transparent; padding: 5px 6px; border-radius: var(--radius-sm); cursor: pointer; font-size: 12px; color: var(--ui-foreground); text-align: left; }
.cc-tool:hover { background: var(--ui-accent); }
.cc-tool.active { background: var(--ui-primary); color: var(--ui-primary-foreground); }
.cc-tool-ico { width: 16px; text-align: center; font-size: 13px; }
.cc-tool-extra { display: flex; flex-direction: column; gap: 4px; padding: 4px 2px; border-top: 1px dashed var(--ui-border); margin-top: 2px; }
.cc-tool-extra select, .cc-tool-extra input { width: 100%; box-sizing: border-box; min-height: 28px; padding: 3px 5px; font-size: 12px; border-radius: var(--radius-sm); border: 1px solid var(--ui-input); background: var(--ui-field); color: var(--ui-foreground); }
.cc-mini { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ui-muted-foreground); }
.cc-tools-hint { font-size: 12px; color: var(--ui-muted-foreground); line-height: 1.45; padding: 4px 3px 0; border-top: 1px dashed var(--ui-border); }
.cc-drawer { right: 14px; top: 52px; width: 264px; max-height: calc(100% - 120px); overflow-y: auto; }
.cc-hist { display: flex; gap: 4px; }
.cc-sec { font-size: 12px; font-weight: 700; color: var(--ui-muted-foreground); margin: 10px 0 4px; letter-spacing: 0.03em; }
.cc-layer-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 2px 0; }
.cc-check { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ui-foreground); cursor: pointer; flex: 1; min-height: 28px; }
.cc-count { font-size: 12px; color: var(--ui-muted-foreground); }
.cc-lockbtn { border: 1px solid var(--ui-border); background: var(--ui-field); color: var(--ui-muted-foreground); font-size: 12px; padding: 2px 6px; border-radius: var(--radius-sm); cursor: pointer; min-width: 28px; min-height: 28px; }
.cc-lockbtn.on { background: var(--ui-warning); color: var(--ui-background); border-color: var(--ui-warning); font-weight: 700; }
.cc-sel-head { display: flex; align-items: center; gap: 8px; margin: 4px 0 6px; }
.cc-sel-id { font-size: 12px; color: var(--ui-muted-foreground); font-family: ui-monospace, monospace; overflow: hidden; text-overflow: ellipsis; }
.cc-empty { font-size: 12px; color: var(--ui-muted-foreground); padding: 6px 2px; line-height: 1.5; }
.cc-selbar { position: absolute; z-index: 16; left: 50%; bottom: 16px; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; background: color-mix(in srgb, var(--ui-card) 97%, transparent); border: 1px solid var(--ui-border); border-radius: var(--radius-lg); padding: 6px 12px; box-shadow: var(--shadow-md); }
.cc-selbar-name { font-weight: 700; color: var(--ui-foreground); }
.cc-selbar-hint { font-size: 12px; color: var(--ui-muted-foreground); }
.cc-bridge { right: 14px; top: 52px; width: 350px; max-height: calc(100% - 96px); overflow-y: auto; }
.cc-bridge-q { display: flex; gap: 6px; margin: 8px 0; }
.cc-bridge-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; margin-bottom: 6px; }
.cc-hidden { display: none; }
.cc-bridge-group { border-top: 1px dashed var(--ui-border); padding-top: 4px; margin-top: 4px; }
.cc-bridge-item { display: flex; flex-direction: column; gap: 2px; width: 100%; text-align: left; border: 1px solid var(--ui-border); background: var(--ui-field); color: var(--ui-foreground); padding: 6px 8px; border-radius: var(--radius-sm); cursor: pointer; margin-bottom: 4px; }
.cc-bridge-item:hover { background: var(--ui-accent); }
.cc-bi-title { font-size: 12px; font-weight: 700; color: var(--ui-foreground); }
.cc-bi-snippet { font-size: 12px; color: var(--ui-muted-foreground); line-height: 1.45; }
.cc-bridge-detail { border-top: 1px solid var(--ui-border); margin-top: 8px; padding-top: 6px; }
.cc-bridge-text { font-size: 12px; line-height: 1.6; color: var(--ui-foreground); white-space: pre-wrap; max-height: 240px; overflow-y: auto; background: var(--ui-field); border: 1px solid var(--ui-border); border-radius: var(--radius-sm); padding: 6px 8px; }
.cc-bridge-text :deep(mark) { background: color-mix(in srgb, var(--ui-warning) 35%, transparent); color: var(--ui-foreground); padding: 0 1px; border-radius: 2px; }
.cc-msg { position: absolute; z-index: 25; left: 50%; bottom: 46px; transform: translateX(-50%); background: var(--ui-card); color: var(--ui-foreground); border: 1px solid var(--ui-border); box-shadow: var(--shadow-md); padding: 6px 14px; border-radius: 16px; font-size: 12px; max-width: 62%; text-align: center; pointer-events: none; }
.cc-msg.err { background: var(--ui-destructive); color: var(--ui-destructive-foreground); border-color: var(--ui-destructive); }
.cc-help-hint { position: absolute; left: 50%; bottom: 4px; transform: translateX(-50%); font-size: 12px; color: var(--ui-muted-foreground); pointer-events: none; }
</style>

