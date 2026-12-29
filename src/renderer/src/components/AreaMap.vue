<template>
  <div class="area-map-container">
    <div class="map-header">
      <div class="header-left">
        <div class="header-title-row">
          <Button variant="ghost" size="xs" class="back-btn" @click="store.backToPlanet()" title="返回行星地图">← 返回</Button>
          <h2>{{ areaNode?.name }} — 区域地图</h2>
        </div>
        <p class="hint">
          <span v-if="!editMode">
            点击节点查看详情 · 双击进入子视图 · 滚动缩放 · 拖拽空白处平移 ·
            <a href="#" @click.prevent="enterEditMode">编辑</a>
          </span>
          <span v-else class="edit-hint">
            <strong>编辑模式</strong> —
            {{ interactionMode === 'pan' ? '拖拽平移 / 点击选中 / Shift+点击多选 / Shift+拖拽框选' : '' }}
            {{ interactionMode === 'add_place' ? '点击空白处添加地点（自动网格对齐）' : '' }}
            {{ interactionMode === 'route' ? '点击放置道路顶点 · 双击完成 · 右键取消' : '' }}
            {{ interactionMode === 'marker' ? '点击放置标记' : '' }}
            {{ interactionMode === 'text' ? '点击放置文本标签' : '' }}
            {{ interactionMode === 'zone' ? (zoneBrushMode ? '笔刷涂抹：按住涂抹，松开自动合并成一块命名区域' : '拖拽绘制区域 · 松开闭合') : '' }}
            {{ interactionMode === 'building' ? '点击放置建筑' : '' }}
            · <a href="#" @click.prevent="exitEditMode">退出</a>
          </span>
        </p>
      </div>
      <div class="header-actions">
        <!-- 区域地图多形态（2026-12-23 暮雨定）：3D 只是其中一种形态，2D 城市图不能丢。
             切形态不写盘、不动任何 zone/route/undo 历史；3D 关闭即销毁 three 资源。 -->
        <div class="area-form-switch" title="区域地图的呈现形态">
          <Button variant="ghost" size="xs" class="adopt-btn" :class="{ active: areaForm === '2d' }" data-testid="area-form-2d"
                  @click="switchAreaForm('2d')" title="2D 城市图：街道与街区底稿，可编辑"><Icon name="map" :size="14"/> 2D 城市图</Button>
          <Button variant="ghost" size="xs" class="adopt-btn" :class="{ active: areaForm === '3d' }" data-testid="area-form-3d"
                  @click="switchAreaForm('3d')" title="3D 地表：查看林地与起伏，只读预览"><Icon name="mountain" :size="14"/> 3D 地表</Button>
        </div>
        <template v-if="areaForm === '2d'">
        <select v-model="settlementPreset" data-testid="area-settlement-preset"
                :disabled="settlementBuildingCount === 0"
                class="settlement-preset" title="鸟瞰图用的投影角度（等轴测 / 二测 / 高视）">
          <option value="iso">等轴测 45°/35°</option>
          <option value="dimetric">二测 2:1</option>
          <option value="high">高视 45°/60°</option>
        </select>
        <Button variant="ghost" size="xs" class="adopt-btn" data-testid="area-settlement-export" @click="exportSettlement"
                :disabled="settlementBusy || settlementBuildingCount === 0"
                :title="settlementBuildingCount === 0
                  ? '这个区域还没有建筑，先在地图上放几栋再出图'
                  : '把这个区域里的建筑和道路合成一张鸟瞰插图（3600×2400，带比例尺与图注）'"><Icon name="map" :size="14"/> {{ settlementBusy ? '出图中…' : '聚落鸟瞰' }}</Button>
        <span v-if="settlementMsg" class="settlement-msg" :class="{ err: settlementMsgErr }"
              data-testid="area-settlement-msg">{{ settlementMsg }}</span>
        <template v-if="!editMode">
          <input v-model="placeQuery" class="place-search-input" data-testid="area-place-search"
                 placeholder="检索地点 / 地名…" @focus="placeSearchOpen = true" @input="placeSearchOpen = true"
                 @keyup.enter="jumpToFirstPlace" />
          <Button variant="ghost" size="xs" class="adopt-btn" data-testid="area-city-base" @click="openCityBasePanel"
                  :disabled="store.isReadOnly"
                  :title="store.isReadOnly ? store.readOnlyReason : '打开城市底稿面板：选规模/街巷间距/种子后生成街道+街区（替换上次生成的城市对象，手画的区域/道路保留）'"><Icon name="building" :size="14"/> 城市底稿</Button>
          <Button variant="ghost" size="xs" class="adopt-btn" data-testid="area-points-io" @click="openPointsIoPanel"
                  :disabled="store.isReadOnly"
                  :title="store.isReadOnly ? store.readOnlyReason : '地点表：整区批量导出 JSON/CSV，导入 AI 整理好的地点 JSON 或表格（校验后一条撤销可撤回）'"><Icon name="map-pin" :size="14"/> 地点表</Button>
          <Button variant="ghost" size="xs" class="adopt-btn edit-entry-btn" @click="enterEditMode" :disabled="store.isReadOnly"
                  :title="store.isReadOnly ? store.readOnlyReason : '进入编辑模式：绘制区域/道路/标记等'"><Icon name="pencil" :size="14"/> 编辑地图</Button>
        </template>
        </template>
      </div>
    </div>

    <!-- 编辑工具栏 -->
    <div v-if="editMode" class="edit-toolbar-wrap">
      <div class="edit-toolbar">
        <div class="toolbar-group" title="工具">
          <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'pan' }" @click="interactionMode = 'pan'" title="拖拽平移 / 点击选中"><Icon name="hand" :size="13"/> 拖手</Button>
          <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'add_place' }" @click="interactionMode = 'add_place'" title="点击空白处添加地点"><Icon name="plus" :size="13"/> 地点</Button>
          <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'route' }" @click="interactionMode = 'route'" title="绘制道路"><Icon name="route" :size="13"/> 道路</Button>
          <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'marker' }" @click="interactionMode = 'marker'" title="放置标记"><Icon name="map-pin" :size="13"/> 标记</Button>
          <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'text' }" @click="interactionMode = 'text'" title="浮动文本"><Icon name="type" :size="13"/> 文本</Button>
          <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'zone' }" @click="interactionMode = 'zone'" title="绘制区域"><Icon name="map" :size="13"/> 区域</Button>
          <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'building' }" @click="interactionMode = 'building'" title="放置建筑"><Icon name="building" :size="13"/> 建筑</Button>
        </div>

        <div class="toolbar-group" title="绘制辅助">
          <Button variant="ghost" size="xs" :class="{ active: gridSnapEnabled }" @click="gridSnapEnabled = !gridSnapEnabled" title="网格对齐（绘制/放置自动吸附）">⊞ 网格</Button>
          <template v-if="gridSnapEnabled">
            <span class="toolbar-label">间距</span>
            <Button variant="ghost" size="xs" v-for="s in [20, 50, 100]" :key="s" :class="{ active: gridSize === s }" @click="gridSize = s">{{ s }}</Button>
          </template>
        </div>

        <!-- 道路绘制时的操作按钮 -->
        <div class="toolbar-group" v-if="interactionMode === 'route'">
          <Button variant="ghost" size="xs" class="route-confirm-btn" @click="finishRouteDraft" :disabled="routeDraftPoints.length < 2" title="完成道路绘制（至少需要2个顶点）"><Icon name="check-circle" :size="13"/> 完成</Button>
          <Button variant="ghost" size="xs" class="route-cancel-btn" @click="cancelRouteDraft" title="放弃当前绘制"><Icon name="x-circle" :size="13"/> 取消</Button>
          <Button variant="ghost" size="xs" @click="undoLastRoutePoint" :disabled="routeDraftPoints.length === 0" title="删除最后一个顶点">⌫ 撤销点</Button>
          <span v-if="routeDraftPoints.length === 0" class="toolbar-hint">点击空白处放置第一个顶点</span>
        </div>

        <div class="toolbar-group" title="操作">
          <Button variant="ghost" size="xs" @click="deleteSelected" :disabled="!selectedNode && selectedNodeIds.length === 0 && !areaObjectSelection" title="删除选中对象 (Del)"><Icon name="trash" :size="13"/> 删除</Button>
          <template v-if="selectedNodeIds.length >= 2">
            <Button variant="ghost" size="xs" @click="alignSelected('left')" title="左对齐">⇤ 左</Button>
            <Button variant="ghost" size="xs" @click="alignSelected('hcenter')" title="水平居中对齐">⇹ 中</Button>
            <Button variant="ghost" size="xs" @click="alignSelected('right')" title="右对齐">⇥ 右</Button>
            <Button variant="ghost" size="xs" @click="alignSelected('top')" title="顶对齐">⇧ 顶</Button>
            <Button variant="ghost" size="xs" @click="alignSelected('vcenter')" title="垂直居中对齐">⇳ 中</Button>
            <Button variant="ghost" size="xs" @click="alignSelected('bottom')" title="底对齐">⇩ 底</Button>
            <Button variant="ghost" size="xs" @click="distributeSelected('h')" title="水平等间距分布">⋯ 横</Button>
            <Button variant="ghost" size="xs" @click="distributeSelected('v')" title="垂直等间距分布">⋮ 纵</Button>
          </template>
          <Button variant="ghost" size="xs" @click="undo" :disabled="!store.canUndo" :title="'撤销: ' + undoLabel">↶ 撤销</Button>
          <Button variant="ghost" size="xs" @click="redo" :disabled="!store.canRedo">↷ 重做</Button>
          <Button variant="ghost" size="xs" :class="{ active: historyPanelOpen }" @click="historyPanelOpen = !historyPanelOpen" title="撤销历史面板（列出全部操作，可跳到任意一步）"><Icon name="history" :size="13"/> 历史</Button>
        </div>

        <div class="toolbar-group" title="视图">
          <Button variant="ghost" size="xs" :class="{ active: showRefImagePanel }" @click="showRefImagePanel = !showRefImagePanel" title="参考底图"><Icon name="image" :size="13"/> 参考图</Button>
          <Button variant="ghost" size="xs" :class="{ active: compassVisible }" @click="compassVisible = !compassVisible" title="指北针"><Icon name="compass" :size="13"/><span class="toolbar-label">指南针</span></Button>
          <Button variant="ghost" size="xs" :class="{ active: scaleBarVisible }" @click="scaleBarVisible = !scaleBarVisible" title="比例尺"><Icon name="ruler" :size="13"/><span class="toolbar-label">比例尺</span></Button>
        </div>

        <div class="toolbar-group toolbar-group-exit">
          <Button variant="ghost" size="xs" class="toolbar-close" @click="exitEditMode" title="退出编辑模式"><Icon name="check" :size="13"/> 退出</Button>
        </div>
      </div>
    </div>

    <!-- 参考图控制面板 -->
    <div v-if="editMode && showRefImagePanel" class="province-editor refimage-editor">
      <div class="editor-header">
        <h3>参考底图</h3>
        <Button variant="ghost" size="xs" class="close-btn" @click="showRefImagePanel = false">×</Button>
      </div>
      <div class="editor-field">
        <label>导入草图 / 区域轮廓</label>
        <Button variant="ghost" size="xs" class="adopt-btn" style="width:100%" @click="importReferenceImage" :disabled="refImageLoading">
          {{ refImageLoading ? '加载中...' : (referenceImages.length > 0 ? '添加底图' : '选择图片') }}
        </Button>
      </div>
      <div class="editor-field" v-if="referenceImages.length > 0">
        <label>底图列表（{{ referenceImages.length }}）</label>
        <div class="ref-list">
          <div v-for="(img, idx) in referenceImages" :key="img.id" class="ref-item"
            :class="{ active: idx === activeRefIndex }" @click="activeRefIndex = idx">
            <span class="ref-item-name">{{ img.name || '底图 ' + (idx + 1) }}</span>
            <Button variant="ghost" size="xs" class="ref-item-del" @click.stop="removeRefListItem(idx)" title="删除该底图">×</Button>
          </div>
        </div>
      </div>
      <template v-if="referenceImage">
        <div class="editor-field">
          <label>透明度</label>
          <input type="range" min="0.05" max="1" step="0.05" v-model.number="refOpacity" @input="updateRefOpacity" />
          <span class="ref-value">{{ Math.round(refOpacity * 100) }}%</span>
        </div>
        <div class="editor-field">
          <label>缩放</label>
          <input type="range" min="0.05" max="5" step="0.05" v-model.number="refScale" @input="updateRefScale" />
          <span class="ref-value">{{ Math.round(refScale * 100) }}%</span>
        </div>
        <div class="editor-field">
          <label>方向</label>
          <div class="line-style-row">
            <Button variant="ghost" size="xs" class="adopt-btn" @click="rotateRefImage" title="顺时针旋转 90°">↻ 旋转</Button>
            <Button variant="ghost" size="xs" class="adopt-btn" @click="flipRefImageH" title="水平镜像">⇋ 镜像</Button>
          </div>
        </div>
        <div class="editor-field">
          <label>锁定</label>
          <div class="line-style-row">
            <Button variant="ghost" size="xs" :class="{ active: referenceImage.locked }" @click="toggleRefLocked"><Icon name="lock" :size="13"/> 已锁定</Button>
            <Button variant="ghost" size="xs" :class="{ active: !referenceImage.locked }" @click="toggleRefLocked"><Icon name="unlock" :size="13"/> 可拖动</Button>
          </div>
        </div>
        <div class="editor-field" v-if="!referenceImage.locked">
          <Button variant="ghost" size="xs" class="adopt-btn" style="width:100%" @click="refDragMode = !refDragMode" :class="{ 'active-btn': refDragMode }">
            {{ refDragMode ? '拖动模式已开启' : '开启拖动模式' }}
          </Button>
        </div>
        <div class="editor-field">
          <label>校准</label>
          <Button variant="ghost" size="xs" class="adopt-btn" style="width:100%" @click="startCalibration" :class="{ 'active-btn': calibrationMode }">
            {{ calibrationMode ? `校准中 (${calibrationPoints.length}/2)` : '两点校准' }}
          </Button>
          <div v-if="calibrationMode" class="calibration-input">
            <span class="toolbar-label">距离</span>
            <input type="number" v-model.number="calibrationDist" min="0.1" step="0.1" style="width:50px" />
            <span class="toolbar-label">km</span>
          </div>
        </div>
        <div class="editor-field" v-if="referenceImage.calibrated">
          <label>状态</label>
          <span class="ref-value" style="color:#3fb950"><Icon name="check" :size="12"/> 已校准</span>
        </div>
        <div class="editor-field">
          <label>移除</label>
          <Button variant="ghost" size="xs" class="adopt-btn ghost" style="width:100%" @click="removeReferenceImage"><Icon name="trash" :size="13"/> 移除</Button>
        </div>
      </template>
    </div>

    <!-- 区域颜色选择器 -->
    <div v-if="editMode && interactionMode === 'zone'" class="terrain-picker">
      <span class="picker-label">区域颜色：</span>
      <Button variant="ghost" size="xs"
        v-for="c in ZONE_COLORS"
        :key="c"
        :class="{ active: zoneColor === c }"
        :style="{ background: c }"
        @click="zoneColor = c"
        class="color-btn"
      ></Button>
      <span class="picker-label" style="margin-left:10px">模式：</span>
      <Button variant="ghost" size="xs" :class="{ active: !zoneBrushMode }" @click="zoneBrushMode = false; zoneStrokePoints = []" title="描边绘制：按住拖出手绘轮廓，松开闭合"><Icon name="pencil" :size="13"/> 描边</Button>
      <Button variant="ghost" size="xs" :class="{ active: zoneBrushMode }" @click="zoneBrushMode = true; zoneDraftPoints = []" title="笔刷涂抹：按住涂抹，松开自动合并成一块区域（涂抹比描边好画）"><Icon name="brush" :size="13"/> 笔刷</Button>
      <template v-if="zoneBrushMode">
        <span class="picker-label">笔刷</span>
        <input type="range" v-model.number="zoneBrushSize" min="20" max="200" step="10" class="brush-slider" />
        <span class="picker-label">{{ zoneBrushSize }}m</span>
      </template>
    </div>

    <!-- 道路样式选择器 -->
    <div v-if="editMode && interactionMode === 'route'" class="terrain-picker">
      <span class="picker-label">道路样式：</span>
      <Button variant="ghost" size="xs" :class="{ active: !routeDashed }" @click="routeDashed = false" title="实线（道路/边界）"><Icon name="minus" :size="13"/> 实线</Button>
      <Button variant="ghost" size="xs" :class="{ active: routeDashed }" @click="routeDashed = true" title="虚线（航线/秘密路线）"><Icon name="activity" :size="13"/> 虚线</Button>
      <span class="picker-label">颜色：</span>
      <Button variant="ghost" size="xs"
        v-for="c in ROUTE_COLORS"
        :key="c"
        :class="{ active: routeColor === c }"
        :style="{ background: c }"
        @click="routeColor = c"
        class="color-btn"
      ></Button>
      <span class="picker-label" v-if="routeDraftPoints.length > 0">{{ routeDraftPoints.length }} 个顶点</span>
    </div>

    <!-- 标记图标选择器 -->
    <div v-if="editMode && interactionMode === 'marker'" class="terrain-picker">
      <span class="picker-label">标记图标：</span>
      <Button variant="ghost" size="xs"
        v-for="m in MARKER_ICONS"
        :key="m.icon"
        :class="{ active: markerIcon === m.icon }"
        @click="markerIcon = m.icon"
        class="marker-btn"
      ><Icon :name="m.icon" :size="14"/></Button>
      <span class="picker-label">名称</span>
      <input v-model="markerName" class="marker-name-input" placeholder="标记名称（可选）" />
    </div>

    <!-- 文本样式选择器 -->
    <div v-if="editMode && interactionMode === 'text'" class="terrain-picker">
      <span class="picker-label">字号</span>
      <Button variant="ghost" size="xs" v-for="s in [12, 16, 22, 30]" :key="s" :class="{ active: textFontSize === s }" @click="textFontSize = s">{{ s }}px</Button>
      <Button variant="ghost" size="xs"
        v-for="c in TEXT_COLORS"
        :key="c"
        :class="{ active: textColor === c }"
        :style="{ background: c }"
        @click="textColor = c"
        class="color-btn"
      ></Button>
    </div>

    <div class="canvas-wrapper">
      <canvas ref="canvas"></canvas>
      <transition name="skeleton-fade"><canvas-skeleton v-if="!skeletonReady" /></transition>
      <eagle-eye
        :view-bounds="viewportBounds"
        :elements="eyeElements"
        :world-bounds="worldBounds"
        @navigate="handleEagleEyeNavigate"
      />
      <zoom-controls :renderer="renderer" :on-fit-all="fitAllContent" :on-fit-selection="fitSelection" />
      <!-- P0-3 撤销历史面板（可折叠；点任意步跳转） -->
      <history-panel :open="historyPanelOpen" @close="historyPanelOpen = false" />
      <!-- 选中对象属性条（2026-12-23）：照同类做法（FMG 对象编辑器的 Name 改名 + Delete 删除、
           OFMP 属性栏 / 右键菜单）自写实现：选中区域 / 道路 / 标记 / 文本后就地改名、删除；
           Delete 键同效，Esc 先取消选择再退出编辑（见 AREA_EDITOR_RESEARCH_20261223.md）。 -->
      <div v-if="areaObjectSelection" class="area-obj-bar" data-testid="area-object-bar">
        <span class="obj-kind">{{ areaObjectSelection.kindLabel }}</span>
        <input class="obj-name" :value="areaObjectSelection.name" :disabled="store.isReadOnly"
               :placeholder="areaObjectSelection.namePlaceholder" data-testid="area-object-name"
               @change="renameSelectedAreaObject($event.target.value)" @keydown.stop />
        <Button variant="ghost" size="xs" class="obj-btn danger" :disabled="store.isReadOnly" data-testid="area-object-delete"
                title="删除选中对象（Delete）" @click="deleteSelectedAreaObject">删除</Button>
        <Button variant="ghost" size="xs" class="obj-btn" data-testid="area-object-close" title="取消选择（Esc）"
                @click="clearAreaSelection()">×</Button>
        <Button variant="ghost" size="xs" v-if="areaObjectSelection.kind === 'route'" class="obj-btn" data-testid="area-route-simplify"
                title="简化这条道路的控制点（不明显的弯折会去掉，一条撤销可撤回）"
                @click="simplifySelectedRoute">简化</Button>
        <span v-if="areaObjectSelection.kind === 'route'" class="obj-hint" data-testid="area-route-hint">
          拖控制点改线 · 点线加控制点 · 点已有点删点 · 大改请新建道路
        </span>
      </div>
    </div>

    <!-- 选中节点详情浮窗 -->
    <div v-if="selectedNode && !editMode" class="node-detail-popover">
      <div class="popover-header">
        <h4>{{ selectedNode.displayName || selectedNode.name }}</h4>
        <Button variant="ghost" size="xs" class="close-btn" @click="selectedNode = null">×</Button>
      </div>
      <div class="popover-body">
        <div class="detail-row">
          <span class="detail-label">类型</span>
          <span class="detail-value">{{ layerLabels[selectedNode.layer] || selectedNode.layer }}</span>
        </div>
        <div class="detail-row" v-if="selectedNode.placeType">
          <span class="detail-label">地点类型</span>
          <span class="detail-value">{{ selectedNode.placeType }}</span>
        </div>
        <div class="detail-row" v-if="selectedNode.tags?.length">
          <span class="detail-label">标签</span>
          <span class="detail-value">{{ selectedNode.tags.join(', ') }}</span>
        </div>
        <div class="popover-actions">
          <Button variant="ghost" size="xs" class="adopt-btn" @click="enterChildArea" v-if="hasChildNodes"><Icon name="search" :size="13"/> 进入子视图</Button>
          <Button variant="ghost" size="xs" class="adopt-btn" @click="enterBuildingInterior" v-if="isSelectedBuilding"><Icon name="home" :size="13"/> 建筑内部</Button>
          <Button variant="ghost" size="xs" class="adopt-btn primary" @click="promoteDraft" v-if="selectedNode && !selectedNode.sourcePath" :disabled="promoting || store.isReadOnly"
                  :title="store.isReadOnly ? store.readOnlyReason : '暂存节点尚无 Obsidian 词条：创建笔记后即可在知识库中检索/双链'"><Icon name="file-text" :size="13"/> {{ promoting ? '创建中…' : '创建 Obsidian 笔记' }}</Button>
          <Button variant="ghost" size="xs" class="adopt-btn ghost" @click="openInObsidian" v-if="selectedNode.sourcePath"><Icon name="file-text" :size="13"/> Obsidian 打开</Button>
          <Button variant="ghost" size="xs" class="adopt-btn ghost" @click="reparentNodeToPlanet" v-if="props.areaNode?.parentId"><Icon name="arrow-down" :size="13"/> 移出区域</Button>
        </div>
        <p v-if="promoteNotice" class="promote-notice" :class="promoteNotice.kind" data-testid="area-promote-notice">{{ promoteNotice.text }}</p>
      </div>
    </div>

    <!-- 通用输入对话框 -->
    <div v-if="inputDialogOpen" class="modal-overlay" @click.self="inputDialogOpen = false">
      <div class="modal-dialog">
        <h3>{{ inputDialogTitle }}</h3>
        <div class="form-row">
          <label>{{ inputDialogLabel }}</label>
          <input v-model="inputDialogValue" :placeholder="inputDialogPlaceholder" @keyup.enter="confirmInputDialog" />
        </div>
        <div class="modal-actions">
          <Button variant="ghost" size="xs" class="adopt-btn primary" @click="confirmInputDialog">确定</Button>
          <Button variant="ghost" size="xs" class="adopt-btn ghost" @click="inputDialogOpen = false">取消</Button>
        </div>
      </div>
    </div>

    <!-- 添加地点对话框 -->
    <div v-if="addPlaceDialogOpen" class="modal-overlay" @click.self="addPlaceDialogOpen = false">
      <div class="modal-dialog">
        <h3>添加地点</h3>
        <div class="form-row">
          <label>名称</label>
          <input v-model="newPlaceName" placeholder="地点名称" @keyup.enter="confirmAddPlace" />
        </div>
        <div class="form-row">
          <label>层级</label>
          <select v-model="newPlaceLayer">
            <option value="facility">设施</option>
            <option value="location">地点</option>
            <option value="building">建筑</option>
          </select>
        </div>
        <div class="modal-actions">
          <Button variant="ghost" size="xs" class="adopt-btn" @click="confirmAddPlace">添加</Button>
          <Button variant="ghost" size="xs" class="adopt-btn ghost" @click="addPlaceDialogOpen = false">取消</Button>
        </div>
      </div>
    </div>

    <!-- 城市底稿参数面板（2026-12-23）：12-22 版把 extent:300 / seed:area.id 写死在按钮里；
         现在按钮只开面板，城市半径/街巷间距/种子在这里选，点“生成”才写入（一条 undo，
         只替换上次生成的 citydoc- 对象，手画的区域/道路保留）。
         Teleport 到 body + 固定定位 + z-index 80：与 ScenarioMap 的生成类浮层同一套口径
         （避免被左栏压住 / 被工具栏裁剪 —— 内联工具栏里按钮点不到的坑）。 -->
    <Teleport to="body">
      <div v-if="cityBaseOpen" class="citybase-float" data-testid="area-citybase-panel">
        <div class="cb-head">
          <strong>城市底稿</strong>
          <span class="cb-sub">同种子 + 同参数 = 同一座城</span>
          <Button variant="ghost" size="xs" class="cb-x" title="收起面板" data-testid="area-citybase-close" @click="cityBaseOpen = false">×</Button>
        </div>
        <div class="cb-row">
          <label for="cb-extent">城市半径</label>
          <input id="cb-extent" v-model.number="cityBaseParams.extent" type="range" min="150" max="600" step="50"
                 data-testid="area-citybase-extent" />
          <span class="cb-val">{{ cityBaseParams.extent }}（直径 {{ cityBaseParams.extent * 2 }}）</span>
        </div>
        <div class="cb-row">
          <label for="cb-roadsep">街巷间距</label>
          <input id="cb-roadsep" v-model.number="cityBaseParams.roadSep" type="range" min="30" max="100" step="5"
                 data-testid="area-citybase-roadsep" />
          <span class="cb-val">{{ cityBaseParams.roadSep }}（越小越密）</span>
        </div>
        <div class="cb-row">
          <label for="cb-era">时代</label>
          <select id="cb-era" v-model="cityBaseParams.era" class="cb-seed" data-testid="area-citybase-era"
                  style="flex:1">
            <option value="stone">砖石城（城墙 + 水壕 + 宫城）</option>
            <option value="earth">土城（厚夯土墙 + 干壕 + 木栅）</option>
            <option value="ruin">残城（断墙残段 + 遗址路）</option>
            <option value="open">开城（无墙 + 环城林荫道）</option>
          </select>
        </div>
        <div class="cb-row">
          <label for="cb-pop">人口</label>
          <input id="cb-pop" v-model.number="cityBaseParams.pop" type="range" min="0.15" max="1" step="0.05"
                 data-testid="area-citybase-pop" />
          <span class="cb-val">{{ Math.round(cityBaseParams.pop * 100) }}%（越少，城里的空园地越多）</span>
        </div>
        <div class="cb-row">
          <label for="cb-seed">种子</label>
          <input id="cb-seed" v-model="cityBaseParams.seed" type="text" class="cb-seed" spellcheck="false"
                 placeholder="留空 = 用区域 id" data-testid="area-citybase-seed"
                 title="同一个种子 + 同一组参数重新生成，布局完全一样" />
          <Button variant="ghost" size="xs" class="cb-btn" data-testid="area-citybase-dice" title="随机换一个种子" @click="rollCityBaseSeed">换一个</Button>
        </div>
        <div v-if="cityBasePrevCount" class="cb-warn" data-testid="area-citybase-warn">
          将替换上次生成的城市街区（{{ cityBasePrevCount }} 块）与街道；你手画的区域/道路保留。
        </div>
        <div class="cb-actions">
          <Button variant="ghost" size="xs" class="cb-btn primary" :disabled="cityBaseBusy" data-testid="area-citybase-generate"
                  @click="applyCityBase">{{ cityBaseBusy ? '生成中…' : '生成（一条撤销可撤回）' }}</Button>
          <Button variant="ghost" size="xs" class="cb-btn" data-testid="area-citybase-cancel" @click="cityBaseOpen = false">取消</Button>
        </div>
        <div class="cb-note">
          生成街道 + 街区底稿，叠在区域地形底图上；同一区域再次生成会整份替换上次的城市对象。
        </div>
      </div>
    </Teleport>

    <!-- 地点检索与快速跳转（2026-12-25 问卷 T1=D：POI 数百个必须可检索可跳转） -->
    <Teleport to="body">
      <div v-if="placeSearchOpen && placeQuery.trim()" class="citybase-float place-search-pop"
           data-testid="area-place-search-panel">
        <div class="cb-head">
          <strong>地点检索</strong>
          <span class="cb-sub">{{ placeMatches.length }} 条匹配（回车跳第一条）</span>
          <Button variant="ghost" size="xs" class="cb-x" title="收起" @click="placeSearchOpen = false">×</Button>
        </div>
        <div class="place-search-list">
          <Button variant="ghost" size="xs" v-for="m in placeMatches" :key="m.id" class="place-search-item"
                  :data-testid="'area-place-jump-' + m.id" @click="jumpToPlace(m)">
            <span class="ps-name">{{ m.name }}</span>
            <span class="ps-kind">{{ m.kindLabel }}</span>
          </Button>
          <div v-if="!placeMatches.length" class="cb-note">没有匹配；可在“地点表”导入 JSON/CSV。</div>
        </div>
      </div>
    </Teleport>

    <!-- 地点表导入导出（2026-12-25 问卷 T2=C：CSV 给人改 + JSON 做全） -->
    <Teleport to="body">
      <div v-if="pointsIoOpen" class="citybase-float" data-testid="area-points-io-panel">
        <div class="cb-head">
          <strong>地点表（导入 / 导出）</strong>
          <span class="cb-sub">{{ pointsIoCounts.markers }} 标记 · {{ pointsIoCounts.texts }} 文字</span>
          <Button variant="ghost" size="xs" class="cb-x" title="收起面板" data-testid="area-points-io-close" @click="pointsIoOpen = false">×</Button>
        </div>
        <div class="cb-actions">
          <Button variant="ghost" size="xs" class="cb-btn" data-testid="area-points-export-json" @click="exportPoints('json')">导出 JSON</Button>
          <Button variant="ghost" size="xs" class="cb-btn" data-testid="area-points-export-csv" @click="exportPoints('csv')">导出 CSV（Excel/WPS）</Button>
          <Button variant="ghost" size="xs" class="cb-btn" data-testid="area-points-pick" @click="pickPointsFile">选择文件导入</Button>
          <input ref="pointsFileInput" type="file" accept=".json,.csv,application/json,text/csv"
                 class="hidden-file-input" data-testid="area-points-file"
                 @change="onPointsFileChosen" />
        </div>
        <div v-if="pointsIoPreview" class="cb-warn" data-testid="area-points-preview">
          <template v-if="pointsIoPreview.ok">
            校验通过：{{ pointsIoPreview.counts.markers }} 标记 + {{ pointsIoPreview.counts.texts }} 文字。
            <span v-if="pointsIoPreview.sample.length">样例：{{ pointsIoPreview.sample.join(' / ') }}</span>
          </template>
          <template v-else>导入被拒（未写入）：{{ pointsIoPreview.errors.slice(0, 3).join('；') }}</template>
        </div>
        <div v-if="pointsIoPreview && pointsIoPreview.ok" class="cb-actions">
          <Button variant="ghost" size="xs" class="cb-btn primary" data-testid="area-points-confirm" @click="confirmPointsImport">确认导入（一条撤销）</Button>
          <Button variant="ghost" size="xs" class="cb-btn" @click="pointsIoPreview = null">取消</Button>
        </div>
        <div v-if="pointsIoMsg" class="cb-note" :class="{ 'cb-warn': pointsIoMsgErr }" data-testid="area-points-msg">{{ pointsIoMsg }}</div>
        <div class="cb-note">
          JSON 格式：<code>{ schema: 'sitian.areaPoints', markers: [{ name, icon, x, y }], texts: [{ text, x, y }] }</code>，
          也收顶层数组与 <code>points:[{kind:'marker'|'text',...}]</code>；CSV 首行 <code>kind,name,text,icon,x,y,color,presetKey,fontSize</code>。
          x/y 用区域世界坐标（与节点 coordinate 同系）；导入只追加、不覆盖已有对象。
        </div>
      </div>
    </Teleport>

    <!-- 3D 地表形态：覆盖整个区域视图，关闭即销毁；2D 城市底稿与手画对象原样保留 -->
    <AreaLandscape3D v-if="areaForm === '3d'" :area-node="areaNode" :heightmap="terrainHeightmap"
                     @close="switchAreaForm('2d')" />
  </div>
