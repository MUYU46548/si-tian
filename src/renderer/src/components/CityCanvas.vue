<template>
  <div class="city-canvas" data-testid="city-canvas">
    <!-- 顶部细条（覆盖在画布上，不挤矮画布） -->
    <div class="cc-topbar">
      <div class="cc-tb-left">
        <AppBreadcrumb back-testid="city-back" />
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
        <Button variant="ghost" size="xs" v-if="mode === 'edit'" class="cc-btn" data-testid="city-overview-toggle" @click="overviewOpen = !overviewOpen"
                :title="overviewOpen ? '收起对象总览' : '对象总览：筛选 / 定位 / 批量锁定与删除'">{{ overviewOpen ? '收起总览' : '对象总览' }}</Button>
        <Button variant="ghost" size="xs" v-if="mode === 'edit'" class="cc-btn" data-testid="city-help-toggle" @click="helpOpen = !helpOpen"
                title="快捷键与操作说明">快捷键</Button>
        <Button variant="ghost" size="xs" v-if="mode === 'edit'" class="cc-btn" data-testid="city-drawer-toggle" @click="drawerOpen = !drawerOpen"
                :title="drawerOpen ? '收起图层与属性抽屉' : '展开图层与属性抽屉'">{{ drawerOpen ? '收起属性' : '图层属性' }}</Button>
        <span v-if="saveHint" class="cc-save-hint" data-testid="city-save-hint">{{ saveHint }}</span>
        <Button variant="ghost" size="xs" class="cc-btn" data-testid="city-export-png" @click="exportPng" title="把整座城导出成 PNG 图片">导出 PNG</Button>
      </div>
    </div>

    <div ref="stageRef" class="cc-stage">
      <!-- 城市底图：统一纸面制图（MapLibre GL；古城四档与现代城共用一套纸面样式与三套主题） -->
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
          城市底图统一用纸面制图（MapLibre GL）：古城四档与现代城共用同一套纸面画风与三套主题，
          现代楼 / 现代路在纸面下仍按屋顶色块与宽路层级读得出来。生成的底稿自动含路名、地标、POI 与地名标注（按避让出字，放大后逐步露出）。
        </div>
      </aside>

      <!-- 编辑态：左工具条 -->
      <div v-if="mode === 'edit'" class="cc-edit-tools" data-testid="city-edit-tools">
        <div class="cc-tools-title">工具</div>
        <Button variant="ghost" size="xs" v-for="t in tools" :key="t.key" class="cc-tool" :class="{ active: editTool === t.key }"
                :data-testid="'tool-' + t.key" :title="t.hint" @click="chooseTool(t.key)">
          <span class="cc-tool-ico">{{ t.icon }}</span><span>{{ t.label }}</span>
        </Button>
        <div class="cc-tool-extra">
          <label class="cc-mini">新对象风格
            <select v-model="newEra" data-testid="tool-era" title="之后新画的对象按古风还是现代造型画（同一张图可混搭）">
              <option value="ancient">古风</option>
              <option value="modern">现代</option>
            </select>
          </label>
        </div>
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
        <div v-if="editTool === 'wall'" class="cc-tool-extra">
          <label class="cc-mini">墙厚（米）<input v-model.number="wallThick" type="number" min="1" max="12" step="0.2" data-testid="tool-wall-thick" /></label>
        </div>
        <div v-if="draft" class="cc-tool-extra">
          <div class="cc-note">已点 {{ draft.pts.length }} 个点（双击或点“完成”）</div>
          <Button variant="ghost" size="xs" class="cc-btn tiny primary" data-testid="tool-finish" @click="finishDraft">完成</Button>
          <Button variant="ghost" size="xs" class="cc-btn tiny" @click="cancelDraft">取消</Button>
        </div>
        <div class="cc-tools-hint">{{ currentToolHint }}</div>
      </div>

      <!-- 编辑态：右抽屉（图层 + 样式 + 属性 + 历史） -->
      <aside v-if="mode === 'edit' && drawerOpen" class="cc-panel cc-drawer" data-testid="city-edit-drawer">
        <div class="cc-panel-head">
          <strong>图层与属性</strong>
          <div class="cc-hist">
            <Button variant="ghost" size="xs" class="cc-btn tiny" data-testid="city-undo" :disabled="!undoStack.length" :title="undoTitle" @click="undo">撤销</Button>
            <Button variant="ghost" size="xs" class="cc-btn tiny" data-testid="city-redo" :disabled="!redoStack.length" :title="redoTitle" @click="redo">重做</Button>
          </div>
        </div>
        <div class="cc-hist-tip" data-testid="city-undo-label">{{ undoTitle }}</div>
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

        <div class="cc-sec">主题与图层样式</div>
        <div class="cc-theme-row">
          <Button variant="ghost" size="xs" v-for="t in cityThemes" :key="t.id" class="cc-btn tiny" :class="{ primary: themeId === t.id }"
                  :data-testid="'theme-' + t.id" :title="t.desc" @click="setTheme(t.id)">{{ t.label }}</Button>
        </div>
        <div v-for="(g, gi) in layerGroupOrder" :key="g" class="cc-ls-row">
          <span class="cc-ls-name">{{ layerGroupLabel(g) }}</span>
          <input type="range" min="0.2" max="1" step="0.05" :value="layerOpacityOf(g)" :data-testid="'ls-opacity-' + g"
                 :title="'透明度：' + Math.round(layerOpacityOf(g) * 100) + '%'" @change="setLayerOpacity(g, $event.target.value)" />
          <Button variant="ghost" size="xs" class="cc-btn tiny" :data-testid="'ls-up-' + g" :disabled="gi === 0" title="上移一层" @click="moveLayer(g, -1)">上移</Button>
          <Button variant="ghost" size="xs" class="cc-btn tiny" :data-testid="'ls-down-' + g" :disabled="gi === layerGroupOrder.length - 1" title="下移一层" @click="moveLayer(g, 1)">下移</Button>
        </div>

        <div class="cc-sec">选中对象</div>
        <div v-if="!selected || !selObj" class="cc-empty">在画布上点选对象（Shift 加选 / Shift 拖空白框选）；右侧总览可批量筛选</div>
        <template v-else>
          <div class="cc-sel-head">
            <span class="cc-badge">{{ selInfo.kindLabel }}</span>
            <span class="cc-sel-id">{{ selected.id }}</span>
            <span v-if="selList.length > 1" class="cc-count">等 {{ selList.length }} 个</span>
          </div>
          <div class="cc-row">
            <label>锁定</label>
            <Button variant="ghost" size="xs" class="cc-btn tiny" :class="{ primary: isSelLocked }" data-testid="prop-lock" @click="toggleSelLock">
              {{ isSelLocked ? '已锁定（重生成不动）' : '锁定此对象' }}
            </Button>
          </div>
          <div class="cc-num-grid">
            <label>X <input type="number" step="0.5" :value="numX" :placeholder="numMulti ? '多个值' : ''" data-testid="prop-x" @change="onNumX($event.target.value)" /></label>
            <label>Y <input type="number" step="0.5" :value="numY" :placeholder="numMulti ? '多个值' : ''" data-testid="prop-y" @change="onNumY($event.target.value)" /></label>
            <label>长度 <input type="number" step="0.5" :value="numLen" :placeholder="numLenMix ? '多个值' : '—'" :disabled="numLen === null" data-testid="prop-length" @change="onNumLength($event.target.value)" /></label>
            <label>宽 <input type="number" step="0.5" :value="numWidth" :placeholder="numWidthMix ? '多个值' : '—'" :disabled="numWidth === null" data-testid="prop-width" @change="onNumWidth($event.target.value)" /></label>
            <label>角度 <input type="number" step="5" :value="numAngle" :disabled="!canRotate" data-testid="prop-angle" @change="onNumAngle($event.target.value)" /></label>
            <label>缩放% <input type="number" step="5" :value="numScale" :disabled="!canRotate" data-testid="prop-scale" @change="onNumScale($event.target.value)" /></label>
          </div>
          <div class="cc-row">
            <label>时代风格</label>
            <select :value="selEra" data-testid="prop-era" @change="onProp('era', $event.target.value)">
              <option value="auto">跟随整城</option>
              <option value="ancient">古风</option>
              <option value="modern">现代</option>
            </select>
          </div>
          <div class="cc-row">
            <label>外观色</label>
            <input type="color" :value="selLook.color || '#8a7f6a'" data-testid="prop-look-color" title="对象自己的颜色（覆盖图层）" @change="onLook('color', $event.target.value)" />
            <Button variant="ghost" size="xs" class="cc-btn tiny" data-testid="prop-look-reset" title="清掉对象自己的外观，回到图层样式" @click="resetLook">还原</Button>
          </div>
          <div class="cc-num-grid">
            <label>线宽倍率 <input type="number" step="0.1" min="0.2" max="6" :value="selLook.width ?? ''" placeholder="1" data-testid="prop-look-w" @change="onLook('width', $event.target.value)" /></label>
            <label>不透明 <input type="number" step="0.05" min="0.05" max="1" :value="selLook.opacity ?? ''" placeholder="1" data-testid="prop-look-op" @change="onLook('opacity', $event.target.value)" /></label>
            <label>大小倍率 <input type="number" step="0.1" min="0.4" max="4" :value="selLook.size ?? ''" placeholder="1" data-testid="prop-look-sm" @change="onLook('size', $event.target.value)" /></label>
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
          <div v-if="selected.layer === 'road' || selected.layer === 'river'" class="cc-row">
            <label>顶点</label>
            <Button variant="ghost" size="xs" class="cc-btn tiny" data-testid="prop-vkind" :title="vkindHint" @click="onCycleVertexKind">{{ vkindLabel }}</Button>
          </div>
          <div v-if="selected.layer === 'road' || selected.layer === 'river' || selected.layer === 'house'" class="cc-note">
            顶点：拖白点改形状 · 双击线上加点 · Alt+点顶点（或选中顶点后按 Delete）删点 · 选中顶点可拖贝塞尔柄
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
          <div v-if="selected.layer === 'block' || selected.layer === 'green'" class="cc-card-actions">
            <Button variant="ghost" size="xs" class="cc-btn tiny" data-testid="prop-reroll" title="街区内部门院重新排一次（锁住的宗地保留）" @click="rerollSelectedBlock">街区内部重抽</Button>
          </div>
          <div class="cc-card-actions">
            <Button variant="ghost" size="xs" class="cc-btn tiny" data-testid="prop-bridge" @click="openBridge(selInfo.name)">名字当桥</Button>
            <Button variant="ghost" size="xs" class="cc-btn tiny danger" data-testid="prop-delete" @click="deleteSelected">删除</Button>
          </div>
        </template>
        <div class="cc-sec">备选</div>
        <Button variant="ghost" size="xs" class="cc-btn tiny" :disabled="!backupAt || readOnly" data-testid="city-drawer-restore-backup" @click="restoreBackup">恢复重生成前的备份</Button>
      </aside>

      <!-- 编辑态：对象总览（筛选 / 定位 / 批量锁删） -->
      <aside v-if="mode === 'edit' && overviewOpen" class="cc-panel cc-overview" data-testid="city-overview">
        <div class="cc-panel-head">
          <strong>对象总览</strong>
          <span class="cc-count" data-testid="city-overview-count">共 {{ ovFiltered.length }} 个</span>
          <span class="cc-count" data-testid="city-overview-selcount">已选 {{ selList.length }} 个</span>
          <Button variant="ghost" size="xs" class="cc-x" @click="overviewOpen = false" title="关闭">×</Button>
        </div>
        <div class="cc-ov-filters">
          <input v-model="ovQuery" class="cc-input" data-testid="ov-search" placeholder="按名称 / 编号筛选" />
          <select v-model="ovLayer" data-testid="ov-layer">
            <option value="">全部图层</option>
            <option v-for="o in ovLayerOptions" :key="o.key" :value="o.key">{{ o.label }}</option>
          </select>
          <select v-model="ovKind" data-testid="ov-kind">
            <option value="">全部类型</option>
            <option v-for="o in ovKindOptions" :key="o.key" :value="o.key">{{ o.label }}</option>
          </select>
        </div>
        <div class="cc-ov-batch">
          <Button variant="ghost" size="xs" class="cc-btn tiny" data-testid="ov-select-all" :disabled="!ovFiltered.length" @click="ovSelectAll">全选当前 {{ ovFiltered.length }} 个</Button>
          <Button variant="ghost" size="xs" class="cc-btn tiny" data-testid="ov-lock-all" :disabled="!ovFiltered.length" @click="ovLockAll(true)">全部锁定</Button>
          <Button variant="ghost" size="xs" class="cc-btn tiny" data-testid="ov-unlock-all" :disabled="!ovFiltered.length" @click="ovLockAll(false)">全部解锁</Button>
          <Button variant="ghost" size="xs" class="cc-btn tiny danger" data-testid="ov-delete-unlocked" :disabled="!ovDeletable.length || readOnly" @click="ovAskDelete">删除未锁定的（{{ ovDeletable.length }}）</Button>
        </div>
        <div v-if="ovConfirm" class="cc-warn" data-testid="ov-confirm">
          将删除 {{ ovDeletable.length }} 个未锁定的对象；会先自动备份，删完可一步撤销。
          <div class="cc-card-actions">
            <Button variant="ghost" size="xs" class="cc-btn tiny danger" data-testid="ov-confirm-yes" @click="ovDoDelete">确认删除 {{ ovDeletable.length }} 个</Button>
            <Button variant="ghost" size="xs" class="cc-btn tiny" data-testid="ov-confirm-no" @click="ovConfirm = false">先不删</Button>
          </div>
        </div>
        <div ref="ovListRef" class="cc-ov-list" @scroll="onOvScroll">
          <div :style="{ height: ovTopPad + 'px' }"></div>
          <div v-for="it in ovVisible" :key="it.key" class="cc-ov-row" :class="{ on: ovIsSelected(it) }" :data-testid="'ov-row-' + it.idx" @click="ovPick(it)">
            <Button variant="ghost" size="xs" class="cc-btn tiny" :data-testid="'ov-locate-' + it.idx" title="选中并移到画面中间" @click.stop="locateOv(it)">定位</Button>
            <span class="cc-ov-name" :title="it.name">{{ it.name }}</span>
            <span class="cc-ov-kind">{{ it.kindLabel }}</span>
            <span class="cc-ov-measure">{{ it.measure }}</span>
            <span class="cc-ov-src">{{ it.custom ? '手画' : '生成' }}</span>
            <Button variant="ghost" size="xs" class="cc-lockbtn" :class="{ on: it.locked }" :data-testid="'ov-lock-' + it.idx"
                    :title="it.locked ? '解锁' : '锁定（重生成不动）'" @click.stop="ovToggleLock(it)">{{ it.locked ? '已锁' : '锁定' }}</Button>
          </div>
          <div :style="{ height: ovBottomPad + 'px' }"></div>
          <div v-if="!ovFiltered.length" class="cc-empty">没有符合条件的对象</div>
        </div>
      </aside>

      <!-- 快捷键说明 -->
      <aside v-if="mode === 'edit' && helpOpen" class="cc-panel cc-help" data-testid="city-help">
        <div class="cc-panel-head">
          <strong>快捷键</strong>
          <Button variant="ghost" size="xs" class="cc-x" @click="helpOpen = false" title="关闭">×</Button>
        </div>
        <div class="cc-help-list">
          <div>1–9 / 0：切换前十个工具</div>
          <div>Shift + 拖空白：框选（可见层相交即选）</div>
          <div>Shift + 点：加选 / 减选</div>
          <div>拖空白：平移 · 滚轮：缩放</div>
          <div>方向键：微移 1 米（Shift 5 米）</div>
          <div>Ctrl + C / V：复制 / 粘贴（粘到鼠标处）· Ctrl + D：原地复制一份</div>
          <div>Ctrl + Z / Ctrl + Y：撤销 / 重做（50 步）</div>
          <div>Delete：删除选中对象（或选中顶点）</div>
          <div>双击线：加顶点 · Alt + 点顶点：删顶点</div>
          <div>按住 Alt：临时关闭吸附</div>
          <div>Esc：取消当前绘制 / 取消选中</div>
        </div>
      </aside>

      <!-- 编辑态：底部叠层（几何操作条 / 选中条 / 吸附底栏；从上往下排，互不遮挡） -->
      <div v-if="mode === 'edit'" class="cc-bottom">
      <!-- 几何操作条 -->
      <div class="cc-opsbar" data-testid="city-ops-bar">
        <span class="cc-ops-title">几何操作</span>
        <Button variant="ghost" size="xs" v-for="op in cityOps" :key="op.id" class="cc-btn tiny" :class="{ primary: op.id === 'move' }"
                :data-testid="'op-' + op.id" :disabled="opAvail[op.id] !== true" :title="opTitle(op.id)" @click="runCityOp(op.id)">{{ op.label }}</Button>
        <span class="cc-ops-sep"></span>
        <Button variant="ghost" size="xs" v-for="b in boolOps" :key="b.id" class="cc-btn tiny"
                :data-testid="'bool-' + b.id" :disabled="boolAvail[b.id] !== true" :title="boolTitle(b.id)" @click="runBoolOp(b.id)">{{ b.label }}</Button>
      </div>

      <!-- 底部选中条 -->
      <div v-if="selected && selInfo" class="cc-selbar" data-testid="city-selection-bar">
        <span class="cc-badge">{{ selInfo.kindLabel }}</span>
        <span class="cc-selbar-name">{{ selList.length > 1 ? selList.length + ' 个对象' : selInfo.name }}</span>
        <span class="cc-selbar-hint">{{ selHint }}</span>
        <Button variant="ghost" size="xs" class="cc-btn tiny" :class="{ primary: isSelLocked }" data-testid="sel-lock" @click="toggleSelLock">
          {{ isSelLocked ? '已锁定' : '锁定' }}
        </Button>
        <Button variant="ghost" size="xs" class="cc-btn tiny danger" data-testid="sel-delete" @click="deleteSelected">删除</Button>
        <Button variant="ghost" size="xs" class="cc-x" @click="clearSelection" title="取消选中">×</Button>
      </div>
      <!-- 吸附底栏（对象默认开；角度线 / 网格默认关；Alt 临时关闭） -->
      <div class="cc-snapbar" data-testid="city-snap-bar">
        <label class="cc-check"><input type="checkbox" v-model="snapOpts.object" data-testid="snap-object" /><span>吸附对象</span></label>
        <label class="cc-check"><input type="checkbox" v-model="snapOpts.angle" data-testid="snap-angle" /><span>角度线</span></label>
        <label class="cc-check"><input type="checkbox" v-model="snapOpts.grid" data-testid="snap-grid" /><span>网格</span></label>
        <span class="cc-count">按住 Alt 临时关闭</span>
      </div>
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
      <div v-if="mode !== 'edit'" class="cc-help-hint">
        滚轮缩放 · 拖空白平移 · {{ mode === 'edit' ? '点选后可拖动；Shift 框选；Delete 删除' : '点击 POI / 地标 / 标注可看信息' }}
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, shallowRef, watch, onMounted, onBeforeUnmount, nextTick, toRaw } from 'vue';
import { useGeodataStore } from '../store/geodata';
import { useProjectStore } from '../store/projectStore';
import { Button } from './ui/button';
import AppBreadcrumb from './AppBreadcrumb.vue';
import { generateCityDoc, normalizeCityDoc } from '../utils/cityDoc';
import { fitCityDocView, bakeCityBaseLayer, drawCityDoc, paintCityDecor, paintCityTerrain, cityDocBg } from '../utils/cityDocRender';
import 'maplibre-gl/dist/maplibre-gl.css';
import { cameraForView } from '../utils/cityModernMap';
import {
  buildAncientStyle, updateAncientSources, addAncientMapIcons, applyAncientVisibility,
  CITY_THEMES, themeOf, LAYER_GROUPS_DEFAULT,
} from '../utils/cityAncientMap';
import { OFMP_STYLE_LABELS } from '../utils/ofmpStyles';
import {
  normalizeLocks, setLock, isLayerLocked, isObjectLocked, isBlockLocked, locksCount, mergeRegenerated,
} from '../utils/cityLock';
import {
  hitTestCity, addRoad, addHouse, addLabel, addPoi, addLandmark, addGate, addRiver, addLake, addGreen, addBridge,
  addCrossBridge, addWall, translateObjectInPlace, updateObject, deleteObject, deleteMany, findObject, emptyEditableCityDoc,
  describeObject, editableVertices, setVertexInPlace, insertVertexInPlace, removeVertexInPlace, nearestEdge,
  pickInBox, copySelection, pasteObjects,
} from '../utils/cityEdit';
import { CITY_OPS, CITY_OP_IDS, opsAvailability, runOp } from '../utils/cityEditOps';
import { BOOL_OPS, boolAvailable, applyBool } from '../utils/cityBool';
import {
  selectionBounds, translateSelectionInPlace, rotateSelectionInPlace, scaleSelectionInPlace, reflectSelectionInPlace,
} from '../utils/cityTransform';
import { collectSnapTargets, buildSnapIndex, snapPoint, snapMoveDelta } from '../utils/citySnap';
import { recomputeBlocksNearRoads, rerollBlock } from '../utils/cityBlocks';
import { setVertexHandle, cycleVertexKind } from '../utils/cityBezier';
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
const overviewOpen = ref(false);
const helpOpen = ref(false);
// 选中：selList 是全部选中的对象（多选），selected 是第一个（单选 / 兼容旧接口）
const selList = ref([]);
const selected = ref(null);
const locks = ref(normalizeLocks(null));
const params = reactive({ seed: '', extent: 260, roadSep: 60, era: 'stone', pop: 1, style: 'auto' });
const genForm = reactive({ seed: '', extent: 260, roadSep: 60, era: 'stone', pop: 1, style: 'auto' });
const newEra = ref('ancient');     // 新画对象的时代造型：ancient / modern（同图可混搭）
const wallThick = ref(2.4);
const snapOpts = reactive({ object: true, angle: false, grid: false });  // 对象吸附默认开；角度线 / 网格默认关