</template>

<script setup>
import { canvasFont } from '../utils/mapTextStyles';
import { drawIconOrEmoji } from '../utils/canvasIcon';
import { nodeIdFromNoteResult } from '../utils/normalizeId';
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { ref, computed, watch, reactive, onMounted, onUnmounted } from 'vue';
import { useGeodataStore } from '../store/geodata';
// 单一写闸门：转正会新建 .md → 属落盘写，只读态必须拦（Phase 2.4 接线）
import { guardWrite } from '../store/writeGate';
import { useLayersStore } from '../store/layers';
// 叙事状态淡化（2026-09-24）：已毁灭/荒废/封印/失联的实体在画布上降视觉权重
import { fadedAlpha } from '../utils/entityStatus';
import { useCanvasRenderer } from '../composables/useCanvasRenderer';
import { pointsBBox, bboxInViewport, pointInViewport, pointInPolygon, convexHull, simplifyPath } from '../utils/geometry';
import { validateRegionTrace } from '../utils/regionTrace';
// 建筑在地图上的俯视符号（2026-11-15）：**独立模块**，这里只做一处消费。
// 模块负责"从楼层算占地 + 怎么画"，不知道地图、相机、节点位置。
import { buildFootprint, drawBuildingSymbol } from '../interior/buildingSymbol.js';
// 聚落鸟瞰（2026-11-16）：把区域里的建筑 + 道路合成一张插图。
// 采集/摆位在 settlement.js（纯函数、有单测），装配与 three 动态加载在 settlementExport.js
// （组件自己 import three 会撞上“three 只许在登记过的组件里动态加载”的闸门）。
import { renderSettlementPng } from '../interior/settlementExport.js';
import { alignItems, distributeItems, diffPositions } from '../utils/align';
import { setClipboard, getClipboard, cloneItem } from '../utils/clipboard';
import { showStatusBar, hideStatusBar, setStatusThrottled, setStatus } from '../composables/useStatusBar';
import { openObsidianUri } from '../utils/vault';
import CanvasSkeleton from './CanvasSkeleton.vue';
// 区域地图的 3D 地表形态（2026-12-23）：只读预览，算法内核在 utils/landscape/
import AreaLandscape3D from './AreaLandscape3D.vue';
import EagleEye from './EagleEye.vue';
import HistoryPanel from './HistoryPanel.vue';
import ZoomControls from './ZoomControls.vue';
import { computeViewBounds } from '../utils/viewport';
import { getPreset, getPresetForLayer, drawStyledLabel } from '../utils/labelStyles';
// 区域地形底稿（2026-12-22）：从行星 heightmap 按视口裁切，世界坐标与 zone/节点同系 → 对齐不飘。
// 纯函数、不写盘、不进 undo；只作底图，用户手画的 zone/route 仍盖在上面。
import { cropPlanetTerrain } from '../utils/planetTerrainCrop.js';
// 城市底稿预设（12-22）：cityPlan 生成 → cityDocToArea 转区域容器（citydoc- 前缀，手画保留）。
import { generateCityDoc } from '../utils/cityDoc.js';
import { CITY_OVERVIEW_LAYERS, cityOverviewGlyph, intercityRoads, drawCityOverviewGlyph, drawIntercityRoad } from '../utils/cityOverview.js';
import { useProjectStore } from '../store/projectStore';
import { exportAreaPointsJson, exportAreaPointsCsv, parseAreaPoints } from '../utils/areaPointsIo.js';
import { bakeCityBaseLayer } from '../utils/cityDocRender.js';
import { currentIndex, historyLength } from '../store/undo.js';
import { cityDocToArea, isCityDocLayer } from '../utils/cityDocToArea.js';
// 区域对象命中/几何（2026-12-23）：道路线段距离、顶点命中、文本包围盒（纯函数，单测 test_area_hit.js）。
// 交互约定照 Azgaar FMG / OFMP 的做法自写，不复制外部代码（见 docs/plan/AREA_EDITOR_RESEARCH_20261223.md）。
import { nearestPolylineSegment, hitPolylineVertex, estimateTextWidth, hitTextLabel } from '../utils/areaHit.js';
// OFMP（MIT）纯几何：道路控制点简化（纯 JS 回退，不引 WASM）；许可证见 vendor/ofmp/README.md
import { simplifyPolylinePoints } from '../utils/ofmp/simplify.js';

const props = defineProps({
  areaNode: { type: Object, default: null },
});

// 🔴 `emit` 此前**全文件没有声明**，而 2119 / 2166 两处 `emit('dirty', true)` 会直接
//    `ReferenceError`（模块作用域是严格模式，不是"静默写全局"）。App.vue 上
//    `<area-map @back @select-node @dirty>` 三个监听器是早就写好的 —— 说明声明是漏掉了，
//    于是“区域视图里改完东西”不会把 dirty 传上去（该存盘的状态可能一直停在"干净"）。
//    三个事件一次补齐：只声明 'dirty' 会让另外两个监听器变成落到根元素的 attrs。
const emit = defineEmits(['back', 'select-node', 'dirty']);

const store = useGeodataStore();
const projectStore = useProjectStore();
// 2026-12-27（区域多城简版）：城市/城镇/村落节点在区域图上画简版（城墙轮廓 + 主干路骨架 + 城名 + 城际路），
// 点进去才进专属城市画布（CityCanvas）。简版参数取 project.cities[id].params（没存过用默认 stone/260）。
function cityParamsFor(node) {
  const c = (projectStore.project && projectStore.project.cities) || {};
  return (node && c[node.id] && c[node.id].params) || {};
}
const layers = useLayersStore();

const canvas = ref(null);
// U4: 骨架屏显隐——首帧渲染后淡出
const skeletonReady = ref(false);
// 区域呈现形态（'2d' 城市图 | '3d' 地表）：会话内状态，不写盘、不改数据、不碰 undo
const areaForm = ref('2d');
function switchAreaForm(form) {
  if (form !== '2d' && form !== '3d') return;
  if (form === '3d') cityBaseOpen.value = false; // 收起 2D 参数浮层，不与 3D 覆盖层叠放
  areaForm.value = form;
}
const editMode = ref(false);
const interactionMode = ref('pan');
const selectedNode = ref(null);
const selectedNodeIds = ref([]);
const gridSnapEnabled = ref(true);
const gridSize = ref(100);
const ZONE_COLORS = ['#FF6B6B', '#4ECDC4', '#45B7D1', '#96CEB4', '#FFEAA7', '#DDA0DD', '#98D8C8'];
const ROUTE_COLORS = ['#F39C12', '#E74C3C', '#3498DB', '#2ECC71', '#9B59B6', '#1ABC9C'];
const MARKER_ICONS = [
  { icon: 'map-pin', name: '标记' },
  { icon: 'star', name: '星标' },
  { icon: 'swords', name: '战斗' },
  { icon: 'gem', name: '宝藏' },
  { icon: 'castle', name: '城堡' },
  { icon: 'alert-triangle', name: '危险' },
  { icon: 'store', name: '商店' },
  { icon: 'door-open', name: '入口' },
];
const TEXT_COLORS = ['#FFFFFF', '#FFD700', '#58a6ff', '#f85149', '#3fb950'];

// 添加地点对话框
const addPlaceDialogOpen = ref(false);
const newPlaceName = ref('');
const newPlaceLayer = ref('facility');
const addPlaceWorldPos = ref({ x: 0, y: 0 });

// 通用输入对话框
const inputDialogOpen = ref(false);
const inputDialogTitle = ref('');
const inputDialogLabel = ref('');
const inputDialogPlaceholder = ref('');
const inputDialogValue = ref('');
const inputDialogCallback = ref(null);

// 区域绘制
const zoneColor = ref('#FF6B6B');
const zoneDraftPoints = ref([]);
const isDrawingZone = ref(false);
// R5-2 区域笔刷：涂抹落点 → 凸包合并为一块命名区域（描边绘制仍保留）
const zoneBrushMode = ref(false);
const zoneBrushSize = ref(60);
const zoneStrokePoints = ref([]);

// 道路绘制
const routeColor = ref('#F39C12');
const routeDashed = ref(false);
const routeDraftPoints = ref([]);

// 标记放置
const markerIcon = ref('map-pin');
const markerName = ref('');

// 文本放置
const textFontSize = ref(16);

// ===== 参考图底图 =====
const showRefImagePanel = ref(false);
const refImageLoading = ref(false);
const refDragMode = ref(false);
const refOpacity = ref(0.5);
const refScale = ref(1);
const referenceImages = computed(() => store.areaReferenceImages[props.areaNode?.id] || []);
const activeRefIndex = ref(0);
const referenceImage = computed(() => referenceImages.value[activeRefIndex.value] || null);
const refImageObjs = reactive({});

// ===== 区域地形底稿（2026-12-22）=====
// 数据源口径与 PlanetMap 一致：store.mapData[planetId].heightmap。区域节点的 parentId 就是行星 id。
// 只读展示，不写盘、不进 undo；用户手画的 zone/route/建筑仍盖在地形之上。
const terrainHeightmap = computed(() => {
  const pid = props.areaNode?.parentId;
  if (!pid) return null;
  const md = store.mapData[pid] || store.mapData[store.currentPlanet?.id] || null;
  return md?.heightmap || null;
});
const showTerrainBase = ref(true);

// ===== 两点校准 =====
const calibrationMode = ref(false);
const calibrationPoints = ref([]);
const calibrationDist = ref(5);
const textColor = ref('#FFFFFF');

// ===== 指北针/比例尺 =====
const compassVisible = ref(true);
const scaleBarVisible = ref(true);
try {
  if (localStorage.getItem('sitian-area-compass') === '0') compassVisible.value = false;
  if (localStorage.getItem('sitian-area-scalebar') === '0') scaleBarVisible.value = false;
} catch(e) {}
watch(compassVisible, (v) => { try { localStorage.setItem('sitian-area-compass', v ? '1' : '0'); } catch(e) {} });
watch(scaleBarVisible, (v) => { try { localStorage.setItem('sitian-area-scalebar', v ? '1' : '0'); } catch(e) {} });

function niceStepArea(raw) {
  if (!isFinite(raw) || raw <= 0) return 100;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const rem = raw / pow;
  let n;
  if (rem <= 1) n = 1;
  else if (rem <= 2) n = 2;
  else if (rem <= 5) n = 5;
  else n = 10;
  return n * pow;
}

// 撤销/重做 label
const undoLabel = computed(() => store.undoLabel);
// P0-3 撤销历史面板开关
const historyPanelOpen = ref(false);

// 层级标签
const layerLabels = {
  world: '世界', star_domain: '星域', galaxy: '星系', star: '恒星',
  planet: '行星', moon: '卫星', region: '区域', city: '城市',
  town: '城镇', village: '村庄', facility: '设施', location: '地点',
  building: '建筑', unknown: '未知'
};

// 当前区域子节点
const areaPlaces = computed(() => {
  if (!props.areaNode) return [];
  return store.currentAreaPlaces;
});

// 是否有子节点
const hasChildNodes = computed(() => {
  if (!selectedNode.value) return false;
  return store.nodes.some(n => n.parentId === selectedNode.value.id);
});

// 是否为建筑节点
const isSelectedBuilding = computed(() => {
  return selectedNode.value?.layer === 'building';
});

// 当前区域多边形列表
const areaZones = computed(() => {
  if (!props.areaNode) return [];
  return store.areaZones[props.areaNode.id] || [];
});

// 当前区域道路列表
const areaRoutes = computed(() => {
  if (!props.areaNode) return [];
  return store.areaRoutes[props.areaNode.id] || [];
});

// 当前区域标记列表
const areaMarkers = computed(() => {
  if (!props.areaNode) return [];
  return store.areaMarkers[props.areaNode.id] || [];
});

// 当前区域文本列表
const areaTexts = computed(() => {
  if (!props.areaNode) return [];
  return store.areaTextLabels[props.areaNode.id] || [];
});

// 选中区域
const selectedZone = ref(null);
// P2-1：区域多边形顶点编辑 —— 选中区域后拖顶点，松手落一条 undo
const zoneVertexDrag = ref(null);
const zoneDragSnapshot = ref(null);
// 2026-12-23：区域对象统一选中（照同类做法：点谁选谁；同一时间只选一个对象）
//   四类对象各一个 ref；selectedZone 已存在沿用。属性条/Delete/Esc 走 areaObjectSelection。
const selectedRoute = ref(null);
const selectedMarker = ref(null);
const selectedText = ref(null);
// 区域整块拖 / 道路控制点拖 的进行态（拖拽中被直接改写，松手提交一条 undo，同 zoneVertexDrag 口径）
const zoneMoveDrag = ref(null);
const routeVertexDrag = ref(null);
const routeDragSnapshot = ref(null);

// 选中对象属性条的唯一数据来源：{ kind, kindLabel, obj, name, namePlaceholder } | null
const areaObjectSelection = computed(() => {
  if (selectedZone.value) {
    return { kind: 'zone', kindLabel: '区域', obj: selectedZone.value, name: selectedZone.value.name || '', namePlaceholder: '区域名称' };
  }
  if (selectedRoute.value) {
    return { kind: 'route', kindLabel: '道路', obj: selectedRoute.value, name: selectedRoute.value.name || '', namePlaceholder: '道路名称' };
  }
  if (selectedMarker.value) {
    return { kind: 'marker', kindLabel: '标记', obj: selectedMarker.value, name: selectedMarker.value.name || '', namePlaceholder: '标记名称' };
  }
  if (selectedText.value) {
    return { kind: 'text', kindLabel: '文本', obj: selectedText.value, name: selectedText.value.text || '', namePlaceholder: '文本内容' };
  }
  return null;
});

/** 清掉区域对象选中（keep 指定保留哪一类；选节点/点空白时也调它） */
function clearAreaSelection(keep = null) {
  if (keep !== 'zone') selectedZone.value = null;
  if (keep !== 'route') selectedRoute.value = null;
  if (keep !== 'marker') selectedMarker.value = null;
  if (keep !== 'text') selectedText.value = null;
  zoneMoveDrag.value = null;
  if (keep !== 'route') {
    routeVertexDrag.value = null;
    routeDragSnapshot.value = null;
  }
}

// 定位高亮
const focusHighlightNode = ref(null);
const focusHighlightTimer = ref(null);

// ===== 聚落鸟瞰（2026-11-16）=====
// 只读数据 + 只写一张 PNG，所以**不进写闸门**、只读态也能用。
// 出图那套装配（three 动态加载 / 几何 / 取景 / 图注）全在 interior/settlementExport.js：
// 组件自己 import three 会撞上“three 只许在登记过的组件里动态加载”的闸门，
// 而一次性出图套不上组件那套 rAF/可见性纪律 —— 收在模块里更干净。
const settlementBusy = ref(false);
// 鸟瞰的投影角（与单栋轴测同一套预设）
const settlementPreset = ref('iso');
const settlementMsg = ref('');
const settlementMsgErr = ref(false);
let settlementMsgTimer = 0;
const settlementBuildingCount = computed(
  () => (areaPlaces.value || []).filter((n) => n && n.layer === 'building').length,
);

function setSettlementMsg(text, isErr = false) {
  settlementMsg.value = text;
  settlementMsgErr.value = isErr;
  if (settlementMsgTimer) clearTimeout(settlementMsgTimer);
  // 失败不设 TTL（“失败要看得见”是本项目纪律）；成功 6 秒淡出
  settlementMsgTimer = window.setTimeout(() => {
    if (!isErr) { settlementMsg.value = ''; settlementMsgTimer = 0; }
  }, 6000);
}

// ===== 城市底稿预设（2026-12-22；2026-12-23 参数化）=====
// 区域底稿 = 多预设并存（城市 / 野外 / 空白手画）——这里只负责“城市预设”：
//   generateCityDoc（城市街道场+街区）→ cityDocToArea（world 坐标锚到区域节点，citydoc- 前缀）
//   → store.replaceAreaCityBase（一条 undo；只替换 citydoc- 对象，手画 zone/route 保留）。
// 未接：野外自然预设（地形已有裁切底图，植被/水系细化待定）、空白手画（现有工具即是）。
//
// 2026-12-23 参数化：12-22 版把 extent:300 / seed:area.id 写死在按钮里 —— 现在按钮只开面板，
// 城市半径（extent）/ 街巷间距（roadSep）/ 种子（seed）在面板里选，点“生成”才写入。
// 参数只在本次视图会话里按区域记（不写盘：整份替换的结果本身已在 areaZones 里，
// 重开项目再点生成回到默认值）。默认值 = 12-22 写死的那组（300 / 60 / 区域 id）。
const CITY_BASE_DEFAULT_EXTENT = 300;
const CITY_BASE_DEFAULT_ROADSEP = 60;
const CITY_BASE_DEFAULT_POP = 1;
const CITY_BASE_DEFAULT_ERA = 'stone';
const cityBaseOpen = ref(false);
const cityBaseBusy = ref(false);
const cityBaseAreaId = ref('');
// 按区域记上次用的参数（组件会话内；AreaMap 切区域不重挂，不按区域存会串）
const cityBaseParamStore = reactive({});
const cityBaseParams = reactive({
  extent: CITY_BASE_DEFAULT_EXTENT,
  roadSep: CITY_BASE_DEFAULT_ROADSEP,
  pop: CITY_BASE_DEFAULT_POP,
  era: CITY_BASE_DEFAULT_ERA,
  seed: '',
});
const cityBasePrevCount = computed(() => {
  const id = props.areaNode && props.areaNode.id;
  return id ? (store.areaZones[id] || []).filter((z) => isCityDocLayer(z)).length : 0;
});

// ===== 城市底稿静态层（2026-12-25 S1=A：底稿底图层，画完锁死）=====
// 生成时把“水系 + 街区底 + 宗地屋顶 + 道路”烘成一张离屏位图（bakeCityBaseLayer，一次）；
// 浏览模式每帧只 drawImage 一次（不逐帧画 118 街区 / 20 道路 / 2200 屋顶，也不保留 cityDoc 数组）；
// 编辑模式不画它、改画可编辑的 zones/routes（改完指纹不符 → 位图作废回退矢量，下次生成再烘）。
const CITY_BASE_PX_PER_M = 2;
const cityBaseLayers = new Map(); // areaId → { canvas, frame:{w,h}, anchor:{x,y}, fp }
let cityBaseCheck = false;        // 需核对指纹（退编辑 / undo·redo 改变历史时置位；不逐帧算）
let cityBakedThisFrame = false;   // 本帧是否画了烘好的底稿层（浏览模式且位图有效）

function cityBaseFp(areaId) {
  const zs = (store.areaZones[areaId] || []).filter((z) => isCityDocLayer(z));
  const rs = (store.areaRoutes[areaId] || []).filter((r) => isCityDocLayer(r));
  let n = zs.length * 7 + rs.length * 13, h = 0;
  const add = (p) => { h = (Math.imul(h, 31) + Math.round(p.x * 100) + Math.imul(Math.round(p.y * 100), 3)) | 0; n++; };
  for (const z of zs) for (const p of (z.points || [])) add(p);
  for (const r of rs) for (const p of (r.points || [])) add(p);
  return n + ':' + h;
}

function bakeCityBase(areaId, doc, anchor) {
  try {
    const baked = bakeCityBaseLayer(doc, { pxPerM: CITY_BASE_PX_PER_M });
    if (!baked || !baked.canvas) { cityBaseLayers.delete(areaId); return false; }
    cityBaseLayers.set(areaId, { canvas: baked.canvas, frame: baked.frame, anchor: { x: anchor.x, y: anchor.y }, fp: cityBaseFp(areaId) });
    return true;
  } catch (_) {
    cityBaseLayers.delete(areaId);
    return false;
  }
}

/** 底稿对象被改/被撤：指纹不符 → 作废位图（回退矢量），下次生成再烘 */
function validateCityBase() {
  const area = props.areaNode;
  if (!area) return;
  const entry = cityBaseLayers.get(area.id);
  if (!entry) return;
  if (cityBaseFp(area.id) !== entry.fp) cityBaseLayers.delete(area.id);
}

watch([currentIndex, historyLength], () => { cityBaseCheck = true; });
watch(editMode, () => { cityBaseCheck = true; });

/** 浏览模式画底稿静态层（一次 drawImage）；返回 true = 本帧底稿对象已由位图呈现，矢量循环跳过它们 */
function drawCityBaked(ctx, vp) {
  if (editMode.value) return false;
  const area = props.areaNode;
  if (!area) return false;
  const entry = cityBaseLayers.get(area.id);
  if (!entry) return false;
  const coord = area.coordinate;
  const ax = coord && Number.isFinite(coord.x) ? coord.x : 0;
  const ay = coord && Number.isFinite(coord.y) ? coord.y : 0;
  if (entry.anchor.x !== ax || entry.anchor.y !== ay) return false;
  // 底稿对象被撤销/删光（undo 生成）→ 位图不显示（与容器一致）
  if (!(store.areaZones[area.id] || []).some((z) => isCityDocLayer(z))) return false;
  const x = ax - entry.frame.w / 2;
  const y = ay - entry.frame.h / 2;
  if (vp && (x + entry.frame.w < vp.minX || x > vp.maxX || y + entry.frame.h < vp.minY || y > vp.maxY)) return true;
  ctx.drawImage(entry.canvas, x, y, entry.frame.w, entry.frame.h);
  return true;
}

function openCityBasePanel() {
  const area = props.areaNode;
  if (!area) return;
  if (store.isReadOnly) {
    setSettlementMsg(store.readOnlyReason || '当前只读，不能生成底稿', true);
    return;
  }
  const id = String(area.id || area.name || 'city');
  cityBaseAreaId.value = id;
  const saved = cityBaseParamStore[id];
  if (saved) Object.assign(cityBaseParams, saved);
  else Object.assign(cityBaseParams, {
    extent: CITY_BASE_DEFAULT_EXTENT,
    roadSep: CITY_BASE_DEFAULT_ROADSEP,
    pop: CITY_BASE_DEFAULT_POP,
    era: CITY_BASE_DEFAULT_ERA,
    seed: id,
  });
  cityBaseOpen.value = true;
}

function rollCityBaseSeed() {
  // 6 位随机数字种子（粘贴回输入框即可复现同一座城）
  cityBaseParams.seed = String(Math.floor(Math.random() * 1000000)).padStart(6, '0');
}

// ===== 地点检索与快速跳转（2026-12-25 问卷 T1=D：POI 必须找得到）=====
const placeQuery = ref('');
const placeSearchOpen = ref(false);
const focusHighlightPoint = ref(null); // {x,y,name,until} 跳转后的光圈高亮（带时限，不进 undo）

const placeMatches = computed(() => {
  const q = placeQuery.value.trim().toLowerCase();
  const area = props.areaNode;
  if (!q || !area) return [];
  const out = [];
  const push = (id, name, x, y, kind, kindLabel, priority) => {
    if (!name || !Number.isFinite(x) || !Number.isFinite(y)) return;
    if (!name.toLowerCase().includes(q)) return;
    out.push({ id, name, x, y, kind, kindLabel, priority, exact: name.toLowerCase() === q });
  };
  for (const m of areaMarkers.value) {
    const isLm = m.source === 'citydoc-landmark';
    const isPoi = m.source === 'citydoc-poi';
    push(m.id, m.name, m.x, m.y, m.kind || m.source || 'marker',
      isLm ? '地标' : (isPoi ? 'POI' : '标记'), isLm ? 1 : (isPoi ? 2 : 3));
  }
  for (const t of areaTexts.value) {
    push(t.id, t.text, t.x, t.y, t.kind || 'text', '地名', 4);
  }
  for (const n of areaPlaces.value) {
    const c = n.coordinate;
    if (c) push(n.id, n.displayName || n.name, c.x, c.y, n.layer || 'node', '地点', 5);
  }
  out.sort((a, b) => (b.exact - a.exact) || (a.priority - b.priority));
  return out.slice(0, 40);
});

function jumpToPlace(item) {
  if (!item) return;
  const sc = Math.max(1.2, Math.min(3, renderer.getViewTransform().scale || 1));
  renderer.focusOn(item.x, item.y, sc);
  focusHighlightPoint.value = { x: item.x, y: item.y, name: item.name, until: Date.now() + 2600 };
  if (item.kind === 'text' || item.kind === 'ward' || item.kind === 'street' || item.kind === 'city' || item.kind === 'poi-label') {
    selectedText.value = areaTexts.value.find(t => t.id === item.id) || null;
    selectedMarker.value = null;
  } else {
    selectedMarker.value = areaMarkers.value.find(m => m.id === item.id) || null;
    selectedText.value = null;
  }
  placeSearchOpen.value = false;
  renderer.requestRender();
  setTimeout(() => {
    if (focusHighlightPoint.value && focusHighlightPoint.value.until <= Date.now()) {
      focusHighlightPoint.value = null;
      renderer.requestRender();
    }
  }, 2700);
}

function jumpToFirstPlace() {
  if (placeMatches.value.length) jumpToPlace(placeMatches.value[0]);
}

// ===== 地点表批量导入导出（2026-12-25 问卷 T2=C）=====
const pointsIoOpen = ref(false);
const pointsFileInput = ref(null);
const pointsIoPreview = ref(null);
const pointsIoMsg = ref('');
const pointsIoMsgErr = ref(false);
const pointsIoCounts = computed(() => ({
  markers: areaMarkers.value.length,
  texts: areaTexts.value.length,
}));

function openPointsIoPanel() {
  pointsIoOpen.value = true;
  pointsIoPreview.value = null;
  pointsIoMsg.value = '';
}

function downloadPointsText(text, name, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportPoints(kind) {
  const area = props.areaNode;
  if (!area) return;
  const payload = {
    areaId: area.id,
    areaName: area.displayName || area.name || '',
    markers: areaMarkers.value,
    texts: areaTexts.value,
  };
  const stamp = new Date().toISOString().slice(0, 10);
  const isJson = kind === 'json';
  const text = isJson ? exportAreaPointsJson(payload) : exportAreaPointsCsv(payload);
  downloadPointsText(text, `sitian-area-points-${area.id}-${stamp}.${isJson ? 'json' : 'csv'}`,
    isJson ? 'application/json;charset=utf-8' : 'text/csv;charset=utf-8');
  pointsIoMsgErr.value = false;
  pointsIoMsg.value = `已导出 ${payload.markers.length} 标记 + ${payload.texts.length} 文字（${isJson ? 'JSON' : 'CSV'}）`;
}

function pickPointsFile() {
  if (pointsFileInput.value) pointsFileInput.value.click();
}

async function onPointsFileChosen(event) {
  const file = event.target && event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file) return;
  pointsIoMsg.value = '';
  try {
    const raw = await file.text();
    const r = parseAreaPoints(raw, { idPrefix: 'imp-' });
    if (!r.ok) {
      pointsIoPreview.value = { ok: false, errors: r.errors, counts: r.counts, sample: [] };
      pointsIoMsgErr.value = true;
      return;
    }
    const sample = r.markers.slice(0, 3).map(m => m.name)
      .concat(r.texts.slice(0, 3).map(t => t.text));
    pointsIoPreview.value = { ok: true, errors: [], counts: r.counts, sample, parsed: r };
    pointsIoMsgErr.value = false;
  } catch (e) {
    pointsIoPreview.value = { ok: false, errors: [e && e.message ? e.message : String(e)], counts: { markers: 0, texts: 0 }, sample: [] };
    pointsIoMsgErr.value = true;
  }
}

function confirmPointsImport() {
  const p = pointsIoPreview.value;
  if (!p || !p.ok || !p.parsed || store.isReadOnly) return;
  const area = props.areaNode;
  if (!area) return;
  const ok = store.appendAreaPoints(area.id, {
    markers: p.parsed.markers,
    texts: p.parsed.texts,
    label: `导入地点表（${p.parsed.counts.markers} 标记 / ${p.parsed.counts.texts} 文字）`,
  });
  pointsIoPreview.value = null;
  pointsIoMsgErr.value = !ok;
  pointsIoMsg.value = ok
    ? `已导入 ${p.parsed.counts.markers} 标记 + ${p.parsed.counts.texts} 文字（一条撤销可撤回）`
    : '导入失败（未写入）';
}