const vis = reactive({ roads: true, blocks: true, parcels: true, labels: true, pois: true, water: true, walls: true, bridges: true, landmarks: true, country: true });
const layerDefs = [
  { key: 'roads', label: '道路' }, { key: 'parcels', label: '房屋' }, { key: 'blocks', label: '街区/绿地' },
  { key: 'labels', label: '标注/路名' }, { key: 'pois', label: 'POI 圆标' }, { key: 'water', label: '河湖桥' },
  { key: 'walls', label: '城墙与门' }, { key: 'landmarks', label: '地标院落' }, { key: 'country', label: '郊野/背景' },
];
const tools = [
  { key: 'select', label: '选择/移动', icon: '选', hint: '点选对象（Shift 加选 / Shift 拖空白框选）· 拖白点改形状 · 双击边加点 · Alt+点顶点删点 · 拖空白平移' },
  { key: 'road', label: '画道路', icon: '路', hint: '连续点击落点，双击或点“完成”结束（画完可勾“平滑曲线”变弯道）' },
  { key: 'house', label: '画房屋', icon: '屋', hint: '按住拖一个矩形（太小则按默认尺寸放一栋）' },
  { key: 'label', label: '加标注', icon: '字', hint: '点一下放一条文字标注（文字在左侧改）' },
  { key: 'poi', label: '加 POI', icon: '点', hint: '点一下放一个彩色 POI 圆标' },
  { key: 'gate', label: '开门', icon: '门', hint: '点城墙附近，在最近墙段上开一座门' },
  { key: 'river', label: '画河', icon: '河', hint: '连续点击落点画河，双击结束（画完可勾“平滑曲线”）' },
  { key: 'bridge', label: '画桥', icon: '桥', hint: '在河 / 湖上按住从一岸拖到另一岸架一座桥' },
  { key: 'xbridge', label: '手画过水桥', icon: '渡', hint: '按住沿过水方向拖一条线：画一座沿路线跨水的桥' },
  { key: 'lake', label: '画湖', icon: '湖', hint: '点一下放一个湖' },
  { key: 'green', label: '画绿地', icon: '园', hint: '按住拖一个矩形作为公园/绿地' },
  { key: 'landmark', label: '加地标', icon: '标', hint: '点一下放一座地标（名称在右侧改）' },
  { key: 'wall', label: '画城墙', icon: '城', hint: '连续点击落点，双击或点“完成”围成一圈城墙（已有生成城墙时不能另画）' },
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
const undoLimit = ref(50);         // 撤销上限：整份快照 50 步（可配：改这个数即可）
const undoStack = ref([]);
const redoStack = ref([]);
const isPanning = ref(false);
let panStart = null;
const drag = ref(null);            // { kind, id, items, startDoc, delta, live, snap, moved, moveVerts }
const draft = ref(null);           // { tool:'road'|'river'|'wall', pts:[] }
const boxDraft = ref(null);        // { tool, x0,y0,x1,y1 }
const bridgeDraft = ref(null);     // { tool, a:[x,y], b:[x,y] }
const activeVertex = ref(null);    // 当前高亮的顶点下标（选中路/河/房屋后可拖、可删）
let vertexDrag = null;             // { kind, id, index, snap, moved }
let xform = null;                  // 多选包围框变换：{ type:'rotate'|'scale', snap, items, center, lastAngle, lastDist }
let bezDrag = null;                // 贝塞尔柄拖动：{ kind, id, index, which, snap, moved }
const snapGuide = ref(null);       // 最近一次吸附提示 { x, y, hit, guide }
let snapIdxCache = null;           // { key, idx }

const hoverDoc = ref(null);
const clipBoard = ref(null);       // 同城剪贴板：copySelection 的返回
const mouseDoc = ref([0, 0]);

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
  if (selList.value.length > 1) return '拖包围框移动 · 拖角缩放 · 拖圆点旋转 · 方向键微移';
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
  // 2026-12-31：古城也走 MapLibre 底图了；只有底图不可用（mapActive=false 表示加载失败兜底）时才烘 Canvas2D 基帧
  if (!doc.value || mapActive.value) { baseCache = null; return; }
  const t0 = performance.now();
  try {
    const pxPerM = pxOverride || (baseCache && baseCache.pxPerM) || lowResPx();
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
    baseCache = { canvas: cv, w: doc.value.frame.w, h: doc.value.frame.h, pxPerM };
  } catch (e) {
    baseCache = null;
  }
  baseBakeMs = Math.round((performance.now() - t0) * 10) / 10;
}
function scheduleHighRes() {
  if (highResTimer) clearTimeout(highResTimer);
  highResTimer = window.setTimeout(() => {
    highResTimer = 0;
    if (!doc.value || mapActive.value) return;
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
  const items = Array.isArray(dr.items) && dr.items.length ? dr.items : [{ layer: dr.kind, id: dr.id }];
  for (const it of items) {
    const g = findObject(doc.value, it.layer, it.id);
    if (!g) continue;
    const obj = (g.obj && g.owner) ? g.obj : g;
    const kind = it.layer;
    if (kind === 'road' || kind === 'river' || kind === 'bridge') {
      const pts = obj.pts || (obj.a && obj.b ? [obj.a, obj.b] : null);
      if (pts) poly(pts, false);
    } else if (kind === 'house' || kind === 'parcel' || kind === 'block' || kind === 'landmark' || kind === 'green') {
      if (Array.isArray(obj.poly)) poly(obj.poly, true);
      else if (Number.isFinite(obj.x)) { ctx.beginPath(); ctx.arc(obj.x + dx, obj.y + dy, 9 / Math.max(0.3, view.k), 0, Math.PI * 2); ctx.stroke(); }
    } else if (kind === 'wall') {
      poly(obj.loop, true);
    } else if (kind === 'lake') {
      if (Array.isArray(obj.poly)) poly(obj.poly, true);
    } else if (kind === 'gate' || kind === 'poi' || kind === 'label') {
      if (Number.isFinite(obj.x)) { ctx.beginPath(); ctx.arc(obj.x + dx, obj.y + dy, 9 / Math.max(0.3, view.k), 0, Math.PI * 2); ctx.stroke(); }
    }
  }
  ctx.restore();
}

function drawToolPreview(ctx) {
  const k = Math.max(0.3, view.k);
  if (draft.value && draft.value.pts.length) {
    const pts = draft.value.pts.slice();
    if (hoverDoc.value && draft.value.pts.length) pts.push(hoverDoc.value.slice());
    ctx.save();
    ctx.strokeStyle = draft.value.tool === 'river' ? '#2a8fb8' : draft.value.tool === 'wall' ? '#7a6a52' : '#1e88ff';
    ctx.lineWidth = 2.2 / k; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([6 / k, 4 / k]);
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    if (draft.value.tool === 'wall' && pts.length >= 3) ctx.closePath();
    ctx.stroke();
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
    for (const p of draft.value.pts) { ctx.beginPath(); ctx.arc(p[0], p[1], 3 / k, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke(); }
    ctx.restore();
  }
  if (bridgeDraft.value) {
    const b = bridgeDraft.value;
    ctx.save();
    ctx.strokeStyle = b.tool === 'xbridge' ? '#8a6a3a' : '#8a6a3a';
    ctx.lineWidth = (b.tool === 'xbridge' ? 7 : 5) / k; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(b.a[0], b.a[1]); ctx.lineTo(b.b[0], b.b[1]); ctx.stroke();
    ctx.strokeStyle = '#fdfbf3'; ctx.lineWidth = (b.tool === 'xbridge' ? 4.4 : 3) / k;
    ctx.beginPath(); ctx.moveTo(b.a[0], b.a[1]); ctx.lineTo(b.b[0], b.b[1]); ctx.stroke();
    for (const q of [b.a, b.b]) { ctx.beginPath(); ctx.arc(q[0], q[1], 4 / k, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = '#8a6a3a'; ctx.lineWidth = 1.5 / k; ctx.stroke(); }
    ctx.restore();
  }
  if (boxDraft.value) {
    const b = boxDraft.value;
    const x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1), y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
    ctx.save();
    ctx.fillStyle = b.tool === 'green' ? 'rgba(110,170,90,0.28)' : b.tool === 'boxselect' ? 'rgba(30,136,255,0.12)' : 'rgba(30,136,255,0.18)';
    ctx.strokeStyle = b.tool === 'green' ? '#4e9a51' : '#1e88ff';
    ctx.lineWidth = 2 / k;
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([6 / k, 4 / k]);
    ctx.fillRect(x0, y0, Math.max(0.01, x1 - x0), Math.max(0.01, y1 - y0));
    ctx.strokeRect(x0, y0, Math.max(0.01, x1 - x0), Math.max(0.01, y1 - y0));
    ctx.restore();
  }
  // 吸附提示：吸附到顶点 / 线上 / 交点画一个小圈；角度线 / 网格画小十字
  const sg = snapGuide.value;
  if (sg) {
    ctx.save();
    ctx.strokeStyle = sg.hit ? '#e07a2f' : '#2a8fb8';
    ctx.lineWidth = 1.8 / k;
    if (sg.hit) { ctx.beginPath(); ctx.arc(sg.x, sg.y, 5.5 / k, 0, Math.PI * 2); ctx.stroke(); }
    else if (sg.guide) {
      const r = 7 / k;
      ctx.beginPath(); ctx.moveTo(sg.x - r, sg.y); ctx.lineTo(sg.x + r, sg.y); ctx.moveTo(sg.x, sg.y - r); ctx.lineTo(sg.x, sg.y + r); ctx.stroke();
    }
    ctx.restore();
  }
}

// 多选包围框 + 变换手柄（角=缩放，顶圆点=旋转）；单选顶点贝塞尔柄
const XFORM_HANDLE = 8;   // 屏幕像素：手柄命中半径
function xformHandles() {
  const b = selBounds.value;
  if (!b) return null;
  const k = view.k;
  const corners = [
    { hx: -1, hy: -1, x: b.x0, y: b.y0 }, { hx: 1, hy: -1, x: b.x1, y: b.y0 },
    { hx: 1, hy: 1, x: b.x1, y: b.y1 }, { hx: -1, hy: 1, x: b.x0, y: b.y1 },
  ];
  const rot = { x: b.cx, y: b.y1 + 22 / k };
  return { b, corners, rot };
}
function drawSelectionChrome(ctx) {
  const k = Math.max(0.2, view.k);
  const list = selList.value;
  if (!doc.value || !list.length) return;
  const b = selBounds.value;
  if (!b) return;
  ctx.save();
  if (list.length > 1) {
    // 每个选中对象画一圈淡蓝描边（用包围框近似）
    ctx.strokeStyle = 'rgba(30,136,255,0.55)';
    ctx.lineWidth = 1.2 / k;
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([5 / k, 3 / k]);
    for (const it of list) {
      const bb = objBoundsCached(it);
      if (bb) ctx.strokeRect(bb.x0, bb.y0, Math.max(0.01, bb.x1 - bb.x0), Math.max(0.01, bb.y1 - bb.y0));
    }
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
    // 选区包围框
    ctx.strokeStyle = '#1e88ff';
    ctx.lineWidth = 1.8 / k;
    ctx.strokeRect(b.x0, b.y0, Math.max(0.01, b.x1 - b.x0), Math.max(0.01, b.y1 - b.y0));
    const hs = xformHandles();
    if (hs && mode.value === 'edit' && editTool.value === 'select') {
      const s = 8 / k;
      for (const c of hs.corners) {
        ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#1e88ff'; ctx.lineWidth = 1.6 / k;
        ctx.fillRect(c.x - s / 2, c.y - s / 2, s, s);
        ctx.strokeRect(c.x - s / 2, c.y - s / 2, s, s);
      }
      // 旋转手柄：顶边中点往上拉一条线 + 圆点
      ctx.strokeStyle = '#1e88ff'; ctx.lineWidth = 1.4 / k;
      ctx.beginPath(); ctx.moveTo(hs.rot.x, b.y1); ctx.lineTo(hs.rot.x, hs.rot.y); ctx.stroke();
      ctx.beginPath(); ctx.arc(hs.rot.x, hs.rot.y, 5 / k, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.stroke();
    }
  }
  // 单选：选中顶点的贝塞尔柄（有柄才画）
  if (list.length === 1 && selected.value && activeVertex.value !== null) {
    const g = findObject(doc.value, selected.value.layer, selected.value.id);
    const o = g ? (g.obj && g.owner ? g.obj : g) : null;
    const i = activeVertex.value;
    if (o && Array.isArray(o.handles) && o.handles[i] && Array.isArray(o.pts) && o.pts[i]) {
      const v = o.pts[i], h = o.handles[i];
      const pts = [[v[0] + (h.ix || 0), v[1] + (h.iy || 0)], [v[0] + (h.ox || 0), v[1] + (h.oy || 0)]];
      ctx.strokeStyle = '#e07a2f'; ctx.lineWidth = 1.4 / k;
      for (const q of pts) {
        if (Math.abs(q[0] - v[0]) + Math.abs(q[1] - v[1]) < 1e-6) continue;
        ctx.beginPath(); ctx.moveTo(v[0], v[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
        ctx.beginPath(); ctx.arc(q[0], q[1], 4 / k, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.stroke();
      }
    }
  }
  ctx.restore();
}
let boundsCacheKey = '';
let boundsCacheMap = new Map();
function objBoundsCached(it) {
  const key = selSig() + ':' + docRev.value;
  if (key !== boundsCacheKey) { boundsCacheKey = key; boundsCacheMap = new Map(); }
  const k = it.layer + ':' + it.id;
  if (boundsCacheMap.has(k)) return boundsCacheMap.get(k);
  let bb = null;
  try {
    const f = findObject(doc.value, it.layer, it.id);
    if (f) {
      const sb = selectionBounds(doc.value, [it]);
      bb = sb ? { x0: sb.x0, y0: sb.y0, x1: sb.x1, y1: sb.y1 } : null;
    }
  } catch (e) { bb = null; }
  boundsCacheMap.set(k, bb);
  return bb;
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
  // 装饰层（锁定 / 冲突 / 选中 / 拖拽 ghost / 工具预览；底图由 MapLibre 出时 POI/路名也归它）
  ctx.save();
  ctx.setTransform(dpr * view.k, 0, 0, -dpr * view.k, dpr * view.ox, dpr * view.oy);
  paintCityDecor(ctx, doc.value, {
    pxPerM: view.k, layers: layerOpts(), selection: selected.value, activeVertex: activeVertex.value,
    showLocks: mode.value === 'edit' || lockSummary.value.total > 0, showConflicts: true,
    mapBase: mapBacked,
  });
  if (mode.value === 'edit') { drawSelectionChrome(ctx); drawGhost(ctx); drawToolPreview(ctx); }
  ctx.restore();
  frameMs = performance.now() - t0;
}

function requestRender() {
  if (rafId) return;
  rafId = requestAnimationFrame(() => { rafId = 0; renderNow(); });
}
function bump(mutated = false) {
  docRev.value += 1;
  // 2026-12-31：古城/现代城都走 MapLibre 底图（同一套源同步口径）；底图不可用时才回退 Canvas2D 烘焙
  mapActive.value = true;
  if (modernMap && modernMapLoaded && doc.value) {
    try {
      syncMapSources(modernMap, doc.value);
      syncMapVisibility(modernMap);
      syncModernCamera();
    } catch (e) { /* ignore */ }
  }
  nextTick(() => { ensureMap(); });
  if (mutated && !(modernMap && modernMapLoaded)) rebuildBase(lowResPx());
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
  setSel([]);
  undoStack.value = []; redoStack.value = [];
  regenReport.value = ''; backupAt.value = ''; lastBackup.value = '';
  draft.value = null; boxDraft.value = null; drag.value = null;
  bridgeDraft.value = null; activeVertex.value = null; vertexDrag = null; xform = null; bezDrag = null;
  snapGuide.value = null; snapIdxCache = null;
  newEra.value = (resolved.doc.params && resolved.doc.params.era === 'modern') ? 'modern' : 'ancient';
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

// ===== 撤销 / 重做（整份快照 50 步 + 动作名 + 拖拽合并） =====
const undoTitle = computed(() => {
  const st = undoStack.value;
  return st.length ? `撤销：${st[st.length - 1].label || '上一步'}` : '没有可撤销的操作';
});
const redoTitle = computed(() => {
  const st = redoStack.value;
  return st.length ? `重做：${st[st.length - 1].label || '下一步'}` : '没有可重做的操作';
});
function pushUndoSnap(snap, label, mergeKey) {
  const st = undoStack.value;
  const top = st[st.length - 1];
  if (mergeKey && top && top.mergeKey === mergeKey && (Date.now() - (top.at || 0)) < 1600) {
    top.at = Date.now();   // 连续微移 / 拖滑杆：并进同一条撤销（快照仍是最早那份）
    redoStack.value = [];
    return;
  }
  st.push({ label: label || '', snap, mergeKey: mergeKey || '', at: Date.now() });
  const lim = Math.max(1, Math.floor(Number(undoLimit.value) || 50));
  while (st.length > lim) st.shift();
  redoStack.value = [];
}
function beginEdit(label) {
  const snap = JSON.stringify(doc.value);
  return { snap, label };
}
function commitDoc(newDoc, label, snapIn, opts = {}) {
  const snap = snapIn !== undefined ? snapIn : JSON.stringify(doc.value);
  doc.value = newDoc;
  if (snap !== null && snap !== undefined) pushUndoSnap(snap, label, opts.mergeKey);
  authored.value = true;
  bump(true);
  persistDoc();
}
/** 改路后：局部重算围合街区（锁住的街区留空标橙），再提交一条撤销 */
function commitRoadEdit(newDoc, label, snapIn, roadIds, opts = {}) {
  let out = newDoc;
  let rep = null;
  try {
    if (Array.isArray(roadIds) && roadIds.length) {
      const r = recomputeBlocksNearRoads(out, roadIds, { margin: 42 });
      out = r.doc; rep = r.report;
    }
  } catch (e) { rep = null; }
  commitDoc(out, label, snapIn, opts);
  if (rep) {
    setMsg(`${label} · 街区重算：改 ${rep.updated} / 新 ${rep.created} / 去 ${rep.removed}${rep.conflicts ? ` / ${rep.conflicts} 处被锁挡下` : ''}`);
  }
  return rep;
}
function applyHistorySnap(snap) {
  const keep = selList.value.slice();
  const next = normalizeCityDoc(JSON.parse(snap));
  doc.value = next;
  locks.value = normalizeLocks(next.locks || locks.value);
  authored.value = true;
  // 撤销/重做保留选中（对象还在的话），避免底部选中条突然消失
  const still = keep.filter((it) => findObject(next, it.layer, it.id));
  setSel(still);
  snapIdxCache = null;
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
    setSel([]);
    undoStack.value = []; redoStack.value = [];
    newEra.value = (finalDoc.params && finalDoc.params.era === 'modern') ? 'modern' : 'ancient';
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
  setSel([]); undoStack.value = []; redoStack.value = [];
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
  setSel([]);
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
  setSel([]); undoStack.value = []; redoStack.value = [];
  bump(true); fitView();
  persistParams();
  setMsg('已丢弃手改，回到按当前参数生成的底稿');
}

// ===== 选中 / 搜索 =====
function selSig() { return selList.value.map((x) => x.layer + ':' + x.id).join('|'); }
function setSel(items) {
  const list = [];
  for (const it of items || []) {
    if (!it || !it.layer || !it.id) continue;
    if (!list.some((x) => x.layer === it.layer && x.id === it.id)) list.push({ layer: it.layer, id: it.id });
  }
  selList.value = list;
  selected.value = list[0] || null;
  activeVertex.value = null;
  snapGuide.value = null;
  numAngle.value = 0; numScale.value = 100;
}
function select(kind, id) {
  if (!selected.value || selected.value.layer !== kind || selected.value.id !== id) activeVertex.value = null;
  setSel([{ layer: kind, id }]);
  docRev.value += 1;
  requestRender();
}
function toggleSel(kind, id) {
  const cur = selList.value.slice();
  const i = cur.findIndex((x) => x.layer === kind && x.id === id);
  if (i >= 0) cur.splice(i, 1); else cur.push({ layer: kind, id });
  setSel(cur);
  docRev.value += 1;
  requestRender();
}
function clearSelection() { setSel([]); requestRender(); }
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
  if (key !== 'select') setSel([]);
  requestRender();
}
function cancelDraft() {
  draft.value = null; boxDraft.value = null; drag.value = null; bridgeDraft.value = null; vertexDrag = null;
  xform = null; bezDrag = null; snapGuide.value = null; requestRender();
}
function eraProp() { return newEra.value === 'modern' ? { era: 'modern' } : { era: 'ancient' }; }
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
    const res = addRoad(doc.value, pts, 'main', eraProp());
    if (res) { lockNew(res.kind, res.id); commitRoadEdit(res.doc, '画道路', snap, [res.id]); select('road', res.id); }
  } else if (dr.tool === 'river') {
    const res = addRiver(doc.value, pts, 12, eraProp());
    if (res) { lockNew(res.kind, res.id); commitDoc(res.doc, '画河', snap); select('river', res.id); }
  } else if (dr.tool === 'wall') {
    const loop = pts.length >= 3 ? pts.slice() : null;
    if (!loop) { setMsg('城墙至少要 3 个点围成一圈', true); requestRender(); return; }
    const res = addWall(doc.value, loop, { thick: wallThick.value || 2.4, era: doc.value && doc.value.params && doc.value.params.era });
    if (res) { lockNew(res.kind, res.id); commitDoc(res.doc, '画城墙', snap); select('wall', res.id); setMsg('已画一圈城墙（顶点可拖；城门用“开门”工具加）'); }
    else setMsg('这座城已经有生成好的城墙了：手画城墙只在空白城 / 无墙城里用', true);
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
  const res = addHouse(doc.value, poly, { floors: houseFloors.value || (modern ? 4 : 1), style: modern ? (params.style !== 'auto' ? params.style : 'auto') : undefined, ...eraProp() });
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
/** 贝塞尔柄命中：选中顶点上的 in / out 两个柄点（只在有 handles 时） */
function bezierHandleHit(p) {
  if (!doc.value || !selected.value || activeVertex.value === null) return null;
  if (selected.value.layer !== 'road' && selected.value.layer !== 'river') return null;
  const g = findObject(doc.value, selected.value.layer, selected.value.id);
  const o = g ? (g.obj && g.owner ? g.obj : g) : null;
  const i = activeVertex.value;
  if (!o || !Array.isArray(o.handles) || !o.handles[i] || !Array.isArray(o.pts) || !o.pts[i]) return null;
  const v = o.pts[i], h = o.handles[i];
  const tol = 8 / view.k;
  for (const which of ['out', 'in']) {
    const hx = v[0] + (which === 'out' ? (h.ox || 0) : (h.ix || 0));
    const hy = v[1] + (which === 'out' ? (h.oy || 0) : (h.iy || 0));
    if (Math.abs(hx - v[0]) + Math.abs(hy - v[1]) < 1e-6) continue;
    if (Math.hypot(hx - p[0], hy - p[1]) <= tol) return { index: i, which, vx: v[0], vy: v[1] };
  }
  return null;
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
function snapOn(ev) { return !(ev && ev.altKey); }
function makeSnapIdx() {
  try { return buildSnapIndex(collectSnapTargets(doc.value, { hidden: hiddenLayers() })); } catch (e) { return null; }
}
/** 选区全部对象的顶点（文档坐标；拖动吸附用） */
function flatSelVerts(items) {
  const out = [];
  for (const it of items || []) {
    const g = findObject(doc.value, it.layer, it.id);
    const o = g ? (g.obj && g.owner ? g.obj : g) : null;
    if (!o) continue;
    if (Array.isArray(o.pts)) for (const p of o.pts) if (Array.isArray(p)) out.push([p[0], p[1]]);
    if (Array.isArray(o.poly)) for (const p of o.poly) if (Array.isArray(p)) out.push([p[0], p[1]]);
    if (Array.isArray(o.loop)) for (const p of o.loop) if (Array.isArray(p)) out.push([p[0], p[1]]);
    if (Array.isArray(o.a) && Array.isArray(o.b)) { out.push([o.a[0], o.a[1]]); out.push([o.b[0], o.b[1]]); }
    if (Number.isFinite(o.x)) out.push([o.x, o.y]);
  }
  return out;
}
function onPointerDown(ev) {
  if (!doc.value) return;
  const cvs = canvas.value;
  if (!cvs) return;
  try { cvs.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
  if (ev.button === 2) return;
  const p = eventDocPos(ev);
  mouseDoc.value = p;
  if (ev.button === 1) { startPan(ev, cvs); return; }
  if (mode.value !== 'edit') { startPan(ev, cvs); return; }
  const tool = editTool.value;
  if (tool === 'select') {
    // 1) 多选包围框的变换手柄（角=缩放，顶圆点=旋转）
    if (selList.value.length > 1) {
      const hs = xformHandles();
      if (hs) {
        const tol = XFORM_HANDLE / view.k;
        if (Math.hypot(hs.rot.x - p[0], hs.rot.y - p[1]) <= tol) {
          xform = { type: 'rotate', snap: JSON.stringify(doc.value), items: selList.value.slice(), center: [hs.b.cx, hs.b.cy], lastAngle: Math.atan2(p[1] - hs.b.cy, p[0] - hs.b.cx), moved: false };
          return;
        }
        for (const c of hs.corners) {
          if (Math.abs(c.x - p[0]) <= tol && Math.abs(c.y - p[1]) <= tol) {
            const d = Math.hypot(p[0] - hs.b.cx, p[1] - hs.b.cy) || 1;
            xform = { type: 'scale', snap: JSON.stringify(doc.value), items: selList.value.slice(), center: [hs.b.cx, hs.b.cy], lastDist: d, moved: false };
            return;
          }
        }
      }
    }
    // 2) 单选顶点上的贝塞尔柄
    const bh = bezierHandleHit(p);
    if (bh && selected.value) {
      bezDrag = { kind: selected.value.layer, id: selected.value.id, index: bh.index, which: bh.which, snap: JSON.stringify(doc.value), moved: false };
      return;
    }
    // 3) 顶点白点（命中选中对象的顶点 → 拖点；Alt+点 = 删点）
    const hi = handleHit(p);
    if (hi >= 0 && selected.value) {
      if (ev.altKey) { removeVertexAt(hi); return; }
      activeVertex.value = hi;
      const v = selVertices();
      const pts = v && v.pts ? v.pts : [];
      const anchor = pts[hi - 1] || pts[hi + 1] || null;
      vertexDrag = {
        kind: selected.value.layer, id: selected.value.id, index: hi, snap: JSON.stringify(doc.value), moved: false,
        snapIdx: snapOpts.object || snapOpts.angle || snapOpts.grid ? makeSnapIdx() : null,
        anchor: anchor ? [anchor[0], anchor[1]] : null,
      };
      requestRender();
      return;
    }
    activeVertex.value = null;
    const hit = hitTestCity(doc.value, p[0], p[1], 7 / view.k, { hidden: hiddenLayers() });
    if (hit) {
      if (ev.shiftKey) { toggleSel(hit.kind, hit.id); return; }
      const inSel = selList.value.some((x) => x.layer === hit.kind && x.id === hit.id);
      if (!inSel) select(hit.kind, hit.id);
      const live = hit.kind === 'poi' || hit.kind === 'label';
      const o = (hit.obj && hit.obj.owner) ? hit.obj.obj : hit.obj;
      const items = selList.value.slice();
      drag.value = {
        kind: hit.kind, id: hit.id, items, startDoc: p, delta: [0, 0], live,
        snap: JSON.stringify(doc.value), moved: false,
        orig: live ? { x: (o || hit.obj).x, y: (o || hit.obj).y } : null,
        moveVerts: flatSelVerts(items),
        snapIdx: snapOpts.object ? makeSnapIdx() : null,
      };
      return;
    }
    if (ev.shiftKey) {
      // Shift + 拖空白 = 框选（可见层相交即选）
      boxDraft.value = { tool: 'boxselect', x0: p[0], y0: p[1], x1: p[0], y1: p[1] };
      return;
    }
    // 拖空白 = 平移
    startPan(ev, cvs);
    return;
  }
  if (tool === 'road' || tool === 'river' || tool === 'wall') {
    if (!draft.value || draft.value.tool !== tool) draft.value = { tool, pts: [] };
    let q = [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100];
    if (snapOpts.object && snapOn(ev) && draft.value.pts.length) {
      const si = makeSnapIdx();
      const a = draft.value.pts[draft.value.pts.length - 1];
      const r = snapPoint(si, p, 10 / view.k, { enabled: true, angle: snapOpts.angle, angleAnchor: a, grid: snapOpts.grid, gridStep: 5 });
      q = [Math.round(r.x * 100) / 100, Math.round(r.y * 100) / 100];
      snapGuide.value = r.hit || r.guide ? { x: r.x, y: r.y, hit: r.hit, guide: r.guide } : null;
    }
    draft.value.pts.push(q);
    requestRender();
    return;
  }
  if (tool === 'house' || tool === 'green') {
    boxDraft.value = { tool, x0: p[0], y0: p[1], x1: p[0], y1: p[1] };
    return;
  }
  if (tool === 'bridge' || tool === 'xbridge') {
    bridgeDraft.value = { tool, a: [p[0], p[1]], b: [p[0], p[1]] };
    requestRender();
    return;
  }
  if (tool === 'label') {
    const snap = JSON.stringify(doc.value);
    const res = addLabel(doc.value, p[0], p[1], (labelText.value || '').trim() || '新标注', 'custom', eraProp());
    if (res) { lockNew(res.kind, res.id); commitDoc(res.doc, '加标注', snap); select('label', res.id); }
    return;
  }
  if (tool === 'poi') {
    const preset = poiPresets[Math.max(0, Math.min(poiPresets.length - 1, poiPresetIdx.value))] || poiPresets[0];
    const snap = JSON.stringify(doc.value);
    const res = addPoi(doc.value, p[0], p[1], { kind: preset.kind, name: preset.name, icon: preset.icon, color: preset.color, ...eraProp() });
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
    const res = addLake(doc.value, p[0], p[1], 16, eraProp());
    if (res) { lockNew(res.kind, res.id); commitDoc(res.doc, '画湖', snap); select('lake', res.id); }
    return;
  }
  if (tool === 'landmark') {
    const snap = JSON.stringify(doc.value);
    const res = addLandmark(doc.value, p[0], p[1], { name: '新地标', icon: 'building', ...eraProp() });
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
  if (!vis.bridges) out.push('bridges');
  if (!vis.country) out.push('country');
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
  setSel([]);
  if (hit.kind === 'road') commitRoadEdit(next, '删除道路', snap, []);
  else commitDoc(next, '删除对象', snap);
  setMsg(`已删除${describeObject(hit.kind, hit.obj).kindLabel}`);
}
function deleteSelected() {
  if (!selList.value.length || !doc.value) return;
  if (selList.value.length === 1) {
    const hit = { kind: selected.value.layer, id: selected.value.id, obj: selObj.value };
    eraseHit(hit);
    return;
  }
  if (readOnly.value) { setMsg(readOnlyReason.value, true); return; }
  const snap = JSON.stringify(doc.value);
  const items = selList.value.slice();
  const next = deleteMany(doc.value, items);
  if (next === doc.value) return;
  const ids = new Set(items.map((x) => x.id));
  locks.value = normalizeLocks({
    ...locks.value,
    objects: (locks.value.objects || []).filter((x) => !ids.has(x)),
    blocks: (locks.value.blocks || []).filter((x) => !ids.has(x)),
  });
  const roadIds = items.filter((x) => x.layer === 'road').map((x) => x.id);
  setSel([]);
  commitDoc(next, `删除 ${items.length} 个对象`, snap);
  if (roadIds.length) { try { const r = recomputeBlocksNearRoads(doc.value, roadIds, { margin: 42 }); doc.value = r.doc; } catch (e) { /* ignore */ } }
  bump(true);
  setMsg(`已删除 ${items.length} 个对象（可一步撤销）`);
}

function onPointerMove(ev) {
  if (!doc.value) return;
  const p = eventDocPos(ev);
  hoverDoc.value = p;
  mouseDoc.value = p;
  if (isPanning.value && panStart) {
    const cvs = canvas.value, r = cvs.getBoundingClientRect();
    const dx = (ev.clientX - r.left) - panStart.sx, dy = (ev.clientY - r.top) - panStart.sy;
    if (Math.abs(dx) + Math.abs(dy) > 2) panStart.moved = true;
    view.ox = panStart.ox + dx; view.oy = panStart.oy + dy;
    requestRender();
    return;
  }
  if (xform) {
    const xf = xform;
    if (xf.type === 'rotate') {
      const ang = Math.atan2(p[1] - xf.center[1], p[0] - xf.center[0]);
      let da = ang - xf.lastAngle;
      while (da > Math.PI) da -= Math.PI * 2;
      while (da < -Math.PI) da += Math.PI * 2;
      if (Math.abs(da) > 1e-4) {
        rotateSelectionInPlace(doc.value, xf.items, da, xf.center);
        xf.lastAngle = ang; xf.moved = true; docRev.value += 1;
      }
    } else if (xf.type === 'scale') {
      const d = Math.hypot(p[0] - xf.center[0], p[1] - xf.center[1]) || 1;
      const f = d / xf.lastDist;
      if (Number.isFinite(f) && f > 0.05 && f < 20 && Math.abs(f - 1) > 1e-4) {
        scaleSelectionInPlace(doc.value, xf.items, f, f, xf.center);
        xf.lastDist = d; xf.moved = true; docRev.value += 1;
      }
    }
    requestRender();
    return;
  }
  if (bezDrag) {
    const bd = bezDrag;
    const g = findObject(doc.value, bd.kind, bd.id);
    const o = g ? (g.obj && g.owner ? g.obj : g) : null;
    if (o && Array.isArray(o.pts) && o.pts[bd.index]) {
      const v = o.pts[bd.index];
      if (setVertexHandle(o, bd.index, bd.which, p[0] - v[0], p[1] - v[1], ev.altKey ? 'corner' : 'smooth')) {
        bd.moved = true; docRev.value += 1;
      }
    }
    requestRender();
    return;
  }
  if (vertexDrag) {
    const vd = vertexDrag;
    let q = p;
    if (vd.snapIdx && snapOn(ev) && (snapOpts.object || snapOpts.angle || snapOpts.grid)) {
      const r = snapPoint(vd.snapIdx, p, 10 / view.k, {
        enabled: true, angle: snapOpts.angle, angleAnchor: vd.anchor, grid: snapOpts.grid, gridStep: 5, excludeId: vd.id,
      });
      q = [r.x, r.y];
      snapGuide.value = r.hit || r.guide ? { x: r.x, y: r.y, hit: r.hit, guide: r.guide } : null;
    } else snapGuide.value = null;
    if (setVertexInPlace(doc.value, vd.kind, vd.id, vd.index, q[0], q[1])) {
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
    const dx0 = p[0] - dr.startDoc[0], dy0 = p[1] - dr.startDoc[1];
    if (Math.abs(dx0) + Math.abs(dy0) > 1 / view.k) dr.moved = true;
    let dx = dx0, dy = dy0;
    if (dr.snapIdx && snapOn(ev) && snapOpts.object) {
      const m = snapMoveDelta(dr.snapIdx, dr.moveVerts, dx0, dy0, 8 / view.k, { enabled: true });
      if (m && m.hit) { dx = m.dx; dy = m.dy; snapGuide.value = { x: m.hit.x, y: m.hit.y, hit: m.hit, guide: null }; }
      else snapGuide.value = null;
    } else snapGuide.value = null;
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
    } else if (wasClick && mode.value === 'edit' && editTool.value === 'select' && selList.value.length) {
      clearSelection();
    }
    return;
  }
  if (xform) {
    const xf = xform; xform = null; snapGuide.value = null;
    if (!xf.moved) { requestRender(); return; }
    const label = xf.type === 'rotate' ? '旋转选区' : '缩放选区';
    const roadIds = xf.items.filter((it) => it.layer === 'road').map((it) => it.id);
    if (roadIds.length) {
      try { doc.value = recomputeBlocksNearRoads(doc.value, roadIds, { margin: 42 }).doc; } catch (e) { /* ignore */ }
    }
    pushUndoSnap(xf.snap, label);
    authored.value = true;
    bump(true); persistDoc();
    requestRender();
    return;
  }
  if (bezDrag) {
    const bd = bezDrag; bezDrag = null;
    if (bd.moved) {
      pushUndoSnap(bd.snap, '调曲线柄');
      authored.value = true;
      bump(true); persistDoc();
    }
    requestRender();
    return;
  }
  if (vertexDrag) {
    const vd = vertexDrag; vertexDrag = null; snapGuide.value = null;
    if (vd.moved) {
      if (vd.kind === 'road') {
        try { doc.value = recomputeBlocksNearRoads(doc.value, [vd.id], { margin: 42 }).doc; } catch (e) { /* ignore */ }
      }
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
    if (bd.tool === 'xbridge') {
      const res = addCrossBridge(doc.value, [bd.a, bd.b], { grade: 'main', ...eraProp() });
      if (res) {
        lockNew(res.kind, res.id);
        commitDoc(res.doc, '手画过水桥', snap);
        select('bridge', res.id);
        setMsg('已画一座过水桥（两端可拖；选中后拖动可整体挪）');
      }
    } else {
      const res = addBridge(doc.value, bd.a, bd.b, { grade: 'main', ...eraProp() });
      if (res) {
        lockNew(res.kind, res.id);
        commitDoc(res.doc, '画桥', snap);
        select('bridge', res.id);
        setMsg('已架一座桥（两端点可拖；选中后拖动可整体挪）');
      }
    }
    requestRender();
    return;
  }
  if (drag.value) {
    const dr = drag.value; drag.value = null; snapGuide.value = null;
    if (!dr.moved) { requestRender(); return; }
    const dx = dr.delta[0], dy = dr.delta[1];
    if (dr.live) {
      // POI / 标注：位置已原地更新；补一条 undo 快照并保存
      pushUndoSnap(dr.snap, dr.kind === 'poi' ? '移动 POI' : '移动标注');
      authored.value = true;
      syncLocksToDoc();
      bump(false);
      persistDoc();
    } else {
      const items = dr.items && dr.items.length ? dr.items : [{ layer: dr.kind, id: dr.id }];
      const ok = translateSelectionInPlace(doc.value, items, dx, dy);
      if (ok) {
        const roadIds = items.filter((it) => it.layer === 'road').map((it) => it.id);
        const label = items.length > 1 ? `移动 ${items.length} 个对象` : `移动${describeObject(dr.kind, {}).kindLabel || '对象'}`;
        if (roadIds.length) {
          try { doc.value = recomputeBlocksNearRoads(doc.value, roadIds, { margin: 42 }).doc; } catch (e) { /* ignore */ }
          pushUndoSnap(dr.snap, label);
          authored.value = true;
          bump(true); persistDoc();
          setMsg(`${label} · 街区已重算`);
        } else {
          pushUndoSnap(dr.snap, label);
          authored.value = true;
          bump(true); persistDoc();
        }
      }
    }
    requestRender();
    return;
  }
  if (boxDraft.value) {
    const b = boxDraft.value; boxDraft.value = null;
    const x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1), y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
    if (b.tool === 'boxselect') {
      if (x1 - x0 < 1 / view.k && y1 - y0 < 1 / view.k) { requestRender(); return; }
      const hits = pickInBox(doc.value, { x0, y0, x1, y1 }, { hidden: hiddenLayers() });
      setSel(hits.map((h) => ({ layer: h.layer, id: h.id })));
      docRev.value += 1;
      setMsg(hits.length ? `框选 ${hits.length} 个对象` : '框里没有可见对象');
      requestRender();
      return;
    }
    let poly;
    if (x1 - x0 < 4 || y1 - y0 < 4) {
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const w = b.tool === 'green' ? 26 : 14, h = b.tool === 'green' ? 20 : 10;
      poly = rectPoly(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2);
    } else poly = rectPoly(x0, y0, x1, y1);
    if (b.tool === 'house') buildHouse(null, poly);
    else {
      const snap = JSON.stringify(doc.value);
      const res = addGreen(doc.value, poly, 'park', eraProp());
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
function onLook(key, value) {
  if (!selected.value || readOnly.value) return;
  const cur = (selObj.value && selObj.value.look) || {};
  const lk = { ...cur };
  if (value === '' || value === null || value === undefined) delete lk[key];
  else if (key === 'color') lk.color = String(value);
  else {
    const n = Number(value);
    if (!Number.isFinite(n)) delete lk[key]; else lk[key] = n;
  }
  const next = updateObject(doc.value, selected.value.layer, selected.value.id, { look: Object.keys(lk).length ? lk : null });
  if (next === doc.value) return;
  commitDoc(next, '改外观');
}
function resetLook() {
  if (!selected.value || readOnly.value) return;
  const next = updateObject(doc.value, selected.value.layer, selected.value.id, { look: null });
  if (next === doc.value) return;
  commitDoc(next, '还原外观');
}
const selEra = computed(() => {
  const o = selObj.value;
  if (!o) return 'auto';
  return o.era === 'modern' ? 'modern' : o.era === 'ancient' ? 'ancient' : 'auto';
});
const selLook = computed(() => (selObj.value && selObj.value.look && typeof selObj.value.look === 'object' ? selObj.value.look : {}));

// 顶点类型（贝塞尔柄）：平滑 → 对称 → 尖角 → 平滑
const vkindLabel = computed(() => {
  const o = selObj.value;
  const i = activeVertex.value === null ? 0 : activeVertex.value;
  const k = o && Array.isArray(o.hkind) ? o.hkind[i] : null;
  return k === 'symmetric' ? '顶点：对称' : k === 'smooth' ? '顶点：平滑' : k === 'corner' ? '顶点：尖角' : '加曲线柄';
});
const vkindHint = computed(() => '切换当前顶点（或第 1 个点）的曲线柄类型：平滑 / 对称 / 尖角；有柄后可拖橙色小点调曲线');
function onCycleVertexKind() {
  if (!doc.value || readOnly.value || !selected.value) return;
  if (selected.value.layer !== 'road' && selected.value.layer !== 'river') return;
  const g = findObject(doc.value, selected.value.layer, selected.value.id);
  const o = g ? (g.obj && g.owner ? g.obj : g) : null;
  if (!o || !Array.isArray(o.pts)) return;
  const i = activeVertex.value === null ? 0 : activeVertex.value;
  if (i < 0 || i >= o.pts.length) return;
  const snap = JSON.stringify(doc.value);
  const k = cycleVertexKind(o, i);
  if (!k) return;
  commitDoc(doc.value, '切换顶点类型', snap);
  setMsg(k === 'corner' ? '这个顶点改成了尖角（去掉曲线柄）' : k === 'symmetric' ? '这个顶点改成了对称柄（两侧等长）' : '这个顶点改成了平滑柄（可拖橙色小点）');
}

// ===== 数值属性（X/Y、长度、宽、角度、缩放；多选显示共同值 / 多个值） =====
const selBounds = computed(() => {
  void docRev.value;
  if (!doc.value || !selList.value.length) return null;
  try { return selectionBounds(doc.value, selList.value); } catch (e) { return null; }
});
const numAngle = ref(0);
const numScale = ref(100);
const numMulti = computed(() => selList.value.length > 1);
const numX = computed(() => (selBounds.value ? Math.round(selBounds.value.cx * 100) / 100 : null));
const numY = computed(() => (selBounds.value ? Math.round(selBounds.value.cy * 100) / 100 : null));
function ptsLen(pts) { let s = 0; if (!Array.isArray(pts)) return 0; for (let i = 0; i + 1 < pts.length; i++) s += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]); return s; }
const numLen = computed(() => {
  void docRev.value;
  const o = selObj.value;
  if (!o || selList.value.length !== 1 || !selected.value) return null;
  const l = selected.value.layer;
  if (l === 'road' || l === 'river' || l === 'bridge') { const s = ptsLen(o.pts || (o.a && o.b ? [o.a, o.b] : null)); return s > 0 ? Math.round(s * 10) / 10 : null; }
  if (l === 'wall') return Math.round(ptsLen(o.loop) * 10) / 10;
  return null;
});
const numLenMix = computed(() => selList.value.length > 1);
const numWidth = computed(() => {
  void docRev.value;
  const o = selObj.value;
  if (!o || selList.value.length !== 1 || !selected.value) return null;
  const l = selected.value.layer;
  if (l === 'lake') return Number.isFinite(o.r) ? Math.round(o.r * 10) / 10 : null;
  if (l === 'road' || l === 'river') return o.look && Number.isFinite(o.look.width) ? o.look.width : 1;
  return null;
});
const numWidthMix = computed(() => selList.value.length > 1);
const canRotate = computed(() => !!selBounds.value && selList.value.length > 0);
function onNumX(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || !selBounds.value || readOnly.value) return;
  const dx = n - selBounds.value.cx;
  if (Math.abs(dx) < 0.005) return;
  const snap = JSON.stringify(doc.value);
  const ok = translateSelectionInPlace(doc.value, selList.value, dx, 0);
  if (!ok) return;
  pushUndoSnap(snap, '改 X 坐标', 'num-x');
  authored.value = true; bump(true); persistDoc(); requestRender();
}
function onNumY(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || !selBounds.value || readOnly.value) return;
  const dy = n - selBounds.value.cy;
  if (Math.abs(dy) < 0.005) return;
  const snap = JSON.stringify(doc.value);
  const ok = translateSelectionInPlace(doc.value, selList.value, 0, dy);
  if (!ok) return;
  pushUndoSnap(snap, '改 Y 坐标', 'num-y');
  authored.value = true; bump(true); persistDoc(); requestRender();
}
function onNumLength(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || numLen.value === null || readOnly.value || !selBounds.value) return;
  const f = n / numLen.value;
  if (!(f > 0.02 && f < 50) || Math.abs(f - 1) < 0.001) return;
  const snap = JSON.stringify(doc.value);
  const ok = scaleSelectionInPlace(doc.value, selList.value, f, f, [selBounds.value.cx, selBounds.value.cy]);
  if (!ok) return;
  pushUndoSnap(snap, '改长度');
  authored.value = true; bump(true); persistDoc(); requestRender();
}
function onNumWidth(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || numWidth.value === null || readOnly.value || !selected.value) return;
  const l = selected.value.layer;
  if (l === 'lake') {
    const o = selObj.value;
    const f = n / (Number(o.r) || 1);
    if (!(f > 0.05 && f < 20) || Math.abs(f - 1) < 0.001 || !selBounds.value) return;
    const snap = JSON.stringify(doc.value);
    const ok = scaleSelectionInPlace(doc.value, selList.value, f, f, [selBounds.value.cx, selBounds.value.cy]);
    if (!ok) return;
    pushUndoSnap(snap, '改湖面半径');
    authored.value = true; bump(true); persistDoc(); requestRender();
    return;
  }
  onLook('width', n);
}
function onNumAngle(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || !selBounds.value || readOnly.value) return;
  const da = ((n - numAngle.value) * Math.PI) / 180;
  if (Math.abs(da) < 1e-4) return;
  const snap = JSON.stringify(doc.value);
  const ok = rotateSelectionInPlace(doc.value, selList.value, da, [selBounds.value.cx, selBounds.value.cy]);
  if (!ok) return;
  numAngle.value = n;
  pushUndoSnap(snap, '改角度', 'num-angle');
  authored.value = true; bump(true); persistDoc(); requestRender();
}
function onNumScale(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || !selBounds.value || readOnly.value) return;
  const f = n / (numScale.value || 100);
  if (!(f > 0.05 && f < 20) || Math.abs(f - 1) < 0.001) return;
  const snap = JSON.stringify(doc.value);
  const ok = scaleSelectionInPlace(doc.value, selList.value, f, f, [selBounds.value.cx, selBounds.value.cy]);
  if (!ok) return;
  numScale.value = n;
  pushUndoSnap(snap, '改缩放', 'num-scale');
  authored.value = true; bump(true); persistDoc(); requestRender();
}
function nudgeSelection(dx, dy) {
  if (!doc.value || readOnly.value || !selList.value.length) return;
  const snap = JSON.stringify(doc.value);
  const ok = translateSelectionInPlace(doc.value, selList.value, dx, dy);
  if (!ok) return;
  const roadIds = selList.value.filter((it) => it.layer === 'road').map((it) => it.id);
  if (roadIds.length) { try { doc.value = recomputeBlocksNearRoads(doc.value, roadIds, { margin: 42 }).doc; } catch (e) { /* ignore */ } }
  pushUndoSnap(snap, `微移 ${dx >= 0 ? '+' : ''}${dx},${dy >= 0 ? '+' : ''}${dy}`, 'nudge');
  authored.value = true; bump(true); persistDoc(); requestRender();
}

// ===== 14 个几何操作 + 面布尔 =====
const cityOps = CITY_OPS;
const boolOps = BOOL_OPS;
const opCtx = computed(() => ({ activeVertex: activeVertex.value, clipboard: clipBoard.value, mouse: mouseDoc.value }));
const opAvail = computed(() => {
  void docRev.value;
  if (!doc.value) return {};
  try { return opsAvailability(doc.value, selList.value, opCtx.value); } catch (e) { return {}; }
});
const boolAvail = computed(() => {
  void docRev.value;
  const out = {};
  for (const b of BOOL_OPS) {
    try { out[b.id] = doc.value ? boolAvailable(doc.value, b.id, selList.value) : '还没有城市'; } catch (e) { out[b.id] = String((e && e.message) || e); }
  }
  return out;
});
function opTitle(id) {
  const op = CITY_OPS.find((o) => o.id === id);
  const v = opAvail.value[id];
  if (v === true) return op ? op.hint : id;
  return `${op ? op.label + '：' : ''}${typeof v === 'string' ? v : '当前选中不可用'}`;
}
function boolTitle(id) {
  const b = BOOL_OPS.find((o) => o.id === id);
  const v = boolAvail.value[id];
  if (v === true) return b ? b.hint : id;
  return `${b ? b.label + '：' : ''}${typeof v === 'string' ? v : '当前选中不可用'}`;
}
function lockIds(ids) {
  if (!Array.isArray(ids)) return;
  const blocks = new Set(((doc.value && doc.value.layers && doc.value.layers.blocks) || []).map((b) => b && b.id));
  for (const id of ids) {
    if (!id) continue;
    if (blocks.has(id)) locks.value = setLock(locks.value, 'blocks', id, true);
    else locks.value = setLock(locks.value, 'objects', id, true);
  }
  syncLocksToDoc();
}
function changedRoadIds(prev, next) {
  if (!prev || !next || prev === next) return [];
  const a = (prev.layers && prev.layers.roads) || [];
  const b = (next.layers && next.layers.roads) || [];
  if (a === b) return [];
  const out = [];
  const mapB = new Map(b.map((r) => [r.id, r]));
  const seen = new Set();
  for (const r of a) {
    const q = mapB.get(r.id);
    if (!q || JSON.stringify(q) !== JSON.stringify(r)) { out.push(r.id); seen.add(r.id); }
  }
  const setA = new Set(a.map((r) => r.id));
  for (const r of b) if (!setA.has(r.id) && !seen.has(r.id)) out.push(r.id);
  return out;
}
function runCityOp(id) {
  if (!doc.value || readOnly.value) return;
  const avail = opAvail.value[id];
  if (avail !== true) { setMsg(typeof avail === 'string' ? avail : '当前选中不可用', true); return; }
  const op = CITY_OPS.find((o) => o.id === id);
  const label = (op && op.label) || id;
  let res = null;
  try { res = runOp(id, doc.value, selList.value, opCtx.value); } catch (e) { setMsg(String((e && e.message) || e), true); return; }
  if (!res) { setMsg('这一步没改动（可能已经满足条件）', true); return; }
  if (res.clipboard !== undefined) clipBoard.value = res.clipboard;
  if (res.doc === doc.value) {
    if (res.message) setMsg(res.message);
    return;
  }
  const prev = doc.value;
  let outDoc = res.doc;
  if (Array.isArray(res.lock)) lockIds(res.lock);
  const roadIds = changedRoadIds(prev, outDoc);
  if (roadIds.length) {
    try { outDoc = recomputeBlocksNearRoads(outDoc, roadIds, { margin: 42 }).doc; } catch (e) { /* ignore */ }
  }
  commitDoc(outDoc, label, undefined, { mergeKey: id === 'move' ? 'op-move' : undefined });
  if (res.select) setSel(res.select);
  if (res.message) setMsg(res.message);
  requestRender();
}
let polyClipMod = null;
async function loadClip() {
  if (polyClipMod) return polyClipMod;
  try { const m = await import('polygon-clipping'); polyClipMod = m.default || m; } catch (e) { polyClipMod = null; }
  return polyClipMod;
}
async function runBoolOp(id) {
  if (!doc.value || readOnly.value) return;
  const avail = boolAvail.value[id];
  if (avail !== true) { setMsg(typeof avail === 'string' ? avail : '当前选中不可用', true); return; }
  const clip = await loadClip();
  if (!clip) { setMsg('面运算引擎没加载上（polygon-clipping 不可用）', true); return; }
  const snap = JSON.stringify(doc.value);
  let res = null;
  try { res = applyBool(doc.value, id, selList.value, clip); } catch (e) { res = null; }
  if (!res || !res.doc) { setMsg('这几个面做不了这个运算（可能不相交或结果为空）', true); return; }
  const b = BOOL_OPS.find((x) => x.id === id);
  commitDoc(res.doc, `面${b ? b.label : '运算'}`, snap);
  if (res.select) setSel(res.select);
  if (res.message) setMsg(res.message);
  requestRender();
}
function rerollSelectedBlock() {
  if (!doc.value || readOnly.value || !selected.value) return;
  if (selected.value.layer !== 'block' && selected.value.layer !== 'green') return;
  const snap = JSON.stringify(doc.value);
  let res = null;
  try { res = rerollBlock(doc.value, selected.value.id, {}); } catch (e) { res = null; }
  if (!res) { setMsg('这个街区抽不了（可能被锁住，或形状不合法）', true); return; }
  commitDoc(res.doc, '街区内部重抽', snap);
  setMsg(`街区内部重抽：新排 ${res.count} 宗地（第 ${res.seed} 次种子）`);
}
function doCopy() {
  if (!doc.value || !selList.value.length) return;
  clipBoard.value = copySelection(doc.value, selList.value);
  setMsg(`已复制 ${clipBoard.value.length} 个对象（Ctrl+V 粘到鼠标处）`);
}
function doPaste() {
  if (!doc.value || readOnly.value) return;
  if (!clipBoard.value || !clipBoard.value.length) { setMsg('剪贴板是空的：先选中对象再按 Ctrl+C', true); return; }
  const snap = JSON.stringify(doc.value);
  const at = Array.isArray(mouseDoc.value) && Number.isFinite(mouseDoc.value[0]) ? mouseDoc.value : null;
  let res = null;
  try { res = pasteObjects(doc.value, clipBoard.value, at, { offset: [6, 6] }); } catch (e) { res = null; }
  if (!res) { setMsg('粘贴失败', true); return; }
  lockIds(res.ids);
  const roadIds = (res.items || []).filter((it) => it.layer === 'road').map((it) => it.id);
  commitRoadEdit(res.doc, `粘贴 ${res.ids.length} 个对象`, snap, roadIds);
  setSel(res.items || []);
  requestRender();
}
function doDuplicate() {
  if (!doc.value || readOnly.value || !selList.value.length) return;
  const clip = copySelection(doc.value, selList.value);
  const snap = JSON.stringify(doc.value);
  let res = null;
  try { res = pasteObjects(doc.value, clip, null, { offset: [6, 6] }); } catch (e) { res = null; }
  if (!res) { setMsg('复制失败', true); return; }
  lockIds(res.ids);
  const roadIds = (res.items || []).filter((it) => it.layer === 'road').map((it) => it.id);
  commitRoadEdit(res.doc, `原地复制 ${res.ids.length} 个对象`, snap, roadIds);
  setSel(res.items || []);
  requestRender();
}

// ===== 主题 / 图层样式（三级样式：主题 → 图层 → 对象 look） =====
const cityThemes = CITY_THEMES;
const themeId = computed(() => themeOf(doc.value));
function setTheme(id) {
  if (!doc.value || readOnly.value) return;
  if (themeOf(doc.value) === id) return;
  const snap = JSON.stringify(doc.value);
  const next = JSON.parse(snap);
  next.style = { ...(next.style || {}), theme: id };
  const t = CITY_THEMES.find((x) => x.id === id);
  commitDoc(next, `切换主题：${(t && t.label) || id}`, snap);
  setMsg(`主题已切到“${(t && t.label) || id}”：全图统一换纸面配色（可撤销）`);
}
const layerGroupOrder = computed(() => {
  void docRev.value;
  const st = (doc.value && doc.value.style && doc.value.style.layers) || {};
  const base = LAYER_GROUPS_DEFAULT;
  const arr = base.map((k, i) => ({ k, o: st[k] && Number.isFinite(st[k].order) ? st[k].order : i }));
  arr.sort((a, b) => (a.o - b.o) || (base.indexOf(a.k) - base.indexOf(b.k)));
  return arr.map((x) => x.k);
});
const LAYER_GROUP_LABELS = { country: '郊野', blocks: '街区', parcels: '房屋', roads: '道路', landmarks: '地标', water: '水系', walls: '城墙', bridges: '桥', pois: 'POI 圆标', labels: '标注' };
function layerGroupLabel(k) { return LAYER_GROUP_LABELS[k] || k; }
function layerOpacityOf(key) {
  const st = doc.value && doc.value.style && doc.value.style.layers && doc.value.style.layers[key];
  return st && Number.isFinite(st.opacity) ? st.opacity : 1;
}
function setLayerOpacity(key, v) {
  if (!doc.value || readOnly.value) return;
  const op = Math.max(0.2, Math.min(1, Number(v)));
  if (!Number.isFinite(op)) return;
  if (Math.abs(op - layerOpacityOf(key)) < 0.005) return;
  const snap = JSON.stringify(doc.value);
  const next = JSON.parse(snap);
  next.style = { ...(next.style || {}) };
  next.style.layers = { ...(next.style.layers || {}) };
  next.style.layers[key] = { ...(next.style.layers[key] || {}), opacity: Math.round(op * 100) / 100 };
  commitDoc(next, `图层透明度：${layerGroupLabel(key)}`, snap);
}
function moveLayer(key, dir) {
  if (!doc.value || readOnly.value) return;
  const order = layerGroupOrder.value.slice();
  const i = order.indexOf(key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= order.length) return;
  const snap = JSON.stringify(doc.value);
  const next = JSON.parse(snap);
  next.style = { ...(next.style || {}) };
  next.style.layers = { ...(next.style.layers || {}) };
  const t = order[i]; order[i] = order[j]; order[j] = t;
  order.forEach((k, idx) => { next.style.layers[k] = { ...(next.style.layers[k] || {}), order: idx }; });
  commitDoc(next, `图层排序：${layerGroupLabel(key)}${dir < 0 ? ' 上移' : '下移'}`, snap);
}

// ===== 对象总览（筛选 / 定位 / 批量锁删） =====
const ovQuery = ref('');
const ovLayer = ref('');
const ovKind = ref('');
const ovConfirm = ref(false);
const ovListRef = ref(null);
const ovScroll = ref(0);
const OV_ROW_H = 30, OV_VIEW_H = 260;
const ROAD_GRADE_LABELS = { arterial: '主干道', main: '主街', lane: '巷', river: '滨河路', outer: '郊野路', highway: '官道' };
function polyAreaOf(poly) { let s = 0; if (!Array.isArray(poly)) return 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; }
function polyCenterOf(poly) { let x = 0, y = 0, n = 0; for (const p of poly || []) if (Array.isArray(p)) { x += p[0]; y += p[1]; n++; } return n ? [x / n, y / n] : [0, 0]; }
function lineMidOf(pts) { if (!Array.isArray(pts) || !pts.length) return [0, 0]; const p = pts[Math.floor(pts.length / 2)]; return [p[0], p[1]]; }
function fmtM(v) { return `${Math.round(v)} m`; }
function fmtA(v) { return `${Math.round(v)} m²`; }
const ovItems = computed(() => {
  void docRev.value;
  if (!overviewOpen.value || !doc.value) return [];
  const L = doc.value.layers || {};
  const lk = locks.value;
  const out = [];
  const push = (layer, id, name, kindLabel, measure, custom, x, y, locked) => out.push({ layer, id, name: String(name || kindLabel), kindLabel, measure: measure || '', custom: !!custom, locked: !!locked, x, y, key: layer + ':' + id });
  for (const r of L.roads || []) {
    if (!r) continue;
    push('road', r.id, r.name || r.id, ROAD_GRADE_LABELS[r.grade] || '道路', fmtM(ptsLen(r.pts)), r.custom, ...lineMidOf(r.pts), isObjectLocked(lk, r.id));
  }
  for (const p of L.parcels || []) {
    if (!p) continue;
    const c = polyCenterOf(p.poly);
    push('house', p.id, p.name || p.id, p.flat ? '平顶楼' : '房屋', fmtA(polyAreaOf(p.poly)), p.custom, c[0], c[1], isObjectLocked(lk, p.id));
  }
  for (const b of L.blocks || []) {
    if (!b) continue;
    const c = Array.isArray(b.center) && b.center.length === 2 ? b.center : polyCenterOf(b.poly);
    const kl = b.cover === 'park' ? '公园' : b.cover === 'green' ? '绿地' : b.cover === 'orchard' ? '园圃' : '街区';
    push('block', b.id, b.name || b.id, kl, fmtA(Number.isFinite(b.area) ? b.area : polyAreaOf(b.poly)), b.custom, c[0], c[1], isBlockLocked(lk, b.id));
  }
  for (const m of L.landmarks || []) {
    if (!m) continue;
    push('landmark', m.id, m.name || m.id, '地标', m.poly ? fmtA(polyAreaOf(m.poly)) : '', m.custom, Number.isFinite(m.x) ? m.x : 0, Number.isFinite(m.y) ? m.y : 0, isObjectLocked(lk, m.id));
  }
  for (const p of L.pois || []) {
    if (!p) continue;
    push('poi', p.id, p.name || p.id, 'POI', '', p.custom, p.x || 0, p.y || 0, isObjectLocked(lk, p.id));
  }
  for (const l of L.labels || []) {
    if (!l) continue;
    push('label', l.id, l.text || l.id, '标注', '', l.custom, l.x || 0, l.y || 0, isObjectLocked(lk, l.id));
  }
  for (const w of L.walls || []) {
    if (!w) continue;
    const c = polyCenterOf(w.loop);
    push('wall', w.id, w.name || '城墙', '城墙', fmtM(ptsLen(w.loop)), w.custom, c[0], c[1], isObjectLocked(lk, w.id));
    for (const g of w.gates || []) {
      if (!g) continue;
      const gid = g.gid || `${w.id}:gate`;
      push('gate', gid, g.name || '城门', '城门', '', g.custom, g.x || 0, g.y || 0, isObjectLocked(lk, gid));
    }
  }
  for (const b of L.bridges || []) {
    if (!b) continue;
    const pts = Array.isArray(b.pts) ? b.pts : (Array.isArray(b.a) && Array.isArray(b.b) ? [b.a, b.b] : []);
    push('bridge', b.id, b.name || b.id, '桥', fmtM(ptsLen(pts)), b.custom, ...lineMidOf(pts), isObjectLocked(lk, b.id));
  }
  const W = L.water || {};
  for (const r of W.rivers || []) { if (!r) continue; push('river', r.id, r.name || r.id, '河流', fmtM(ptsLen(r.pts)), r.custom, ...lineMidOf(r.pts), isObjectLocked(lk, r.id)); }
  for (const k of W.lakes || []) { if (!k) continue; const c = Array.isArray(k.poly) ? polyCenterOf(k.poly) : [k.cx || 0, k.cy || 0]; push('lake', k.id, k.name || k.id, '湖泊', fmtA(polyAreaOf(k.poly)), k.custom, c[0], c[1], isObjectLocked(lk, k.id)); }
  return out;
});
const ovLayerOptions = computed(() => {
  const order = ['road', 'house', 'block', 'landmark', 'poi', 'label', 'wall', 'gate', 'bridge', 'river', 'lake'];
  const labels = { road: '道路', house: '房屋', block: '街区/绿地', landmark: '地标', poi: 'POI', label: '标注', wall: '城墙', gate: '城门', bridge: '桥', river: '河流', lake: '湖泊' };
  const have = new Set(ovItems.value.map((it) => it.layer));
  return order.filter((k) => have.has(k)).map((k) => ({ key: k, label: labels[k] }));
});
const ovKindOptions = computed(() => {
  const s = new Set();
  for (const it of ovItems.value) s.add(it.kindLabel);
  return [...s].map((k) => ({ key: k, label: k }));
});
const ovFiltered = computed(() => {
  if (!overviewOpen.value) return [];
  const q = ovQuery.value.trim().toLowerCase();
  return ovItems.value.filter((it) => (!ovLayer.value || it.layer === ovLayer.value) && (!ovKind.value || it.kindLabel === ovKind.value) && (!q || it.name.toLowerCase().includes(q) || it.id.toLowerCase().includes(q)));
});
const ovDeletable = computed(() => ovFiltered.value.filter((it) => !it.locked));
const ovWindow = computed(() => {
  const len = ovFiltered.value.length;
  const start = Math.max(0, Math.floor(ovScroll.value / OV_ROW_H) - 2);
  const n = Math.ceil(OV_VIEW_H / OV_ROW_H) + 6;
  return { start, end: Math.min(len, start + n) };
});
const ovVisible = computed(() => {
  const { start, end } = ovWindow.value;
  const out = [];
  for (let i = start; i < end; i++) { const it = ovFiltered.value[i]; if (it) out.push({ ...it, idx: i }); }
  return out;
});
const ovTopPad = computed(() => ovWindow.value.start * OV_ROW_H);
const ovBottomPad = computed(() => Math.max(0, ovFiltered.value.length - ovWindow.value.end) * OV_ROW_H);
function onOvScroll(e) { ovScroll.value = (e && e.target && e.target.scrollTop) || 0; }
function ovIsSelected(it) { return selList.value.some((x) => x.layer === it.layer && x.id === it.id); }
function ovPick(it) { select(it.layer, it.id); }
function locateOv(it) {
  select(it.layer, it.id);
  focusOn(it.x, it.y, Math.max(view.k, 2.2));
  setMsg(`已定位：${it.name}`);
}
function ovToggleLock(it) {
  if (readOnly.value) { setMsg(readOnlyReason.value, true); return; }
  if (it.layer === 'block') locks.value = setLock(locks.value, 'blocks', it.id, !isBlockLocked(locks.value, it.id));
  else locks.value = setLock(locks.value, 'objects', it.id, !isObjectLocked(locks.value, it.id));
  syncLocksToDoc();
  persistLocks();
  docRev.value += 1;
  requestRender();
}
function ovSelectAll() {
  if (!ovFiltered.value.length) return;
  setSel(ovFiltered.value.map((it) => ({ layer: it.layer, id: it.id })));
  docRev.value += 1;
  requestRender();
  setMsg(`已选 ${selList.value.length} 个对象（当前筛选）`);
}
function ovLockAll(on) {
  if (readOnly.value) { setMsg(readOnlyReason.value, true); return; }
  const list = ovFiltered.value;
  for (const it of list) {
    if (it.layer === 'block') locks.value = setLock(locks.value, 'blocks', it.id, on);
    else locks.value = setLock(locks.value, 'objects', it.id, on);
  }
  syncLocksToDoc();
  persistLocks();
  docRev.value += 1;
  requestRender();
  setMsg(`${on ? '已锁定' : '已解锁'} ${list.length} 个对象（当前筛选）`);
}
function ovAskDelete() {
  if (!ovDeletable.value.length) return;
  if (readOnly.value) { setMsg(readOnlyReason.value, true); return; }
  ovConfirm.value = true;
}
function ovDoDelete() {
  ovConfirm.value = false;
  if (readOnly.value) { setMsg(readOnlyReason.value, true); return; }
  const items = ovDeletable.value.map((it) => ({ layer: it.layer, id: it.id }));
  if (!items.length) return;
  // 先自动备份（可恢复），删完只记一条撤销
  lastBackup.value = JSON.stringify(doc.value);
  backupAt.value = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  const snap = JSON.stringify(doc.value);
  const next = deleteMany(doc.value, items);
  if (next === doc.value) return;
  const ids = new Set(items.map((x) => x.id));
  locks.value = normalizeLocks({
    ...locks.value,
    objects: (locks.value.objects || []).filter((x) => !ids.has(x)),
    blocks: (locks.value.blocks || []).filter((x) => !ids.has(x)),
  });
  const roadIds = items.filter((x) => x.layer === 'road').map((x) => x.id);
  setSel([]);
  commitDoc(next, `批量删除 ${items.length} 个对象`, snap);
  if (roadIds.length) {
    try { doc.value = recomputeBlocksNearRoads(doc.value, roadIds, { margin: 42 }).doc; } catch (e) { /* ignore */ }
    bump(true);
  }
  setMsg(`已删除 ${items.length} 个未锁定对象（已备份，可一步撤销）`);
  requestRender();
}
watch(ovFiltered, () => { ovConfirm.value = false; });
watch(overviewOpen, (v) => { if (v) ovScroll.value = 0; });
watch([ovLayer, ovKind, ovQuery], () => { ovScroll.value = 0; if (ovListRef.value) ovListRef.value.scrollTop = 0; });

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
  if (modernMap && modernMapLoaded) {
    try { syncMapVisibility(modernMap); } catch (e) { /* ignore */ }
  } else if (!mapActive.value) rebuildBase();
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
  try {
    const url = await buildMapExportDataUrl(d);
    if (url) return url;
  } catch (e) { /* MapLibre 取图失败时退回 Canvas2D 烘焙，不让导出整个不可用 */ }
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
  const ctrl = e.ctrlKey || e.metaKey;
  const key = String(e.key || '').toLowerCase();
  if (ctrl && key === 'z') {
    if (e.shiftKey) redo(); else undo();
    e.preventDefault(); return;
  }
  if (ctrl && key === 'y') { redo(); e.preventDefault(); return; }
  if (ctrl && key === 'c') { if (mode.value === 'edit') { doCopy(); e.preventDefault(); } return; }
  if (ctrl && key === 'v') { if (mode.value === 'edit') { doPaste(); e.preventDefault(); } return; }
  if (ctrl && key === 'd') { if (mode.value === 'edit') { doDuplicate(); e.preventDefault(); } return; }
  if (e.key === 'Escape') {
    cancelDraft();
    if (bridgeOpen.value) bridgeOpen.value = false;
    else if (helpOpen.value) helpOpen.value = false;
    else if (ovConfirm.value) ovConfirm.value = false;
    else clearSelection();
    return;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && mode.value === 'edit' && selected.value) {
    e.preventDefault();
    if (activeVertex.value !== null && selVertices()) { removeVertexAt(activeVertex.value); return; }
    deleteSelected(); return;
  }
  if (e.key === 'Enter' && draft.value) { finishDraft(); return; }
  if (mode.value !== 'edit' || ctrl) return;
  if (e.key === '?') { helpOpen.value = !helpOpen.value; return; }
  if (/^[0-9]$/.test(e.key)) {
    const idx = e.key === '0' ? 9 : (Number(e.key) - 1);
    const tk = tools[idx];
    if (tk) { chooseTool(tk.key); e.preventDefault(); }
    return;
  }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    if (!selList.value.length) return;
    e.preventDefault();
    const step = e.shiftKey ? 5 : 1;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0;
    nudgeSelection(dx, dy);
  }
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

// ===== 城市 MapLibre 底图（统一纸面制图：古城四档 + 现代城共用一套 anc-* 纸面样式与三套主题）=====
// 双层结构：MapLibre 负责底图（建筑/路网/水系/城墙/图标与文字），
// 上层 Canvas2D 透明画布负责选中框 / 顶点手柄 / 草稿 / 拖拽 ghost / 锁定与冲突标记。
// 所有指针交互仍由本组件的 canvas 接管，再把 view（k/ox/oy）同步成 MapLibre 相机。
let maplibreLib = null;
let maplibreLoading = null;
let modernMap = null;
let modernMapLoaded = false;
let modernMapBusy = false;
let modernMapEra = null;          // 当前地图实例的样式指纹（时代 + 主题 + 图层样式）；变了就重建

function isModernDoc(d) { return !!(d && d.params && d.params.era === 'modern'); }
function docEraKind(d) { return isModernDoc(d) ? 'modern' : 'ancient'; }
function styleKeyOf(d) {
  if (!d) return '';
  let st = '';
  try { st = JSON.stringify(d.style || null); } catch (e) { st = ''; }
  return [docEraKind(d), themeOf(d), st].join('|');
}
function mapStyleFor(d) { return buildAncientStyle(d); }
function syncMapSources(map, d) { updateAncientSources(map, d); }
function syncMapIcons(map, d) { addAncientMapIcons(map, d); }
function syncMapVisibility(map) { applyAncientVisibility(map, vis); }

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
  const key = styleKeyOf(d0);
  // 时代 / 主题 / 图层样式变了 → 换样式：销毁旧实例重建
  if (modernMap && modernMapEra !== key) destroyModernMap();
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
    modernMapEra = styleKeyOf(d);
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

/** 整城导出（统一纸面制图）：离屏建一张同款 MapLibre 地图，适配全城后取 canvas */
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
    tmp = new maplibregl.Map(modernMapOptions(host, mapStyleFor(d), cam));
    await new Promise((resolve) => {
      let finished = false;
      const finish = () => { if (!finished) { finished = true; clearTimeout(timer); resolve(); } };
      const timer = setTimeout(finish, 8000);
      tmp.once('load', () => {
        try {
          updateAncientSources(tmp, d);
          addAncientMapIcons(tmp, d);
        } catch (e) { /* ignore */ }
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
  canvas, renderer, doc, view, params, locks, authored, mode, selected, selList, undoStack, redoStack, undoLimit,
  genForm, lastExport, lastGenerateMs, baseBakeMs: () => baseBakeMs, lastFrameMs: () => frameMs,
  buildExportDataUrl, exportPng, rebuildBase, loadCity,
  // 编辑器新接口（演练 / 单测可调）
  snapOpts, newEra, themeId, cityThemes, layerGroupOrder, ovItems, ovFiltered, ovDeletable, clipBoard,
  setSel, select, toggleSel, clearSelection, setTheme, setLayerOpacity, moveLayer,
  runCityOp, runBoolOp, rerollSelectedBlock, nudgeSelection, doCopy, doPaste, doDuplicate,
  opAvail, boolAvail, selBounds, selInfo, setMode,
  modernMapInfo: () => {
    const era = docEraKind(doc.value);
    const info = {
      active: mapActive.value, loaded: modernMapLoaded,
      ready: !!(modernMap && modernMap.loaded && modernMap.loaded()),
      era, paper: true, theme: themeId.value,
      center: modernMap ? modernMap.getCenter().toArray() : null,
      zoom: modernMap ? modernMap.getZoom() : null,
      poiVisible: null, buildingCount: null, roadVisible: null,
    };
    if (modernMap && modernMapLoaded) {
      try {
        const layers = modernMap.getStyle().layers || [];
        const poiL = layers.find((l) => l.source === 'anc-pois');
        const roadL = layers.find((l) => l.source === 'anc-roads');
        if (poiL) info.poiVisible = modernMap.getLayoutProperty(poiL.id, 'visibility') !== 'none';
        if (roadL) info.roadVisible = modernMap.getLayoutProperty(roadL.id, 'visibility') !== 'none';
        const src = modernMap.getSource('anc-parcels');
        const data = src && (src._data || (src.serialize && src.serialize().data));
        if (data && data.features) info.buildingCount = data.features.length;
      } catch (e) { /* ignore */ }
    }
    return info;
  },
  status: () => ({
    mode: mode.value, authored: authored.value, tool: editTool.value, selected: selected.value,
    selectedCount: selList.value.length, selectedList: selList.value.slice(),
    locks: locksCount(locks.value), undo: undoStack.value.length, redo: redoStack.value.length,
    undoLimit: undoLimit.value, undoTitle: undoTitle.value, redoTitle: redoTitle.value,
    theme: themeId.value, snap: { ...snapOpts }, newEra: newEra.value,
    params: { ...params }, saved: citySaveReading(projectStore.project || { cities: {} }, cityId.value),
  }),
});
</script>

<style scoped>
.city-canvas { position: relative; display: flex; flex-direction: column; height: 100%; width: 100%; overflow: hidden; background: var(--ui-background); color: var(--ui-foreground); font-size: 13px; }
.cc-topbar { position: absolute; z-index: 20; top: 0; left: 0; right: 0; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 6px 12px; background: color-mix(in srgb, var(--ui-card) 92%, transparent); border-bottom: 1px solid var(--ui-border); backdrop-filter: blur(4px); }
.cc-tb-left { display: flex; align-items: center; gap: 10px; min-width: 0; flex: 1 1 auto; }
.cc-tb-left :deep(.app-breadcrumb) { min-width: 0; flex: 1 1 auto; }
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
.cc-drawer { right: 14px; top: 52px; width: 280px; max-height: calc(100% - 120px); overflow-y: auto; }
.cc-hist { display: flex; gap: 4px; }
.cc-hist-tip { font-size: 12px; color: var(--ui-muted-foreground); margin: -2px 0 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cc-sec { font-size: 12px; font-weight: 700; color: var(--ui-muted-foreground); margin: 10px 0 4px; letter-spacing: 0.03em; }
.cc-layer-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 2px 0; }
.cc-check { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ui-foreground); cursor: pointer; flex: 1; min-height: 28px; }
.cc-count { font-size: 12px; color: var(--ui-muted-foreground); }
.cc-lockbtn { border: 1px solid var(--ui-border); background: var(--ui-field); color: var(--ui-muted-foreground); font-size: 12px; padding: 2px 6px; border-radius: var(--radius-sm); cursor: pointer; min-width: 28px; min-height: 28px; }
.cc-lockbtn.on { background: var(--ui-warning); color: var(--ui-background); border-color: var(--ui-warning); font-weight: 700; }
.cc-sel-head { display: flex; align-items: center; gap: 8px; margin: 4px 0 6px; }
.cc-sel-id { font-size: 12px; color: var(--ui-muted-foreground); font-family: ui-monospace, monospace; overflow: hidden; text-overflow: ellipsis; }
.cc-empty { font-size: 12px; color: var(--ui-muted-foreground); padding: 6px 2px; line-height: 1.5; }
.cc-bottom { position: absolute; z-index: 16; left: 50%; bottom: 10px; transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: 6px; max-width: 76%; pointer-events: none; }
.cc-bottom > * { pointer-events: auto; }
.cc-selbar { display: flex; align-items: center; gap: 10px; background: color-mix(in srgb, var(--ui-card) 97%, transparent); border: 1px solid var(--ui-border); border-radius: var(--radius-lg); padding: 6px 12px; box-shadow: var(--shadow-md); }
.cc-selbar-name { font-weight: 700; color: var(--ui-foreground); white-space: nowrap; }
.cc-selbar-hint { font-size: 12px; color: var(--ui-muted-foreground); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 46vw; }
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
.cc-msg { position: absolute; z-index: 25; left: 50%; top: 46px; transform: translateX(-50%); background: var(--ui-card); color: var(--ui-foreground); border: 1px solid var(--ui-border); box-shadow: var(--shadow-md); padding: 6px 14px; border-radius: 16px; font-size: 12px; max-width: 62%; text-align: center; pointer-events: none; }
.cc-msg.err { background: var(--ui-destructive); color: var(--ui-destructive-foreground); border-color: var(--ui-destructive); }
.cc-help-hint { position: absolute; left: 50%; bottom: 4px; transform: translateX(-50%); font-size: 12px; color: var(--ui-muted-foreground); pointer-events: none; }
.cc-theme-row { display: flex; gap: 4px; flex-wrap: wrap; margin-bottom: 4px; }
.cc-ls-row { display: flex; align-items: center; gap: 4px; padding: 1px 0; }
.cc-ls-name { flex: none; width: 52px; font-size: 12px; color: var(--ui-foreground); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cc-ls-row input[type="range"] { flex: 1; min-width: 0; }
.cc-num-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 8px; margin: 4px 0 6px; }
.cc-num-grid label { display: flex; align-items: center; gap: 4px; font-size: 12px; color: var(--ui-muted-foreground); white-space: nowrap; }
.cc-num-grid input { flex: 1; min-width: 0; width: 100%; min-height: 28px; box-sizing: border-box; padding: 3px 5px; font-size: 12px; border-radius: var(--radius-sm); border: 1px solid var(--ui-input); background: var(--ui-field); color: var(--ui-foreground); }
.cc-opsbar { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; justify-content: center; max-width: 100%; background: color-mix(in srgb, var(--ui-card) 96%, transparent); border: 1px solid var(--ui-border); border-radius: var(--radius-lg); padding: 5px 10px; box-shadow: var(--shadow-md); }
.cc-ops-title { font-size: 12px; font-weight: 700; color: var(--ui-muted-foreground); margin-right: 4px; }
.cc-ops-sep { width: 1px; height: 18px; background: var(--ui-border); margin: 0 4px; }
.cc-snapbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; justify-content: center; background: color-mix(in srgb, var(--ui-card) 94%, transparent); border: 1px solid var(--ui-border); border-radius: var(--radius-lg); padding: 4px 10px; box-shadow: var(--shadow-sm); }
.cc-snapbar .cc-check { flex: none; min-height: 24px; }
.cc-overview { right: 14px; top: 52px; width: 430px; max-height: calc(100% - 120px); display: flex; flex-direction: column; }
.cc-ov-filters { display: flex; gap: 4px; margin-bottom: 4px; }
.cc-ov-filters select { min-height: 28px; padding: 3px 4px; border-radius: var(--radius-sm); border: 1px solid var(--ui-input); background: var(--ui-field); color: var(--ui-foreground); font-size: 12px; min-width: 0; }
.cc-ov-batch { display: flex; gap: 4px; flex-wrap: wrap; margin-bottom: 4px; }
.cc-ov-list { height: 260px; overflow-y: auto; border: 1px solid var(--ui-border); border-radius: var(--radius-sm); background: var(--ui-field); }
.cc-ov-row { display: flex; align-items: center; gap: 4px; height: 30px; padding: 0 4px; border-bottom: 1px dashed var(--ui-border); cursor: pointer; font-size: 12px; }
.cc-ov-row:hover { background: var(--ui-accent); }
.cc-ov-row.on { background: color-mix(in srgb, var(--ui-primary) 16%, transparent); }
.cc-ov-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ui-foreground); }
.cc-ov-kind { flex: none; width: 44px; color: var(--ui-muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cc-ov-measure { flex: none; width: 62px; color: var(--ui-muted-foreground); text-align: right; white-space: nowrap; }
.cc-ov-src { flex: none; width: 30px; color: var(--ui-muted-foreground); text-align: center; }
.cc-ov-row .cc-lockbtn { min-height: 24px; padding: 1px 5px; }
.cc-help { left: 170px; top: 52px; width: 320px; }
.cc-help-list { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ui-foreground); line-height: 1.5; }
</style>