function applyCityBase() {
  const area = props.areaNode;
  if (!area || cityBaseBusy.value) return;
  if (store.isReadOnly) {
    setSettlementMsg(store.readOnlyReason || '当前只读，不能生成底稿', true);
    return;
  }
  const extent = Math.max(100, Math.round(Number(cityBaseParams.extent) || CITY_BASE_DEFAULT_EXTENT));
  const roadSep = Math.max(20, Math.round(Number(cityBaseParams.roadSep) || CITY_BASE_DEFAULT_ROADSEP));
  const pop = Math.min(1, Math.max(0.15, Number(cityBaseParams.pop) || CITY_BASE_DEFAULT_POP));
  const era = ['stone', 'earth', 'ruin', 'open'].includes(cityBaseParams.era) ? cityBaseParams.era : CITY_BASE_DEFAULT_ERA;
  const seed = String(cityBaseParams.seed || '').trim() || String(area.id || area.name || 'city');
  const prevCity = (store.areaZones[area.id] || []).filter((z) => isCityDocLayer(z));
  if (prevCity.length && !confirm(`将替换上次生成的城市街区（${prevCity.length} 块）与街道（你手画的区域/道路保留），继续吗？`)) return;
  cityBaseBusy.value = true;
  try {
    const coord = area.coordinate;
    const anchor = coord && Number.isFinite(coord.x) && Number.isFinite(coord.y)
      ? { x: coord.x, y: coord.y } : { x: 0, y: 0 };
    const doc = generateCityDoc({
      id: area.id || 'city',
      name: area.name || '',
      seed,
      extent,
      roadSep,
      pop,
      era,
    });
    const out = cityDocToArea(doc, { anchor });
    const ok = store.replaceAreaCityBase(area.id, out);
    if (!ok) { setSettlementMsg('生成城市底稿失败（未写入）', true); return; }
    // 底稿静态层：生成完就烘一次位图锁死（浏览模式只用这张图，不再留 cityDoc 数组）
    bakeCityBase(area.id, doc, anchor);
    cityBaseParamStore[cityBaseAreaId.value || String(area.id || '')] = { extent, roadSep, pop, era, seed };
    cityBaseOpen.value = false;
    const riverN = ((doc.layers.water && doc.layers.water.rivers) || []).length;
    setSettlementMsg(`已生成城市底稿：${out.zones.length} 街区 / ${out.routes.length} 道路${riverN ? ` / ${riverN} 条河` : ''} / ${out.markers.length} 地点（含 POI）/ ${out.texts.length} 地名`);
  } catch (e) {
    setSettlementMsg(`生成城市底稿出错：${(e && e.message) || e}`, true);
  } finally {
    cityBaseBusy.value = false;
  }
}

async function exportSettlement() {
  if (settlementBusy.value) return;
  const name = props.areaNode?.name || '聚落';
  if (!settlementBuildingCount.value) {
    setSettlementMsg('这个区域还没有建筑，先在地图上放几栋再出图', true);
    return;
  }
  settlementBusy.value = true;
  setSettlementMsg('正在出鸟瞰图…');
  // 让浏览器先把“出图中…”画出来（渲染要几百毫秒，否则用户以为按钮没反应）
  await new Promise((r) => setTimeout(r, 30));
  try {
    // 排障/演练口（只读，不写任何数据）：出对照图用，证明道路与体块真的画上去了
    const over = (typeof window !== 'undefined' && window.__SITIAN_SETTLEMENT_OPTS__) || {};
    const out = await renderSettlementPng({
      name,
      places: areaPlaces.value,
      routes: areaRoutes.value,
      interiorData: store.interiorData,
      preset: settlementPreset.value,
      opts: over,
    });
    if (out && out.empty) {
      setSettlementMsg(out.reason || '这个区域里没有可画的东西', true);
      return;
    }
    const api = window.sitianAPI;
    if (!api || !api.saveExportFile) throw new Error('当前环境不支持导出（缺少保存通道）');
    const fileName = `${name}-聚落鸟瞰.png`.replace(/[\/:*?"<>|]/g, '_');
    const r = await api.saveExportFile({ dataUrl: out.dataUrl, defaultName: fileName });
    if (r && r.success) {
      setSettlementMsg(`已导出 ${out.width}×${out.height}：${(r.path || fileName).split(/[\/]/).pop()}`);
    } else if (r && r.canceled) {
      setSettlementMsg('');
    } else {
      setSettlementMsg(`导出失败：${(r && r.error) || '未知原因'}`, true);
    }
  } catch (e) {
    setSettlementMsg(`出图失败：${e && e.message ? e.message : String(e)}`, true);
  } finally {
    settlementBusy.value = false;
  }
}

// ===== Canvas Renderer =====
// 世界坐标视口（批次C2）：各绘制循环裁剪用；canvas 未就绪时返回 null（不过滤）
function getViewport() {
  const cvs = canvas.value;
  if (!cvs) return null;
  const tl = renderer.screenToWorld(0, 0);
  const br = renderer.screenToWorld(cvs.clientWidth, cvs.clientHeight);
  return {
    minX: Math.min(tl.x, br.x), minY: Math.min(tl.y, br.y),
    maxX: Math.max(tl.x, br.x), maxY: Math.max(tl.y, br.y),
  };
}
// 背景渐变缓存（批次C2）：仅画布尺寸变化时重建，平移/缩放复用同一 gradient 对象
let _bgGradient = { key: '', grad: null };

const renderer = useCanvasRenderer(canvas, {
  onRender: (ctx, w, h) => {
    // 背景（城镇尺度：调亮的深蓝渐变）
    const bgKey = w + 'x' + h;
    if (_bgGradient.key !== bgKey || !_bgGradient.grad) {
      const bg = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.7);
      bg.addColorStop(0, '#2a2a4a');
      bg.addColorStop(1, '#1e2a4a');
      _bgGradient = { key: bgKey, grad: bg };
    }
    ctx.fillStyle = _bgGradient.grad;
    ctx.fillRect(0, 0, w, h);

    // 参考图底图（最底层，地形之下）
    if (editMode.value) {
      drawReferenceImage(ctx);
    }

    // 网格（编辑模式开启时显示）
    if (editMode.value && gridSnapEnabled.value) {
      drawGrid(ctx, w, h);
    }

    const vp = getViewport();

    // 行星地形底稿（最底层：参考图之下、zone 之上；只画视口内单元）
    drawTerrainBase(ctx, vp);

    // 城市底稿静态层（S1=A）：浏览模式一次 drawImage；编辑模式不画（改画可编辑对象）
    if (cityBaseCheck) { cityBaseCheck = false; validateCityBase(); }
    cityBakedThisFrame = drawCityBaked(ctx, vp);

    // 建筑占地的帧缓存：一帧内的绘制与命中复用同一份结果
    _fpCache.clear();

    // 绘制区域多边形
    drawZones(ctx, vp);

    // 绘制道路
    drawRoutes(ctx, vp);

    // 绘制子节点
    drawNodes(ctx, vp);

    // 绘制标记
    drawMarkers(ctx, vp);

    // 绘制文本
    drawTexts(ctx, vp);

    // 绘制区域绘制中的草稿
    if (isDrawingZone.value && (zoneDraftPoints.value.length > 0 || zoneStrokePoints.value.length > 0)) {
      if (zoneBrushMode.value) drawZoneBrushPreview(ctx);
      else drawZoneDraft(ctx);
    }

    // 绘制道路草稿
    if (interactionMode.value === 'route' && routeDraftPoints.value.length > 0) {
      drawRouteDraft(ctx);
    }

    // 绘制定位高亮
    if (focusHighlightNode.value) {
      drawFocusHighlight(ctx, focusHighlightNode.value);
    }

    // 检索跳转高亮（POI / 地标 / 地名，屏幕恒定圈）
    if (focusHighlightPoint.value) drawFocusPoint(ctx, focusHighlightPoint.value);

    // 绘制校准点
    if (calibrationPoints.value.length > 0) {
      calibrationPoints.value.forEach((p, idx) => {
        ctx.save();
        ctx.strokeStyle = '#FFD700';
        ctx.fillStyle = 'rgba(255, 215, 0, 0.3)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(p.x - 12, p.y);
        ctx.lineTo(p.x + 12, p.y);
        ctx.moveTo(p.x, p.y - 12);
        ctx.lineTo(p.x, p.y + 12);
        ctx.stroke();
        ctx.font = canvasFont(12, { bold: true });
        ctx.fillStyle = '#FFD700';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`P${idx + 1}`, p.x + 10, p.y - 10);
        ctx.restore();
      });
    }

    // 指北针（右上角，固定位置）
    if (compassVisible.value) {
      const vt = renderer.getViewTransform();
      const cvs = canvas.value;
      const centerX = cvs.clientWidth / 2 + vt.x;
      const centerY = cvs.clientHeight / 2 + vt.y;
      const worldRight = (cvs.clientWidth - centerX) / vt.scale;
      const worldTop = -centerY / vt.scale;
      
      const compassX = worldRight - 30;
      const compassY = worldTop + 35;
      const compassR = 18;
      ctx.save();
      ctx.fillStyle = 'rgba(10, 14, 24, 0.75)';
      ctx.strokeStyle = 'rgba(120, 160, 190, 0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(compassX, compassY, compassR + 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.font = canvasFont(10, { bold: true });
      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('N', compassX, compassY - compassR + 6);
      ctx.fillText('S', compassX, compassY + compassR - 6);
      ctx.fillText('E', compassX + compassR - 6, compassY);
      ctx.fillText('W', compassX - compassR + 6, compassY);
      ctx.fillStyle = '#f85149';
      ctx.beginPath();
      ctx.moveTo(compassX, compassY - compassR + 1);
      ctx.lineTo(compassX - 5, compassY);
      ctx.lineTo(compassX - 2, compassY);
      ctx.lineTo(compassX - 2, compassY + compassR - 2);
      ctx.lineTo(compassX + 2, compassY + compassR - 2);
      ctx.lineTo(compassX + 2, compassY);
      ctx.lineTo(compassX + 5, compassY);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(226, 232, 240, 0.5)';
      ctx.beginPath();
      ctx.moveTo(compassX, compassY + compassR - 1);
      ctx.lineTo(compassX - 3, compassY + compassR - 6);
      ctx.lineTo(compassX + 3, compassY + compassR - 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 比例尺（右下角，固定位置）
    if (scaleBarVisible.value) {
      const vt = renderer.getViewTransform();
      const cvs = canvas.value;
      const centerX = cvs.clientWidth / 2 + vt.x;
      const centerY = cvs.clientHeight / 2 + vt.y;
      const worldRight = (cvs.clientWidth - centerX) / vt.scale;
      const worldBottom = (cvs.clientHeight - centerY) / vt.scale;
      
      const scaleX = worldRight - 120;
      const scaleY = worldBottom - 18;
      const targetPx = 80;
      const worldStep = niceStepArea(targetPx / (cvs.clientWidth / (worldRight - (-centerX / vt.scale))));
      const barPx = worldStep * (cvs.clientWidth / (worldRight - (-centerX / vt.scale)));
      ctx.save();
      ctx.fillStyle = 'rgba(10, 14, 24, 0.75)';
      ctx.fillRect(scaleX - 10, scaleY - 14, barPx + 20, 28);
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(scaleX, scaleY);
      ctx.lineTo(scaleX + barPx, scaleY);
      ctx.moveTo(scaleX, scaleY - 5);
      ctx.lineTo(scaleX, scaleY + 5);
      ctx.moveTo(scaleX + barPx, scaleY - 5);
      ctx.lineTo(scaleX + barPx, scaleY + 5);
      ctx.stroke();
      ctx.font = canvasFont(11);
      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const scaleLabel = worldStep >= 1000 ? (worldStep / 1000) + 'km' : worldStep + 'm';
      ctx.fillText(scaleLabel, scaleX + barPx / 2, scaleY + 8);
      ctx.restore();
    }
  },
  onDragStart: handleDragStart,
  onDragMove: handleDragMove,
  onDragEnd: handleDragEnd,
  onPointerMove: (wx, wy) => {
    // E11: 状态栏坐标/缩放（每次鼠标移动，rAF 节流）
    setStatusThrottled({
      mouseWorld: { x: wx, y: wy },
      zoom: renderer.viewTransform.scale * 100,
      selectionCount: selectedNodeIds.value.length,
    });
  },
  onHitTest: hitTest,
  onClick: (hit, wx, wy) => {
    if (calibrationMode.value && handleCalibrationClick(wx, wy)) return;
    handleCanvasClick(hit, wx, wy);
  },
  onBoxSelect: handleBoxSelect,
  onWheel: handleWheel,
  onDblClick: handleDblClick,
  interactionMode: interactionMode,
});

function handleDblClick(hit, worldX, worldY) {
  // 道路绘制模式：双击完成
  if (interactionMode.value === 'route' && routeDraftPoints.value.length >= 2) {
    finishRouteDraft();
    return;
  }
  if (hit && hit.layer === 'building') {
    store.selectBuilding(hit);
  } else if (hit && (['city', 'town', 'village'].includes(hit.layer) || hasChildNodesCheck(hit))) {
    // 2026-12-27：城市/城镇/村落节点（无论有没有子节点）双击即进它的专属城市画布
    store.selectArea(hit);
  }
}

function hasChildNodesCheck(node) {
  return store.nodes.some(n => n.parentId === node.id);
}

// ===== 定位高亮 =====
function showFocusHighlight(node) {
  focusHighlightNode.value = node;
  if (focusHighlightTimer.value) clearTimeout(focusHighlightTimer.value);
  focusHighlightTimer.value = setTimeout(() => {
    focusHighlightNode.value = null;
    renderer.requestRender();
  }, 2000);
  renderer.requestRender();
}

function drawFocusHighlight(ctx, node) {
  const x = node.coordinate?.x || 0;
  const y = node.coordinate?.y || 0;
  const time = Date.now() / 1000;
  const pulse = Math.sin(time * 4) * 0.5 + 0.5;

  // 外层脉冲光圈
  ctx.save();
  ctx.strokeStyle = '#FFD700';
  ctx.lineWidth = 3;
  ctx.shadowColor = '#FFD700';
  ctx.shadowBlur = 10 + pulse * 10;
  ctx.beginPath();
  ctx.arc(x, y, 18 + pulse * 8, 0, Math.PI * 2);
  ctx.stroke();

  // 内层实心高亮
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(255, 215, 0, 0.3)';
  ctx.beginPath();
  ctx.arc(x, y, 14, 0, Math.PI * 2);
  ctx.fill();

  // 十字标记
  ctx.strokeStyle = '#FFD700';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - 22, y);
  ctx.lineTo(x - 10, y);
  ctx.moveTo(x + 10, y);
  ctx.lineTo(x + 22, y);
  ctx.moveTo(x, y - 22);
  ctx.lineTo(x, y - 10);
  ctx.moveTo(x, y + 10);
  ctx.lineTo(x, y + 22);
  ctx.stroke();
  ctx.restore();
}

// ===== 参考图绘制 =====
function drawReferenceImage(ctx) {
  const refs = referenceImages.value;
  if (!refs || refs.length === 0) return;
  
  refs.forEach((refImg) => {
    if (!refImg || !refImg.dataUrl) return;
    const img = refImageObjs[refImg.id];
    if (!img) return;
    
    const w = (refImg.width || img.width) * (refImg.scale || 1);
    const h = (refImg.height || img.height) * (refImg.scale || 1);
    const rot = (refImg.rotation || 0) % 4;
    const flipH = !!refImg.flipH;
    const cx = refImg.offsetX;
    const cy = refImg.offsetY;
    const drawW = rot % 2 === 0 ? w : h;
    const drawH = rot % 2 === 0 ? h : w;
    
    ctx.save();
    ctx.globalAlpha = refImg.opacity ?? 0.5;
    ctx.translate(cx, cy);
    ctx.rotate(rot * Math.PI / 2);
    if (flipH) ctx.scale(-1, 1);
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();
  });
}

// ===== 参考图操作 =====
watch(referenceImages, (list) => {
  if (activeRefIndex.value >= list.length) {
    activeRefIndex.value = Math.max(0, list.length - 1);
  }
  list.forEach(ref => {
    if (ref.dataUrl && refImageObjs[ref.id]?.src !== ref.dataUrl) {
      const img = new Image();
      img.onload = () => { refImageObjs[ref.id] = img; renderer.requestRender(); };
      img.src = ref.dataUrl;
    }
  });
}, { deep: true, immediate: true });

async function importReferenceImage() {
  if (!props.areaNode) return;
  refImageLoading.value = true;
  try {
    const result = await window.sitianAPI.selectReferenceImage();
    if (result?.success && result.dataUrl) {
      const img = new Image();
      img.onload = () => {
        const scale = 500 / img.width;
        const cx = renderer.getViewTransform();
        const center = { x: -cx.x / cx.scale, y: -cx.y / cx.scale };
        const list = referenceImages.value || [];
        const refImage = {
          id: `ref_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
          name: `底图 ${list.length + 1}`,
          dataUrl: result.dataUrl,
          opacity: refOpacity.value,
          locked: false,
          offsetX: center.x,
          offsetY: center.y,
          scale,
          width: img.width,
          height: img.height,
        };
        store.updateAreaReferenceImage(props.areaNode.id, refImage);
        activeRefIndex.value = (referenceImages.value || []).length - 1;
        refImageObjs[refImage.id] = img;
        refImageLoading.value = false;
      };
      img.onerror = () => { refImageLoading.value = false; };
      img.src = result.dataUrl;
    } else {
      refImageLoading.value = false;
    }
  } catch (e) {
    refImageLoading.value = false;
  }
}

function updateRefOpacity() {
  if (!referenceImage.value) return;
  store.updateAreaReferenceImage(props.areaNode.id, {
    ...referenceImage.value,
    opacity: refOpacity.value,
  });
}

function updateRefScale() {
  if (!referenceImage.value) return;
  store.updateAreaReferenceImage(props.areaNode.id, {
    ...referenceImage.value,
    scale: refScale.value,
  });
}

function rotateRefImage() {
  if (!referenceImage.value) return;
  store.updateAreaReferenceImage(props.areaNode.id, {
    ...referenceImage.value,
    rotation: ((referenceImage.value.rotation || 0) + 1) % 4,
  });
}

function flipRefImageH() {
  if (!referenceImage.value) return;
  store.updateAreaReferenceImage(props.areaNode.id, {
    ...referenceImage.value,
    flipH: !referenceImage.value.flipH,
  });
}

function toggleRefLocked() {
  if (!referenceImage.value) return;
  store.updateAreaReferenceImage(props.areaNode.id, {
    ...referenceImage.value,
    locked: !referenceImage.value.locked,
  });
  if (referenceImage.value.locked) refDragMode.value = false;
}

function removeReferenceImage() {
  const ref = referenceImage.value;
  if (!ref) return;
  store.removeAreaReferenceImage(props.areaNode.id, ref.id);
  delete refImageObjs[ref.id];
  refDragMode.value = false;
}

function removeRefListItem(idx) {
  const ref = referenceImages.value[idx];
  if (!ref) return;
  store.removeAreaReferenceImage(props.areaNode.id, ref.id);
  delete refImageObjs[ref.id];
  if (activeRefIndex.value >= referenceImages.value.length) {
    activeRefIndex.value = Math.max(0, referenceImages.value.length - 1);
  }
  refDragMode.value = false;
}

// ===== 两点校准 =====
function startCalibration() {
  if (!referenceImage.value) return;
  calibrationMode.value = !calibrationMode.value;
  calibrationPoints.value = [];
}

function handleCalibrationClick(worldX, worldY) {
  if (!calibrationMode.value) return false;
  calibrationPoints.value.push({ x: worldX, y: worldY });
  renderer.requestRender();
  if (calibrationPoints.value.length >= 2) {
    const p1 = calibrationPoints.value[0];
    const p2 = calibrationPoints.value[1];
    const dist = Math.hypot(p1.x - p2.x, p1.y - p2.y);
    const targetPxPerKm = 100;
    const targetScale = (calibrationDist.value * targetPxPerKm) / dist;
    const ref = referenceImage.value;
    const oldScale = ref.scale || 1;
    const newScale = oldScale * targetScale;
    const midWorldX = (p1.x + p2.x) / 2;
    const midWorldY = (p1.y + p2.y) / 2;
    const oldCx = ref.offsetX;
    const oldCy = ref.offsetY;
    store.updateAreaReferenceImage(props.areaNode.id, {
      ...ref,
      scale: newScale,
      offsetX: oldCx + (midWorldX - oldCx) * (1 - targetScale),
      offsetY: oldCy + (midWorldY - oldCy) * (1 - targetScale),
      ppm: targetPxPerKm,
      calibrated: true,
    });
    calibrationMode.value = false;
    calibrationPoints.value = [];
  }
  return true;
}

// ===== 绘制函数 =====
// 行星地形底稿：按视口裁切出的单元 → 1 格 1 像素的离屏小图 → drawImage 一次放大到世界坐标。
// ⚠️ onRender 之前 renderer 已 ctx.translate(w/2+vt.x) + ctx.scale(vt.scale)（useCanvasRenderer 226-228），
//    所以这里**直接用世界坐标**，不能再手动变换（否则二次变换画到画布外）。
// 只画可见格（裁切层保证），不重采样（小图 1 格 1px，放大用浏览器双线性平滑，不伪造更高精度）。
// 🔴 2026-12-23：**不许**逐格半透明 `fillRect(x, y, size+1, size+1)` —— 接缝重叠 1 单位、
//    globalAlpha 0.85 叠两遍，整片地形亮出一张 14.4 单位的格栅（暮雨：格栅是万恶之源）。
//    同 CITY 原型 HANDOFF §6.30 的坑；解法同原型 drawRelief：低分辨率小图 → drawImage。
// 2026-12-25 性能：cropPlanetTerrain 已改空间索引 O(可见格)；这里再加“按视口键缓存 tile”——
// 同机位重绘（脏矩形/选中变化）零裁切、零离屏重建，只有一次 drawImage；来回平移复用最近 6 张瓦片。
const _terrainTiles = typeof WeakMap === 'function' ? new WeakMap() : null;
let _terrainTile = { key: '', hm: null, canvas: null, minX: 0, minY: 0, w: 0, h: 0, cells: null };
const TERRAIN_TILE_LRU = 6;

function drawTerrainBase(ctx, vp) {
  const hm = terrainHeightmap.value;
  if (!showTerrainBase.value || !vp || !hm) return;
  const pad = 1;
  const size = hm.grid && hm.grid.spacing;
  // 视口键先按 spacing 量化：同机位轻微抖动不触发裁切
  const vkey = size > 0
    ? Math.floor((vp.minX - pad) / size) + ',' + Math.floor((vp.minY - pad) / size) + ','
      + Math.ceil((vp.maxX + pad) / size) + ',' + Math.ceil((vp.maxY + pad) / size)
    : '';
  let cached = _terrainTile.hm === hm && _terrainTile.key === vkey ? _terrainTile : null;
  let r = null;
  if (!cached) {
    r = cropPlanetTerrain(hm, vp, { padding: pad });
    if (!r.cells.length) return;
    const tileMap = _terrainTiles ? (_terrainTiles.get(hm) || (() => {
      const m = new Map(); _terrainTiles.set(hm, m); return m;
    })()) : null;
    const hit = tileMap && tileMap.get(vkey);
    if (hit) {
      tileMap.delete(vkey); tileMap.set(vkey, hit); // LRU 提最近
      cached = hit;
    } else {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const c of r.cells) {
        if (c.x < minX) minX = c.x;
        if (c.y < minY) minY = c.y;
        if (c.x > maxX) maxX = c.x;
        if (c.y > maxY) maxY = c.y;
      }
      const cols = Math.max(1, Math.round((maxX - minX) / size) + 1);
      const rows = Math.max(1, Math.round((maxY - minY) / size) + 1);
      cached = { key: vkey, hm, cells: r.cells, minX, minY, w: cols * size, h: rows * size, canvas: null, cols, rows };
      if (tileMap) {
        tileMap.set(vkey, cached);
        while (tileMap.size > TERRAIN_TILE_LRU) tileMap.delete(tileMap.keys().next().value);
      }
    }
    _terrainTile = cached;
  }
  ctx.save();
  ctx.globalAlpha = 0.85;
  try {
    if (!cached.canvas) {
      const cols = cached.cols, rows = cached.rows;
      const off = document.createElement('canvas');
      off.width = cols;
      off.height = rows;
      const octx = off.getContext('2d');
      for (const c of cached.cells) {
        const ix = Math.round((c.x - cached.minX) / size);
        const iy = Math.round((c.y - cached.minY) / size);
        if (ix < 0 || iy < 0 || ix >= cached.cols || iy >= cached.rows) continue;
        octx.fillStyle = c.color;
        octx.fillRect(ix, iy, 1, 1);
      }
      cached.canvas = off;
      cached.cells = null; // 烘完释放单元数组
    }
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(cached.canvas, cached.minX, cached.minY, cached.w, cached.h);
  } catch (_) {
    // 假 ctx（探针没有 document.createElement('canvas')/drawImage）：退回逐格、不重叠
    const cells = cached.cells || (r && r.cells) || [];
    for (const c of cells) {
      ctx.fillStyle = c.color;
      ctx.fillRect(c.x, c.y, c.size, c.size);
    }
  }
  ctx.restore();
}

function drawGrid(ctx, w, h) {
  const vt = renderer.getViewTransform();
  const cvs = canvas.value;
  const centerX = cvs.clientWidth / 2 + vt.x;
  const centerY = cvs.clientHeight / 2 + vt.y;
  const worldLeft = -centerX / vt.scale;
  const worldTop = -centerY / vt.scale;
  const worldRight = (cvs.clientWidth - centerX) / vt.scale;
  const worldBottom = (cvs.clientHeight - centerY) / vt.scale;

  const step = gridSize.value;
  const startX = Math.floor(worldLeft / step) * step;
  const startY = Math.floor(worldTop / step) * step;

  // 网格线
  ctx.strokeStyle = 'rgba(150, 180, 200, 0.18)';
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  for (let x = startX; x <= worldRight; x += step) {
    const sx = (x - worldLeft) * vt.scale;
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, cvs.clientHeight);
  }
  for (let y = startY; y <= worldBottom; y += step) {
    const sy = (y - worldTop) * vt.scale;
    ctx.moveTo(0, sy);
    ctx.lineTo(cvs.clientWidth, sy);
  }
  ctx.stroke();
  
  // 坐标轴（0 线）加粗
  ctx.strokeStyle = 'rgba(150, 180, 200, 0.4)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, worldBottom);
  ctx.moveTo(0, 0);
  ctx.lineTo(worldRight, 0);
  ctx.stroke();
  
  // 网格标签（每 1000 单位或每 step 标注一次，避免拥挤）
  const labelEvery = step >= 1000 ? step : Math.max(1000, Math.ceil(1000 / step) * step);
  ctx.font = canvasFont(10);
  ctx.fillStyle = 'rgba(150, 180, 200, 0.7)';
  for (let x = startX; x <= worldRight; x += step) {
    if (x !== 0 && x % labelEvery === 0) {
      const sx = (x - worldLeft) * vt.scale;
      const label = x >= 1000 ? (x / 1000) + 'km' : x + 'm';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(label, sx, 2);
    }
  }
  for (let y = startY; y <= worldBottom; y += step) {
    if (y !== 0 && y % labelEvery === 0) {
      const sy = (y - worldTop) * vt.scale;
      const label = y >= 1000 ? (y / 1000) + 'km' : y + 'm';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 2, sy);
    }
  }
}

// ===== 建筑符号（2026-11-15）=====
// 一帧内 drawNodes 与 hitTest 会重复问同一栋楼，缓存一帧；onRender 开头清空。
// 不做跨帧缓存：楼层数据改了（改墙、加层）没有任何可靠变更信号，宁可每帧重算
// —— 凸包对一栋楼是常数级，几十栋也就十万次乘加。
let _fpCache = new Map();

/** 楼层的占地（世界 = 建筑内部局部 cm 坐标，不是地图坐标） */
function footprintFor(node) {
  // A21（2026-11-16）：节点上另有 `node.footprint = { w, h, area, stamp }` —— 那是**尺寸**
  // （给信息条 / 3D / 统计用）。画符号要的是整圈轮廓（ring / polygons / rect / bbox），
  // 尺寸给不出来，所以这里照旧从墙算，别拿字段去顶替（顶替的结果是只剩一个方框）。
  if (!node || node.layer !== 'building') return null;
  if (_fpCache.has(node.id)) return _fpCache.get(node.id);
  const data = store.interiorData && store.interiorData[node.id];
  const floors = (data && data.floors) || null;
  const fp = floors && floors.length ? buildFootprint(floors) : null;
  _fpCache.set(node.id, fp);
  return fp;
}

// 符号长边的目标屏幕尺寸（px）。下限保证缩远时还看得出是栋房子，
// 上限防止拉近后一栋民居盖住半个区域。
const SYMBOL_MIN_PX = 34;
const SYMBOL_MAX_PX = 220;

/**
 * 建筑符号在地图上的落位。
 *
 * 🔴 两处坐标系换算，缺一个就会画错：
 *
 * ① **位置**：楼层里的墙是"建筑内部局部坐标"（从 0,0 起，单位 cm），地图节点只有一个世界坐标。
 *    所以要把占地的**中心**平移到节点位置，否则所有建筑都画到地图原点。
 *
 * ② **尺寸**：地图单位与 cm 之间**没有任何比例关系**（节点只是一个点）。
 *    按真实 cm 画，一栋 900cm 的房子会比整个区域还大。所以符号按"屏幕像素"定尺寸：
 *    缩远时恒定 34px（看得出是建筑），拉近时按真实比例放大（最多 220px），
 *    这样"大房子比小房子大"仍然成立，但不会失控。
 *
 * @param {object} node
 * @param {number} zNow 地图的 px per 世界单位
 */
function buildingSymbolOf(node, zNow) {
  const fp = footprintFor(node);
  if (!fp) return null;
  const z = Math.max(0.0001, zNow || 1);
  const long = Math.max(1, fp.rect.long);
  // 按真实比例换算出来的屏幕长边，再夹到 [MIN, MAX]
  const naturalPx = long * z;
  const targetPx = Math.min(SYMBOL_MAX_PX, Math.max(SYMBOL_MIN_PX, naturalPx));
  // k = 目标屏幕像素 / 真实屏幕像素 —— 画的时候 ctx.scale(k) 即可
  const k = targetPx / naturalPx;

  const cx = (fp.bbox.minX + fp.bbox.maxX) / 2;
  const cy = (fp.bbox.minY + fp.bbox.maxY) / 2;
  const nx = node.coordinate?.x || 0;
  const ny = node.coordinate?.y || 0;

  // 屏幕上的半宽 = bbox半宽 × z × k；换算回世界单位再除 z → 就是 bbox半宽 × k。
  // （第一版多除了一次 z，命中框只有该有的一半大）
  const halfW = ((fp.bbox.maxX - fp.bbox.minX) / 2) * k;
  const halfH = ((fp.bbox.maxY - fp.bbox.minY) / 2) * k;

  return {
    fp,
    k,
    cx,
    cy,
    nx,
    ny,
    // 屏幕尺寸：世界宽 × z × k（同样差点漏掉 z）
    pxW: (fp.bbox.maxX - fp.bbox.minX) * z * k,
    pxH: (fp.bbox.maxY - fp.bbox.minY) * z * k,
    // 命中用的世界包围盒
    bbox: {
      minX: nx - halfW, maxX: nx + halfW,
      minY: ny - halfH, maxY: ny + halfH,
    },
  };
}

function drawNodes(ctx, vp) {
  const nodes = areaPlaces.value;
  const fast = renderer.isFastMode(); // 批次C2：拖拽中跳过光晕与名称标签
  const zNow0 = renderer.viewTransform.scale || 1;
  // 区域多城简版：先画城际路（城与最近邻相连），再逐城画简版
  const cityItems = [];
  for (const n of nodes) {
    if (!n || !CITY_OVERVIEW_LAYERS.includes(n.layer)) continue;
    const cx = n.coordinate?.x || 0, cy = n.coordinate?.y || 0;
    if (!pointInViewport(cx, cy, vp, 120)) continue;
    cityItems.push({ id: n.id, node: n, x: cx, y: cy, glyph: cityOverviewGlyph(n, cityParamsFor(n)) });
  }
  if (cityItems.length > 1 && !fast) {
    const pairs = intercityRoads(cityItems);
    for (const pr of pairs) drawIntercityRoad(ctx, pr, { scale: zNow0 });
  }
  nodes.forEach(node => {
    const x = node.coordinate?.x || 0;
    const y = node.coordinate?.y || 0;
    if (!pointInViewport(x, y, vp, 100)) return; // margin 覆盖标签与选中圈
    const isSelected = selectedNode.value?.id === node.id;
    const isMultiSelected = selectedNodeIds.value.includes(node.id);
    const isDraft = node.draft === true;
    // 叙事状态淡化（2026-09-24）：**降视觉权重，不隐藏、不删数据**。
    // 单选 / 多选时不淡化（你正在操作它 → “编辑优先于装饰”）。本函数无中途 return。
    const fade = fadedAlpha(node.status, { focused: isSelected || isMultiSelected });
    if (fade < 1) { ctx.save(); ctx.globalAlpha = fade; }
    const color = getNodeColor(node.layer);

    // 建筑：有楼层数据就画**占地符号**（一个圆点看不出这是栋多大的房子、朝哪边）
    const zNow = renderer.viewTransform.scale || 1;
    const sym = node.layer === 'building' ? buildingSymbolOf(node, zNow) : null;
    // 符号本身就是屏幕恒定的，只有拖拽中（fast）退回圆点省开销
    const useSymbol = !!(sym && !fast);
    // 城市/城镇/村落：画多城简版（不显示成普通圆点）
    const cityGlyph = CITY_OVERVIEW_LAYERS.includes(node.layer) && !fast
      ? cityOverviewGlyph(node, cityParamsFor(node)) : null;

    if (cityGlyph) {
      drawCityOverviewGlyph(ctx, cityGlyph, x, y, { scale: zNow, selected: isSelected || isMultiSelected, fast: false });
    } else if (useSymbol) {
      ctx.save();
      ctx.translate(sym.nx, sym.ny);
      ctx.scale(sym.k, sym.k);
      ctx.translate(-sym.cx, -sym.cy);
      drawBuildingSymbol(ctx, sym.fp, {
        // 线宽按"缩放后的像素密度"算：zNow × k 才是最终屏幕上的 px per cm
        zoom: zNow * sym.k,
        roof: 'hip',                                  // 四坡：缩小时四条斜脊最像"房子"
        selected: isSelected || isMultiSelected,
      });
      ctx.restore();
    } else {
      ctx.fillStyle = color;
      if (!fast) {
        ctx.shadowColor = color;
        ctx.shadowBlur = isSelected ? 12 : 6;
      }
      ctx.beginPath();
      ctx.arc(x, y, isSelected ? 8 : 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;

      if (isDraft) {
        ctx.strokeStyle = '#888888';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(x, y, 10, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (isSelected || isMultiSelected) {
        ctx.strokeStyle = isSelected ? '#FFD700' : '#58a6ff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, 12, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    if (!fast) {
      const label = node.displayName || node.name;
      if (label) {
        // 符号模式下标签挂到**占地底部**（否则会压在屋顶上）；城市简版标签挂在轮廓下方
        const ly = cityGlyph ? y + cityGlyph.r + 4 / zNow : (useSymbol ? sym.bbox.maxY + 6 / zNow : y + 12);
        // P0-2：节点标签按 layer 匹配样式预设（与行星地图同一套）
        drawStyledLabel(ctx, label, x, ly, getPresetForLayer(node.layer), {
          align: 'center',
          baseline: 'top',
          screenScale: renderer.viewTransform.scale,
        });
      }
    }

    if (fade < 1) ctx.restore();   // 与上面的 save 配对（叙事状态淡化）
  });
}

function drawFocusPoint(ctx, fp) {
  const sc = Math.max(0.01, renderer.viewTransform.scale || 0.01);
  const r = 22 / sc;
  ctx.save();
  ctx.strokeStyle = '#fde047';
  ctx.lineWidth = 3 / sc;
  ctx.beginPath();
  ctx.arc(fp.x, fp.y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
  ctx.lineWidth = 1.5 / sc;
  ctx.beginPath();
  ctx.arc(fp.x, fp.y, r * 1.45, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawZones(ctx, vp) {
  const zones = areaZones.value;
  const fast = renderer.isFastMode();
  zones.forEach(zone => {
    if (!zone.points || zone.points.length < 3) return;
    if (cityBakedThisFrame && isCityDocLayer(zone)) return; // 浏览模式：底稿街区已在位图里
    if (!bboxInViewport(pointsBBox(zone.points), vp)) return; // 批次C2：视口外整块跳过
    const color = zone.color || '#FF6B6B';
    const isSelected = selectedZone.value?.id === zone.id;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(zone.points[0].x, zone.points[0].y);
    for (let i = 1; i < zone.points.length; i++) {
      ctx.lineTo(zone.points[i].x, zone.points[i].y);
    }
    ctx.closePath();

    ctx.fillStyle = color;
    ctx.globalAlpha = isSelected ? 0.35 : 0.18;
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.strokeStyle = color;
    ctx.lineWidth = isSelected ? 2.5 : 1.5;
    ctx.setLineDash(isSelected ? [] : [4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    // P2-1：选中区域画顶点手柄（屏幕尺寸恒定 → 按缩放折算回世界坐标）
    if (isSelected && !fast) {
      const hs = 4 / Math.max(0.01, renderer.viewTransform.scale);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = color;
      ctx.lineWidth = hs / 2;
      for (const p of zone.points) {
        ctx.beginPath();
        ctx.rect(p.x - hs, p.y - hs, hs * 2, hs * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    if (zone.name && !fast) {
      const cx = zone.points.reduce((s, p) => s + p.x, 0) / zone.points.length;
      const cy = zone.points.reduce((s, p) => s + p.y, 0) / zone.points.length;
      // P0-2：区域名走 region 预设（半透明大字 + 背景条）
      drawStyledLabel(ctx, zone.name, cx, cy, getPreset('region'), {
        align: 'center',
        baseline: 'middle',
        screenScale: renderer.viewTransform.scale,
      });
    }

    ctx.restore();
  });
}

function drawRoutes(ctx, vp) {
  const routes = areaRoutes.value;
  const fast = renderer.isFastMode(); // 批次C2：拖拽中跳过顶点圆与名称
  const scale = Math.max(0.01, renderer.viewTransform.scale || 0.01);
  routes.forEach(route => {
    if (!route.points || route.points.length < 2) return;
    if (cityBakedThisFrame && isCityDocLayer(route)) return; // 浏览模式：底稿道路已在位图里
    if (!bboxInViewport(pointsBBox(route.points), vp, 40)) return;
    const color = route.color || '#F39C12';
    const isSelected = selectedRoute.value?.id === route.id;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // 2026-12-23 选中高亮：底层白色光晕（屏幕宽度恒定），被选路线一眼可辨
    if (isSelected) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
      ctx.lineWidth = 12 / scale;
      if (route.dashed) ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(route.points[0].x, route.points[0].y);
      for (let i = 1; i < route.points.length; i++) {
        ctx.lineTo(route.points[i].x, route.points[i].y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    if (route.dashed) {
      ctx.setLineDash([6, 4]);
    }

    ctx.beginPath();
    ctx.moveTo(route.points[0].x, route.points[0].y);
    for (let i = 1; i < route.points.length; i++) {
      ctx.lineTo(route.points[i].x, route.points[i].y);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // 顶点圆合并为单次 fill（批次C2）：此前每顶点独立 beginPath+arc+fill
    // 2026-12-25：顶点圆点 = 编辑手柄，浏览模式不画（每帧省几千次 arc；浏览底稿走烘好的位图）
    if (!fast && editMode.value) {
      ctx.fillStyle = color;
      ctx.beginPath();
      route.points.forEach(p => {
        ctx.moveTo(p.x + 4, p.y);
        ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      });
      ctx.fill();
      // 选中路线：控制点画成白心圆点（拖=改线 / 点线=加点 / 点已有点=删点，提示见属性条）
      // 稠密折线按相邻间距封顶，避免低缩放下圆点糊成一条白链
      if (isSelected) {
        const src = route.points;
        ctx.strokeStyle = color;
        for (let i = 0; i < src.length; i++) {
          const p = src[i];
          let gap = Infinity;
          if (i > 0) gap = Math.min(gap, Math.hypot(p.x - src[i - 1].x, p.y - src[i - 1].y));
          if (i < src.length - 1) gap = Math.min(gap, Math.hypot(src[i + 1].x - p.x, src[i + 1].y - p.y));
          const hr = Math.min(5 / scale, Math.max(1.2 / scale, (Number.isFinite(gap) ? gap : 1e9) * 0.42));
          ctx.fillStyle = '#ffffff';
          ctx.lineWidth = Math.min(2 / scale, hr * 0.5);
          ctx.beginPath();
          ctx.arc(p.x, p.y, hr, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    }

    if (route.name && !fast) {
      const midIdx = Math.floor(route.points.length / 2);
      const mid = route.points[midIdx];
      drawStyledLabel(ctx, route.name, mid.x, mid.y - 8, getPreset('building'), {
        align: 'center',
        baseline: 'bottom',
        screenScale: renderer.viewTransform.scale,
      });
    }

    ctx.restore();
  });
}

function drawMarkers(ctx, vp) {
  const markers = areaMarkers.value;
  const fast = renderer.isFastMode(); // 批次C2：拖拽中 emoji 字形退化为色点
  // 2026-12-25 浏览模式 LOD：POI 数百个，全画黑底圆标会糊成一片 ——
  //   城市全景（sc<1.6）：POI 只画淡色小点做密度肌理，重点地标画完整图标；
  //   放大到 sc≥1.6 才画 POI 图标、sc≥2.2 才画 POI 名字。数据始终全量在容器里，可检索/跳转/导出。
  const browse = !editMode.value;
  const sc = renderer.viewTransform.scale || 1;
  const poiDot = browse && sc < 1.6;
  const hidePoiName = browse && sc < 2.2;
  const overview = browse && sc < 0.55;
  let lmLabelIdx = 0;
  markers.forEach(marker => {
    const x = marker.x;
    const y = marker.y;
    if (!pointInViewport(x, y, vp, 80)) return;
    const isPoi = marker.source === 'citydoc-poi';

    if (fast || (poiDot && isPoi) || (overview && marker.source === 'citydoc-landmark')) {
      ctx.fillStyle = fast ? '#FFD700'
        : (isPoi ? 'rgba(241,196,15,0.65)' : '#fde047');
      ctx.beginPath();
      ctx.arc(x, y, fast ? 5 : (overview && !isPoi ? 3.6 : 2.2), 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    // 浏览模式不用半透明黑大圆盘（几十个连成黑斑）；只给图标一点暗底衬保证白线条可读
    ctx.fillStyle = browse ? 'rgba(15, 23, 42, 0.38)' : 'rgba(0, 0, 0, 0.5)';
    ctx.beginPath();
    ctx.arc(x, y, browse ? 10 : 14, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    drawIconOrEmoji(ctx, marker.icon || 'map-pin', x, y, browse ? 12 : 16, '#FFFFFF');

    // 2026-12-23 选中高亮：外圈虚环（屏幕宽度恒定）
    if (selectedMarker.value?.id === marker.id) {
      const sc = Math.max(0.01, renderer.viewTransform.scale || 0.01);
      ctx.save();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5 / sc;
      ctx.setLineDash([6 / sc, 4 / sc]);
      ctx.beginPath();
      ctx.arc(x, y, 19, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 低缩放只给前 8 个重点地标标名字，避免城名/坊名/地标名互相压死
    const showLmName = marker.source === 'citydoc-landmark' ? (lmLabelIdx++ < 8 || sc >= 0.8) : true;
    if (marker.name && !(hidePoiName && isPoi) && showLmName) {
      drawStyledLabel(ctx, marker.name, x, y + 22, getPreset('building'), {
        align: 'center',
        baseline: 'top',
        screenScale: renderer.viewTransform.scale,
      });
    }
  });
}

function drawTexts(ctx, vp) {
  const texts = areaTexts.value;
  const fast = renderer.isFastMode(); // 批次C2：拖拽中跳过描边（3 倍文字成本），保留正文
  const browse = !editMode.value;
  const sc = renderer.viewTransform.scale || 1;
  texts.forEach(label => {
    const x = label.x;
    const y = label.y;
    if (!pointInViewport(x, y, vp, 300)) return; // margin 覆盖长文本
    // 浏览模式地名 LOD：POI 小字只在放大时画，避免城市全景文字糊死
    if (browse && label.kind === 'poi' && sc < 2.0) return;
    // P0-2：浮动文本走 custom 预设（与行星地图一致），单条 color/fontSize 作为覆盖
    const preset = getPreset(label.presetKey || 'custom');
    const style = {
      ...preset,
      color: label.color || preset.color,
      fontSize: label.fontSize || preset.fontSize,
    };
    // 批次C2：拖拽中跳过描边（3 倍文字成本），保留正文
    if (fast) style.stroke = { enabled: false, color: '#000000', width: 1 };

    // 2026-12-23 选中高亮：估算包围盒（CJK 1em / 其余 0.56em，口径在 utils/areaHit.js）
    if (selectedText.value?.id === label.id && !fast) {
      const sc = Math.max(0.01, renderer.viewTransform.scale || 0.01);
      const fz = Number(style.fontSize) || 16;
      const bw = estimateTextWidth(label.text || '', fz) + 10 / sc;
      const bh = fz * 1.2 + 6 / sc;
      ctx.save();
      ctx.fillStyle = 'rgba(255, 215, 0, 0.12)';
      ctx.strokeStyle = '#FFD700';
      ctx.lineWidth = 1.5 / sc;
      ctx.setLineDash([5 / sc, 4 / sc]);
      ctx.fillRect(x - bw / 2, y - bh / 2, bw, bh);
      ctx.strokeRect(x - bw / 2, y - bh / 2, bw, bh);
      ctx.restore();
    }

    drawStyledLabel(ctx, label.text, x, y, style, {
      align: 'center',
      baseline: 'middle',
      screenScale: renderer.viewTransform.scale,
    });
  });
}

function drawZoneDraft(ctx) {
  if (zoneDraftPoints.value.length < 2) return;
  ctx.strokeStyle = zoneColor.value;
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(zoneDraftPoints.value[0].x, zoneDraftPoints.value[0].y);
  for (let i = 1; i < zoneDraftPoints.value.length; i++) {
    ctx.lineTo(zoneDraftPoints.value[i].x, zoneDraftPoints.value[i].y);
  }
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawZoneBrushPreview(ctx) {
  // R5-2：涂抹预览——沿落点画虚线圆（真实生效范围 = 半径）
  const r = Math.max(10, zoneBrushSize.value / 2);
  ctx.strokeStyle = zoneColor.value;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([3, 3]);
  for (const p of zoneStrokePoints.value) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
}

function drawRouteDraft(ctx) {
  if (routeDraftPoints.value.length < 1) return;
  ctx.strokeStyle = routeColor.value;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  if (routeDashed.value) {
    ctx.setLineDash([6, 4]);
  }

  ctx.beginPath();
  ctx.moveTo(routeDraftPoints.value[0].x, routeDraftPoints.value[0].y);
  for (let i = 1; i < routeDraftPoints.value.length; i++) {
    ctx.lineTo(routeDraftPoints.value[i].x, routeDraftPoints.value[i].y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  routeDraftPoints.value.forEach(p => {
    ctx.fillStyle = routeColor.value;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
    ctx.fill();
  });
}

function getNodeColor(layer) {
  const colors = {
    facility: '#4ECDC4',
    location: '#45B7D1',
    building: '#96CEB4',
    city: '#FFD93D',
    town: '#FF8C42',
    village: '#98D8C8',
  };
  return colors[layer] || '#95A5A6';
}

// ===== 拖拽状态 =====
const dragStartPos = ref(null);
const dragStartNodePos = ref(null);
const isDraggingNode = ref(false);
const multiDragStartMap = ref(null);

// ===== 交互 =====
function handleDragStart(wx, wy, button, shiftKey, ctrlKey, panTry) {
  if (interactionMode.value === 'add_place') {
    return false;
  }

  if (interactionMode.value === 'building') {
    return false;
  }

  if (interactionMode.value === 'marker' || interactionMode.value === 'text') {
    return false;
  }

  if (interactionMode.value === 'route') {
    return false;
  }

  if (interactionMode.value === 'zone') {
    isDrawingZone.value = true;
    if (zoneBrushMode.value) {
      zoneStrokePoints.value = [{ x: wx, y: wy }];
      zoneDraftPoints.value = [];
    } else {
      zoneDraftPoints.value = [{ x: wx, y: wy }];
    }
    return false;
  }

  // P2-1 区域顶点拖拽：先于节点命中（顶点常与子节点重叠，被抢走就永远拖不到）
  // 返回 mode:'node' 而不是 false —— pan 模式下 false + Shift 会被解释为框选起点
  const zvHit = hitZoneVertex(wx, wy);
  if (zvHit) {
    zoneDragSnapshot.value = { points: selectedZone.value.points.map(p => ({ ...p })) };
    zoneVertexDrag.value = { zoneId: selectedZone.value.id, index: zvHit.index };
    return { mode: 'node', nodeId: 'zoneVertex:' + selectedZone.value.id };
  }

  // 2026-12-23：选中道路的控制点拖拽（拖=改线；松手一条 undo，照 FMG Route Editor 的约定）
  const rvHit = hitRouteVertex(wx, wy);
  if (rvHit) {
    routeDragSnapshot.value = { points: selectedRoute.value.points.map(p => ({ ...p })) };
    routeVertexDrag.value = { routeId: selectedRoute.value.id, index: rvHit.index };
    return { mode: 'node', nodeId: 'routeVertex:' + selectedRoute.value.id };
  }

  const hit = hitTest(wx, wy);
  if (hit) {
    if (shiftKey || ctrlKey) {
      const idx = selectedNodeIds.value.indexOf(hit.id);
      if (idx === -1) {
        selectedNodeIds.value.push(hit.id);
      } else {
        selectedNodeIds.value.splice(idx, 1);
      }
      selectedNode.value = hit;
    } else {
      if (!selectedNodeIds.value.includes(hit.id)) {
        selectedNodeIds.value = [hit.id];
      }
      selectedNode.value = hit;
    }
    dragStartPos.value = { x: wx, y: wy };
    dragStartNodePos.value = { x: hit.coordinate?.x || 0, y: hit.coordinate?.y || 0 };
    isDraggingNode.value = true;

    if (selectedNodeIds.value.length > 1) {
      multiDragStartMap.value = new Map();
      for (const id of selectedNodeIds.value) {
        const n = areaPlaces.value.find(p => p.id === id);
        if (n) {
          multiDragStartMap.value.set(id, { x: n.coordinate?.x || 0, y: n.coordinate?.y || 0 });
        }
      }
    }

    renderer.requestRender();
    return { mode: 'node', nodeId: hit.id };
  }

  // 2026-12-23：选中区域的整块拖动（拖区域内部 = 平移整块；顶点仍可单独拖，见上）
  if (selectedZone.value && !shiftKey && !ctrlKey && Array.isArray(selectedZone.value.points) && selectedZone.value.points.length >= 3
      && pointInPolygon(wx, wy, selectedZone.value.points)) {
    zoneMoveDrag.value = {
      zoneId: selectedZone.value.id,
      start: { x: wx, y: wy },
      snapshot: { points: selectedZone.value.points.map(p => ({ ...p })) },
    };
    return { mode: 'node', nodeId: 'zoneMove:' + selectedZone.value.id };
  }

  if (!shiftKey && !ctrlKey) {
    selectedNode.value = null;
    selectedNodeIds.value = [];
    renderer.requestRender();
  }
  return true;
}

function handleDragMove(wx, wy, info) {
  if (isDrawingZone.value) {
    if (zoneBrushMode.value) {
      // 笔刷：落点间距按笔刷半径的 1/4 控制（太密则凸包顶点爆表）
      const lastB = zoneStrokePoints.value[zoneStrokePoints.value.length - 1];
      if (!lastB || Math.hypot(wx - lastB.x, wy - lastB.y) >= Math.max(4, zoneBrushSize.value / 4)) {
        zoneStrokePoints.value.push({ x: wx, y: wy });
        renderer.requestRender();
      }
      return;
    }
    // 批次C2：手绘抽稀——与上一点距离过近不落点，避免一条 zone 累积上千冗余顶点
    const last = zoneDraftPoints.value[zoneDraftPoints.value.length - 1];
    if (!last || Math.hypot(wx - last.x, wy - last.y) >= 3) {
      zoneDraftPoints.value.push({ x: wx, y: wy });
      renderer.requestRender();
    }
    return;
  }

  if (zoneVertexDrag.value && selectedZone.value) {
    const p = selectedZone.value.points[zoneVertexDrag.value.index];
    if (p) {
      if (gridSnapEnabled.value) {
        p.x = Math.round(wx / gridSize.value) * gridSize.value;
        p.y = Math.round(wy / gridSize.value) * gridSize.value;
      } else {
        p.x = wx;
        p.y = wy;
      }
      renderer.requestRender();
    }
    return;
  }

  if (routeVertexDrag.value && selectedRoute.value) {
    const p = selectedRoute.value.points[routeVertexDrag.value.index];
    if (p) {
      if (gridSnapEnabled.value) {
        p.x = Math.round(wx / gridSize.value) * gridSize.value;
        p.y = Math.round(wy / gridSize.value) * gridSize.value;
      } else {
        p.x = wx;
        p.y = wy;
      }
      renderer.requestRender();
    }
    return;
  }

  if (zoneMoveDrag.value && selectedZone.value) {
    const z = zoneMoveDrag.value;
    const dx = wx - z.start.x;
    const dy = wy - z.start.y;
    selectedZone.value.points = z.snapshot.points.map(p => ({ x: p.x + dx, y: p.y + dy }));
    renderer.requestRender();
    return;
  }

  if (isDraggingNode.value && selectedNode.value) {
    const dx = wx - dragStartPos.value.x;
    const dy = wy - dragStartPos.value.y;

    if (selectedNodeIds.value.length > 1 && multiDragStartMap.value) {
      for (const [id, startPos] of multiDragStartMap.value) {
        const n = areaPlaces.value.find(p => p.id === id);
        if (n) {
          const newX = startPos.x + dx;
          const newY = startPos.y + dy;
          if (gridSnapEnabled.value) {
            const step = gridSize.value;
            n.coordinate.x = Math.round(newX / step) * step;
            n.coordinate.y = Math.round(newY / step) * step;
          } else {
            n.coordinate.x = newX;
            n.coordinate.y = newY;
          }
        }
      }
    } else {
      const newX = dragStartNodePos.value.x + dx;
      const newY = dragStartNodePos.value.y + dy;
      if (gridSnapEnabled.value) {
        const step = gridSize.value;
        selectedNode.value.coordinate.x = Math.round(newX / step) * step;
        selectedNode.value.coordinate.y = Math.round(newY / step) * step;
      } else {
        selectedNode.value.coordinate.x = newX;
        selectedNode.value.coordinate.y = newY;
      }
    }
    renderer.requestRender();
  }
}

function handleDragEnd(wx, wy, info) {
  if (isDrawingZone.value) {
    isDrawingZone.value = false;
    if (zoneBrushMode.value) finishZoneBrush();
    else finishZoneDrawing();
    return;
  }

  if (zoneVertexDrag.value && selectedZone.value) {
    const zone = selectedZone.value;
    const snapshot = zoneDragSnapshot.value;
    zoneVertexDrag.value = null;
    zoneDragSnapshot.value = null;
    if (snapshot) {
      // 以 snapshot 为 oldSnapshot 提交：拖拽中被直接改写的 points 由 redo 重新落定，
      // undo 回滚到涂抹/绘制出的原始形状（一条命令，不是每个 mousemove 一条）
      store.updateAreaZone(props.areaNode.id, zone.id, {
        points: zone.points.map(p => ({ ...p })),
      }, snapshot);
      renderer.requestRender();
    }
    return;
  }

  if (routeVertexDrag.value && selectedRoute.value) {
    const route = selectedRoute.value;
    const snapshot = routeDragSnapshot.value;
    routeVertexDrag.value = null;
    routeDragSnapshot.value = null;
    if (snapshot && info && info.didPan) {
      // 以拖前快照为 oldSnapshot 提交（口径同区域顶点拖拽）：拖拽中被直接改写的 points 由 redo 重新落定
      // 没真拖动（只是点了一下控制点）不提交 —— 否则每次点击都多一条空 undo
      store.updateAreaRoute(props.areaNode.id, route.id, {
        points: route.points.map(p => ({ ...p })),
      }, snapshot);
      renderer.requestRender();
    }
    return;
  }

  if (zoneMoveDrag.value && selectedZone.value) {
    const zone = selectedZone.value;
    const snapshot = zoneMoveDrag.value.snapshot;
    zoneMoveDrag.value = null;
    if (snapshot && info && info.didPan) {
      store.updateAreaZone(props.areaNode.id, zone.id, {
        points: zone.points.map(p => ({ ...p })),
      }, snapshot);
      renderer.requestRender();
    }
    return;
  }

  if (isDraggingNode.value && selectedNode.value && info.didPan) {
    if (selectedNodeIds.value.length > 1 && multiDragStartMap.value) {
      const ids = [...selectedNodeIds.value];
      const startMap = multiDragStartMap.value;
      for (const id of ids) {
        const n = areaPlaces.value.find(p => p.id === id);
        if (n) {
          n.userMoved = true;
        }
      }
      store.beginMultiNodePositionCapture(ids);
      store.endMultiNodePositionCapture();
    } else {
      const n = selectedNode.value;
      n.userMoved = true;
      store.beginNodePositionCapture(n.id);
      store.endNodePositionCapture();
    }
  }
  isDraggingNode.value = false;
  dragStartPos.value = null;
  dragStartNodePos.value = null;
  multiDragStartMap.value = null;
}

function handleCanvasClick(hit, wx, wy) {
  const snappedPos = gridSnapEnabled.value ? snapPoint({ x: wx, y: wy }) : { x: wx, y: wy };

  if (interactionMode.value === 'add_place') {
    addPlaceWorldPos.value = snappedPos;
    newPlaceName.value = '';
    newPlaceLayer.value = 'facility';
    addPlaceDialogOpen.value = true;
    return;
  }

  if (interactionMode.value === 'route') {
    routeDraftPoints.value.push({ x: snappedPos.x, y: snappedPos.y });
    renderer.requestRender();
    return;
  }

  if (interactionMode.value === 'marker') {
    const marker = {
      id: `marker_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      icon: markerIcon.value,
      name: markerName.value || '',
      x: snappedPos.x,
      y: snappedPos.y,
    };
    store.addAreaMarker(props.areaNode.id, marker);
    markerName.value = '';
    renderer.requestRender();
    return;
  }

  if (interactionMode.value === 'text') {
    showInputDialog({
      title: '放置文本',
      label: '文本内容',
      placeholder: '请输入文本内容...',
      value: '',
      onConfirm: (text) => {
        if (text && text.trim()) {
          const label = {
            id: `text_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            text: text.trim(),
            x: snappedPos.x,
            y: snappedPos.y,
            fontSize: textFontSize.value,
            color: textColor.value,
          };
          store.addAreaTextLabel(props.areaNode.id, label);
          renderer.requestRender();
        }
      }
    });
    return;
  }

  if (interactionMode.value === 'building') {
    showInputDialog({
      title: '放置建筑',
      label: '建筑名称',
      placeholder: '请输入建筑名称...',
      value: '',
      onConfirm: (name) => {
        if (name && name.trim()) {
          const newNode = {
            id: `node_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            name: name.trim(),
            layer: 'building',
            parentId: props.areaNode.id,
            tags: [],
            sourcePath: '',
            coordinate: { x: Math.round(snappedPos.x), y: Math.round(snappedPos.y) },
            draft: true,
          };
          store.addNode(newNode);
          renderer.requestRender();
        }
      }
    });
    return;
  }

  if (hit) {
    selectedNode.value = hit;
    if (!selectedNodeIds.value.includes(hit.id)) {
      selectedNodeIds.value = [hit.id];
    }
    clearAreaSelection();
    renderer.requestRender();
    return;
  }
  // 2026-12-23：选中道路时的控制点操作（点已有点=删点 / 点线=加点）先于重新点选（照 FMG Route Editor 约定）
  if (selectedRoute.value && handleSelectedRouteClick(wx, wy)) return;
  // 点谁选谁：文本 → 标记 → 道路 → 区域（按绘制顺序自上而下）；点空白 = 取消选择
  selectAreaObject(pickAreaObjectAt(wx, wy));
  renderer.requestRender();
}

function handleBoxSelect(box, shiftKey) {
  const nodes = areaPlaces.value;
  const inBox = nodes.filter(n => {
    const x = n.coordinate?.x || 0;
    const y = n.coordinate?.y || 0;
    return x >= box.x1 && x <= box.x2 && y >= box.y1 && y <= box.y2;
  });

  if (shiftKey) {
    for (const n of inBox) {
      if (!selectedNodeIds.value.includes(n.id)) {
        selectedNodeIds.value.push(n.id);
      }
    }
  } else {
    selectedNodeIds.value = inBox.map(n => n.id);
  }

  if (inBox.length > 0) {
    selectedNode.value = inBox[inBox.length - 1];
  }
  renderer.requestRender();
}

function handleWheel(e) {
  e.preventDefault();
  const delta = e.deltaY > 0 ? -10 : 10;
  const current = renderer.getViewTransform().scale;
  renderer.setScale(Math.max(0.1, Math.min(5, current + delta / 100)));
}

function hitTest(wx, wy) {
  const nodes = areaPlaces.value;
  // 建筑符号占几百 cm²，只按 14 单位的圆去点，点屋顶边角是选不中的。
  // 先按占地包围盒命中，再走原来的圆点判定（小建筑/没楼层数据的仍按圆点）。
  for (const node of nodes) {
    if (node.layer !== 'building') continue;
    const sym = buildingSymbolOf(node, renderer.viewTransform.scale || 1);
    if (!sym) continue;
    const b = sym.bbox;
    if (wx >= b.minX - 4 && wx <= b.maxX + 4 && wy >= b.minY - 4 && wy <= b.maxY + 4) return node;
  }
  for (const node of nodes) {
    const dx = wx - (node.coordinate?.x || 0);
    const dy = wy - (node.coordinate?.y || 0);
    let rr = 14;
    if (CITY_OVERVIEW_LAYERS.includes(node.layer)) {
      // 城市简版轮廓比圆点大：按轮廓半径命中（点城郭/街区都能选中并进入城市画布）
      try { rr = Math.max(14, cityOverviewGlyph(node, cityParamsFor(node)).r * 1.05); } catch (e) { rr = 14; }
    }
    if (dx * dx + dy * dy < rr * rr) return node;
  }
  return null;
}

function snapPoint(world) {
  const step = gridSize.value;
  return {
    x: Math.round(world.x / step) * step,
    y: Math.round(world.y / step) * step,
  };
}

// ── P2-1：区域多边形命中（面 + 顶点） ───────────────────────────
// 顶点命中半径按屏幕像素折算回世界坐标，缩放后手感一致
function vertexHitRadius() {
  return 10 / Math.max(0.01, renderer.viewTransform.scale);
}

function hitZonePolygon(wx, wy) {
  const zones = areaZones.value;
  for (let i = zones.length - 1; i >= 0; i--) {
    const z = zones[i];
    if (z.points && z.points.length >= 3 && pointInPolygon(wx, wy, z.points)) return z;
  }
  return null;
}

function hitZoneVertex(wx, wy) {
  const z = selectedZone.value;
  if (!z || !z.points || z.points.length < 3) return null;
  const r = vertexHitRadius();
  // 取**最近**的顶点，而不是第一个落在半径内的：简化后的多边形顶点间距可能小于
  // 命中半径（半径按屏幕折算，缩得越小世界半径越大），取第一个会拖到隔壁顶点
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < z.points.length; i++) {
    const p = z.points[i];
    const d = Math.hypot(wx - p.x, wy - p.y);
    if (d <= r && d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best >= 0 ? { index: best, dist: bestD } : null;
}

// ── 2026-12-23：区域对象统一命中（文本 → 标记 → 道路 → 区域，按绘制顺序自上而下）──
// 同类做法：FMG 单击地图对象即开该对象的编辑入口 / OFMP Select 工具点选（见 AREA_EDITOR_RESEARCH_20261223.md）
function pickAreaObjectAt(wx, wy) {
  const scale = Math.max(0.01, renderer.viewTransform.scale || 0.01);
  const tPad = 4 / scale;
  const texts = areaTexts.value;
  for (let i = texts.length - 1; i >= 0; i--) {
    const t = texts[i];
    if (hitTextLabel(t, wx, wy, tPad)) return { kind: 'text', obj: t };
  }
  const markers = areaMarkers.value;
  const mr = Math.max(16, 10 / scale);
  for (let i = markers.length - 1; i >= 0; i--) {
    const m = markers[i];
    if (Math.hypot(wx - (m.x || 0), wy - (m.y || 0)) <= mr) return { kind: 'marker', obj: m };
  }
  const routes = areaRoutes.value;
  const rr = 8 / scale;
  for (let i = routes.length - 1; i >= 0; i--) {
    if (nearestPolylineSegment(routes[i].points, wx, wy, rr)) return { kind: 'route', obj: routes[i] };
  }
  const zone = hitZonePolygon(wx, wy);
  if (zone) return { kind: 'zone', obj: zone };
  return null;
}

/** 把 pick 结果设为唯一选中（清掉节点选中与其它三类对象）；pick 为 null = 取消选择 */
function selectAreaObject(pick) {
  clearAreaSelection(pick ? pick.kind : null);
  selectedNode.value = null;
  selectedNodeIds.value = [];
  if (!pick) return;
  if (pick.kind === 'zone') selectedZone.value = pick.obj;
  else if (pick.kind === 'route') selectedRoute.value = pick.obj;
  else if (pick.kind === 'marker') selectedMarker.value = pick.obj;
  else if (pick.kind === 'text') selectedText.value = pick.obj;
}

/** 选中道路的控制点命中（沿用区域顶点轮的口径：10 屏幕像素折算世界半径，取最近） */
function hitRouteVertex(wx, wy) {
  const r = selectedRoute.value;
  if (!r || !Array.isArray(r.points) || r.points.length < 2) return null;
  return hitPolylineVertex(r.points, wx, wy, vertexHitRadius());
}

/** 选中对象改名（区域/道路/标记的 name；文本的 text）——@change 时一条 undo */
function renameSelectedAreaObject(value) {
  const sel = areaObjectSelection.value;
  const areaId = props.areaNode && props.areaNode.id;
  if (!sel || !areaId) return;
  const name = String(value == null ? '' : value).trim();
  if (sel.kind === 'zone') {
    if ((sel.obj.name || '') === name) return;
    store.updateAreaZone(areaId, sel.obj.id, { name });
  } else if (sel.kind === 'route') {
    if ((sel.obj.name || '') === name) return;
    store.updateAreaRoute(areaId, sel.obj.id, { name });
  } else if (sel.kind === 'marker') {
    if ((sel.obj.name || '') === name) return;
    store.updateAreaMarker(areaId, sel.obj.id, { name });
  } else if (sel.kind === 'text') {
    if ((sel.obj.text || '') === name) return;
    if (!name) return; // 文本不允许改成空串
    store.updateAreaTextLabel(areaId, sel.obj.id, { text: name });
  }
  renderer.requestRender();
}

/** 删除选中对象（区域/道路/标记/文本），带确认；每类走 store 自带的一条 undo */
function deleteSelectedAreaObject() {
  const sel = areaObjectSelection.value;
  const areaId = props.areaNode && props.areaNode.id;
  if (!sel || !areaId) return;
  if (store.isReadOnly) {
    setSettlementMsg(store.readOnlyReason || '当前只读，不能删除', true);
    return;
  }
  const label = sel.name ? `“${sel.name}”` : sel.kindLabel;
  if (!confirm(`确定删除${sel.kindLabel}${label}？`)) return;
  if (sel.kind === 'zone') {
    store.removeAreaZone(areaId, sel.obj.id);
  } else if (sel.kind === 'route') {
    store.removeAreaRoute(areaId, sel.obj.id);
  } else if (sel.kind === 'marker') {
    store.removeAreaMarker(areaId, sel.obj.id);
  } else if (sel.kind === 'text') {
    store.removeAreaTextLabel(areaId, sel.obj.id);
  }
  clearAreaSelection();
  renderer.requestRender();
}

/** 选中道路时点击的两件事（照 Azgaar FMG Route Editor 的约定：拖=改 / 点已有点=删 / 点线=加；自写实现）
 *  返回 true 表示已处理（调用方不再走常规点选）。 */
function handleSelectedRouteClick(wx, wy) {
  const route = selectedRoute.value;
  if (!route || !Array.isArray(route.points) || route.points.length < 2) return false;
  const rv = hitRouteVertex(wx, wy);
  if (rv) {
    // 只剩 2 个点时不许再删（一条线至少要有两个顶点）
    if (route.points.length < 3) return true;
    const next = route.points.filter((_, i) => i !== rv.index).map(p => ({ ...p }));
    store.updateAreaRoute(props.areaNode.id, route.id, { points: next });
    renderer.requestRender();
    return true;
  }
  const scale = Math.max(0.01, renderer.viewTransform.scale || 0.01);
  const seg = nearestPolylineSegment(route.points, wx, wy, 8 / scale);
  if (seg) {
    const next = route.points.map(p => ({ ...p }));
    next.splice(seg.index + 1, 0, { x: Math.round(seg.x * 100) / 100, y: Math.round(seg.y * 100) / 100 });
    store.updateAreaRoute(props.areaNode.id, route.id, { points: next });
    renderer.requestRender();
    return true;
  }
  return false;
}

/** 简化选中道路的控制点（复用 OFMP simplifyPolylinePoints，容差 4 世界单位，一条 undo） */
function simplifySelectedRoute() {
  const route = selectedRoute.value;
  const areaId = props.areaNode && props.areaNode.id;
  if (!route || !areaId || !Array.isArray(route.points) || route.points.length < 4) return;
  const next = simplifyPolylinePoints(route.points.map(p => ({ x: p.x, y: p.y })), 4);
  if (next.length < 2 || next.length >= route.points.length) return;
  store.updateAreaRoute(areaId, route.id, { points: next });
  renderer.requestRender();
}

function finishZoneDrawing() {
  if (zoneDraftPoints.value.length < 3) {
    zoneDraftPoints.value = [];
    return;
  }
  // Phase 2.6：拖拽勾出的区域块先过“闭环简化 + 不重叠”。
  // 区域地图没有固定边界（可绘制范围随底图变化）→ 只判重叠，不判落地内。
  const check = validateRegionTrace({
    points: zoneDraftPoints.value,
    siblings: areaZones.value || [],
  });
  if (!check.ok) {
    setStatus({ toolLabel: check.message });
    zoneDraftPoints.value = [];
    renderer.requestRender();
    return;
  }
  if (check.warnings.length) setStatus({ toolLabel: check.warnings[0] });
  const zone = {
    id: `zone_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    name: '',
    color: zoneColor.value,
    points: check.points,
    parentId: props.areaNode.id,
    createdAt: new Date().toISOString(),
  };
  store.addAreaZone(props.areaNode.id, zone);
  zoneDraftPoints.value = [];
  renderer.requestRender();
}

/**
 * R5-2 区域笔刷收尾：把涂抹落点合并成**一块有名字的区域**。
 * 为什么不用“一次涂抹=一个多边形”就完事：PlanetMap 的旧凸包笔刷正是那样产出 22 个
 * 无名多边形（垃圾数据 + 与新网格笔刷双套并存，已按 UX 铁律移除）。这里的做法是
 * 落点 → 每点采样圆 → 凸包 → 简化为单块命名区域，一次 addAreaZone（走 undo，一条）。
 */
function finishZoneBrush() {
  const stroke = zoneStrokePoints.value;
  zoneStrokePoints.value = [];
  if (stroke.length === 0) return;
  const r = Math.max(10, zoneBrushSize.value / 2);
  const SEG = 12;
  const ring = [];
  for (const p of stroke) {
    for (let i = 0; i < SEG; i++) {
      const a = (i / SEG) * Math.PI * 2;
      ring.push({ x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r });
    }
  }
  let hull = convexHull(ring);
  if (!hull || hull.length < 3) { renderer.requestRender(); return; }
  hull = simplifyPath(hull, Math.max(1, r * 0.15));
  // Phase 2.6：涂抹出的区域块同样不得压到已有区域（simplify=false —— 凸包+简化已就位，只补重叠判定）
  const check = validateRegionTrace({ points: hull, siblings: areaZones.value || [], simplify: false });
  if (!check.ok) {
    setStatus({ toolLabel: check.message });
    renderer.requestRender();
    return;
  }
  const zone = {
    id: `zone_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    name: `笔刷区域 ${(areaZones.value?.length || 0) + 1}`,
    color: zoneColor.value,
    points: hull.map(p => ({ x: Math.round(p.x), y: Math.round(p.y) })),
    parentId: props.areaNode.id,
    createdAt: new Date().toISOString(),
  };
  store.addAreaZone(props.areaNode.id, zone);
  selectedZone.value = zone;
  renderer.requestRender();
}

function finishRouteDraft() {
  if (routeDraftPoints.value.length < 2) {
    routeDraftPoints.value = [];
    return;
  }
  const route = {
    id: `route_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    points: routeDraftPoints.value.map(p => ({ x: p.x, y: p.y })),
    dashed: routeDashed.value,
    color: routeColor.value,
    name: `道路 ${(areaRoutes.value.length) + 1}`,
  };
  store.addAreaRoute(props.areaNode.id, route);
  routeDraftPoints.value = [];
  renderer.requestRender();
}

function cancelRouteDraft() {
  routeDraftPoints.value = [];
  renderer.requestRender();
}

function undoLastRoutePoint() {
  if (routeDraftPoints.value.length > 0) {
    routeDraftPoints.value.pop();
    renderer.requestRender();
  }
}

// 通用输入对话框
function showInputDialog({ title, label, placeholder, value, onConfirm }) {
  inputDialogTitle.value = title;
  inputDialogLabel.value = label;
  inputDialogPlaceholder.value = placeholder;
  inputDialogValue.value = value;
  inputDialogCallback.value = onConfirm;
  inputDialogOpen.value = true;
}

function confirmInputDialog() {
  if (inputDialogCallback.value) {
    inputDialogCallback.value(inputDialogValue.value);
  }
  inputDialogOpen.value = false;
}

// ===== 操作 =====
function confirmAddPlace() {
  if (!newPlaceName.value.trim()) return;

  const pos = addPlaceWorldPos.value;
  const newNode = {
    id: `node_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    name: newPlaceName.value.trim(),
    layer: newPlaceLayer.value,
    parentId: props.areaNode.id,
    tags: [],
    sourcePath: '',
    coordinate: { x: Math.round(pos.x), y: Math.round(pos.y) },
    draft: true,
  };

  store.addNode(newNode);
  addPlaceDialogOpen.value = false;
  renderer.requestRender();
}

function deleteSelected() {
  if (areaObjectSelection.value) { deleteSelectedAreaObject(); return; }
  if (!selectedNode.value) return;
  if (!confirm(`确定删除“${selectedNode.value.name}”？`)) return;
  store.removeNode(selectedNode.value.id);
  selectedNode.value = null;
  renderer.requestRender();
}

function enterChildArea() {
  if (!selectedNode.value) return;
  store.selectArea(selectedNode.value);
}

function enterBuildingInterior() {
  if (!selectedNode.value) return;
  store.selectBuilding(selectedNode.value);
}

function openInObsidian() {
  if (selectedNode.value?.sourcePath) {
    openObsidianUri(selectedNode.value.sourcePath);
  }
}

// 暂存节点转正：创建 Obsidian 笔记 → 回填 sourcePath
// （批次 R2：AreaMap 曾是唯一无转正入口的视图，draft 建筑/地点只能永远留在缓存里）
// ★ id 连续性（2026-09-16）：转正后节点 id 由随机 id 切换为 normalizeId(文件名)，
//   并级联更新全部引用（子节点 parentId / 建筑内部数据键 / 地图数据 / 剧本归属 …）。
//   目标 id 已被占用时降级为“只回填 sourcePath，id 不变”，不阻断转正并在浮层内提示。
const promoting = ref(false);
// 转正结果提示（id 同步 / 同名冲突降级）—— 用 kind 区分样式，不靠 emoji 前缀
const promoteNotice = ref(null);

async function promoteDraft() {
  const n = selectedNode.value;
  if (!n || promoting.value) return;
  // 只读态（无项目 + 严格模式）拒绝落盘写；正常态 guard 恒 ok，行为零变化
  const gate = guardWrite('创建 Obsidian 笔记');
  if (!gate.ok) { promoteNotice.value = { kind: 'warn', text: gate.error }; return; }
  promoting.value = true;
  promoteNotice.value = null;
  try {
    const result = await window.sitianAPI.createObsidianNote({
      name: n.name, layer: n.layer, parentId: n.parentId,
      // 上层区域要写成能解析的 wikilink → 优先父节点**名字**（父 id 只兜底）
      parentName: (store.nodes.find((x) => x && x.id === n.parentId) || {}).name || '',
      tags: n.tags || [],
      // 🔴 不传 coordinate：坐标是编辑器元数据，永不写进 frontmatter（AGENTS 红线）
      content: `# ${n.name}\n\n`,
    });
    if (!result?.success) {
      alert('创建笔记失败：' + (result?.error || '未知错误'));
      return;
    }
    const newId = nodeIdFromNoteResult(result, n.name);
    const changeResult = store.changeNodeId(n.id, newId);
    // changeNodeId 成功时是**就地**改 id（n.id 已等于 newId），故下面按 n.id 查找仍能命中
    if (changeResult.success) {
      store.updateNode(n.id, { sourcePath: result.path, draft: false });
      promoteNotice.value = changeResult.changed
        ? { kind: 'ok', text: `已转正：节点 id 同步为“${changeResult.newId}”，级联更新 ${changeResult.refs} 处引用、${changeResult.dictKeys} 个数据字典` }
        : { kind: 'ok', text: '已转正：节点 id 与笔记名一致，无需变更' };
    } else {
      store.updateNode(n.id, { sourcePath: result.path, draft: false });
      promoteNotice.value = { kind: 'warn', text: `同名笔记已存在，id 保持不变（${changeResult.reason}）：重提取可能产生重复节点` };
      console.warn('节点 id 同步失败，已降级为仅回填 sourcePath：', changeResult);
    }
    // selectedNode 是本地 ref：节点对象已就地更新，重新指向以刷新模板
    selectedNode.value = store.nodes.find(x => x.id === n.id) || n;
    renderer.requestRender();
  } catch (e) {
    alert('创建笔记失败：' + e.message);
  } finally {
    promoting.value = false;
  }
}

function reparentNodeToPlanet() {
  if (!selectedNode.value || !props.areaNode?.parentId) return;
  const node = selectedNode.value;
  const planetId = props.areaNode.parentId;
  const result = store.reparentNode(node.id, planetId);
  if (result.success) {
    selectedNode.value = null;
    renderer.requestRender();
  } else {
    alert('移出失败：' + result.reason);
  }
}

function undo() {
  store.undo();
  renderer.requestRender();
}

function redo() {
  store.redo();
  renderer.requestRender();
}

function enterEditMode() {
  // 只读态（无项目）：内存编辑同样被拦 —— 改了不落盘 = 静默丢数据（拒绝理由由全局提示条给出）
  if (!guardWrite('进入编辑模式').ok) return;
  editMode.value = true;
  interactionMode.value = 'pan';
}

function exitEditMode() {
  editMode.value = false;
  isDrawingZone.value = false;
  zoneDraftPoints.value = [];
  zoneStrokePoints.value = [];
  routeDraftPoints.value = [];
}

// ===== 面包屑与视图边界 =====
const viewBounds = computed(() => {
  const nodes = areaPlaces.value;
  if (nodes.length === 0) return { minX: -500, minY: -500, maxX: 500, maxY: 500 };
  const xs = nodes.map(n => n.coordinate?.x || 0);
  const ys = nodes.map(n => n.coordinate?.y || 0);
  const padding = 200;
  return {
    minX: Math.min(...xs) - padding,
    minY: Math.min(...ys) - padding,
    maxX: Math.max(...xs) + padding,
    maxY: Math.max(...ys) + padding,
  };
});

const worldBounds = computed(() => viewBounds.value);

// P0-4：视口边界（镜头当前看到的世界矩形）≠ 内容边界，遮罩靠它算位置
const viewportBounds = computed(() => computeViewBounds(renderer, canvas.value, viewBounds.value));

const eyeElements = computed(() => {
  return areaPlaces.value.map(n => ({
    type: 'circle',
    x: n.coordinate?.x || 0,
    y: n.coordinate?.y || 0,
    r: 4,
    color: getNodeColor(n.layer),
  }));
});

function handleEagleEyeNavigate(world) {
  renderer.focusOn(world.x, world.y, renderer.getViewTransform().scale);
}

// ===== 生命周期 =====
// E2: 撤销历史跳转后重绘画布（历史面板广播）
function onHistoryJump() {
  renderer.requestRender();
}

onMounted(() => {
  renderer.initCanvas();
  initNodeCoordinates();
  renderer.fitView(viewBounds.value);
  renderer.requestRender();
  requestAnimationFrame(() => requestAnimationFrame(() => { skeletonReady.value = true; }));
  showStatusBar('区域地图');
  setStatus({ toolLabel: interactionMode.value === 'pan' ? '浏览' : '编辑' });
  window.addEventListener('keydown', handleKeydown);
  window.addEventListener('sitian:focus-node', onFocusNode);
  window.addEventListener('sitian:history-jump', onHistoryJump);
  window.addEventListener('sitian:label-styles-changed', onHistoryJump); // P0-2 标签样式
  window.addEventListener('sitian:marker-types-changed', onHistoryJump);  // P1-4 标记类型
});

function onFocusNode(e) {
  const node = e.detail;
  if (!node) return;
  const place = areaPlaces.value.find(p => p.id === node.id);
  if (place && place.coordinate?.x !== null && place.coordinate?.x !== undefined) {
    renderer.focusOn(place.coordinate.x, place.coordinate.y, Math.max(renderer.getViewTransform().scale, 1.2));
    showFocusHighlight(place);
    renderer.requestRender();
  }
}

function initNodeCoordinates() {
  const nodes = areaPlaces.value;
  const needsInit = nodes.filter(n => n.coordinate.x === null || n.coordinate.y === null || n.coordinate.x === undefined || n.coordinate.y === undefined);
  if (needsInit.length === 0) return;

  const step = gridSize.value;
  const cols = Math.ceil(Math.sqrt(needsInit.length));
  needsInit.forEach((n, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    n.coordinate = { x: col * step, y: row * step };
  });
  renderer.requestRender();
}

onUnmounted(() => {
  renderer.cleanupCanvas();
  hideStatusBar();
  window.removeEventListener('keydown', handleKeydown);
  window.removeEventListener('sitian:focus-node', onFocusNode);
  window.removeEventListener('sitian:history-jump', onHistoryJump);
  window.removeEventListener('sitian:label-styles-changed', onHistoryJump);
  window.removeEventListener('sitian:marker-types-changed', onHistoryJump);
  if (focusHighlightTimer.value) clearTimeout(focusHighlightTimer.value);
});

function handleKeydown(e) {
  const tag = document.activeElement?.tagName;
  const isEditingInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

  // E1: 克隆 / 复制粘贴（编辑模式下）
  if (!isEditingInput && editMode.value && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
    const k = e.key.toLowerCase();
    if (k === 'd') { e.preventDefault(); duplicateSelection(); return; }
    if (k === 'c') { e.preventDefault(); copySelection(); return; }
    if (k === 'v') { e.preventDefault(); pasteClipboard(); return; }
  }

  if (e.key === 'Delete' && !isEditingInput) {
    // 2026-12-23：选中区域/道路/标记/文本时，Delete 删选中对象（一条 undo，带确认）
    if (areaObjectSelection.value) {
      deleteSelectedAreaObject();
      return;
    }
    if (selectedNodeIds.value.length > 1) {
      if (confirm(`确定删除选中的 ${selectedNodeIds.value.length} 个节点？`)) {
        for (const id of [...selectedNodeIds.value]) {
          store.removeNode(id);
        }
        selectedNodeIds.value = [];
        selectedNode.value = null;
        renderer.requestRender();
      }
    } else if (selectedNode.value) {
      deleteSelected();
    }
  }
  if (e.key === 'Escape' && !isEditingInput) {
    // Esc 先取消对象选择；没有选中对象时保持原行为（编辑模式退出 / 清节点选择）
    if (areaObjectSelection.value) {
      clearAreaSelection();
    } else if (editMode.value) exitEditMode();
    else {
      selectedNode.value = null;
      selectedNodeIds.value = [];
    }
    renderer.requestRender();
  }
}

watch(areaPlaces, () => {
  renderer.requestRender();
});

// 叙事状态变更 → 重绘（2026-09-24）。
// ⚠️ 必须走这个指纹：`updateNode` 是 `Object.assign(node, …)` **就地改字段** —— 既不换数组引用、
//    也不换节点对象，所以基于“数组/对象引用”的浅 watch 全都捕捉不到 status 变化。
// `areaPlaces` 的元素是 store 里的响应式对象本身（computed 只做 filter，不拷贝），
// 绘制时读到的就是最新 status → 这里只 requestRender 即可。
watch(() => store.statusRevision, () => {
  renderer.requestRender();
});

// ===== E3: 对齐与分布（多选地点） =====
function getSelectedPlaceItems() {
  const items = [];
  for (const id of selectedNodeIds.value) {
    const node = store.nodes.find(n => n.id === id);
    if (node?.coordinate?.x != null) {
      items.push({ id: node.id, x: node.coordinate.x, y: node.coordinate.y });
    }
  }
  return items;
}

function applyPositions(positions) {
  const valid = positions.filter(p => p && Number.isFinite(p.x) && Number.isFinite(p.y));
  if (!valid.length) return;
  store.beginMultiNodePositionCapture(valid.map(p => p.id));
  for (const pos of valid) {
    store.updateNodePosition(pos.id, pos.x, pos.y);
  }
  store.endMultiNodePositionCapture();
  emit('dirty', true);
  renderer.requestRender();
}

function alignSelected(mode) {
  const items = getSelectedPlaceItems();
  if (items.length < 2) return;
  applyPositions(diffPositions(items, alignItems(items, mode)));
}

function distributeSelected(axis) {
  const items = getSelectedPlaceItems();
  if (items.length < 3) return;
  applyPositions(diffPositions(items, distributeItems(items, axis)));
}

// ===== E1: 克隆 / 复制粘贴（地点节点；克隆体为暂存性质，不写回 vault） =====
let pasteCount = 0;
const PASTE_OFFSET = 20; // 区域地图网格 20 单位起错位

function copySelection() {
  const places = (selectedNodeIds.value.length ? selectedNodeIds.value : (selectedNode.value ? [selectedNode.value.id] : []))
    .map(id => store.nodes.find(n => n.id === id))
    .filter(n => n && n.coordinate?.x != null);
  if (places.length) {
    setClipboard('places', places.map(n => ({ ...n })), 'area');
    pasteCount = 0;
  }
}

function pasteClipboard() {
  const clip = getClipboard();
  if (!clip || clip.kind !== 'places') return;
  pasteCount += 1;
  const dx = PASTE_OFFSET * pasteCount;
  const dy = PASTE_OFFSET * pasteCount;
  const newIds = [];
  for (const item of clip.items) {
    const copy = cloneItem(item, dx, dy);
    copy.id = `${copy.id}_p`;
    copy.sourcePath = '';
    copy.displayName = `${copy.displayName || copy.name} 副本`;
    copy.parentId = props.areaNode?.id || copy.parentId; // 归属当前层级
    store.addNode(copy);
    newIds.push(copy.id);
  }
  selectedNodeIds.value = newIds;
  emit('dirty', true);
  renderer.requestRender();
}

function duplicateSelection() {
  copySelection();
  pasteClipboard();
}

// ===== U2: 适配全部 / 适配选中 =====
function fitAllContent() {
  renderer.fitView(viewBounds.value);
}

function fitSelection() {
  const items = getSelectedPlaceItems();
  if (!items.length) return;
  const padding = 100;
  renderer.fitView({
    minX: Math.min(...items.map(i => i.x)) - padding,
    minY: Math.min(...items.map(i => i.y)) - padding,
    maxX: Math.max(...items.map(i => i.x)) + padding,
    maxY: Math.max(...items.map(i => i.y)) + padding,
  });
}

// 对外暴露 `renderer` / `canvas`：App 的视口书签（R5）需要取相机与聚焦（见 PlanetMap 同名注释）
defineExpose({ canvas, renderer });
</script>

<style scoped>
/* 复用之前定义的所有样式 */
.area-map-container {
  position: relative; /* 3D 地表覆盖层的定位上下文，避免浮层跑到全局顶栏底下 */
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--ui-card);
}

.map-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 16px;
  border-bottom: 1px solid var(--ui-border);
  background: var(--ui-card);
}

.header-left {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.header-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.map-header h2 {
  font-size: 15px;
  color: var(--ui-foreground);
  margin: 0;
  white-space: nowrap;
}

.back-btn {
  background: none;
  border: none;
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  cursor: pointer;
  font-size: 13px;
  padding: 4px 8px;
}

.back-btn:hover {
  color: var(--ui-foreground);
}

.hint {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  margin: 0;
}

.hint a {
  display: inline-flex;
  align-items: center;
  min-height: 28px;
  min-width: 28px;
  justify-content: center;
  color: var(--ui-primary);
  text-decoration: none;
}

.edit-hint {
  color: var(--ui-primary);
}

.edit-hint a {
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  text-decoration: none;
}

.header-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
  align-items: center;
}

/* 聚落鸟瞰的出图回执：跟着按钮走，成功几秒后自己淡出 */
.settlement-msg {
  font-size: 12px;
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.settlement-msg.err {
  color: var(--ui-destructive);
}

/* 鸟瞰的投影角下拉：与按钮同一行、同一套高度 */
.settlement-preset {
  height: 28px;
  padding: 0 6px;
  font-size: 12px;
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  background: var(--ui-secondary);
  border: 1px solid var(--ui-border);
  border-radius: 6px;
  cursor: pointer;
}
.settlement-preset:disabled { opacity: 0.5; cursor: default; }

/* ===== 城市底稿参数面板（2026-12-23）=====
   与 ScenarioMap 的生成类浮层（.gen-float）同口径：固定定位 + z-index 80 + 深色底（不跟主题切），
   Teleport 到 body 后不吃容器作用域的裁剪/遮挡。 */
.citybase-float {
  position: fixed;
  left: 50%;
  top: 64px;
  transform: translateX(-50%);
  z-index: 80;
  width: min(460px, calc(100vw - 96px));
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: var(--ui-secondary);
  border: 1px solid var(--ui-secondary);
  border-radius: 8px;
  box-shadow: var(--shadow-lg);
  color: var(--ui-muted-foreground);
  font-size: 12px;
}
.citybase-float .cb-head { display: flex; align-items: baseline; gap: 8px; }
.citybase-float .cb-head strong { color: var(--ui-foreground); font-size: 13px; }
.citybase-float .cb-sub { opacity: 0.65; font-size: 12px; }
.citybase-float .cb-x {
  margin-left: auto;
  background: transparent;
  border: none;
  color: var(--ui-muted-foreground);
  cursor: pointer;
  font-size: 15px;
  line-height: 1;
  padding: 0 2px;
}
.citybase-float .cb-x:hover { color: var(--ui-foreground); }
.citybase-float .cb-row { display: flex; align-items: center; gap: 8px; }
.citybase-float .cb-row label { width: 64px; flex-shrink: 0; opacity: 0.85; }
.citybase-float .cb-row input[type="range"] { flex: 1; min-width: 0; accent-color: var(--ui-warning); }
.citybase-float .cb-val { width: 132px; flex-shrink: 0; font-variant-numeric: tabular-nums; }
.citybase-float .cb-seed {
  flex: 1;
  min-width: 0;
  padding: 3px 6px;
  background: var(--ui-field);
  color: var(--ui-foreground);
  border: 1px solid var(--ui-border);
  border-radius: 4px;
  font-size: 12px;
}
.citybase-float .cb-btn {
  padding: 4px 10px;
  background: var(--ui-secondary);
  color: var(--ui-foreground);
  border: 1px solid var(--ui-border);
  border-radius: 4px;
  font-size: 12px;
  cursor: pointer;
}
.citybase-float .cb-btn:hover { background: var(--ui-border); }
.citybase-float .cb-btn.primary { background: var(--ui-primary); border-color: var(--ui-primary); color: var(--ui-background); font-weight: 600; }
.citybase-float .cb-btn.primary:hover { background: var(--ui-warning); }
.citybase-float .cb-btn:disabled { opacity: 0.5; cursor: default; }
.citybase-float .cb-warn { color: var(--ui-destructive); line-height: 1.6; }
.citybase-float .cb-actions { display: flex; gap: 8px; }
.citybase-float .cb-note { opacity: 0.6; font-size: 12px; line-height: 1.6; }
.place-search-input {
  width: 152px;
  padding: 5px 8px;
  background: var(--ui-secondary);
  color: var(--ui-foreground);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  font-size: 12px;
}
.place-search-pop { top: 118px; width: min(380px, calc(100vw - 96px)); }
.place-search-list { display: flex; flex-direction: column; gap: 2px; max-height: 280px; overflow-y: auto; }
.place-search-item {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 5px 8px; text-align: left;
  background: transparent; border: 1px solid transparent; border-radius: 4px;
  color: var(--ui-foreground); font-size: 12px; cursor: pointer;
}
.place-search-item:hover { background: var(--ui-secondary); border-color: var(--ui-border); }
.place-search-item .ps-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.place-search-item .ps-kind { flex-shrink: 0; opacity: 0.65; font-size: 12px; }
.citybase-float .hidden-file-input { display: none; }
.citybase-float code { color: var(--ui-warning); font-size: 12px; }

/* 与行星地图同款按钮基底（批次D4：此前缺失导致编辑入口退化为浏览器默认按钮样式） */
.adopt-btn {
  padding: 6px 12px;
  border: 1px solid var(--ui-border);
  background: var(--ui-secondary);
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 12px;
  transition: all 0.2s;
}

.adopt-btn:hover {
  background: var(--ui-accent);
  color: var(--ui-foreground);
}

.adopt-btn.ghost {
  background: transparent;
}

.area-form-switch {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding-right: 8px;
  border-right: 1px solid var(--ui-border);
}
.adopt-btn.active {
  background: color-mix(in srgb, var(--ui-success) 14%, transparent);
  border-color: var(--ui-success);
  color: var(--ui-success);
  font-weight: 600;
}

.edit-entry-btn {
  padding: 6px 14px;
  font-size: 12px;
  background: var(--ui-primary);
  border-color: var(--ui-primary);
  color: var(--ui-primary-foreground);
  font-weight: 600;
}

.edit-entry-btn:hover {
  background: var(--ui-primary);
  color: var(--ui-primary-foreground);
  filter: brightness(1.15);
}

.edit-toolbar-wrap {
  background: var(--ui-card);
  border-bottom: 1px solid var(--ui-border);
  padding: 6px 12px;
  overflow-x: auto;
}

.edit-toolbar {
  display: flex;
  gap: 12px;
  align-items: center;
  min-width: max-content;
}

.toolbar-group {
  display: flex;
  gap: 4px;
  align-items: center;
}

.toolbar-group + .toolbar-group {
  padding-left: 12px;
  border-left: 1px solid var(--ui-border);
}

.toolbar-group button {
  padding: 4px 10px;
  border: 1px solid var(--ui-border);
  background: var(--ui-secondary);
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 12px;
  white-space: nowrap;
}

.toolbar-group button.active {
  background: var(--ui-primary);
  color: var(--ui-card);
  border-color: var(--ui-primary);
  animation: pulse-glow 2s ease-in-out infinite;
}

@keyframes pulse-glow {
  0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--ui-primary) 40%, transparent); }
  50% { box-shadow: 0 0 0 6px transparent; }
}

.toolbar-group button:hover:not(.active) {
  background: var(--ui-accent);
}

.toolbar-group button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.toolbar-label {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  margin-left: 4px;
}

.toolbar-group-exit {
  margin-left: auto;
}

.toolbar-close {
  background: var(--ui-success) !important;
  border-color: var(--ui-success) !important;
  color: white !important;
}

.route-confirm-btn {
  background: var(--ui-success) !important;
  border-color: var(--ui-success) !important;
  color: white !important;
}

.route-confirm-btn:disabled {
  background: color-mix(in srgb, var(--ui-success) 30%, transparent) !important;
  border-color: var(--ui-success) !important;
  color: var(--ui-muted-foreground) !important;
  cursor: not-allowed !important;
}

.route-cancel-btn {
  background: var(--ui-destructive) !important;
  border-color: var(--ui-destructive) !important;
  color: white !important;
}

.toolbar-hint {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  font-style: italic;
}

.terrain-picker {
  display: flex;
  gap: 6px;
  align-items: center;
  padding: 6px 12px;
  background: var(--ui-card);
  border-bottom: 1px solid var(--ui-border);
}

.picker-label {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  white-space: nowrap;
}

.color-btn {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: 2px solid transparent;
  cursor: pointer;
}

.color-btn.active {
  border-color: white;
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ui-foreground) 30%, transparent);
}

.marker-btn {
  padding: 4px 8px;
  border: 1px solid var(--ui-border);
  background: var(--ui-secondary);
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 15px;
}

.marker-btn.active {
  background: var(--ui-primary);
  border-color: var(--ui-primary);
}

.marker-name-input {
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--ui-border);
  background: var(--ui-secondary);
  color: var(--ui-foreground);
  font-size: 12px;
  outline: none;
}

.marker-name-input:focus {
  border-color: var(--ui-primary);
}

.canvas-wrapper {
  flex: 1;
  position: relative;
  overflow: hidden;
}

.canvas-wrapper canvas {
  display: block;
  width: 100%;
  height: 100%;
}

/* 选中对象属性条（2026-12-23）：浮在画布上方居中（走主题变量；z-index 18，低于节点详情浮窗 20） */
.area-obj-bar {
  position: absolute;
  left: 50%;
  top: 10px;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  max-width: calc(100% - 24px);
  padding: 6px 10px;
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
  z-index: 18;
  font-size: 12px;
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
}
.area-obj-bar .obj-kind { color: var(--ui-foreground); font-weight: 600; }
.area-obj-bar .obj-name {
  width: 160px;
  padding: 3px 6px;
  font-size: 12px;
  color: var(--ui-foreground);
  background: var(--ui-secondary);
  border: 1px solid var(--ui-border);
  border-radius: 4px;
}
.area-obj-bar .obj-btn {
  padding: 3px 8px;
  font-size: 12px;
  cursor: pointer;
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  background: var(--ui-secondary);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
}
.area-obj-bar .obj-btn:hover { color: var(--ui-foreground); background: var(--ui-accent); }
.area-obj-bar .obj-btn.danger { color: var(--ui-destructive); }
.area-obj-bar .obj-btn:disabled { opacity: 0.5; cursor: default; }
.area-obj-bar .obj-hint { opacity: 0.7; font-size: 12px; white-space: nowrap; }

.node-detail-popover {
  position: absolute;
  top: 8px;
  right: 8px;
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
  min-width: 200px;
  z-index: 20;
}

.popover-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 12px;
  border-bottom: 1px solid var(--ui-border);
}

.popover-header h4 {
  font-size: 13px;
  margin: 0;
}

.close-btn {
  background: none;
  border: none;
  color: var(--ui-muted-foreground);
  cursor: pointer;
  font-size: 15px;
}

.popover-body {
  padding: 8px 12px;
}

.detail-row {
  display: flex;
  gap: 8px;
  margin-bottom: 4px;
}

.detail-label {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  text-transform: uppercase;
  min-width: 50px;
}

.detail-value {
  font-size: 12px;
  color: var(--ui-foreground);
}

.popover-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.adopt-btn {
  padding: 4px 10px;
  border: 1px solid var(--ui-border);
  background: var(--ui-secondary);
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 12px;
  white-space: nowrap;
}

.adopt-btn:hover {
  background: var(--ui-accent);
}

.adopt-btn.ghost {
  background: transparent;
}

.adopt-btn.primary {
  background: var(--ui-primary);
  color: var(--ui-card);
  border-color: var(--ui-primary);
}

.adopt-btn.danger {
  border-color: var(--ui-destructive);
  color: var(--ui-destructive);
}

.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: var(--ui-overlay);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 100;
}

.modal-dialog {
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  padding: 20px;
  min-width: 300px;
}

.modal-dialog h3 {
  margin: 0 0 16px 0;
  font-size: 15px;
}

.form-row {
  margin-bottom: 12px;
}

.form-row label {
  display: block;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  margin-bottom: 4px;
}

.form-row input,
.form-row select {
  width: 100%;
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--ui-input);
  background: var(--ui-field);
  color: var(--ui-foreground);
  font-size: 12px;
  outline: none;
}

.form-row input:focus,
.form-row select:focus {
  border-color: var(--ui-primary);
}

.modal-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}

/* 转正提示：id 同步结果（ok）/ 同名冲突降级（warn） */
.promote-notice {
  margin: 6px 0 0;
  padding: 5px 7px;
  border-radius: 6px;
  font-size: 12px;
  line-height: 1.5;
  word-break: break-all;
}
.promote-notice.ok { background: color-mix(in srgb, var(--ui-success) 16%, transparent); color: var(--ui-success); }
.promote-notice.warn { background: color-mix(in srgb, var(--ui-warning) 18%, transparent); color: var(--ui-warning); }
</style>
