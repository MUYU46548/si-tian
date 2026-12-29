<template>
  <div class="interior-container">
    <div class="map-header">
      <div class="header-left">
        <div class="header-title-row">
          <Button variant="ghost" size="xs" class="back-btn" @click="store.backToArea()" title="返回区域地图">← 返回</Button>
          <h2>{{ buildingNode?.name }} — 建筑内部</h2>
          <!-- A21：整栋占地（世界平面尺寸）。读节点上的派生字段，指纹对不上时现算 -->
          <span v-if="buildingFootprintText" class="building-size" data-testid="building-footprint"
                :title="`整栋建筑的外接尺寸（含墙厚）与屋顶盖住的面积：${buildingFootprintText}`">
            整栋 {{ buildingFootprintText }}
          </span>
          <!-- 相邻建筑切换器 -->
          <div v-if="sameAreaBuildings.length > 1" class="building-switcher">
            <Button variant="ghost" size="xs" class="building-switch-btn" @click="showBuildingMenu = !showBuildingMenu" title="切换同区域建筑">
              <Icon name="building" :size="13"/> {{ sameAreaBuildings.length }}
            </Button>
            <div v-if="showBuildingMenu" class="building-menu" @click.stop>
              <div 
                v-for="b in sameAreaBuildings" 
                :key="b.id" 
                :class="{ current: b.id === buildingNode?.id }"
                @click="switchBuilding(b)"
              >{{ b.displayName || b.name }}</div>
            </div>
          </div>
        </div>
        <p class="hint">
          <span v-if="!editMode">
            点击家具选中 · 拖拽移动 · 滚动缩放 · 拖拽空白处平移 ·
            <a href="#" @click.prevent="enterEditMode">编辑</a>
          </span>
          <span v-else class="edit-hint">
            <strong>编辑模式</strong> —
            {{ interactionMode === 'pan' ? '拖拽家具移动 / 点击选中 / Shift+点击多选 / Shift+拖拽框选' : '' }}
            {{ interactionMode === 'add_furniture' ? '点击空白处放置家具' : '' }}
            {{ interactionMode === 'add_room' ? '选一个房间模板后点击空白处整间放置（一次可撤销）' : '' }}
            {{ interactionMode === 'add_stairs' ? '点两下画一跑楼梯：第一下起步、第二下上落（Esc 结束这一跑）' : '' }}
            · <a href="#" @click.prevent="exitEditMode">退出</a>
          </span>
        </p>
      </div>
      <div class="header-actions">
        <!-- 外观（3D）：同一份楼层数据的第二种渲染，只读预览，不进编辑态 -->
        <Button variant="ghost" size="xs" class="adopt-btn exterior-btn" @click="showExterior = true" :disabled="!canShowExterior"
                :title="canShowExterior ? '以 3D 看这栋楼的外观（墙挤成体块 + 屋顶，可转动）' : '这栋楼还没有墙：先在“编辑地图 → 画墙”里画几面墙'">
          <Icon name="cube" :size="14" /> 外观
        </Button>
        <!-- 出图（2026-11-14，第 4 刀）：A4 横向图纸，比例尺/指北针/图例/标题栏/房间面积表 -->
        <Button variant="ghost" size="xs" class="adopt-btn export-btn" @click="exportPlanSheet" :disabled="!canShowExterior || exporting"
                :title="canShowExterior ? '导出当前楼层的平面图（A4 横版，带比例尺、指北针、图例、标题栏、房间面积表）' : '这栋楼还没有墙，没有可出的平面图'">
          <Icon name="export" :size="14" /> {{ exporting ? '生成中…' : '出图' }}
        </Button>
        <Button variant="ghost" size="xs" class="adopt-btn shortcut-btn" @click="shortcutsHelpOpen = true" data-testid="shortcuts-open"
                title="快捷键一览（也可以按 ? 或 F1）">
          <Icon name="help-circle" :size="14" /> 快捷键
        </Button>
        <span v-if="exportMsg" class="export-msg" :class="{ err: exportMsgErr }">{{ exportMsg }}</span>
        <template v-if="!editMode">
          <Button variant="ghost" size="xs" class="adopt-btn edit-entry-btn" @click="enterEditMode" :disabled="store.isReadOnly"
                  :title="store.isReadOnly ? store.readOnlyReason : '进入编辑模式：放置/拖拽家具'"><Icon name="pencil" :size="14"/> 编辑地图</Button>
        </template>
      </div>
    </div>

    <!-- 楼层切换栏 -->
    <div class="floor-bar">
      <div class="floor-tabs">
        <Button variant="ghost" size="xs"
          v-for="floor in floors"
          :key="floor.id"
          :class="['floor-tab', { active: currentFloorId === floor.id }]"
          @click="selectFloor(floor.id)"
          :title="`${floor.name} (${floor.furniture?.length || 0} 物品) · 地面 ${formatLength(floor.elevation || 0)}`"
        >
          <span class="floor-level">{{ floor.level + 1 }}F</span>
          <span class="floor-name">{{ floor.name }}</span>
        </Button>
      </div>
      <div class="floor-actions">
        <!-- A14：本层标高写出来（以前 elevation 只在数据里，界面从不显示） -->
        <span class="floor-elev" data-testid="floor-elevation"
              :title="`本层地面标高 ${elevationText}${floorAbove ? `；上一层 ${formatLength(Number(floorAbove.elevation) || 0)}` : '；上方没有楼层'}`">
          地面 {{ elevationText }}
        </span>
        <!-- ⚠️ 本栏**不受 editMode 控制**（楼层切换在浏览态也要用），所以只读灰禁必须写在这里：
             否则只读态下这三个按钮照常可点 → 改内存但永不落盘 = 用户以为删掉了、重启又回来 -->
        <Button variant="ghost" size="xs" class="floor-btn" @click="addFloor" :disabled="store.isReadOnly"
                :title="store.isReadOnly ? store.readOnlyReason : '添加楼层'"><Icon name="plus" :size="13"/> 楼层</Button>
        <Button variant="ghost" size="xs" class="floor-btn" @click="renameFloor" :disabled="store.isReadOnly || floors.length <= 1"
                :title="store.isReadOnly ? store.readOnlyReason : '重命名楼层'"><Icon name="pencil" :size="13"/> 命名</Button>
        <Button variant="ghost" size="xs" class="floor-btn danger" @click="removeFloor" :disabled="store.isReadOnly || floors.length <= 1"
                :title="store.isReadOnly ? store.readOnlyReason : '删除当前楼层'"><Icon name="trash" :size="13"/> 删除</Button>
      </div>
    </div>

    <!-- 编辑工具栏 -->
    <div v-if="editMode" class="edit-toolbar-wrap">
      <div class="edit-toolbar">
        <div class="toolbar-group" title="工具">
          <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'pan' }" @click="interactionMode = 'pan'" title="拖拽平移 / 选中家具"><Icon name="hand" :size="13"/> 拖手</Button>
          <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'add_furniture' }" @click="interactionMode = 'add_furniture'" title="点击空白处放置家具"><Icon name="armchair" :size="13"/> 家具</Button>
          <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'add_room' }" @click="interactionMode = 'add_room'" title="房间模板：一键铺好整间（卧室/厨房/大厅/书房/仓库），一次操作可撤销"><Icon name="home" :size="13"/> 房间模板</Button>
          <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'add_wall' }" @click="interactionMode = 'add_wall'; wallDraftStart = null" title="画墙：点一下定起点，再点一下成墙（可连续画，Esc 结束）。墙围合成房间会自动出名字和面积"><Icon name="square" :size="13"/> 画墙</Button>
          <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'add_door' }" @click="interactionMode = 'add_door'" title="放门：点在墙上，门按点到的位置放上去"><Icon name="home" :size="13"/> 门</Button>
          <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'add_window' }" @click="interactionMode = 'add_window'" title="放窗：点在墙上"><Icon name="grid" :size="13"/> 窗</Button>
          <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'add_stairs' }" @click="startStairTool" title="画楼梯：点一下定起步点，再点一下定上落点。级数按层高自动算，上一层楼板会自动开洞"><Icon name="stairs" :size="13"/> 楼梯</Button>
          <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'add_column' }" @click="startColumnTool" title="放柱：点一下放一根柱。柱从本层地面长到本层墙顶，截面在右边选" data-testid="tool-column"><Icon name="cube" :size="13"/> 柱</Button>
          <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'add_hole' }" @click="startHoleTool" title="画楼板洞口：点两下画一个矩形洞（检修口 / 挑空）。本层楼板会被切出这个洞" data-testid="tool-hole"><Icon name="square" :size="13"/> 洞口</Button>
        </div>

        <div class="toolbar-group" title="墙厚" v-if="interactionMode === 'add_wall'">
          <span class="toolbar-label">墙厚</span>
          <Button variant="ghost" size="xs" v-for="t in [8, 12, 24]" :key="t" :class="{ active: wallThickness === t }" @click="wallThickness = t">{{ t }}cm</Button>
          <Button variant="ghost" size="xs" @click="wallDraftStart = null" :disabled="!wallDraftStart" title="结束当前这段墙（Esc）">结束</Button>
        </div>

        <div class="toolbar-group" title="楼梯" v-if="interactionMode === 'add_stairs'">
          <span class="toolbar-label">梯宽</span>
          <Button variant="ghost" size="xs" v-for="w in [80, 100, 120]" :key="w" :class="{ active: stairWidth === w }"
                  @click="stairWidth = w" data-testid="stair-width-opt">{{ w }}cm</Button>
          <span class="toolbar-hint" data-testid="stair-auto-hint">
            自动 {{ autoStepHint.steps }} 级 · 升 {{ formatLength(Math.abs(autoStepHint.rise)) }}
          </span>
          <Button variant="ghost" size="xs" @click="stairsDraftStart = null" :disabled="!stairsDraftStart" title="结束这一跑（Esc）">结束</Button>
        </div>

        <div class="toolbar-group" title="柱" v-if="interactionMode === 'add_column' || currentColumn">
          <span class="toolbar-label">柱截面</span>
          <Button variant="ghost" size="xs" v-for="s in COLUMN_SIZE_OPTIONS" :key="s"
                  :class="{ active: (currentColumn ? currentColumn.size : columnSize) === s }"
                  @click="applyColumnSize(s)" data-testid="column-size-opt">{{ s }}cm</Button>
          <Button variant="ghost" size="xs" v-if="currentColumn" @click="deleteSelectedColumn" data-testid="column-delete"
                  title="删掉选中的这根柱（可撤销）">删除这根</Button>
          <span v-else class="toolbar-hint">点画布放一根 · Esc 结束</span>
        </div>

        <div class="toolbar-group" title="洞口" v-if="interactionMode === 'add_hole' || currentHole">
          <span class="toolbar-label">
            {{ currentHole ? `洞口 ${Math.round(currentHole.w)}×${Math.round(currentHole.h)}cm` : '点两下画矩形洞' }}
          </span>
          <Button variant="ghost" size="xs" v-if="currentHole" @click="deleteSelectedHole" data-testid="hole-delete"
                  title="删掉这个洞口（可撤销）">删除洞口</Button>
          <Button variant="ghost" size="xs" v-else @click="holeDraftStart = null" :disabled="!holeDraftStart"
                  title="取消这一下（Esc）">取消</Button>
        </div>

        <div class="toolbar-group" title="多选墙" v-if="selectedWallIds.length > 1">
          <span class="toolbar-label" data-testid="walls-selected">{{ selectedWallIds.length }} 面墙已选</span>
          <Button variant="ghost" size="xs" @click="deleteSelectedWalls" data-testid="walls-delete" title="一次删掉这些墙（挂在上面的门窗一起删，一条撤销）">删除选中</Button>
          <Button variant="ghost" size="xs" @click="clearWallSelection" title="取消选中（Esc）">取消选中</Button>
        </div>

        <div class="toolbar-group" title="房间" v-if="currentRoom">
          <span class="toolbar-label" data-testid="room-selected">
            {{ currentRoom.name || '未命名房间' }} · {{ formatArea(currentRoomArea) }}
          </span>
          <Button variant="ghost" size="xs" @click="renameSelectedRoom" data-testid="room-rename" title="给这间房起个名字（双击房间也可以）">改名</Button>
          <label class="toolbar-field" title="房间地面材质：平面图上铺纹理，3D 里用同一份底色">
            <span>地面</span>
            <select :value="currentRoomFloorTexture" @change="applyRoomFloorTexture($event.target.value)"
                    data-testid="room-floor-texture">
              <option v-for="t in FLOOR_TEXTURES" :key="t.id" :value="t.id">{{ t.label }}</option>
            </select>
          </label>
          <label class="toolbar-field" title="吊顶材质：平面图上画虚线范围并标注净高；3D 里要打开外观面板的“吊顶”开关才画出来">
            <span>吊顶</span>
            <select :value="currentRoomCeilingTexture" @change="applyRoomCeilingTexture($event.target.value)"
                    data-testid="room-ceiling-texture">
              <option v-for="t in CEILING_TEXTURES" :key="t.id" :value="t.id">{{ t.label }}</option>
            </select>
          </label>
          <label v-if="currentRoomCeiling" class="toolbar-field" title="吊顶净高（离本层地面）：最低 200cm、最高 800cm，超出会被夹住">
            <span>净高</span>
            <input type="number" :value="currentRoomCeilingHeight" min="200" max="800" step="5"
                   @change="applyRoomCeilingHeight($event.target.value)" data-testid="room-ceiling-height" />
            <span class="unit">cm</span>
          </label>
          <Button variant="ghost" size="xs" @click="selectedRoomId = null" title="取消选中（Esc）">取消选中</Button>
        </div>

        <div class="toolbar-group" title="房间模板" v-if="interactionMode === 'add_room'">
          <span class="toolbar-label">模板</span>
          <Button variant="ghost" size="xs"
            v-for="tpl in ROOM_TEMPLATES"
            :key="tpl.id"
            :class="{ active: selectedRoomTemplate === tpl.id }"
            @click="selectedRoomTemplate = tpl.id"
            :title="tpl.hint || tpl.label"
          ><Icon :name="tpl.icon" :size="13"/> {{ tpl.label }}</Button>
        </div>

        <div class="toolbar-group" title="家具类型" v-if="interactionMode === 'add_furniture'">
          <span class="toolbar-label">类型</span>
          <Button variant="ghost" size="xs"
            v-for="ft in FURNITURE_TYPES"
            :key="ft.type"
            :class="{ active: selectedFurnitureType === ft.type }"
            @click="selectedFurnitureType = ft.type"
            :title="ft.label"
          ><Icon :name="ft.icon" :size="13"/> {{ ft.label }}</Button>
        </div>

        <div class="toolbar-group" title="绘制辅助">
          <Button variant="ghost" size="xs" :class="{ active: gridSnapEnabled }" @click="gridSnapEnabled = !gridSnapEnabled" title="网格对齐">⊞ 网格</Button>
          <template v-if="gridSnapEnabled">
            <span class="toolbar-label">间距</span>
            <Button variant="ghost" size="xs" v-for="s in [20, 40, 80]" :key="s" :class="{ active: gridSize === s }" @click="gridSize = s">{{ s }}</Button>
          </template>
          <Button variant="ghost" size="xs" :class="{ active: showDimensions }" @click="showDimensions = !showDimensions"
                  title="在每面墙上标出长度（关掉可让图更干净）"><Icon name="ruler" :size="13"/> 标注</Button>
        </div>

        <div class="toolbar-group" title="操作">
          <Button variant="ghost" size="xs" @click="deleteSelected" :disabled="!selectedFurniture && !selectedWallId && !selectedOpening" title="删除选中的家具 / 墙 / 门窗 (Del)"><Icon name="trash" :size="13"/> 删除</Button>
          <Button variant="ghost" size="xs" @click="rotateSelected" :disabled="!selectedFurniture" title="旋转选中家具 (R)">↻ 旋转</Button>
          <Button variant="ghost" size="xs" @click="openTransferDialog" :disabled="selectedFurnitureIds.length === 0" title="把选中的家具复制/移动到其他楼层（整批 = 一条 undo）"><Icon name="copy" :size="13"/> 跨楼层</Button>
          <Button variant="ghost" size="xs" @click="undo" :disabled="!store.canUndo">↶ 撤销</Button>
          <Button variant="ghost" size="xs" @click="redo" :disabled="!store.canRedo">↷ 重做</Button>
        </div>

        <div class="toolbar-group" title="视图">
          <Button variant="ghost" size="xs" :class="{ active: showRefImagePanel }" @click="showRefImagePanel = !showRefImagePanel" title="参考底图"><Icon name="image" :size="13"/> 参考图</Button>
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
        <label>导入室内平面图</label>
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
          <label>移除</label>
          <Button variant="ghost" size="xs" class="adopt-btn ghost" style="width:100%" @click="removeReferenceImage"><Icon name="trash" :size="13"/> 移除</Button>
        </div>
      </template>
    </div>

    <div class="canvas-wrapper">
      <canvas ref="canvas"></canvas>

      <!-- 家具自绘提示条（2026-11-14）：只在这个模式出现，写明怎么结束 -->
      <div v-if="shapeEdit.active" class="shape-edit-bar" data-testid="shape-edit-bar">
        <span class="shape-hint">
          在<b>{{ shapeItem?.name || '家具' }}</b>上依次点出轮廓
        </span>
        <span class="shape-count" data-testid="shape-count">{{ shapePointCount }} 点</span>
        <Button variant="ghost" size="xs" class="shape-btn" @click="undoShapePoint" :disabled="!shapePointCount"
                title="撤掉最后一个点 (Backspace)">撤一点</Button>
        <Button variant="ghost" size="xs" class="shape-btn" :class="{ active: shapeEdit.smooth }"
                @click="shapeEdit.smooth = !shapeEdit.smooth; renderer.requestRender()"
                data-testid="shape-smooth"
                :title="shapeEdit.smooth ? '当前：圆滑曲线（点仍是折线点，可随时切回）' : '把折线抹成圆滑曲线'">平滑</Button>
        <Button variant="ghost" size="xs" class="shape-btn primary" @click="finishShapeEdit" :disabled="shapePointCount < 3"
                :title="shapePointCount < 3 ? '至少 3 个点才能围出形状' : '闭合并保存 (Enter / 双击)'">完成</Button>
        <Button variant="ghost" size="xs" class="shape-btn" @click="cancelShapeEdit" title="放弃这次绘制 (Esc)">取消</Button>
        <span class="shape-tip">双击或 Enter 闭合 · 点回起点也能闭合</span>
      </div>

      <eagle-eye
        v-if="viewBounds"
        :view-bounds="viewportBounds"
        :elements="eyeElements"
        :world-bounds="worldBounds"
        @navigate="handleEagleEyeNavigate"
      />

      <!-- 右键菜单（2026-11-25）：与星域总览同一个 U3 组件，挂在 canvas-wrapper 内（相对定位基准） -->
      <context-menu :state="ctxMenu.state" @close="closeCtxMenu" />
    </div>

    <!-- 门窗详情浮窗（A11）：宽 / 高 / 窗台高 / 沿墙位置，都能改 -->
    <div v-if="selectedOpening && editingOpening" class="node-detail-popover opening-popover" data-testid="opening-popover">
      <div class="popover-header">
        <h4>{{ openingForm.kind === 'doors' ? '门' : '窗' }}</h4>
        <div class="popover-header-actions">
          <Button variant="ghost" size="xs" class="close-btn" @click="cancelOpeningEdit">×</Button>
        </div>
      </div>
      <div class="popover-body">
        <div class="detail-row">
          <span class="detail-label">洞口宽</span>
          <div class="rotation-input">
            <input type="number" v-model.number="openingForm.width" min="20" max="600" step="5" class="popover-number" data-testid="opening-width" />
            <span class="unit-label">cm</span>
          </div>
        </div>
        <div class="detail-row">
          <span class="detail-label">高</span>
          <div class="rotation-input">
            <input type="number" v-model.number="openingForm.height" min="20" max="400" step="5" class="popover-number" data-testid="opening-height" />
            <span class="unit-label">cm</span>
          </div>
        </div>
        <div class="detail-row" v-if="openingForm.kind === 'windows'">
          <span class="detail-label">窗台高</span>
          <div class="rotation-input">
            <input type="number" v-model.number="openingForm.sillHeight" min="0" max="300" step="5" class="popover-number" data-testid="opening-sill" />
            <span class="unit-label">cm</span>
          </div>
        </div>
        <!-- A12（2026-11-15）：门的铰点与开向 —— 弧从铰点扫 90°，画法与制图习惯一致 -->
        <div class="detail-row" v-if="openingForm.kind === 'doors'">
          <span class="detail-label">铰点</span>
          <select v-model="openingForm.hinge" class="popover-select" data-testid="door-hinge">
            <option value="start">左侧门框</option>
            <option value="end">右侧门框</option>
          </select>
        </div>
        <div class="detail-row" v-if="openingForm.kind === 'doors'">
          <span class="detail-label">开向</span>
          <select v-model="openingForm.swing" class="popover-select" data-testid="door-swing">
            <option value="in">向内开</option>
            <option value="out">向外开</option>
          </select>
        </div>
        <div class="detail-row">
          <span class="detail-label">沿墙位置</span>
          <input type="range" min="0.05" max="0.95" step="0.01" v-model.number="openingForm.position" class="opening-range" data-testid="opening-position" />
        </div>
        <!-- A25：门窗到墙两端的距离（只读，改位置/宽度会跟着变） -->
        <div class="detail-row" v-if="openingEnds">
          <span class="detail-label">距墙端</span>
          <span class="detail-value" data-testid="opening-ends">{{ openingEnds }}</span>
        </div>
        <div class="popover-actions">
          <Button variant="ghost" size="xs" class="adopt-btn" @click="saveOpeningEdit" data-testid="opening-save"
                  :disabled="store.isReadOnly" :title="store.isReadOnly ? store.readOnlyReason : '保存尺寸与位置（可撤销）'">保存</Button>
          <Button variant="ghost" size="xs" class="adopt-btn ghost" @click="deleteSelected" data-testid="opening-delete"
                  :disabled="store.isReadOnly" :title="store.isReadOnly ? store.readOnlyReason : '删除这个门窗（可撤销）'">删除</Button>
        </div>
      </div>
    </div>

    <!-- 楼梯详情浮窗（2026-11-15，A24）：级数 / 梯宽 / 上下行 + 通到哪一层 -->
    <div v-if="currentStair && editingStair" class="node-detail-popover stair-popover" data-testid="stair-popover">
      <div class="popover-header">
        <h4>楼梯</h4>
        <div class="popover-header-actions">
          <Button variant="ghost" size="xs" class="close-btn" @click="cancelStairEdit" title="关闭 (Esc)">×</Button>
        </div>
      </div>
      <div class="popover-body">
        <!-- 通到哪：A14 把 elevation 接进视图的直接产出，用户能对上"这几级爬到多高" -->
        <div class="detail-row">
          <span class="detail-label">通到</span>
          <span class="detail-value" data-testid="stair-target">
            <template v-if="selectedStairInfo && selectedStairInfo.target">
              {{ selectedStairInfo.target.name || '上一层' }}（{{ formatLength(Number(selectedStairInfo.target.elevation) || 0) }}）
            </template>
            <template v-else-if="selectedStairInfo && selectedStairInfo.dir === 'down'">本层下方没有楼层</template>
            <template v-else>本层上方没有楼层（这一跑暂时悬空）</template>
          </span>
        </div>
        <!-- 越界（2026-11-15 暮雨反馈）：楼梯画到墙外是"看得见但没人说"的错，这里必须报 -->
        <div class="detail-row stair-warn" v-if="selectedStairOutside" data-testid="stair-outside">
          <span class="detail-label">越界</span>
          <span class="detail-value warn">{{ selectedStairOutsidePct }}% 在房间外（画到墙外了）</span>
        </div>
        <div class="detail-row">
          <span class="detail-label">级数</span>
          <div class="rotation-input">
            <input type="number" v-model.number="stairForm.steps" min="0" max="40" step="1" class="popover-number" data-testid="stair-steps" />
            <span class="unit-label">级</span>
          </div>
        </div>
        <div class="detail-row">
          <span class="detail-label">梯宽</span>
          <div class="rotation-input">
            <input type="number" v-model.number="stairForm.width" min="40" max="400" step="10" class="popover-number" data-testid="stair-width" />
            <span class="unit-label">cm</span>
          </div>
        </div>
        <div class="detail-row">
          <span class="detail-label">方向</span>
          <select v-model="stairForm.direction" class="popover-select" data-testid="stair-direction">
            <option value="up">上行（通到上一层）</option>
            <option value="down">下行（通到下一层）</option>
          </select>
        </div>
        <div class="detail-row">
          <span class="detail-label">踏面 / 升高</span>
          <span class="detail-value" data-testid="stair-metrics">
            <template v-if="selectedStairInfo">
              {{ selectedStairInfo.steps }} 级 · 每级 {{ formatLength(Math.abs(selectedStairInfo.rise) / Math.max(1, selectedStairInfo.steps)) }} · 共 {{ formatLength(Math.abs(selectedStairInfo.rise)) }}
            </template>
          </span>
        </div>
        <p class="detail-hint">级数填 0 = 自动（按层高算，{{ selectedStairInfo ? selectedStairInfo.autoSteps : '' }} 级）</p>
        <p class="detail-hint">画布上可以直接拖：拖梯身整体挪、拖两端的方点改走向</p>
        <div class="popover-actions">
          <Button variant="ghost" size="xs" class="adopt-btn" @click="saveStairEdit" data-testid="stair-save"
                  :disabled="store.isReadOnly" :title="store.isReadOnly ? store.readOnlyReason : '保存（可撤销）'">保存</Button>
          <Button variant="ghost" size="xs" class="adopt-btn" @click="fitStairIntoRooms" data-testid="stair-fit"
                  v-if="selectedStairOutside"
                  :disabled="store.isReadOnly"
                  :title="store.isReadOnly ? store.readOnlyReason : '沿中心线把两端收进房间（保留最长的那段，可撤销）'">收进房间</Button>
          <Button variant="ghost" size="xs" class="adopt-btn ghost" @click="flipStair" data-testid="stair-flip"
                  :disabled="store.isReadOnly"
                  :title="store.isReadOnly ? store.readOnlyReason : '翻转起止点（方向画反了不用重画，可撤销）'">翻转起止</Button>
          <Button variant="ghost" size="xs" class="adopt-btn ghost" @click="deleteSelectedStair" data-testid="stair-delete"
                  :disabled="store.isReadOnly" :title="store.isReadOnly ? store.readOnlyReason : '删除这一跑（可撤销）'">删除</Button>
        </div>
      </div>
    </div>

    <!-- 快捷键一览（A27）：内容由 interior/shortcuts.js 的表生成，不在这里另抄一份 -->
    <div v-if="shortcutsHelpOpen" class="shortcuts-overlay" data-testid="shortcuts-help"
         @click.self="shortcutsHelpOpen = false">
      <div class="shortcuts-dialog">
        <div class="sc-head">
          <h4>快捷键</h4>
          <Button variant="ghost" size="xs" class="close-btn" @click="shortcutsHelpOpen = false" title="关闭 (Esc)">×</Button>
        </div>
        <div class="sc-groups">
          <section v-for="g in shortcutGroups" :key="g.group" class="sc-group">
            <h5>{{ g.group }}</h5>
            <div v-for="it in g.items" :key="it.id" class="sc-row">
              <span class="sc-keys">
                <kbd v-for="k in it.keys" :key="k">{{ k }}</kbd>
                <template v-if="it.alternates && it.alternates.length">
                  <span class="sc-or">或</span>
                  <kbd v-for="k in it.alternates[0]" :key="'alt-' + k">{{ k }}</kbd>
                </template>
              </span>
              <span class="sc-text"><b>{{ it.label }}</b><i>{{ it.hint }}</i></span>
            </div>
          </section>
        </div>
        <p class="sc-foot">
          原有按键照旧：<kbd>Del</kbd> 删除选中 · <kbd>R</kbd> 旋转家具 · <kbd>方向键</kbd> 微调 ·
          <kbd>Esc</kbd> 逐层退出 · <kbd>Shift</kbd> 正交画墙
        </p>
      </div>
    </div>

    <!-- 选中家具详情浮窗（可编辑） -->
    <div v-if="selectedFurniture && !editMode && !shapeEdit.active" class="node-detail-popover">
      <div class="popover-header">
        <h4 v-if="!editingPopover">{{ selectedFurniture.name }}</h4>
        <input v-else v-model="editForm.name" class="popover-title-input" placeholder="家具名称" />
        <div class="popover-header-actions">
          <Button variant="ghost" size="xs" v-if="!editingPopover" class="edit-btn" @click="startEditPopover" title="编辑这件家具的名称和类型"><Icon name="pencil" :size="12"/> 编辑</Button>
          <Button variant="ghost" size="xs" class="close-btn" @click="cancelEditPopover">×</Button>
        </div>
      </div>
      <div class="popover-body">
        <div class="detail-row">
          <span class="detail-label">类型</span>
          <select v-if="editingPopover" v-model="editForm.type" class="popover-select">
            <option v-for="ft in FURNITURE_TYPES" :key="ft.type" :value="ft.type">{{ ft.label }}</option>
          </select>
          <span v-else class="detail-value">{{ getFurnitureTypeLabel(selectedFurniture.type) }}</span>
        </div>
        <div class="detail-row">
          <span class="detail-label">位置</span>
          <span class="detail-value">X: {{ Math.round(selectedFurniture.x) }}, Y: {{ Math.round(selectedFurniture.y) }}</span>
        </div>
        <div class="detail-row">
          <span class="detail-label">尺寸</span>
          <div v-if="editingPopover" class="size-inputs">
            <input type="number" v-model.number="editForm.width" min="10" max="500" class="size-input" />
            <span class="size-sep">×</span>
            <input type="number" v-model.number="editForm.height" min="10" max="500" class="size-input" />
          </div>
          <span v-else class="detail-value">{{ selectedFurniture.width }} × {{ selectedFurniture.height }}</span>
        </div>
        <div class="detail-row">
          <span class="detail-label">旋转</span>
          <div v-if="editingPopover" class="rotation-input">
            <input type="number" v-model.number="editForm.rotation" min="0" max="359" step="1" class="popover-number" />
            <span class="unit-label">°</span>
          </div>
          <span v-else class="detail-value">{{ selectedFurniture.rotation || 0 }}°</span>
        </div>
        <div class="detail-row">
          <span class="detail-label">形状</span>
          <span class="detail-value" data-testid="shape-state">
            {{ selectedFurniture.custom ? `自定义（${selectedFurniture.custom.points.length} 点）` : '内置符号' }}
          </span>
        </div>
        <div class="shape-actions">
          <Button variant="ghost" size="xs" class="adopt-btn" @click="startShapeEdit" data-testid="shape-draw"
                  :disabled="store.isReadOnly"
                  :title="store.isReadOnly ? store.readOnlyReason : '在画布上点出这件家具的轮廓（可再点一次接着改）'">
            <Icon name="pencil" :size="12" /> 画形状
          </Button>
          <Button variant="ghost" size="xs" v-if="selectedFurniture.custom" class="adopt-btn ghost" @click="clearFurnitureShape"
                  data-testid="shape-reset" :disabled="store.isReadOnly" title="丢掉自定义形状，恢复内置符号">
            恢复默认
          </Button>
          <Button variant="ghost" size="xs" v-if="selectedFurniture.custom" class="adopt-btn ghost" @click="saveAsShapeTemplate"
                  data-testid="shape-save-tpl" :disabled="store.isReadOnly"
                  title="把这个形状存成模板（存本机，不进项目文件），以后套到别的家具上">
            存为模板
          </Button>
        </div>
        <!-- 形状模板（本机）：同一栋楼里做一排一样的柜子，不用挨个重画 -->
        <div v-if="shapeTemplates.length" class="shape-tpl-row">
          <select v-model="pickedTemplateId" class="popover-select" data-testid="shape-tpl-select">
            <option value="">选择形状模板…</option>
            <option v-for="t in shapeTemplates" :key="t.id" :value="t.id">{{ t.name }}（{{ t.width }}×{{ t.height }}）</option>
          </select>
          <Button variant="ghost" size="xs" class="adopt-btn" @click="applyShapeTemplate" :disabled="!pickedTemplateId || store.isReadOnly"
                  data-testid="shape-apply-tpl" title="把选中模板套到这件家具上（中心不动）">套用</Button>
          <Button variant="ghost" size="xs" class="adopt-btn ghost" @click="removeShapeTemplate" :disabled="!pickedTemplateId"
                  data-testid="shape-del-tpl" title="删掉这个模板（只删本机记录）">删除</Button>
        </div>
        <div v-if="editingPopover" class="popover-actions">
          <Button variant="ghost" size="xs" class="adopt-btn" @click="saveEditPopover">保存</Button>
          <Button variant="ghost" size="xs" class="adopt-btn ghost" @click="cancelEditPopover">取消</Button>
        </div>
      </div>
    </div>

    <!-- 跨楼层复制/移动对话框（R5-3） -->
    <div v-if="transferDialogOpen" class="modal-overlay" @click.self="transferDialogOpen = false">
      <div class="modal-dialog">
        <h3>跨楼层复制 / 移动</h3>
        <div class="form-row">
          <label>选中</label>
          <span>{{ selectedFurnitureIds.length }} 件家具</span>
        </div>
        <div class="form-row">
          <label>方式</label>
          <select v-model="transferMode">
            <option value="copy">复制（原层保留）</option>
            <option value="move">移动（原层移除）</option>
          </select>
        </div>
        <div class="form-row">
          <label>目标楼层</label>
          <select v-model="transferTargetFloorId">
            <option v-for="fl in floors" :key="fl.id" :value="fl.id" :disabled="fl.id === currentFloorId">
              {{ fl.name }}{{ fl.id === currentFloorId ? '（当前层）' : '' }}
            </option>
          </select>
        </div>
        <div class="modal-actions">
          <Button variant="ghost" size="xs" class="adopt-btn primary" @click="confirmTransfer" :disabled="!canTransfer">确定</Button>
          <Button variant="ghost" size="xs" class="adopt-btn ghost" @click="transferDialogOpen = false">取消</Button>
        </div>
      </div>
    </div>

    <!-- 添加家具对话框 -->
    <div v-if="addFurnitureDialogOpen" class="modal-overlay" @click.self="addFurnitureDialogOpen = false">
      <div class="modal-dialog">
        <h3>放置家具</h3>
        <div class="form-row">
          <label>名称</label>
          <input v-model="newFurnitureName" placeholder="家具名称" @keyup.enter="confirmAddFurniture" />
        </div>
        <div class="form-row">
          <label>类型</label>
          <select v-model="newFurnitureType">
            <option v-for="ft in FURNITURE_TYPES" :key="ft.type" :value="ft.type">{{ ft.label }}</option>
          </select>
        </div>
        <div class="form-row">
          <label>宽度</label>
          <input type="number" v-model.number="newFurnitureWidth" min="10" max="500" />
        </div>
        <div class="form-row">
          <label>高度</label>
          <input type="number" v-model.number="newFurnitureHeight" min="10" max="500" />
        </div>
        <div class="modal-actions">
          <Button variant="ghost" size="xs" class="adopt-btn" @click="confirmAddFurniture">放置</Button>
          <Button variant="ghost" size="xs" class="adopt-btn ghost" @click="addFurnitureDialogOpen = false">取消</Button>
        </div>
      </div>
    </div>

    <!-- 外观（3D）：覆盖整个内部视图；关闭即销毁（three 不进常驻内存） -->
    <exterior-view
      v-if="showExterior"
      :building-name="buildingNode?.name"
      :floors="floors"
      @close="showExterior = false"
    />
  </div>
</template>

<script setup>
import { canvasFont } from '../utils/mapTextStyles';
import { drawIconOrEmoji } from '../utils/canvasIcon';
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { ref, computed, watch, reactive, onMounted, onUnmounted } from 'vue';
import { useGeodataStore } from '../store/geodata';
// 单一写闸门（2026-09-21 补齐）：只读态下“进入编辑模式”也要拦 —— 内部视图的楼层/家具改动
// 曾经可以照改内存、但不会落盘（静默丢数据）。
import { guardWrite } from '../store/writeGate';
import { useCanvasRenderer } from '../composables/useCanvasRenderer';
import { useContextMenu } from '../composables/useContextMenu';
import { usePromptDialog } from '../composables/usePromptDialog';
import EagleEye from './EagleEye.vue';
import { computeViewBounds } from '../utils/viewport';
import { withAlpha } from '../utils/colorUtil';
import { getPreset, drawStyledLabel } from '../utils/labelStyles';
// 建筑内部（2026-11-13 第 1/3 刀）：墙由工具栏画，房间由墙自动围合
import { detectRooms, mergeDetectedRooms } from '../utils/roomDetection';
import { drawInteriorFloor, drawStairSymbol, drawFloorHoles } from '../interior/renderFloor';
// 家具真实尺寸表（A18）：UI 与"重排旧项目"命令共用一份
import { furnitureSize } from '../interior/furnitureSizes.js';
import {
  FLOOR_TEXTURES, CEILING_TEXTURES, normalizeCeiling,
} from '../interior/floorPatterns';
import { DEFAULT_WALL_THICKNESS, formatLength, formatArea, fitZoom } from '../utils/interiorUnits';
// 外观（2026-11-14）：同一份楼层数据的 3D 渲染。three 只在点开时动态加载。
import ExteriorView from './ExteriorView.vue';
// 右键菜单（2026-11-25）：用户原话“左键应选中、右键应出菜单/删除，现在都没有”。
// 建筑内部此前**一个 contextmenu 监听器都没有**（GalaxyMap / ScenarioMap 都有），
// 所以右键在画布上是死键。这里复用全仓统一的 U3 框架，不另造一套菜单。
import ContextMenu from './ContextMenu.vue';
import { hasWalls } from '../interior/buildShell';
// 出图（第 4 刀）：版式是纯函数，平面图本体仍走 drawInteriorFloor（换 print 主题）= 同源
import { buildPlanSheet, drawPlanSheet } from '../interior/planSheet';
import { drawFurnitureSymbol } from '../interior/furnitureSymbols';
import { worldPointsToCustom, customToWorldPoints } from '../interior/customShape';
import { collectTargets, resolveSnap } from '../interior/alignment';
import { findShortcut, groupShortcuts } from '../interior/shortcuts';
// 楼梯（2026-11-15，A24/A16/A14）：几何全在 stairs.js，视图只读它 —— 2D/3D/洞口同源
import {
  STAIR_DEFAULTS, stairTreads, stairRise, stairStepCount,
  stairFootprint, stairTargetFloor, stairDirection,
  orderFloorsByElevation, stairOutsideInfo, fitStairInside,
} from '../interior/stairs.js';
// 柱（2026-11-15，A24 余）：几何与命中都在 columns.js（纯函数），视图只读它
import { COLUMN_DEFAULTS, columnAtPoint } from '../interior/columns.js';
// 楼板洞口（2026-11-15，A16 余）：楼梯自动开的 + 手画的，合并口径只此一处
import { allHolesForFloor, holeAtPoint, holePolygon, HOLE_DEFAULTS } from '../interior/floorHoles.js';
// A21（2026-11-16）：整栋占地（节点上的派生字段 + 读侧兜底）
import { readFootprint, describeFootprint } from '../interior/footprintField.js';
import { getRoomPolygon, polygonArea, pointInPolygon } from '../utils/roomDetection';

const props = defineProps({
  buildingNode: { type: Object, default: null },
});

const store = useGeodataStore();

const canvas = ref(null);
const editMode = ref(false);
const interactionMode = ref('pan');
const selectedFurniture = ref(null);
const selectedFurnitureIds = ref([]); // 多选家具 ID 列表
const gridSnapEnabled = ref(true);
const gridSize = ref(40);

// ===== 参考图底图 =====
const showRefImagePanel = ref(false);
const refImageLoading = ref(false);
const refOpacity = ref(0.5);
const refScale = ref(1);
const activeRefIndex = ref(0);
const refImageObjs = reactive({});
const referenceImages = computed(() => store.interiorReferenceImages[props.buildingNode?.id] || []);
const referenceImage = computed(() => referenceImages.value[activeRefIndex.value] || null);

// 家具类型
/** 室内画布自己的标签样式（深字 + 白描边 + 屏幕恒定 11px） */
const INTERIOR_LABEL_STYLE = {
  fontFamily: 'sans-serif',
  fontSize: 11,
  weight: '600',
  color: '#48535f',
  stroke: { enabled: true, color: 'rgba(255,255,255,0.92)', width: 2.5 },
  shadow: { enabled: false, color: 'rgba(0,0,0,0.4)', blur: 4 },
  background: { enabled: false, color: '#ffffff', opacity: 0.5, padding: 2 },
  lockScreenSize: true,
};

const FURNITURE_TYPES = [
  { type: 'generic', label: '通用', icon: 'package', color: '#8B8B8B' },
  { type: 'table', label: '桌子', icon: 'table', color: '#A0522D' },
  { type: 'chair', label: '椅子', icon: 'armchair', color: '#CD853F' },
  { type: 'bed', label: '床', icon: 'bed', color: '#4682B4' },
  { type: 'chest', label: '柜子', icon: 'archive', color: '#8B4513' },
  { type: 'wardrobe', label: '衣柜', icon: 'archive', color: '#6B4226' },
  { type: 'sofa', label: '沙发', icon: 'armchair', color: '#6E7F8D' },
  { type: 'decoration', label: '装饰', icon: 'vase', color: '#DAA520' },
  { type: 'door', label: '门', icon: 'door-open', color: '#696969' },
  { type: 'window', label: '窗', icon: 'window', color: '#87CEEB' },
  // 区域类型（院落/园林）
  { type: 'courtyard', label: '院落', icon: 'home', color: '#4CAF50', isArea: true },
  { type: 'garden', label: '园林', icon: 'tree', color: '#2E7D32', isArea: true },
  { type: 'corridor', label: '走廊', icon: 'route', color: '#FF9800', isArea: true },
  { type: 'pond', label: '水池', icon: 'droplet', color: '#2196F3', isArea: true },
  { type: 'wall', label: '围墙', icon: 'fence', color: '#795548', isArea: true },
];

// 判断是否为区域类型
function isAreaType(type) {
  const ft = FURNITURE_TYPES.find(t => t.type === type);
  return ft?.isArea || false;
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
  if (!props.buildingNode) return;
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
        store.updateInteriorReferenceImage(props.buildingNode.id, refImage);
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
  store.updateInteriorReferenceImage(props.buildingNode.id, {
    ...referenceImage.value,
    opacity: refOpacity.value,
  });
}

function updateRefScale() {
  if (!referenceImage.value) return;
  store.updateInteriorReferenceImage(props.buildingNode.id, {
    ...referenceImage.value,
    scale: refScale.value,
  });
}

function removeReferenceImage() {
  const ref = referenceImage.value;
  if (!ref) return;
  store.removeInteriorReferenceImage(props.buildingNode.id, ref.id);
  delete refImageObjs[ref.id];
}

function removeRefListItem(idx) {
  const ref = referenceImages.value[idx];
  if (!ref) return;
  store.removeInteriorReferenceImage(props.buildingNode.id, ref.id);
  delete refImageObjs[ref.id];
  if (activeRefIndex.value >= referenceImages.value.length) {
    activeRefIndex.value = Math.max(0, referenceImages.value.length - 1);
  }
}

const selectedFurnitureType = ref('generic');
const selectedRoomTemplate = ref('bedroom');
// R5-3 跨楼层复制/移动
const transferDialogOpen = ref(false);
const transferTargetFloorId = ref(null);
const transferMode = ref('copy');

// 添加家具对话框
const addFurnitureDialogOpen = ref(false);
const newFurnitureName = ref('');
const newFurnitureType = ref('generic');
const newFurnitureWidth = ref(60);
const newFurnitureHeight = ref(40);
const addFurnitureWorldPos = ref({ x: 0, y: 0 });

// ===== 房间模板（R5-1）：一键铺好整间，一次操作 = 一条 undo =====
// 坐标是相对“点击点”的偏移；尺寸取 getDefaultSize（单一事实源，不重复写死宽高）
// ⚠️ 偏移必须是网格步长（20）的整数倍 —— 开启网格吸附时基点会被吸附，
// 若偏移不整则整间里会有家具落在网格外（test_25 会守这条）
const ROOM_TEMPLATES = [
  {
    id: 'bedroom', label: '卧室', icon: 'bed', hint: '床 + 两侧柜 + 装饰',
    items: [
      { type: 'bed', name: '床', dx: 0, dy: 0 },
      { type: 'chest', name: '衣柜', dx: -180, dy: -80 },
      { type: 'chest', name: '床头柜', dx: 180, dy: 0 },
      { type: 'decoration', name: '挂饰', dx: 0, dy: 140 },
    ],
  },
  {
    id: 'kitchen', label: '厨房', icon: 'package', hint: '餐桌 + 灶台 + 储物 + 椅',
    items: [
      { type: 'table', name: '料理台', dx: 0, dy: 0 },
      { type: 'chest', name: '灶台', dx: -160, dy: -80 },
      { type: 'chest', name: '储物柜', dx: 160, dy: -80 },
      { type: 'chair', name: '凳', dx: 0, dy: 100 },
    ],
  },
  {
    id: 'hall', label: '大厅', icon: 'table', hint: '长桌 + 四椅 + 双装饰',
    items: [
      { type: 'table', name: '长桌', dx: 0, dy: 0 },
      { type: 'chair', name: '椅·左', dx: -100, dy: 0 },
      { type: 'chair', name: '椅·右', dx: 100, dy: 0 },
      { type: 'chair', name: '椅·上', dx: 0, dy: -80 },
      { type: 'chair', name: '椅·下', dx: 0, dy: 80 },
      { type: 'decoration', name: '装饰·左', dx: -220, dy: -80 },
      { type: 'decoration', name: '装饰·右', dx: 220, dy: -80 },
    ],
  },
  {
    id: 'study', label: '书房', icon: 'book', hint: '书桌 + 椅 + 双书柜',
    items: [
      { type: 'table', name: '书桌', dx: 0, dy: 0 },
      { type: 'chair', name: '椅', dx: 0, dy: 100 },
      { type: 'chest', name: '书柜·一', dx: 160, dy: -80 },
      { type: 'chest', name: '书柜·二', dx: 160, dy: 40 },
    ],
  },
  {
    id: 'storage', label: '仓库', icon: 'archive', hint: '四组货架',
    items: [
      { type: 'chest', name: '货架·一', dx: -120, dy: -80 },
      { type: 'chest', name: '货架·二', dx: 120, dy: -80 },
      { type: 'chest', name: '货架·三', dx: -120, dy: 80 },
      { type: 'chest', name: '货架·四', dx: 120, dy: 80 },
    ],
  },
];

function getDefaultSize(type) {
  // 2026-11-13：从"整数凑的方块"改成**真实尺寸**（cm）。原来一张床 100×80 ——
  // 比单人床还小，房间和家具的比例一眼就不对。坐标口径见 utils/interiorUnits.js。
  // 2026-11-16（A18）：表搬到 interior/furnitureSizes.js —— 重排旧项目的命令用的是**同一份**，
  // 否则"UI 放的新家具是 200×150、命令算的是另一套"，两边迟早漂移。
  const s = furnitureSize(type);
  return { w: s.w, h: s.h };
}

// 类型变化时自动调整默认尺寸
watch(newFurnitureType, (type) => {
  const size = getDefaultSize(type);
  newFurnitureWidth.value = size.w;
  newFurnitureHeight.value = size.h;
});

// 家具详情浮窗编辑
const editingPopover = ref(false);
const editForm = reactive({
  name: '',
  type: 'generic',
  width: 40,
  height: 40,
  rotation: 0,
});

// 当前楼层列表
const floors = computed(() => {
  if (!props.buildingNode) return [];
  const data = store.interiorData[props.buildingNode.id];
  return data?.floors || [];
});

// A21（2026-11-16）：整栋占地。优先用节点上的派生字段（指纹一致才作数），
// 不一致/缺失时现算 —— 所以旧项目、外部改过的文件、还没刷新的现场都能显示正确尺寸。
const buildingFootprint = computed(() => {
  const node = props.buildingNode;
  if (!node) return null;
  const data = store.interiorData && store.interiorData[node.id];
  return readFootprint(node, data && data.floors);
});
const buildingFootprintText = computed(() => describeFootprint(buildingFootprint.value));

// 外观（3D）：没有墙就没什么可看的 —— 按钮灰禁并说明原因，不让用户点进去看空白
const showExterior = ref(false);
const canShowExterior = computed(() => hasWalls(floors.value));

// ===== 出图（2026-11-14，第 4 刀）=====
const exporting = ref(false);
const exportMsg = ref('');
const exportMsgErr = ref(false);
let exportTimer = 0;

function setExportMsg(text, isErr = false) {
  exportMsg.value = text;
  exportMsgErr.value = isErr;
  if (exportTimer) clearTimeout(exportTimer);
  // 失败不设 TTL（"失败要看得见"，本项目纪律）；成功 4 秒后淡出
  exportTimer = window.setTimeout(() => {
    if (!isErr) { exportMsg.value = ''; exportTimer = 0; }
  }, 4000);
}

/** 本层墙端点的外接尺寸（cm）。空层给 0 —— 版式层自己会兜底。 */
function floorFootprint(floor) {
  const walls = (floor && floor.walls) || [];
  if (!walls.length) return { w: 0, h: 0 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const w of walls) {
    for (const p of [w.start, w.end]) {
      if (!p) continue;
      minX = Math.min(minX, Number(p.x) || 0); maxX = Math.max(maxX, Number(p.x) || 0);
      minY = Math.min(minY, Number(p.y) || 0); maxY = Math.max(maxY, Number(p.y) || 0);
    }
  }
  // 墙有厚度：外接框各边加半个墙厚，图别把墙面切掉
  const t = Math.max(...walls.map((w) => Number(w.thickness) || 12), 12);
  return {
    w: Math.max(0, maxX - minX) + t,
    h: Math.max(0, maxY - minY) + t,
    minX, minY, t,
  };
}

/** 房间面积（cm²）：与画布同一口径（getRoomPolygon → polygonArea） */
function floorRoomsWithArea(floor) {
  const walls = (floor && floor.walls) || [];
  return ((floor && floor.rooms) || []).map((r, i) => ({
    // 没命名的房间在面积表里会变成一行行"未命名"（用户分不清是哪间）→ 给序号
    name: r.name || `房间 ${i + 1}`,
    area: polygonArea(getRoomPolygon(r, walls)),
  }));
}

const EXPORT_SCALE = 2;   // 2 倍 → 2244×1588（约 192dpi，印 A4 够）

async function exportPlanSheet() {
  const floor = currentFloor.value;
  if (!floor || exporting.value) return;
  exporting.value = true;
  setExportMsg('');
  try {
    const fp = floorFootprint(floor);
    const sheet = buildPlanSheet({
      buildingName: props.buildingNode?.name || '建筑',
      floorName: floor.name || '',
      footprint: { w: fp.w, h: fp.h },
      rooms: floorRoomsWithArea(floor),
      paper: 'A4',
      date: new Date().toISOString().slice(0, 10),
      appName: '司天',
      version: (typeof window !== 'undefined' && window.sitianAPI && window.sitianAPI.version) || '',
    });

    const cvs = document.createElement('canvas');
    cvs.width = Math.round(sheet.paper.w * EXPORT_SCALE);
    cvs.height = Math.round(sheet.paper.h * EXPORT_SCALE);
    const ctx = cvs.getContext('2d');
    if (!ctx) throw new Error('拿不到画布上下文');
    ctx.scale(EXPORT_SCALE, EXPORT_SCALE);

    // 平面图本体：同一套绘制函数、print 主题；裁剪/居中由版式层负责
    drawPlanSheet(ctx, sheet, (c) => {
      // 世界原点平移到外接框左上（版式层已按 pxPerCm 缩放，这里是 cm 坐标）
      c.translate(-(fp.minX - fp.t / 2), -(fp.minY - fp.t / 2));
      // 出图与屏幕**同一份**数据与几何：楼梯、洞口、每跑的目标层都带上，
      // 否则打印出来的平面图会缺楼梯（"屏幕上有、纸上没有"是最容易漏的双源）
      drawInteriorFloor(c, floor, {
        zoom: sheet.pxPerCm,
        theme: 'print',
        holes: floorHoles.value,
        stairContext: (stair) => {
          const info = stairInfoOf(stair);
          return { ownElevation: info.own, targetElevation: info.targetElevation };
        },
      });
    });

    const dataUrl = cvs.toDataURL('image/png');
    const name = `${props.buildingNode?.name || '建筑'}-${floor.name || '楼层'}-平面图.png`
      .replace(/[\/:*?"<>|]/g, '_');
    const api = window.sitianAPI;
    if (!api || !api.saveExportFile) throw new Error('当前环境不支持导出（缺少保存通道）');
    const r = await api.saveExportFile({ dataUrl, defaultName: name });
    if (r && r.success) setExportMsg(`已导出：${(r.path || name).split(/[\\/]/).pop()}`);
    else if (r && r.canceled) setExportMsg('');
    else setExportMsg(`导出失败：${(r && r.error) || '未知原因'}`, true);
  } catch (e) {
    setExportMsg(`导出失败：${e && e.message ? e.message : String(e)}`, true);
  } finally {
    exporting.value = false;
  }
}

// 同区域建筑列表（用于建筑间跳转）
const sameAreaBuildings = computed(() => {
  if (!props.buildingNode?.parentId) return [];
  return store.getBuildingsInArea(props.buildingNode.parentId);
});
const showBuildingMenu = ref(false);

// 切换到相邻建筑
function switchBuilding(building) {
  if (building.id !== props.buildingNode?.id) {
    store.selectBuilding(building);
  }
  showBuildingMenu.value = false;
}

// 当前选中楼层 ID
const currentFloorId = ref(null);

// 当前楼层对象（墙/房间绘制要用整层，不只是家具）
const currentFloor = computed(() => floors.value.find(f => f.id === currentFloorId.value) || null);

// 画墙：第一次点击记起点，第二次成墙；选中墙可拖端点（第 2.5 刀的最小版）
const wallDraftStart = ref(null);
const selectedWallId = ref(null);
// 选中的门窗（2026-11-14，台账 A11）：{ kind:'doors'|'windows', id, wallId }
const selectedOpening = ref(null);
const editingOpening = ref(false);
// 尺寸标注（A25）：默认开（平面图没有尺寸就不像图），可在工具栏关掉以免看乱
const showDimensions = ref(true);
const openingForm = reactive({ kind: 'doors', width: 90, height: 200, sillHeight: 90, position: 0.5, hinge: 'start', swing: 'in' });

/**
 * 重新识别本层房间。
 * 只在"墙变了"之后调用（画完/删墙/拖完端点）—— 拖拽中每帧跑 detectRooms 会掉帧。
 */
function recalcRooms() {
  const floor = currentFloor.value;
  const buildingId = props.buildingNode?.id;
  if (!floor || !buildingId) return;
  const walls = Array.isArray(floor.walls) ? floor.walls : [];
  if (walls.length < 3) {
    if ((floor.rooms || []).length) store.setFloorRooms(buildingId, floor.id, []);
    return;
  }
  const detected = detectRooms(walls, { eps: 2 });
  const merged = mergeDetectedRooms(floor.rooms || [], detected);
  store.setFloorRooms(buildingId, floor.id, merged);
}

/** 画墙工具：两次点击成一面墙，画完自动重算房间 */
function handleWallClick(wx, wy) {
  const floorId = currentFloorId.value;
  const buildingId = props.buildingNode?.id;
  if (!floorId || !buildingId) return;
  // A26：正交（Shift）/ 端点吸附 / 轴线吸附 / 网格，统一一处算
  const p = resolvePlacement(wx, wy, { from: wallDraftStart.value }).xy;
  const start = wallDraftStart.value;
  if (!start) {
    wallDraftStart.value = p;
    return;
  }
  // 太短的墙视为误点（< 10cm 什么都画不出来）
  if (Math.hypot(p.x - start.x, p.y - start.y) < 10) return;
  store.addWall(buildingId, floorId, {
    start,
    end: p,
    thickness: wallThickness.value,
  });
  // 连续画：下一段从刚才的落点起（CAD 习惯），Esc / 切工具结束
  wallDraftStart.value = p;
  recalcRooms();
  renderer.requestRender();
}
const wallThickness = ref(DEFAULT_WALL_THICKNESS);

// ===== 楼梯（2026-11-15，A24）=====
// 两次点击画一跑（与画墙同一套手感：点起点 → 看着预览 → 点落点）。
// 级数默认自动（按层高反算），选中后可在浮窗里改成指定级数。
const stairsDraftStart = ref(null);
const selectedStairId = ref(null);
const editingStair = ref(false);
// 拖拽：mode = 'move' 整体平移 / 'start' 拖起步端 / 'end' 拖上落端（松手才落一条 undo）
const stairDrag = ref(null);
const stairWidth = ref(STAIR_DEFAULTS.width);
const stairForm = reactive({ width: STAIR_DEFAULTS.width, steps: 0, direction: 'up' });

const currentStair = computed(() => (currentFloor.value?.stairs || []).find((s) => s.id === selectedStairId.value) || null);

// ===== 柱（2026-11-15，A24 余）=====
// 柱只有一个点 + 一个截面：点一下放一根，选中后改截面或删掉。
// 高度不是用户填的字段 —— 从本层地面长到本层墙顶（`columns.js` 的口径，3D 也读同一份）。
const COLUMN_SIZE_OPTIONS = [30, 40, 60, 80];
const selectedColumnId = ref(null);
const columnSize = ref(COLUMN_DEFAULTS.size);
const currentColumns = computed(() => currentFloor.value?.columns || []);
const currentColumn = computed(() => currentColumns.value.find((c) => c.id === selectedColumnId.value) || null);

// 房间选中（2026-11-15，A29）：单击房间就选中并高亮（双击改名是 A28，早就有）。
// 房间是**面**，所以它的命中排在最后：点在墙/柱/家具/洞上时优先选那些，点空白才落到房间。
const selectedRoomId = ref(null);
const currentRoom = computed(() => (currentFloor.value?.rooms || []).find((r) => r.id === selectedRoomId.value) || null);
const currentRoomArea = computed(() => {
  const r = currentRoom.value;
  if (!r) return 0;
  return polygonArea(getRoomPolygon(r, currentFloor.value?.walls || []));
});

// 多选墙（2026-11-15，A30）：Shift/Ctrl+点击墙追加，Del 一次删（一条 undo）。
// `selectedWallId` 仍保留为“主选中”（很多老路径按它判断），数组是它的超集。
const selectedWallIds = ref([]);

function clearWallSelection() {
  selectedWallIds.value = [];
  selectedWallId.value = null;
  renderer.requestRender();
}

/** 批量删墙：一条 undo（store.removeWalls 是原子操作，不循环调 removeWall） */
function deleteSelectedWalls() {
  const ids = selectedWallIds.value.slice();
  const floorId = currentFloorId.value;
  const buildingId = props.buildingNode?.id;
  if (ids.length < 1 || !floorId || !buildingId) return;
  if (ids.length > 1 && !confirm(`确定删除选中的 ${ids.length} 面墙？挂在上面的门窗会一起删掉。`)) return;
  const n = store.removeWalls(buildingId, floorId, ids);
  selectedWallIds.value = [];
  selectedWallId.value = null;
  setExportMsg(`删了 ${n} 面墙（Ctrl+Z 可撤）`);
  renderer.requestRender();
}

// A14：把 floor.elevation 真正接进视图 —— 楼层标签、楼梯目标层、上/下一层都读同一份标高
const orderedFloors = computed(() => orderFloorsByElevation(floors.value));
const floorIndex = computed(() => orderedFloors.value.findIndex((f) => f.id === currentFloorId.value));
const currentElevation = computed(() => Number(currentFloor.value?.elevation) || 0);
/** 标高读数按制图写法：±0.00 / +3.00 / −1.50（负号用 U+2212，不用连字符） */
const elevationText = computed(() => {
  const v = currentElevation.value;
  if (Math.abs(v) < 0.5) return '±0.00';
  const m = Math.abs(v / 100).toFixed(2);
  return (v > 0 ? '+' : '\u2212') + m;
});
const floorAbove = computed(() => orderedFloors.value[floorIndex.value + 1] || null);
const floorBelow = computed(() => orderedFloors.value[floorIndex.value - 1] || null);
/** 本层楼板上的洞（下层上行梯 + 本层下行梯）：平面图上画虚线框 */
const floorHoles = computed(() => (currentFloorId.value ? allHolesForFloor(floors.value, currentFloorId.value) : []));

/** 某部楼梯的升量与目标层（浮窗、预览、3D 都读这一处） */
function stairInfoOf(stair) {
  const own = currentElevation.value;
  const target = stairTargetFloor(floors.value, currentFloorId.value, stair);
  const targetElevation = target ? (Number(target.elevation) || 0) : undefined;
  const rise = stairRise(stair, { ownElevation: own, targetElevation });
  return {
    own,
    target,
    targetElevation,
    rise,
    dir: stairDirection(stair),
    autoSteps: stairStepCount({ steps: 0 }, rise),
    steps: stairStepCount(stair, rise),
    width: Number(stair.width) >= 40 ? Number(stair.width) : STAIR_DEFAULTS.width,
  };
}

const selectedStairInfo = computed(() => (currentStair.value ? stairInfoOf(currentStair.value) : null));

/**
 * 点是否在**本层某个房间**里（房间由墙自动围合）。
 *
 * 这是"楼梯画到墙外"的判据。房间还没围合（墙不足 3 面）时退化为"墙端点包围盒 + 20cm"，
 * 至少能挡住"画到很远的外面去"；没有墙就一律算室内（那时建筑本就没有边界可言）。
 */
function isPointInAnyRoom(pt) {
  const floor = currentFloor.value;
  if (!floor || !pt) return true;
  const walls = Array.isArray(floor.walls) ? floor.walls : [];
  const rooms = Array.isArray(floor.rooms) ? floor.rooms : [];
  if (rooms.length) {
    for (const r of rooms) {
      const poly = getRoomPolygon(r, walls);
      if (poly.length >= 3 && pointInPolygon(pt, poly)) return true;
    }
    return false;
  }
  const pts = walls.flatMap((w) => [w.start, w.end]).filter(Boolean);
  if (!pts.length) return true;
  const pad = 20;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return pt.x >= Math.min(...xs) - pad && pt.x <= Math.max(...xs) + pad
    && pt.y >= Math.min(...ys) - pad && pt.y <= Math.max(...ys) + pad;
}

/** 选中楼梯的越界信息（>0 = 有采样落在房间外）；没越界返回 null，界面据此不显示警告 */
const selectedStairOutside = computed(() => {
  const s = currentStair.value;
  if (!s) return null;
  const info = stairOutsideInfo(s, isPointInAnyRoom);
  return info.outside > 0 ? info : null;
});
const selectedStairOutsidePct = computed(() => (selectedStairOutside.value
  ? Math.max(1, Math.round(selectedStairOutside.value.ratio * 100))
  : 0));

/** 工具栏提示：这一层按现在的标高，自动会是几级 */
const autoStepHint = computed(() => {
  const own = currentElevation.value;
  const target = floorAbove.value;
  const rise = target ? (Number(target.elevation) || 0) - own : STAIR_DEFAULTS.fallbackFloorHeight;
  return { rise, steps: stairStepCount({ steps: 0 }, rise) };
});

// 当前楼层的家具列表
const currentFurniture = computed(() => {
  const floor = floors.value.find(f => f.id === currentFloorId.value);
  return floor?.furniture || [];
});

// 楼层切换
function selectFloor(floorId) {
  currentFloorId.value = floorId;
  selectedFurniture.value = null;
  // 选中态跟着楼层走：楼梯/墙/门窗/柱都属于某一层，换了层还高亮等于指着一个不可见的对象
  selectedStairId.value = null;
  editingStair.value = false;
  selectedWallId.value = null;
  selectedColumnId.value = null;
  selectedHoleId.value = null;
  selectedRoomId.value = null;
  selectedWallIds.value = [];
  // 2026-11-15（三层自查）：rooms 是派生数据，原来只在"墙变了"时重算。
  // 但跨楼层复制 / 旧项目常见"某层有墙、rooms 却是空的" —— 切过去是一张没有房间填充、
  // 没有面积、连洞口都衬不出来的空白图。切层时补算一次；只在房间为空且墙够围合时动手，
  // 免得每次切层都写盘（setFloorRooms 会 scheduleAutoSave）。
  const floor = currentFloor.value;
  if (floor && (floor.walls || []).length >= 3 && !(floor.rooms || []).length) recalcRooms();
  fitToFloor();
  renderer.requestRender();
}

function addFloor() {
  if (!props.buildingNode) return;
  const newFloor = store.addFloor(props.buildingNode.id, `楼层 ${floors.value.length + 1}`);
  currentFloorId.value = newFloor.id;
  renderer.requestRender();
}

async function renameFloor() {
  if (!currentFloorId.value) return;
  const floor = floors.value.find(f => f.id === currentFloorId.value);
  if (!floor) return;
  // 批次D1：window.prompt 在 Electron 渲染进程不被支持（楼层重命名此前静默失效）
  const newName = await promptDialog.askText({ title: '楼层名称', defaultValue: floor.name });
  if (newName && newName.trim()) {
    store.updateFloor(props.buildingNode.id, currentFloorId.value, { name: newName.trim() });
  }
}

function removeFloor() {
  if (floors.value.length <= 1) return;
  if (!confirm('确定删除当前楼层及其上的所有家具？')) return;
  store.removeFloor(props.buildingNode.id, currentFloorId.value);
  // 切换到第一个楼层
  if (floors.value.length > 0) {
    currentFloorId.value = floors.value[0].id;
  }
  renderer.requestRender();
}

// ===== Canvas Renderer =====
const shapeEdit = reactive({ active: false, furnitureId: null, points: [], cursor: null, smooth: false });

const shapeItem = computed(() => currentFurniture.value.find((f) => f.id === shapeEdit.furnitureId) || null);
const shapePointCount = computed(() => shapeEdit.points.length);

// ===== 对齐辅助与正交（2026-11-15，A26）=====
// guides：要画的参考线（世界坐标的 x / y）；null = 不画。
// 用 ref 而不是 reactive 单值，是为了让"没有参考线"和"参考线在 0"能区分开。
const alignGuides = ref({ x: null, y: null });
// 快捷键帮助浮层（A27）：表驱动，内容来自 interior/shortcuts.js，不在这里另抄一份
const shortcutsHelpOpen = ref(false);
const shortcutGroups = groupShortcuts();
const alignSnapPoint = ref(null);
const pointerWorld = ref(null);
const shiftDown = ref(false);

/** 吸附半径：屏幕 10px 换算成世界单位（缩得越小，可吸范围越大） */
function snapTol() {
  const z = renderer.getViewTransform().scale || 1;
  return 10 / z;
}

/**
 * 统一算落点：正交（Shift）> 端点吸附 > 轴线吸附 > 网格。
 * 顺手把参考线写进 alignGuides —— 调用方不用各写一遍（写漏一处就会"吸了但没显示"）。
 */
function resolvePlacement(wx, wy, opts = {}) {
  const floor = currentFloor.value;
  const targets = collectTargets((floor && floor.walls) || [], opts.excludeIds || []);
  const r = resolveSnap({ x: wx, y: wy }, targets, {
    tol: snapTol(),
    orthogonal: shiftDown.value && !!opts.from,
    from: opts.from || null,
    grid: gridSnapEnabled.value ? gridSize.value : 0,
  });
  alignGuides.value = { x: r.guides.x, y: r.guides.y };
  alignSnapPoint.value = r.snapPoint;
  return { ...r, xy: { x: r.x, y: r.y } };
}

function clearAlignGuides() {
  if (alignGuides.value.x === null && alignGuides.value.y === null && alignSnapPoint.value === null) return;
  alignGuides.value = { x: null, y: null };
  alignSnapPoint.value = null;
}

const renderer = useCanvasRenderer(canvas, {
  onRender: (ctx, w, h) => {
    // 🔴 背景必须铺满**整个视口**（2026-11-13 截图抓出来的既有缺陷）：
    //    这里拿到 ctx 时相机变换已经应用（useCanvasRenderer 先 translate+scale 再调 onRender），
    //    原来的 `fillRect(0, 0, w, h)` 用的是**世界坐标** —— 只涂了世界正半轴那一块，
    //    平移/缩放后另一半露白（截图里右上角整片白）。
    //    改成先算"视口对应的世界矩形"再涂。
    const vt0 = renderer.getViewTransform();
    const cs0 = vt0.scale || 1;
    const vx0 = -(w / 2 + vt0.x) / cs0;
    const vy0 = -(h / 2 + vt0.y) / cs0;
    const vw0 = w / cs0;
    const vh0 = h / cs0;
    // 2026-11-14：深紫底改**纸白**（与出图同一套主题）—— 深底上"墙+半透明房间"看着像原型，
    // 白底才像一张平面图；出图与屏幕也因此共用同一份配色。
    const bg = ctx.createLinearGradient(vx0, vy0, vx0 + vw0, vy0 + vh0);
    bg.addColorStop(0, '#ffffff');
    bg.addColorStop(1, '#f6f7f9');
    ctx.fillStyle = bg;
    ctx.fillRect(vx0, vy0, vw0, vh0);

    // 参考图底图（编辑模式下）
    if (editMode.value) {
      drawReferenceImage(ctx);
    }

    // 网格（编辑模式开启时显示）
    if (editMode.value && gridSnapEnabled.value) {
      drawGrid(ctx, w, h);
    }

    // 建筑内部第 3 刀（2026-11-13）：房间填充 → 墙 → 门窗，在家具下面一层
    if (currentFloor.value) {
      drawInteriorFloor(ctx, currentFloor.value, {
        zoom: renderer.getViewTransform().scale,
        theme: 'print',
        selectedWallId: selectedWallId.value || undefined,
        selectedWallIds: selectedWallIds.value,
        selectedOpeningId: selectedOpening.value?.id || undefined,
        selectedStairId: selectedStairId.value || undefined,
        selectedColumnId: selectedColumnId.value || undefined,
        selectedRoomId: selectedRoomId.value || undefined,
        // 楼板洞口（下层上行梯 / 本层下行梯，A16）—— 与 3D 用的是同一份几何
        holes: floorHoles.value,
        // 每部楼梯的升量各不相同，按楼梯给上下文（A14：elevation 真接进视图）
        stairContext: (stair) => {
          const info = stairInfoOf(stair);
          return { ownElevation: info.own, targetElevation: info.targetElevation };
        },
        showDimensions: showDimensions.value,
      });
    }

    // 绘制家具
    drawFurniture(ctx);

    // A4: 拖拽家具时高亮吸附网格点
    drawDragHighlight(ctx);

    // 画墙预览 + 对齐参考线（A26）：在墙/家具之上，用户能看着线落点
    drawWallDraftPreview(ctx);
    drawStairsDraftPreview(ctx);
    drawHoleDraftPreview(ctx);
    drawAlignGuides(ctx);

    // 家具自绘：轮廓预览画在最上层（在画墙/家具之上，用户点哪看哪）
    drawShapeEditPreview(ctx);
  },
  onDragStart: handleDragStart,
  onDragMove: handleDragMove,
  onDragEnd: handleDragEnd,
  onHitTest: hitTest,
  onDblClick: handleCanvasDblClick,
  onClick: handleCanvasClick,
  // 右键（2026-11-25）：真入口是 useCanvasRenderer 内部的 contextmenu 监听（已 preventDefault），
  // 这里只拿到世界坐标 —— 别在组件里再挂一个监听器，那会变成两份实现（test_88 的教训）。
  onContextMenu: openInteriorContextMenu,
  onBoxSelect: handleBoxSelect,
  onWheel: handleWheel,
  // 自绘时的橡皮筋要跟着光标走（其余时候不做任何事，避免无谓重绘）
  onPointerMove: (wx, wy) => {
    pointerWorld.value = { x: wx, y: wy };
    if (shapeEdit.active) {
      shapeEdit.cursor = { x: wx, y: wy };
      renderer.requestRender();
      return;
    }
    // 画墙草稿期间：预览线 + 吸附参考线要跟着走（没有预览的话，用户点下去才知道墙在哪）
    if (interactionMode.value === 'add_wall' && wallDraftStart.value) {
      resolvePlacement(wx, wy, { from: wallDraftStart.value });
      renderer.requestRender();
    }
    // 楼梯草稿同理：用户要看见"这一跑落在哪、几级、多长"再点第二下
    if (interactionMode.value === 'add_stairs' && stairsDraftStart.value) {
      resolvePlacement(wx, wy, { from: stairsDraftStart.value });
      renderer.requestRender();
    }
    // 洞口草稿：第一下之后矩形跟着光标走（用户要看见这个洞多大）
    if (interactionMode.value === 'add_hole' && holeDraftStart.value) {
      renderer.requestRender();
    }
  },
  interactionMode: interactionMode,
});

// ===== 绘制函数 =====
function drawGrid(ctx, w, h) {
  const vt = renderer.getViewTransform();
  const cs = vt.scale || 1;          // px per cm
  const cvs = canvas.value;
  // 🔴 2026-11-13：这里原来把世界坐标再转一次屏幕坐标（`(x - worldLeft) * scale`），
  //    而 ctx 已经应用过相机变换 → 网格整体偏移，只画在世界正半轴那一块。
  //    现在一律用**世界坐标**画线，范围由视口反算。
  const worldLeft = -(cvs.clientWidth / 2 + vt.x) / cs;
  const worldTop = -(cvs.clientHeight / 2 + vt.y) / cs;
  const worldRight = (cvs.clientWidth / 2 - vt.x) / cs;
  const worldBottom = (cvs.clientHeight / 2 - vt.y) / cs;

  const step = gridSize.value;
  if (!(step > 0)) return;
  const startX = Math.floor(worldLeft / step) * step;
  const startY = Math.floor(worldTop / step) * step;

  // 网格线
  ctx.save();
  ctx.strokeStyle = 'rgba(110, 130, 150, 0.16)';
  ctx.lineWidth = 1 / cs;            // 屏幕上恒 1px
  ctx.beginPath();
  for (let x = startX; x <= worldRight; x += step) {
    ctx.moveTo(x, worldTop);
    ctx.lineTo(x, worldBottom);
  }
  for (let y = startY; y <= worldBottom; y += step) {
    ctx.moveTo(worldLeft, y);
    ctx.lineTo(worldRight, y);
  }
  ctx.stroke();

  // 网格标签（每两格标一次；单位是厘米，显示走 formatLength）
  // 字号走 canvasFont（与其它三张画布同一份字体栈），尺寸按 zoom 反算保持屏幕恒定
  ctx.font = canvasFont(11 / cs);
  ctx.fillStyle = 'rgba(110, 125, 145, 0.7)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const labelEvery = step * 2;
  for (let x = Math.ceil(worldLeft / labelEvery) * labelEvery; x <= worldRight; x += labelEvery) {
    ctx.fillText(formatLength(x), x + 3 / cs, worldTop + 3 / cs);
  }
  for (let y = Math.ceil(worldTop / labelEvery) * labelEvery; y <= worldBottom; y += labelEvery) {
    ctx.fillText(formatLength(y), worldLeft + 3 / cs, y + 2 / cs);
  }
  ctx.restore();
}

// A4: 拖拽家具时高亮吸附网格点
function drawDragHighlight(ctx) {
  const step = gridSize.value;
  const vt = renderer.getViewTransform();
  const cvs = canvas.value;
  const centerX = cvs.clientWidth / 2 + vt.x;
  const centerY = cvs.clientHeight / 2 + vt.y;
  const worldLeft = -centerX / vt.scale;
  // 🔴 2026-11-24：这里原来直接引用 `worldTop`，而那个名字只是 `drawGrid` 的**局部变量**
  //    → 拖动家具一吸附就 ReferenceError（`worldTop is not defined`）。
  //    视口反算口径与 drawGrid 必须一致（两边都从相机推世界矩形），否则吸附点会错位。
  const worldTop = -centerY / vt.scale;
  if (isDraggingFurniture.value && gridSnapEnabled.value && dragPreviewPos.value && selectedFurniture.value) {
    const item = selectedFurniture.value;
    const snapX = Math.round(dragPreviewPos.value.x / step) * step;
    const snapY = Math.round(dragPreviewPos.value.y / step) * step;
    const sx = (snapX - worldLeft + item.width / 2) * vt.scale;
    const sy = (snapY - worldTop + item.height / 2) * vt.scale;
    ctx.fillStyle = 'rgba(88, 166, 255, 0.5)';
    ctx.beginPath();
    ctx.arc(sx, sy, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#58a6ff';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

function drawFurniture(ctx) {
  const items = currentFurniture.value;
  const fast = renderer.isFastMode(); // 批次C2：拖拽中跳过家具阴影与名称标签
  items.forEach(item => {
    const isSelected = selectedFurniture.value?.id === item.id;
    const isMultiSelected = selectedFurnitureIds.value.includes(item.id);
    const color = getFurnitureColor(item.type);
    const isArea = isAreaType(item.type);

    ctx.save();
    ctx.translate(item.x + item.width / 2, item.y + item.height / 2);
    if (item.rotation) ctx.rotate((item.rotation * Math.PI) / 180);

    if (isArea) {
      // 区域类型：半透明填充 + 虚线边框 + 图标
      // 半透明填充走 `withAlpha`（同 GalaxyMap 的边界层：字符串拼 alpha 对 hsl 是非法 CSS，会被静默忽略）
      ctx.fillStyle = withAlpha(color, '33');
      ctx.fillRect(-item.width / 2, -item.height / 2, item.width, item.height);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(-item.width / 2, -item.height / 2, item.width, item.height);
      ctx.setLineDash([]);
      const ft = FURNITURE_TYPES.find(t => t.type === item.type);
      const icon = ft?.icon || 'map-pin';
      const iconSize = Math.min(item.width, item.height) * 0.6;
      if (!fast) drawIconOrEmoji(ctx, icon, 0, 0, iconSize, color);
    } else {
      // 家具类型：**平面符号**（2026-11-14）—— 原来是一块纯色矩形，谁也认不出是床还是柜子。
      // 符号按真实尺寸（cm）画，与出图同一套；拖动中（fast）也画，只是不画阴影。
      if (!fast) {
        ctx.shadowColor = isSelected ? 'rgba(255, 193, 7, 0.55)' : 'rgba(40, 50, 60, 0.16)';
        ctx.shadowBlur = isSelected ? 10 : 3;
        ctx.shadowOffsetY = 1;
      }
      drawFurnitureSymbol(ctx, item, { zoom: renderer.getViewTransform().scale });
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      void color;
    }

    // 选中高亮
    if (isSelected) {
      ctx.strokeStyle = '#FFD700';
      ctx.lineWidth = 2;
      ctx.strokeRect(-item.width / 2 - 2, -item.height / 2 - 2, item.width + 4, item.height + 4);
    } else if (isMultiSelected) {
      ctx.strokeStyle = '#58a6ff';
      ctx.lineWidth = 2;
      ctx.strokeRect(-item.width / 2 - 2, -item.height / 2 - 2, item.width + 4, item.height + 4);
    }

    // 边框：只有区域类型还需要（家具符号自己描边）
    if (isArea) {
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.lineWidth = 1;
      ctx.strokeRect(-item.width / 2, -item.height / 2, item.width, item.height);
    }

    ctx.restore();

    // 名称标签（P0-2：走 building 预设，与其它视图同一套样式系统）
    if (item.name && !fast) {
      // 词条样式单独给：原来借 `building` 预设（10cm 世界字号、浅灰 #D7DEE8）——
      // 那是给深色地图准备的，白底平面图上等于看不见。这里用深字 + 白描边 + 屏幕恒定字号。
      drawStyledLabel(ctx, item.name, item.x + item.width / 2, item.y + item.height + 6, INTERIOR_LABEL_STYLE, {
        align: 'center',
        baseline: 'top',
        screenScale: renderer.viewTransform.scale,
      });
    }
  });
}

function getFurnitureColor(type) {
  const ft = FURNITURE_TYPES.find(t => t.type === type);
  return ft?.color || '#8B8B8B';
}

function getFurnitureTypeLabel(type) {
  const ft = FURNITURE_TYPES.find(t => t.type === type);
  return ft?.label || type;
}

// ===== 拖拽状态 =====
const dragStartPos = ref(null);
const dragStartFurniturePos = ref(null);
// A4: 拖拽家具时的预览位置（用于网格吸附高亮）
const dragPreviewPos = ref(null);
const isDraggingFurniture = ref(false);
const multiFurnitureStartMap = ref(null); // Map<id, {x,y}>

// ===== 交互 =====
function handleDragStart(wx, wy, button, shiftKey, ctrlKey, panTry) {
  // 画形状期间（2026-11-15 增强）：
  //   · 按在**已有顶点**上 → 拖它微调（画歪一点不用重画）；
  //   · 按在空白处 → 什么也不做（点击加点由 handleCanvasClick 处理）。
  // 两种都不许顺手把家具拖走或平移画布。
  if (shapeEdit.active) {
    const i = hitShapeVertex(wx, wy);
    if (i >= 0) return { mode: 'node', nodeId: `shape-vertex:${i}` };
    return false;
  }

  // 这几种是"点一下放一个东西"的工具，不进入拖拽
  if (['add_furniture', 'add_wall', 'add_stairs', 'add_door', 'add_window', 'add_column', 'add_hole'].includes(interactionMode.value)) {
    return false;
  }

  // 墙端点优先于家具（端点通常不在家具上，但手感上"先抓墙"更符合预期）
  if (editMode.value && !['add_wall', 'add_door', 'add_window'].includes(interactionMode.value)) {
    const handle = hitWallHandle(wx, wy);
    if (handle) {
      wallDrag.value = {
        wallId: handle.wall.id,
        end: handle.end,
        origin: JSON.parse(JSON.stringify(handle.wall)),
        // A13 墙联动：所有**共用这个端点**的邻墙都要跟着走（否则拖走一面墙，另一面留在原地）
        links: linkedWallsAt(handle.wall, handle.end),
      };
      selectedWallId.value = handle.wall.id;
      selectedWallIds.value = [handle.wall.id];
      selectedFurniture.value = null;
      selectedFurnitureIds.value = [];
      renderer.requestRender();
      return { mode: 'wall-end', wallId: handle.wall.id, end: handle.end };
    }
    // 点墙身 = 选中这面墙（Delete 可删）
    const body = hitWallBody(wx, wy);
    if (body) {
      if (shiftKey || ctrlKey) {
        // 多选（A30）：Shift/Ctrl+点击墙 = 加进 / 移出选择（与家具多选同一套手感）
        const i = selectedWallIds.value.indexOf(body.id);
        if (i === -1) selectedWallIds.value.push(body.id);
        else selectedWallIds.value.splice(i, 1);
        selectedWallId.value = selectedWallIds.value[selectedWallIds.value.length - 1] || null;
      } else {
        selectedWallIds.value = [body.id];
        selectedWallId.value = body.id;
      }
      selectedFurniture.value = null;
      selectedFurnitureIds.value = [];
      selectedRoomId.value = null;
      renderer.requestRender();
      return false;      // 不进入拖拽：墙身拖动暂不支持（拖动会带走整面墙，手感与对手件不同）
    }

    // 楼梯（2026-11-15）：拖端点改走向、拖梯身整体平移。以前只能改数值或删了重画
    const st = hitStair(wx, wy);
    if (st) {
      const cs = renderer.getViewTransform().scale || 1;
      const tol = WALL_HANDLE_PX / cs;
      const near = (p) => p && Math.hypot(p.x - wx, p.y - wy) <= tol;
      const mode = near(st.start) ? 'start' : (near(st.end) ? 'end' : 'move');
      stairDrag.value = {
        stairId: st.id,
        mode,
        origin: JSON.parse(JSON.stringify(st)),
        grab: { x: wx, y: wy },
        wasEditing: editingStair.value,
      };
      selectedStairId.value = st.id;
      editingStair.value = false;       // 拖动期间收掉浮窗（里面的数字会一直跳）
      selectedFurniture.value = null;
      selectedFurnitureIds.value = [];
      selectedWallId.value = null;
      selectedOpening.value = null;
      renderer.requestRender();
      return { mode: 'node', nodeId: `stair:${st.id}` };
    }
  }

  const hit = hitTest(wx, wy);
  if (hit) {
    // 多选模式：Shift/Ctrl+点击
    if (shiftKey || ctrlKey) {
      const idx = selectedFurnitureIds.value.indexOf(hit.id);
      if (idx === -1) {
        selectedFurnitureIds.value.push(hit.id);
      } else {
        selectedFurnitureIds.value.splice(idx, 1);
      }
      selectedFurniture.value = hit;
    } else {
      // 单选：如果点击的家具不在多选列表中，清空多选
      if (!selectedFurnitureIds.value.includes(hit.id)) {
        selectedFurnitureIds.value = [hit.id];
      }
      selectedFurniture.value = hit;
    }
    dragStartPos.value = { x: wx, y: wy };
    dragStartFurniturePos.value = { x: hit.x, y: hit.y };
    isDraggingFurniture.value = true;

    // 记录多选拖拽起始位置
    if (selectedFurnitureIds.value.length > 1) {
      multiFurnitureStartMap.value = new Map();
      for (const id of selectedFurnitureIds.value) {
        const item = currentFurniture.value.find(f => f.id === id);
        if (item) {
          multiFurnitureStartMap.value.set(id, { x: item.x, y: item.y });
        }
      }
    }

    renderer.requestRender();
    return { mode: 'node', nodeId: hit.id };
  }

  selectedFurniture.value = null;
  if (!shiftKey && !ctrlKey) {
    selectedFurnitureIds.value = [];
  }
  renderer.requestRender();
  return true;
}

function handleDragMove(wx, wy, info) {
  // 自绘顶点微调（2026-11-15）：只改内存里的点，松手不写库（形状还没保存）
  if (shapeEdit.active && info && info.mode === 'node' && typeof info.nodeId === 'string'
    && info.nodeId.startsWith('shape-vertex:')) {
    const i = Number(info.nodeId.slice('shape-vertex:'.length));
    if (Number.isInteger(i) && shapeEdit.points[i]) {
      shapeEdit.points[i] = { x: wx, y: wy };
      shapeEdit.cursor = { x: wx, y: wy };
      renderer.requestRender();
    }
    return;
  }

  // 拖楼梯：只改内存 + 重画，松手才落一条 undo（与拖墙端点同一套手感）
  if (stairDrag.value) {
    const d = stairDrag.value;
    const floor = currentFloor.value;
    const st = floor && (floor.stairs || []).find((x) => x.id === d.stairId);
    if (!st) { stairDrag.value = null; return; }
    if (d.mode === 'move') {
      const dx = wx - d.grab.x;
      const dy = wy - d.grab.y;
      st.start = { x: d.origin.start.x + dx, y: d.origin.start.y + dy };
      st.end = { x: d.origin.end.x + dx, y: d.origin.end.y + dy };
    } else {
      // 拖端点：另一头当正交基准（Shift 走直角），并吸附到墙端点/轴线
      const other = d.mode === 'start' ? d.origin.end : d.origin.start;
      const p = resolvePlacement(wx, wy, { from: other }).xy;
      st[d.mode] = { x: p.x, y: p.y };
    }
    renderer.requestRender();
    return;
  }

  // 拖墙端点：直接改内存 + 重画（松手才落一条 undo，见 handleDragEnd）
  if (wallDrag.value) {
    const floor = currentFloor.value;
    const w = floor && (floor.walls || []).find(x => x.id === wallDrag.value.wallId);
    if (!w) { wallDrag.value = null; return; }
    // A26：拖墙角也吸附（from = 这面墙的另一端，正交时按住 Shift 走直角）
    const other = wallDrag.value.end === 'start' ? w.end : w.start;
    const excludeIds = [w.id, ...(wallDrag.value.links || []).map((l) => l.wallId)];
    const p = resolvePlacement(wx, wy, { from: other, excludeIds }).xy;
    w[wallDrag.value.end] = p;
    // A13：共用这个端点的邻墙一起动（内存里改，松手才落一条 undo）
    for (const l of wallDrag.value.links || []) {
      const lw = (floor.walls || []).find((x) => x.id === l.wallId);
      if (lw) lw[l.end] = { x: p.x, y: p.y };
    }
    renderer.requestRender();
    return;
  }
  if (isDraggingFurniture.value && selectedFurniture.value) {
    const dx = wx - dragStartPos.value.x;
    const dy = wy - dragStartPos.value.y;

    if (selectedFurnitureIds.value.length > 1 && multiFurnitureStartMap.value) {
      // 多选拖拽：移动所有选中家具
      for (const [id, startPos] of multiFurnitureStartMap.value) {
        const item = currentFurniture.value.find(f => f.id === id);
        if (item) {
          const newX = startPos.x + dx;
          const newY = startPos.y + dy;
          if (gridSnapEnabled.value) {
            const step = gridSize.value;
            item.x = Math.round(newX / step) * step;
            item.y = Math.round(newY / step) * step;
          } else {
            item.x = newX;
            item.y = newY;
          }
        }
      }
      // A4: 更新预览位置（用最后一个吸附点）
      if (gridSnapEnabled.value && selectedFurniture.value) {
        const item = selectedFurniture.value;
        dragPreviewPos.value = { x: item.x, y: item.y };
      }
    } else {
      // 单选拖拽
      const newX = dragStartFurniturePos.value.x + dx;
      const newY = dragStartFurniturePos.value.y + dy;
      if (gridSnapEnabled.value) {
        const step = gridSize.value;
        selectedFurniture.value.x = Math.round(newX / step) * step;
        selectedFurniture.value.y = Math.round(newY / step) * step;
      } else {
        selectedFurniture.value.x = newX;
        selectedFurniture.value.y = newY;
      }
      // A4: 更新预览位置
      dragPreviewPos.value = { x: selectedFurniture.value.x, y: selectedFurniture.value.y };
    }
    renderer.requestRender();
  }
}

function handleDragEnd(wx, wy, info) {
  // 画形状期间：mousedown 已被 handleDragStart 拦掉（返回 false → panSuppressed），
  // mouseup 仍会走到这里。不挡的话会把"上一次的墙段"之类收尾动作跑掉。
  if (shapeEdit.active) return;
  clearAlignGuides();

  // 楼梯松手：真变了才提交（一条 undo），并把浮窗按原样恢复
  if (stairDrag.value) {
    const d = stairDrag.value;
    stairDrag.value = null;
    const floor = currentFloor.value;
    const st = floor && (floor.stairs || []).find((x) => x.id === d.stairId);
    const moved = st && (st.start.x !== d.origin.start.x || st.start.y !== d.origin.start.y
      || st.end.x !== d.origin.end.x || st.end.y !== d.origin.end.y);
    if (moved && currentFloorId.value) {
      // 内存已是新值 → patch 传空，oldSnapshot 供 undo 还原（与 updateWall 同纪律）
      store.updateStair(props.buildingNode.id, currentFloorId.value, d.stairId, {}, d.origin);
      editingStair.value = !!d.wasEditing;
      // 拖完当场体检：越界要说出来（拖动是最容易拖出墙外的操作）
      const out = stairOutsideInfo(st, isPointInAnyRoom);
      if (out.outside > 0) {
        setExportMsg(`这一跑有 ${Math.max(1, Math.round(out.ratio * 100))}% 在房间外，可点浮窗里的“收进房间”拉回`, true);
      }
    }
    renderer.requestRender();
    return;
  }

  // 墙端点松手：比对拖动前快照，真变了才提交（一条 undo），再重算房间
  if (wallDrag.value) {
    const buildingId = props.buildingNode?.id;
    const floorId = currentFloorId.value;
    const d = wallDrag.value;
    wallDrag.value = null;
    const floor = currentFloor.value;
    const w = floor && (floor.walls || []).find(x => x.id === d.wallId);
    if (w && buildingId && floorId) {
      const moved = (w.start.x !== d.origin.start.x || w.start.y !== d.origin.start.y
        || w.end.x !== d.origin.end.x || w.end.y !== d.origin.end.y);
      if (moved) {
        // A13：本墙 + 真的跟着动了的邻墙，合成**一条** undo
        const patches = [{ wallId: d.wallId, oldSnapshot: d.origin }];
        for (const l of d.links || []) {
          const lw = (floor.walls || []).find((x) => x.id === l.wallId);
          if (!lw) continue;
          const o = l.origin && l.origin[l.end];
          const n = lw[l.end];
          if (!o || !n) continue;
          if (Math.abs(o.x - n.x) > 1e-6 || Math.abs(o.y - n.y) > 1e-6) {
            patches.push({ wallId: l.wallId, oldSnapshot: l.origin });
          }
        }
        if (patches.length > 1 && typeof store.updateWalls === 'function') {
          store.updateWalls(buildingId, floorId, patches);
        } else {
          // 内存里已经是新值 → patch 传空，oldSnapshot 供 undo 还原
          store.updateWall(buildingId, floorId, d.wallId, {}, d.origin);
        }
        recalcRooms();
      }
    }
    renderer.requestRender();
    return;
  }
  if (isDraggingFurniture.value && selectedFurniture.value && info.didPan) {
    if (selectedFurnitureIds.value.length > 1 && multiFurnitureStartMap.value) {
      // 多选拖拽结束：批量更新
      const ids = [...selectedFurnitureIds.value];
      store.beginMultiFurnitureCapture(props.buildingNode.id, currentFloorId.value, ids);
      store.endMultiFurnitureCapture(props.buildingNode.id, currentFloorId.value);
    } else {
      // 单选拖拽结束
      const item = selectedFurniture.value;
      const oldX = dragStartFurniturePos.value.x;
      const oldY = dragStartFurniturePos.value.y;
      if (oldX !== item.x || oldY !== item.y) {
        store.updateFurniture(
          props.buildingNode.id,
          currentFloorId.value,
          item.id,
          { x: item.x, y: item.y },
          { x: oldX, y: oldY }
        );
      }
    }
  }
  // A4: 清理预览状态
  dragPreviewPos.value = null;
  isDraggingFurniture.value = false;
  dragStartPos.value = null;
  dragStartFurniturePos.value = null;
  multiFurnitureStartMap.value = null;
}

// ===== 右键菜单（2026-11-25）=====
// 用户原话：“左键应选中、右键应出菜单/删除，现在都没有”。
// 之前建筑内部**一个 contextmenu 监听器都没有** —— 右键在画布上是死键。
// 口径与 GalaxyMap / ScenarioMap 一致：走 useCanvasRenderer 已有的 onContextMenu 口
// + 全仓统一的 U3 ContextMenu 组件（不另造一套）。
//
// 纪律：
//   · 只有**编辑模式**弹菜单（浏览态右键什么都不做）—— 菜单里全是写操作，
//     与“浏览态不许改数据”这条线一致（GalaxyMap §bug6 就是这么修的）。
//   · 只读态也弹，但每一项 disabled 并写明理由（用户点得到、看得懂为什么点不动），
//     而不是整片没反应 —— “点了没反应”正是这次要消除的观感。
//   · 菜单项复用**已有的**删除/旋转/改名函数，不重写一套写口（避免双实现漂移）。
const ctxMenu = useContextMenu();
const ctxTarget = ref(null);   // { kind, id, label }

function closeCtxMenu() {
  ctxMenu.close();
  ctxTarget.value = null;
}

/** 世界坐标 → 画布内像素（ContextMenu 相对 canvas-wrapper 定位） */
function worldToScreen(wx, wy) {
  const vt = renderer.getViewTransform();
  const cvs = canvas.value;
  if (!cvs) return { x: 0, y: 0 };
  return {
    x: wx * vt.scale + vt.x + cvs.clientWidth / 2,
    y: wy * vt.scale + vt.y + cvs.clientHeight / 2,
  };
}

/**
 * 右键命中判定的优先级：**和左键完全一致**（同一套 hit* 函数、同一个顺序）。
 * 用户学会了左键能点中什么，右键就一定能对着同一个东西弹菜单 —— 这是“手感一致”的最低要求。
 */
function hitAnyForContext(wx, wy) {
  const f = hitTest(wx, wy);
  if (f) return { kind: 'furniture', id: f.id, label: f.name || '家具' };
  const op = hitOpening(wx, wy);
  if (op) return { kind: op.kind === 'doors' ? 'door' : 'window', id: op.id, label: op.kind === 'doors' ? '门' : '窗' };
  const st = hitStair(wx, wy);
  if (st) return { kind: 'stair', id: st.id, label: '楼梯' };
  const col = hitColumn(wx, wy);
  if (col) return { kind: 'column', id: col.id, label: '柱' };
  const hl = hitHole(wx, wy);
  if (hl) return { kind: 'hole', id: hl.id, label: '楼板洞口' };
  const wall = hitWallBody(wx, wy);
  if (wall) return { kind: 'wall', id: wall.id, label: '墙' };
  const room = hitRoom(wx, wy);
  if (room) return { kind: 'room', id: room.id, label: room.name || '房间' };
  return null;
}

/** 把目标的选中态摆好（菜单动作复用 deleteSelected 等函数，它们读的是选中态） */
function selectForContext(t) {
  selectedFurniture.value = null;
  selectedFurnitureIds.value = [];
  selectedWallId.value = null;
  selectedWallIds.value = [];
  selectedOpening.value = null;
  selectedStairId.value = null;
  selectedColumnId.value = null;
  selectedHoleId.value = null;
  selectedRoomId.value = null;
  editingStair.value = false;
  const floor = currentFloor.value;
  if (!t || !floor) return;
  if (t.kind === 'furniture') {
    const item = (floor.furniture || []).find((x) => x.id === t.id);
    if (item) { selectedFurniture.value = item; selectedFurnitureIds.value = [item.id]; }
  } else if (t.kind === 'door' || t.kind === 'window') {
    const kind = t.kind === 'door' ? 'doors' : 'windows';
    const o = (floor[kind] || []).find((x) => x.id === t.id);
    if (o) selectedOpening.value = { kind, id: o.id, wallId: o.wallId };
  } else if (t.kind === 'stair') {
    selectedStairId.value = t.id;
  } else if (t.kind === 'column') {
    selectedColumnId.value = t.id;
  } else if (t.kind === 'hole') {
    selectedHoleId.value = t.id;
  } else if (t.kind === 'wall') {
    selectedWallId.value = t.id;
    selectedWallIds.value = [t.id];
  } else if (t.kind === 'room') {
    selectedRoomId.value = t.id;
  }
}

function openInteriorContextMenu(wx, wy) {
  // 浏览态不弹（菜单里全是写操作）
  if (!editMode.value) return;

  const t = hitAnyForContext(wx, wy);
  ctxTarget.value = t;
  selectForContext(t);
  renderer.requestRender();

  const ro = store.isReadOnly;
  const roReason = ro ? (store.readOnlyReason || '当前为只读状态') : '';
  /** 只读时整项禁用并说明理由（比“点了没反应”清楚） */
  const gate = (needWrite) => ({ disabled: needWrite && ro, title: needWrite && ro ? roReason : undefined });
  const del = (needWrite = true) => ({
    key: 'delete', label: `删除${t ? t.label : ''}`, icon: 'trash', danger: true,
    ...gate(needWrite), action: () => { deleteSelected(); closeCtxMenu(); },
  });

  const items = [];
  if (!t) {
    // 空白处：给“工具类”的入口，而不是空菜单（空菜单看起来像坏了）
    items.push({ key: 'hdr-tools', header: true, label: '在这里' });
    items.push({
      key: 'add-furniture', label: '放一件家具', icon: 'armchair', ...gate(true),
      action: () => { interactionMode.value = 'add_furniture'; closeCtxMenu(); },
    });
    items.push({
      key: 'fit', label: '铺满画布', icon: 'maximize',
      action: () => { fitToFloor(); closeCtxMenu(); },
    });
    items.push({ separator: true });
    items.push({
      key: 'exit-edit', label: '退出编辑', icon: 'check',
      action: () => { exitEditMode(); closeCtxMenu(); },
    });
  } else if (t.kind === 'furniture') {
    const item = selectedFurniture.value;
    items.push({ key: 'hdr', header: true, label: t.label });
    items.push({
      key: 'rotate', label: '旋转 90°', icon: 'rotate', ...gate(true),
      action: () => { rotateSelected(); closeCtxMenu(); },
    });
    items.push({
      key: 'edit', label: '改名称 / 类型 / 尺寸…', icon: 'pencil', ...gate(true),
      action: () => { editingPopover.value = false; startEditPopover(); closeCtxMenu(); },
    });
    items.push({
      key: 'shape', label: '画形状…', icon: 'pen-tool', ...gate(true),
      action: () => { startShapeEdit(); closeCtxMenu(); },
    });
    if (item) {
      items.push({
        key: 'transfer', label: '复制 / 移到其它楼层…', icon: 'copy', ...gate(true),
        action: () => { openTransferDialog(); closeCtxMenu(); },
      });
    }
    items.push({ separator: true });
    items.push(del());
  } else if (t.kind === 'wall') {
    items.push({ key: 'hdr', header: true, label: `墙 · ${Math.round(Math.hypot(
      (currentFloor.value?.walls || []).find((w) => w.id === t.id)?.end.x - (currentFloor.value?.walls || []).find((w) => w.id === t.id)?.start.x || 0,
      (currentFloor.value?.walls || []).find((w) => w.id === t.id)?.end.y - (currentFloor.value?.walls || []).find((w) => w.id === t.id)?.start.y || 0))} cm` });
    items.push({
      key: 'multi', label: '加选 / 取消这面墙（Shift）', icon: 'check-square',
      action: () => {
        const i = selectedWallIds.value.indexOf(t.id);
        if (i === -1) selectedWallIds.value.push(t.id);
        else selectedWallIds.value.splice(i, 1);
        selectedWallId.value = selectedWallIds.value[selectedWallIds.value.length - 1] || null;
        renderer.requestRender();
        closeCtxMenu();
      },
    });
    items.push({ separator: true });
    // 删墙会把挂在上面的门窗一起删掉 —— 菜单里写明，别让用户发现了才后悔
    items.push({
      key: 'delete', label: '删除这面墙', icon: 'trash', danger: true, ...gate(true),
      action: () => { deleteSelectedWalls(); closeCtxMenu(); },
    });
  } else if (t.kind === 'room') {
    items.push({ key: 'hdr', header: true, label: t.label });
    items.push({
      key: 'rename', label: '给房间改名…', icon: 'pencil', ...gate(true),
      action: () => { renameSelectedRoom(); closeCtxMenu(); },
    });
    // 房间是**派生数据**（由墙围合出来），没有“删除房间”—— 只能删墙。这一条要写进菜单，
    // 否则用户会一直找“删除房间”在哪（删不掉的东西最让人上火）。
    items.push({
      key: 'hint-room', label: '房间由墙围出来：删墙才会消失', icon: 'info', disabled: true,
    });
  } else {
    // 门窗 / 楼梯 / 柱 / 洞：选中 + 删除（细节改在右侧浮窗里，不在这里重复一遍）
    items.push({ key: 'hdr', header: true, label: t.label });
    items.push(del());
  }

  const pos = worldToScreen(wx, wy);
  ctxMenu.open(items, pos, canvas.value?.parentElement);
}

function handleCanvasClick(hit, wx, wy) {
  // 每次点击先放下房间选中（A29）：房间是“面”，点在别的东西上时不该还亮着它
  selectedRoomId.value = null;
  // 多选墙（A30）：点空白 / 家具 / 柱 / 洞时放下墙的多选；点在墙（含端点）上时保留 ——
  // 墙的选中发生在 onDragStart（pointerdown），onClick 在 pointerup，清早了会把刚选的墙抹掉。
  if (!hitWallBody(wx, wy) && !hitWallHandle(wx, wy)) selectedWallIds.value = [];
  // 家具自绘（2026-11-14）：编辑期间画布点击只用于加点，不做选中/放置
  if (shapeEdit.active) {
    addShapePoint(wx, wy);
    return;
  }

  // 画墙（2026-11-13）：点一下定起点，再点一下成墙，可连续画
  if (interactionMode.value === 'add_wall') {
    handleWallClick(wx, wy);
    return;
  }
  // 楼梯（2026-11-15）：点一下定起步端，再点一下定上落端
  if (interactionMode.value === 'add_stairs') {
    handleStairClick(wx, wy);
    return;
  }
  // 柱（2026-11-15，A24 余）：点一下放一根
  if (interactionMode.value === 'add_column') {
    placeColumn(wx, wy);
    return;
  }
  // 洞口（2026-11-15，A16 余）：点两下画一个矩形洞
  if (interactionMode.value === 'add_hole') {
    handleHoleClick(wx, wy);
    return;
  }
  // 门窗：点在墙上放一个
  if (interactionMode.value === 'add_door') {
    placeOpening('door', wx, wy);
    return;
  }
  if (interactionMode.value === 'add_window') {
    placeOpening('window', wx, wy);
    return;
  }

  // R5-1 房间模板：整间一次性放置（一条 undo）
  if (interactionMode.value === 'add_room') {
    const tpl = ROOM_TEMPLATES.find(t => t.id === selectedRoomTemplate.value);
    const floorId = currentFloorId.value;
    if (!tpl || !floorId || !props.buildingNode) return;
    const base = gridSnapEnabled.value ? snapPoint({ x: wx, y: wy }) : { x: wx, y: wy };
    const items = tpl.items.map(it => {
      const size = getDefaultSize(it.type);
      return {
        name: it.name || it.type,
        type: it.type,
        x: Math.round(base.x + (it.dx || 0)),
        y: Math.round(base.y + (it.dy || 0)),
        width: it.w ?? size.w,
        height: it.h ?? size.h,
        rotation: it.rotation || 0,
        templateLabel: tpl.label,
      };
    });
    const created = store.addFurnitureBatch(props.buildingNode.id, floorId, items);
    if (created.length) {
      // 视觉反馈：选中刚放置的整间（撤销一次即整间消失）
      selectedFurnitureIds.value = created.map(c => c.id);
      selectedFurniture.value = created[created.length - 1];
    }
    renderer.requestRender();
    return;
  }

  if (interactionMode.value === 'add_furniture') {
    addFurnitureWorldPos.value = gridSnapEnabled.value ? snapPoint({ x: wx, y: wy }) : { x: wx, y: wy };
    newFurnitureName.value = '';
    newFurnitureType.value = selectedFurnitureType.value;
    // 显式取类型默认尺寸：watch(newFurnitureType) 在类型未变时不触发，此前硬编码 60/40（批次D2）
    const size = getDefaultSize(selectedFurnitureType.value);
    newFurnitureWidth.value = size.w;
    newFurnitureHeight.value = size.h;
    addFurnitureDialogOpen.value = true;
    return;
  }

  if (hit) {
    selectedFurniture.value = hit;
    if (!selectedFurnitureIds.value.includes(hit.id)) {
      selectedFurnitureIds.value = [hit.id];
    }
    // 选中互斥：选家具就放下门窗/墙/楼梯/柱
    selectedOpening.value = null;
    selectedWallId.value = null;
    selectedStairId.value = null;
    selectedColumnId.value = null;
    selectedHoleId.value = null;
    editingStair.value = false;
  } else {
    // 柱（2026-11-15，A24 余）：点中柱 → 选中（工具条里改截面 / 删）
    const col = hitColumn(wx, wy);
    if (col) {
      selectedColumnId.value = col.id;
      selectedFurniture.value = null;
      selectedFurnitureIds.value = [];
      selectedWallId.value = null;
      selectedOpening.value = null;
      selectedStairId.value = null;
      editingStair.value = false;
      renderer.requestRender();
      return;
    }
    // 洞口（2026-11-15，A16 余）：点中洞 → 选中（工具条里删）
    const hl = hitHole(wx, wy);
    if (hl) {
      selectedHoleId.value = hl.id;
      selectedColumnId.value = null;
      selectedFurniture.value = null;
      selectedFurnitureIds.value = [];
      selectedWallId.value = null;
      selectedOpening.value = null;
      selectedStairId.value = null;
      editingStair.value = false;
      renderer.requestRender();
      return;
    }
    const op = hitOpening(wx, wy);
    if (op) {
      selectedOpening.value = { kind: op.kind, id: op.id, wallId: op.wallId };
      selectedFurniture.value = null;
      selectedFurnitureIds.value = [];
      selectedWallId.value = null;
      selectedStairId.value = null;
      editingStair.value = false;
      startOpeningEdit(op);
    } else {
      // 楼梯（2026-11-15）：点中梯段 → 打开浮窗（改级数/宽度/方向/删）
      const st = hitStair(wx, wy);
      selectedFurniture.value = null;
      selectedFurnitureIds.value = [];
      selectedOpening.value = null;
      if (st) {
        selectedWallId.value = null;
        startStairEdit(st);
      } else {
        selectedStairId.value = null;
        editingStair.value = false;
        selectedColumnId.value = null;
        selectedHoleId.value = null;
        // 房间（A29）：点在空白处 → 落在哪间房里就选中哪间；点建筑外 = 什么都不选
        const room = hitRoom(wx, wy);
        selectedRoomId.value = room ? room.id : null;
      }
    }
  }
  renderer.requestRender();
}

function handleBoxSelect(box, shiftKey) {
  // 框选：选中框内所有家具
  const items = currentFurniture.value;
  const inBox = items.filter(item => {
    const cx = item.x + item.width / 2;
    const cy = item.y + item.height / 2;
    return cx >= box.x1 && cx <= box.x2 && cy >= box.y1 && cy <= box.y2;
  });

  if (shiftKey) {
    for (const item of inBox) {
      if (!selectedFurnitureIds.value.includes(item.id)) {
        selectedFurnitureIds.value.push(item.id);
      }
    }
  } else {
    selectedFurnitureIds.value = inBox.map(i => i.id);
  }

  if (inBox.length > 0) {
    selectedFurniture.value = inBox[inBox.length - 1];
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
  const items = currentFurniture.value;
  // 反向遍历，优先选中后绘制的（视觉上层）
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (wx >= item.x && wx <= item.x + item.width &&
        wy >= item.y && wy <= item.y + item.height) {
      return item;
    }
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

// ===== 墙的命中与拖拽（2026-11-13）=====
// 容差按**屏幕像素**给（除以 zoom），否则放大后要精确到厘米才能抓住端点。
const WALL_HANDLE_PX = 12;
const wallDrag = ref(null);   // { wallId, end, origin } —— origin 是拖动前的整面墙快照

/** 点到墙端点（返回 {wall, end}） */
function hitWallHandle(wx, wy) {
  const floor = currentFloor.value;
  if (!floor) return null;
  const cs = renderer.getViewTransform().scale || 1;
  const tol = WALL_HANDLE_PX / cs;
  let best = null;
  let bestD = Infinity;
  for (const w of floor.walls || []) {
    for (const end of ['start', 'end']) {
      const p = w[end];
      if (!p) continue;
      const d = Math.hypot(p.x - wx, p.y - wy);
      if (d <= tol && d < bestD) { bestD = d; best = { wall: w, end }; }
    }
  }
  return best;
}

/**
 * 找与 `wall[end]` 这个端点重合的其它墙（台账 A13）。
 * 判据就是坐标重合（容差 0.6cm，网格吸附后基本是整数）；同一条墙只认一次。
 */
function linkedWallsAt(wall, end) {
  const floor = currentFloor.value;
  const pt = wall && wall[end];
  if (!floor || !pt) return [];
  const out = [];
  for (const w of (floor.walls || [])) {
    if (w.id === wall.id) continue;
    let hitEnd = null;
    for (const e of ['start', 'end']) {
      const p = w[e];
      if (p && Math.hypot((p.x || 0) - (pt.x || 0), (p.y || 0) - (pt.y || 0)) <= 0.6) { hitEnd = e; break; }
    }
    if (hitEnd) out.push({ wallId: w.id, end: hitEnd, origin: JSON.parse(JSON.stringify(w)) });
  }
  return out;
}

/** 点到墙身（返回命中的墙） */function hitWallBody(wx, wy) {
  const floor = currentFloor.value;
  if (!floor) return null;
  const cs = renderer.getViewTransform().scale || 1;
  const extra = 4 / cs;
  for (const w of (floor.walls || []).slice().reverse()) {
    const ax = w.start.x, ay = w.start.y, bx = w.end.x, by = w.end.y;
    const dx = bx - ax, dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) continue;
    let t = ((wx - ax) * dx + (wy - ay) * dy) / lenSq;
    t = Math.max(0, Math.min(1, t));
    const px = ax + t * dx, py = ay + t * dy;
    const d = Math.hypot(wx - px, wy - py);
    if (d <= (Number(w.thickness) || 12) / 2 + extra) return w;
  }
  return null;
}

/**
 * 点到门窗（台账 A11）。判据：投影到墙中心线的距离 < 半墙厚 + 容差，
 * 且沿墙方向落在 [洞口中心 ± 洞口宽/2] 内。返回 { kind, id, wallId, opening }。
 */
function hitOpening(wx, wy) {
  const floor = currentFloor.value;
  if (!floor) return null;
  const cs = renderer.getViewTransform().scale || 1;
  const extra = 3 / cs;
  const walls = floor.walls || [];
  for (const kind of ['doors', 'windows']) {
    for (const o of [...(floor[kind] || [])].reverse()) {
      const wall = walls.find((w) => w.id === o.wallId);
      if (!wall) continue;
      const ax = wall.start.x, ay = wall.start.y;
      const dx = wall.end.x - ax, dy = wall.end.y - ay;
      const lenSq = dx * dx + dy * dy;
      if (lenSq < 1e-6) continue;
      const t = Math.max(0, Math.min(1, Number(o.position) || 0.5));
      const px = ax + t * dx, py = ay + t * dy;
      const len = Math.sqrt(lenSq);
      // 法向距离
      const dist = Math.abs((wx - px) * (-dy / len) + (wy - py) * (dx / len));
      // 沿墙方向偏移
      const along = Math.abs((wx - px) * (dx / len) + (wy - py) * (dy / len));
      const half = (Number(o.width) || 90) / 2;
      if (dist <= (Number(wall.thickness) || 12) / 2 + extra && along <= half + extra) {
        return { kind, id: o.id, wallId: o.wallId, opening: o, wall };
      }
    }
  }
  return null;
}

// ===== 家具自绘（2026-11-14）=====
// 用户在画布上依次点出轮廓 → 双击 / Enter 闭合 → 存进 item.custom（归一化坐标，换尺寸不用重画）。
// 渲染侧早就有契约（furnitureSymbols 的 drawCustomShape），这里补的是"画"的入口。
function startShapeEdit() {
  const item = selectedFurniture.value;
  if (!item) return;
  if (store.isReadOnly) {
    setExportMsg(store.readOnlyReason || '当前为只读状态', true);
    return;
  }
  // 已经画过的形状**预填**：进来就是继续改，而不是从零重画
  const pre = customToWorldPoints(item.custom, item);
  shapeEdit.active = true;
  shapeEdit.furnitureId = item.id;
  shapeEdit.points = pre;
  shapeEdit.cursor = null;
  shapeEdit.smooth = !!(item.custom && item.custom.smooth);
  selectedOpening.value = null;
  selectedWallId.value = null;
  setExportMsg('');
  renderer.requestRender();
}

function addShapePoint(wx, wy) {
  if (!shapeEdit.active) return;
  const pts = shapeEdit.points;
  const last = pts[pts.length - 1];
  // 去重：双击会在同一处连发两次 click；手抖也会点重。5cm 内视作同一点。
  if (last && Math.hypot(last.x - wx, last.y - wy) < 5) return;
  // 点回起点附近 → 直接闭合（3 点以上才允许，免得两下就"闭合"成一条线）
  const first = pts[0];
  if (pts.length >= 3 && first && Math.hypot(first.x - wx, first.y - wy) < 8) {
    finishShapeEdit();
    return;
  }
  pts.push({ x: wx, y: wy });
  renderer.requestRender();
}

function undoShapePoint() {
  if (!shapeEdit.active || !shapeEdit.points.length) return;
  shapeEdit.points.pop();
  renderer.requestRender();
}

function cancelShapeEdit() {
  shapeEdit.active = false;
  shapeEdit.furnitureId = null;
  shapeEdit.points = [];
  shapeEdit.cursor = null;
  shapeEdit.smooth = false;
  renderer.requestRender();
}

/**
 * 闭合保存。少于 3 点不写（不构成面）；写的时候把"形状撑大了包围框"一起带上（同一条 undo）。
 */
function finishShapeEdit() {
  const item = shapeItem.value;
  if (!shapeEdit.active || !item) return false;
  if (shapeEdit.points.length < 3) {
    setExportMsg('至少要 3 个点才能围出一块形状', true);
    return false;
  }
  const built = worldPointsToCustom(shapeEdit.points, item);
  if (!built) {
    setExportMsg('形状数据无效（点太少或家具尺寸为 0）', true);
    return false;
  }
  const grew = Math.abs(built.extent.width - item.width) > 1e-6
    || Math.abs(built.extent.height - item.height) > 1e-6
    || Math.abs(built.extent.x - item.x) > 1e-6
    || Math.abs(built.extent.y - item.y) > 1e-6;
  const ok = store.setFurnitureShape(
    props.buildingNode.id,
    currentFloorId.value,
    item.id,
    { points: built.points, closed: built.closed, fill: built.fill, smooth: shapeEdit.smooth },
    grew ? built.extent : null,
  );
  if (!ok) {
    setExportMsg('保存形状失败（只读或数据无效）', true);
    return false;
  }
  shapeEdit.active = false;
  shapeEdit.furnitureId = null;
  shapeEdit.points = [];
  shapeEdit.cursor = null;
  shapeEdit.smooth = false;
  setExportMsg(grew ? '已保存自定义形状（包围框随之调整）' : '已保存自定义形状');
  renderer.requestRender();
  return true;
}

/** 恢复内置符号（删掉 custom） */
function clearFurnitureShape() {
  const item = selectedFurniture.value || shapeItem.value;
  if (!item) return;
  store.setFurnitureShape(props.buildingNode.id, currentFloorId.value, item.id, null, null);
  renderer.requestRender();
}

/**
 * 画墙草稿预览（A26）：起点 → 光标位置的虚线 + 长度。
 * 以前没有预览：点第一下落点，移动什么都没发生，点第二下才知道墙画在哪。
 */
function drawWallDraftPreview(ctx) {
  const start = wallDraftStart.value;
  if (!start || interactionMode.value !== 'add_wall') return;
  const cursor = pointerWorld.value;
  if (!cursor) return;
  const z = renderer.getViewTransform().scale || 1;
  const p = resolvePlacement(cursor.x, cursor.y, { from: start }).xy;
  const len = Math.hypot(p.x - start.x, p.y - start.y);

  ctx.save();
  ctx.strokeStyle = 'rgba(80, 150, 220, 0.85)';
  // 线宽跟真实墙厚走（预览就是"画出来会有多粗"），但至少 2px 屏幕可见
  ctx.lineWidth = Math.max(wallThickness.value, 2 / z);
  ctx.setLineDash([10 / z, 6 / z]);
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.lineTo(p.x, p.y);
  ctx.stroke();
  ctx.setLineDash([]);

  // 起点 / 落点小方块
  const s2 = 5 / z;
  ctx.fillStyle = '#2f6f95';
  ctx.fillRect(start.x - s2, start.y - s2, s2 * 2, s2 * 2);
  ctx.fillStyle = 'rgba(80, 150, 220, 0.95)';
  ctx.fillRect(p.x - s2, p.y - s2, s2 * 2, s2 * 2);

  // 长度：白底垫字（墙上可能有涂黑，直接写字看不见）
  const label = formatLength(len);
  ctx.font = canvasFont(11 / z);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const tw = ctx.measureText(label).width;
  const mx = (start.x + p.x) / 2;
  const my = (start.y + p.y) / 2;
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fillRect(mx - tw / 2 - 4 / z, my - 8 / z, tw + 8 / z, 16 / z);
  ctx.fillStyle = '#2f6f95';
  ctx.fillText(label, mx, my);
  ctx.restore();
}

/**
 * 对齐参考线（A26）：贯穿视口的洋红虚线 + 吸附点方框。
 *
 * 为什么画贯穿全屏而不是一小段：对齐的意义是"和远处那面墙在同一条线上"，
 * 只画一小段看不出来对齐到哪了。
 */
function drawAlignGuides(ctx) {
  const g = alignGuides.value;
  if (g.x === null && g.y === null && !alignSnapPoint.value) return;
  const vt = renderer.getViewTransform();
  const cs = vt.scale || 1;
  const cvs = canvas.value;
  if (!cvs) return;
  const left = -(cvs.clientWidth / 2 + vt.x) / cs;
  const top = -(cvs.clientHeight / 2 + vt.y) / cs;
  const right = (cvs.clientWidth / 2 - vt.x) / cs;
  const bottom = (cvs.clientHeight / 2 - vt.y) / cs;

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 45, 120, 0.9)';
  ctx.lineWidth = 1 / cs;
  ctx.setLineDash([5 / cs, 5 / cs]);
  if (g.x !== null) {
    ctx.beginPath();
    ctx.moveTo(g.x, top);
    ctx.lineTo(g.x, bottom);
    ctx.stroke();
  }
  if (g.y !== null) {
    ctx.beginPath();
    ctx.moveTo(left, g.y);
    ctx.lineTo(right, g.y);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // 吸附点：小方框（告诉用户"贴到了这个墙角"）
  const sp = alignSnapPoint.value;
  if (sp) {
    const r = 6 / cs;
    ctx.strokeStyle = '#ff2d78';
    ctx.lineWidth = 2 / cs;
    ctx.strokeRect(sp.x - r, sp.y - r, r * 2, r * 2);
  }
  ctx.restore();
}

/** 命中自绘的顶点（屏幕 12px 内），返回下标；没命中返回 -1 */
function hitShapeVertex(wx, wy) {
  const z = renderer.getViewTransform().scale || 1;
  const tol = 12 / z;
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < shapeEdit.points.length; i++) {
    const p = shapeEdit.points[i];
    const d = Math.hypot(p.x - wx, p.y - wy);
    if (d < bestD && d <= tol) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

// ===== 形状模板（2026-11-15）=====
// 存**本机**（localStorage），不进项目文件：模板是"我的习惯"，不是这栋楼的设定；
// 塞进 .sitian 会让项目文件背上跨项目的私货，还得为了它改 schema。
const SHAPE_TPL_KEY = 'sitian:interior-shape-templates';

function loadShapeTemplates() {
  try {
    const raw = localStorage.getItem(SHAPE_TPL_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(arr)) return [];
    return arr.filter((t) => t && t.custom && Array.isArray(t.custom.points) && t.custom.points.length >= 3);
  } catch (e) {
    return [];
  }
}

function persistShapeTemplates(list) {
  try {
    localStorage.setItem(SHAPE_TPL_KEY, JSON.stringify(list));
  } catch (e) {
    setExportMsg('形状模板保存失败（本机存储不可用）', true);
  }
}

const shapeTemplates = ref(loadShapeTemplates());
const pickedTemplateId = ref('');

async function saveAsShapeTemplate() {
  const item = selectedFurniture.value;
  if (!item || !item.custom) return;
  const name = await promptDialog.askText({ title: '形状模板名称', defaultValue: item.name || '我的形状' });
  const trimmed = String(name || '').trim();
  if (!trimmed) return;
  const tpl = {
    id: `tpl_${Date.now()}`,
    name: trimmed,
    width: item.width,
    height: item.height,
    custom: JSON.parse(JSON.stringify(item.custom)),
  };
  const next = [tpl, ...shapeTemplates.value.filter((t) => t.name !== trimmed)].slice(0, 24);
  shapeTemplates.value = next;
  persistShapeTemplates(next);
  pickedTemplateId.value = tpl.id;
  setExportMsg(`已存为形状模板：${trimmed}`);
}

function applyShapeTemplate() {
  const tpl = shapeTemplates.value.find((t) => t.id === pickedTemplateId.value);
  const item = selectedFurniture.value;
  if (!tpl || !item || !currentFloorId.value) return;
  // 中心不动：套模板时家具不"跳"，只是换个形状与尺寸
  const cx = item.x + item.width / 2;
  const cy = item.y + item.height / 2;
  const ok = store.setFurnitureShape(
    props.buildingNode.id, currentFloorId.value, item.id,
    { ...tpl.custom },
    { x: cx - tpl.width / 2, y: cy - tpl.height / 2, width: tpl.width, height: tpl.height },
  );
  if (!ok) setExportMsg('套用模板失败（只读或数据无效）', true);
  else setExportMsg(`已套用模板：${tpl.name}`);
  renderer.requestRender();
}

function removeShapeTemplate() {
  if (!pickedTemplateId.value) return;
  const next = shapeTemplates.value.filter((t) => t.id !== pickedTemplateId.value);
  shapeTemplates.value = next;
  persistShapeTemplates(next);
  pickedTemplateId.value = '';
}

function drawShapeEditPreview(ctx) {
  if (!shapeEdit.active) return;
  const item = shapeItem.value;
  const z = renderer.getViewTransform().scale || 1;
  const pts = shapeEdit.points;
  ctx.save();

  // 家具包围框（虚线）：让用户知道"画到框外会自动撑大框"
  if (item) {
    ctx.strokeStyle = 'rgba(255, 179, 0, 0.75)';
    ctx.lineWidth = 1.5 / z;
    ctx.setLineDash([8 / z, 6 / z]);
    ctx.strokeRect(item.x, item.y, item.width, item.height);
    ctx.setLineDash([]);
  }

  if (pts.length) {
    ctx.beginPath();
    if (shapeEdit.smooth && pts.length >= 3) {
      // 平滑预览：与最终渲染同一套"中点二次贝塞尔"，否则用户看不到自己选了什么
      const at = (i) => pts[((i % pts.length) + pts.length) % pts.length];
      const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      const f0 = mid(at(0), at(1));
      ctx.moveTo(f0.x, f0.y);
      for (let i = 1; i <= pts.length; i++) {
        const c = at(i);
        const m = mid(at(i), at(i + 1));
        ctx.quadraticCurveTo(c.x, c.y, m.x, m.y);
      }
      ctx.closePath();
    } else {
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      // 实时闭合预览：>=3 点时把最后一点连回起点
      if (pts.length >= 3) ctx.lineTo(pts[0].x, pts[0].y);
    }
    ctx.strokeStyle = 'rgba(255, 152, 0, 0.95)';
    ctx.lineWidth = 2 / z;
    ctx.stroke();

    // 半透明填充预览：一眼看出"将是这块面"
    if (pts.length >= 3) {
      ctx.fillStyle = 'rgba(255, 179, 0, 0.16)';
      ctx.fill();
    }

    // 顶点
    for (let i = 0; i < pts.length; i++) {
      ctx.beginPath();
      ctx.arc(pts[i].x, pts[i].y, 4 / z, 0, Math.PI * 2);
      ctx.fillStyle = i === 0 ? '#ff6d00' : '#fff';
      ctx.fill();
      ctx.strokeStyle = '#ff6d00';
      ctx.lineWidth = 1.5 / z;
      ctx.stroke();
    }

    // 橡皮筋：最后一点 → 光标
    if (shapeEdit.cursor) {
      ctx.beginPath();
      ctx.moveTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
      ctx.lineTo(shapeEdit.cursor.x, shapeEdit.cursor.y);
      ctx.strokeStyle = 'rgba(255, 152, 0, 0.55)';
      ctx.lineWidth = 1.5 / z;
      ctx.setLineDash([6 / z, 5 / z]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  } else if (shapeEdit.cursor) {
    // 还没点第一个点：给一个跟随光标的小十字，确认"正在画"
    ctx.strokeStyle = 'rgba(255, 152, 0, 0.6)';
    ctx.lineWidth = 1.5 / z;
    const r = 6 / z;
    ctx.beginPath();
    ctx.moveTo(shapeEdit.cursor.x - r, shapeEdit.cursor.y);
    ctx.lineTo(shapeEdit.cursor.x + r, shapeEdit.cursor.y);
    ctx.moveTo(shapeEdit.cursor.x, shapeEdit.cursor.y - r);
    ctx.lineTo(shapeEdit.cursor.x, shapeEdit.cursor.y + r);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * 点中的是哪一间房（台账 A28）。判据：点在房间多边形内（边界算命中）。
 * 倒序遍历：后画的房间在上面。
 */
function hitRoom(wx, wy) {
  const floor = currentFloor.value;
  if (!floor) return null;
  const walls = floor.walls || [];
  const rooms = floor.rooms || [];
  for (let i = rooms.length - 1; i >= 0; i--) {
    const r = rooms[i];
    const poly = getRoomPolygon(r, walls);
    if (poly && poly.length >= 3 && pointInPolygon({ x: wx, y: wy }, poly)) return r;
  }
  return null;
}

// ===== 房间材质（2026-11-15，A23/A15）：地面纹理 + 吊顶 =====
// 三项都走 `store.setRoomMaterial` —— 一条 undo 覆盖整组改动；
// 那个写口只换 rooms、不动 walls（动了墙会触发重算，材质被围合结果洗掉）。
// 材质本身的口径（色表 / 纹理线 / 净高夹取）在 `interior/floorPatterns.js`，2D 与 3D 共用同一份。
const currentRoomFloorTexture = computed(() => (currentRoom.value && currentRoom.value.floorTexture) || 'wood');
const currentRoomCeiling = computed(() => normalizeCeiling(currentRoom.value && currentRoom.value.ceiling));
const currentRoomCeilingTexture = computed(() => (currentRoomCeiling.value ? currentRoomCeiling.value.texture : 'none'));
const currentRoomCeilingHeight = computed(() => (currentRoomCeiling.value ? currentRoomCeiling.value.height : 260));

/** 统一入口：拦只读 → 调写口 → 把结果说给用户（被拒要说原因，不许静默） */
function applyRoomMaterial(patch, receipt) {
  const room = currentRoom.value;
  const buildingId = props.buildingNode && props.buildingNode.id;
  const floorId = currentFloorId.value;
  if (!room || !buildingId || !floorId) return;
  if (store.isReadOnly) {
    setExportMsg(store.readOnlyReason || '当前为只读状态', true);
    return;
  }
  const res = store.setRoomMaterial(buildingId, floorId, room.id, patch);
  if (!res || res.ok === false) {
    setExportMsg((res && res.message) || '改房间材质失败', true);
    return;
  }
  if (res.changed === false) return;
  setExportMsg(`${receipt}（Ctrl+Z 可撤）`);
  renderer.requestRender();
}

function applyRoomFloorTexture(v) {
  const t = FLOOR_TEXTURES.find((x) => x.id === v) || FLOOR_TEXTURES[0];
  applyRoomMaterial({ floorTexture: t.id }, `地面材质：${t.label}`);
}

function applyRoomCeilingTexture(v) {
  const t = CEILING_TEXTURES.find((x) => x.id === v) || CEILING_TEXTURES[0];
  if (t.id === 'none') {
    applyRoomMaterial({ ceiling: null }, '去掉吊顶');
    return;
  }
  applyRoomMaterial({ ceiling: { texture: t.id, height: currentRoomCeilingHeight.value } }, `吊顶：${t.label}`);
}

function applyRoomCeilingHeight(v) {
  const cur = currentRoomCeiling.value;
  if (!cur) return;
  const h = Number(v);
  if (!Number.isFinite(h) || h <= 0) return;
  applyRoomMaterial({ ceiling: { texture: cur.texture, height: h } }, `吊顶净高：${formatLength(h)}`);
}

/** 工具条里的“改名”：与双击房间走同一条写口（renameRoom，一条 undo） */
async function renameSelectedRoom() {
  const room = currentRoom.value;
  const buildingId = props.buildingNode?.id;
  const floorId = currentFloorId.value;
  if (!room || !buildingId || !floorId) return;
  if (store.isReadOnly) {
    setExportMsg(store.readOnlyReason || '当前为只读状态', true);
    return;
  }
  const next = await promptDialog.askText({ title: '房间名称', defaultValue: room.name || '' });
  if (next === null || next === undefined) return;
  store.renameRoom(buildingId, floorId, room.id, String(next).trim());
  renderer.requestRender();
}

/** 双击房间 → 改名（A28）。房间名字是唯一"人给"的字段，其余都由墙推出来。 */
async function handleCanvasDblClick(hit, wx, wy) {
  // 家具自绘：双击 = 闭合保存（第一击已由 onClick 加点，双击的第二次 click 被 5cm 去重挡掉）
  if (shapeEdit.active) {
    finishShapeEdit();
    return;
  }
  if (store.isReadOnly) {
    setExportMsg(store.readOnlyReason || '当前为只读状态', true);
    return;
  }
  const room = hitRoom(wx, wy);
  if (!room) return;
  const buildingId = props.buildingNode?.id;
  const floorId = currentFloorId.value;
  if (!buildingId || !floorId) return;
  const next = await promptDialog.askText({ title: '房间名称', defaultValue: room.name || '' });
  if (next === null || next === undefined) return;   // 取消
  store.renameRoom(buildingId, floorId, room.id, String(next).trim());
  renderer.requestRender();
}

/** 选中门窗到墙两端的距离（cm，A25）。墙不存在/长度 0 时返回空串。 */
const openingEnds = computed(() => {
  const sel = selectedOpening.value;
  const floor = currentFloor.value;
  if (!sel || !floor) return '';
  const wall = (floor.walls || []).find((w) => w.id === sel.wallId);
  if (!wall) return '';
  const len = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
  if (!(len > 0)) return '';
  const pos = Math.min(0.95, Math.max(0.05, Number(openingForm.position) || 0.5));
  const half = Math.max(0, Number(openingForm.width) || 0) / 2;
  const a = Math.max(0, pos * len - half);
  const b = Math.max(0, len - pos * len - half);
  return `${formatLength(a)} / ${formatLength(b)}`;
});

/** 选中一个门窗 → 打开改尺寸浮窗（A11：以前只有"放"，没有"改"） */
function startOpeningEdit(op) {
  const o = op.opening || {};
  // 选中状态在这里一并落定：调用方（点选、用例）只传 op 就够了，
  // 少一处依赖就少一处"忘了设 selectedOpening → 浮窗里距墙端是空的"。
  selectedOpening.value = { kind: op.kind, id: op.id, wallId: op.wallId };
  openingForm.kind = op.kind;
  openingForm.width = Number(o.width) || (op.kind === 'doors' ? 90 : 120);
  openingForm.height = Number(o.height) || (op.kind === 'doors' ? 200 : 140);
  openingForm.sillHeight = Number(o.sillHeight) || 90;
  openingForm.position = Number(o.position) || 0.5;
  openingForm.hinge = o.swingDirection === 'right' ? 'end' : 'start';
  openingForm.swing = o.flipSide ? 'out' : 'in';
  editingOpening.value = true;
}

function cancelOpeningEdit() {
  editingOpening.value = false;
  selectedOpening.value = null;
  renderer.requestRender();
}

function saveOpeningEdit() {
  if (!selectedOpening.value || !currentFloorId.value) return;
  const bid = props.buildingNode.id;
  const fid = currentFloorId.value;
  const { kind, id } = selectedOpening.value;
  const patch = {
    width: Math.max(20, Number(openingForm.width) || 90),
    height: Math.max(20, Number(openingForm.height) || 200),
    position: Math.min(0.95, Math.max(0.05, Number(openingForm.position) || 0.5)),
  };
  if (kind === 'windows') patch.sillHeight = Math.max(0, Number(openingForm.sillHeight) || 0);
  // 门才有铰点/开向（A12）：窗是平推的，没有开合弧。
  // 写回的是 store 早就有的字段 swingDirection / flipSide（不另起一套命名）
  if (kind === 'doors') {
    patch.swingDirection = openingForm.hinge === 'end' ? 'right' : 'left';
    patch.flipSide = openingForm.swing === 'out';
  }
  // 写口自带 guardWrite + 一条 undo（改坏了按一次撤销就回来）
  if (kind === 'doors') store.updateDoor(bid, fid, id, patch);
  else store.updateWindow(bid, fid, id, patch);
  editingOpening.value = false;
  renderer.requestRender();
}

/** 点在墙上时，返回沿墙的参数 t（0..1），用于给门窗定位 */
function wallParamAt(w, wx, wy) {
  const dx = w.end.x - w.start.x;
  const dy = w.end.y - w.start.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return 0.5;
  const t = ((wx - w.start.x) * dx + (wy - w.start.y) * dy) / lenSq;
  // 两端各留 5%，否则门窗会挂在墙角上，墙体被切得只剩拐角
  return Math.max(0.05, Math.min(0.95, t));
}

/** 在点中的墙上放一个门/窗（2026-11-13，写口已有） */
function placeOpening(kind, wx, wy) {
  const buildingId = props.buildingNode?.id;
  const floorId = currentFloorId.value;
  if (!buildingId || !floorId) return;
  const w = hitWallBody(wx, wy);
  if (!w) {
    // 没有 toast 体系：这里走 console + 不留状态，避免"点了没反应又不知道为什么"
    console.warn('[内部地图] 请点在墙上 —— 门窗只能挂在墙里');
    return;
  }
  const position = wallParamAt(w, wx, wy);
  if (kind === 'door') {
    store.addDoor(buildingId, floorId, { wallId: w.id, position, width: 90 });
  } else {
    store.addWindow(buildingId, floorId, { wallId: w.id, position, width: 120, sillHeight: 90 });
  }
  renderer.requestRender();
}

// ===== 楼梯（2026-11-15，A24）=====
/** 切到楼梯工具：清掉上次残留的草稿起点，顺手清掉上一条提示（不然旧消息看着像新反馈） */
function startStairTool() {
  interactionMode.value = 'add_stairs';
  stairsDraftStart.value = null;
  setExportMsg('');
  renderer.requestRender();
}

// ===== 柱（2026-11-15，A24 余）=====

/** 命中一根柱（容差 6cm：手指点不准时给一点余量） */
function hitColumn(wx, wy) {
  return columnAtPoint(currentColumns.value, { x: wx, y: wy }, 6);
}

function startColumnTool() {
  interactionMode.value = 'add_column';
  stairsDraftStart.value = null;
  wallDraftStart.value = null;
  setExportMsg('');
  renderer.requestRender();
}

/**
 * 点一下放一根柱。落点按网格吸附（和家具同一套手感），放完立刻选中 ——
 * 用户要能马上看见“这根柱多粗、在哪”，否则点完不知道发生了什么。
 */
function placeColumn(wx, wy) {
  const floorId = currentFloorId.value;
  if (!floorId || !props.buildingNode) return;
  const p = gridSnapEnabled.value ? snapPoint({ x: wx, y: wy }) : { x: wx, y: wy };
  const created = store.addColumn(props.buildingNode.id, floorId, {
    x: Math.round(p.x),
    y: Math.round(p.y),
    size: columnSize.value,
  });
  if (created) {
    selectedColumnId.value = created.id;
    selectedFurniture.value = null;
    selectedFurnitureIds.value = [];
    selectedWallId.value = null;
    selectedOpening.value = null;
    selectedStairId.value = null;
    editingStair.value = false;
    setExportMsg(`放了一根 ${created.size}cm 的柱（Ctrl+Z 可撤）`);
  } else {
    setExportMsg('放柱失败：当前是只读状态，或者落点无效', true);
  }
  renderer.requestRender();
}

/** 改柱截面：选中了就改这一根（一条 undo），没选中就记住下次放多大 */
function applyColumnSize(size) {
  const s = Number(size);
  if (!Number.isFinite(s)) return;
  columnSize.value = s;
  const col = currentColumn.value;
  if (!col) return;
  const floorId = currentFloorId.value;
  if (!floorId || !props.buildingNode) return;
  store.updateColumn(props.buildingNode.id, floorId, col.id, { size: s }, { ...col });
  renderer.requestRender();
}

function deleteSelectedColumn() {
  const col = currentColumn.value;
  const floorId = currentFloorId.value;
  if (!col || !floorId || !props.buildingNode) return;
  store.removeColumn(props.buildingNode.id, floorId, col.id);
  selectedColumnId.value = null;
  setExportMsg('删了一根柱（Ctrl+Z 可撤）');
  renderer.requestRender();
}

// ===== 楼板洞口（2026-11-15，A16 余）=====
// 手画的洞（检修口 / 挑空）：点两下画一个矩形。楼梯洞不在这里 —— 它从楼梯现算。
const holeDraftStart = ref(null);
const selectedHoleId = ref(null);
const currentHoles = computed(() => currentFloor.value?.holes || []);
const currentHole = computed(() => currentHoles.value.find((h) => h.id === selectedHoleId.value) || null);

function startHoleTool() {
  interactionMode.value = 'add_hole';
  holeDraftStart.value = null;
  stairsDraftStart.value = null;
  wallDraftStart.value = null;
  setExportMsg('');
  renderer.requestRender();
}

function hitHole(wx, wy) {
  return holeAtPoint(currentHoles.value, { x: wx, y: wy });
}

/**
 * 画洞口：两次点击定矩形的两个对角（与画墙同一套手感）。
 * 第一下之后有虚线预览跟着光标走 —— 用户要能看见“这个洞多大”再落第二下。
 */
function handleHoleClick(wx, wy) {
  const floorId = currentFloorId.value;
  if (!floorId || !props.buildingNode) return;
  const p = gridSnapEnabled.value ? snapPoint({ x: wx, y: wy }) : { x: wx, y: wy };
  const start = holeDraftStart.value;
  if (!start) {
    holeDraftStart.value = { x: Math.round(p.x), y: Math.round(p.y) };
    setExportMsg('再点一下定对角（Esc 取消）');
    renderer.requestRender();
    return;
  }
  const rect = {
    x: Math.min(start.x, p.x),
    y: Math.min(start.y, p.y),
    w: Math.abs(p.x - start.x),
    h: Math.abs(p.y - start.y),
  };
  holeDraftStart.value = null;
  if (rect.w < 20 || rect.h < 20) {
    setExportMsg('洞太小了（两个方向都要 ≥ 20cm），再点一次重画', true);
    renderer.requestRender();
    return;
  }
  const created = store.addHole(props.buildingNode.id, floorId, rect);
  if (created) {
    selectedHoleId.value = created.id;
    selectedColumnId.value = null;
    selectedFurniture.value = null;
    selectedFurnitureIds.value = [];
    selectedWallId.value = null;
    selectedOpening.value = null;
    selectedStairId.value = null;
    editingStair.value = false;
    setExportMsg(`画了一个 ${Math.round(created.w)}×${Math.round(created.h)}cm 的洞口（Ctrl+Z 可撤）`);
  } else {
    setExportMsg('画洞口失败：当前是只读状态，或者落点无效', true);
  }
  renderer.requestRender();
}

function deleteSelectedHole() {
  const hole = currentHole.value;
  const floorId = currentFloorId.value;
  if (!hole || !floorId || !props.buildingNode) return;
  store.removeHole(props.buildingNode.id, floorId, hole.id);
  selectedHoleId.value = null;
  setExportMsg('删了一个洞口（Ctrl+Z 可撤）');
  renderer.requestRender();
}

/**
 * 画楼梯：两次点击定起步点与上落点（与画墙同一套手感）。
 * 画完立刻选中并打开浮窗 —— "刚画的东西长什么样、通到哪、几级"要当场能看见，
 * 否则用户点完两下不知道发生了什么（这是本项目最常犯的交互毛病）。
 */
function handleStairClick(wx, wy) {
  const buildingId = props.buildingNode?.id;
  const floorId = currentFloorId.value;
  if (!buildingId || !floorId) return;
  const p = resolvePlacement(wx, wy, { from: stairsDraftStart.value }).xy;
  const start = stairsDraftStart.value;
  if (!start) {
    stairsDraftStart.value = p;
    renderer.requestRender();
    return;
  }
  if (Math.hypot(p.x - start.x, p.y - start.y) < 40) return;   // 误点两下
  const item = store.addStair(buildingId, floorId, { start, end: p, width: stairWidth.value });
  stairsDraftStart.value = null;
  clearAlignGuides();
  if (item) {
    selectedFurniture.value = null;
    selectedFurnitureIds.value = [];
    selectedWallId.value = null;
    selectedOpening.value = null;
    startStairEdit(item);
    // 落成后当场体检：先看"有没有画到墙外"，再看"有没有上一层" —— 两件都是用户看不见的错误
    const out = stairOutsideInfo(item, isPointInAnyRoom);
    if (out.outside > 0) {
      setExportMsg(`这一跑有 ${Math.max(1, Math.round(out.ratio * 100))}% 落在房间外（画到墙外/室外了）。`
        + '点浮窗里的“收进房间”可以拉回来，或拖端点自己调', true);
    } else if (!floorAbove.value) {
      setExportMsg('这一层上方没有楼层：这跑楼梯暂时是悬空的（加了楼层就会接上）');
    } else {
      setExportMsg(`已画好一跑：${selectedStairInfo.value ? selectedStairInfo.value.steps : ''} 级，通到 ${floorAbove.value.name || '上一层'}`);
    }
  }
  renderer.requestRender();
}

/** 点中楼梯（多边形内判定）：梯段矩形是任意角度的，不能只比包围盒 */
function hitStair(wx, wy) {
  const floor = currentFloor.value;
  if (!floor) return null;
  for (const s of [...(floor.stairs || [])].reverse()) {
    const fp = stairFootprint(s);
    if (pointInPolygon({ x: wx, y: wy }, fp.poly)) return s;
  }
  return null;
}

function startStairEdit(stair) {
  if (!stair) return;
  selectedStairId.value = stair.id;
  editingStair.value = true;
  const info = stairInfoOf(stair);
  stairForm.width = info.width;
  stairForm.steps = Math.round(Number(stair.steps)) || 0;   // 0 = 自动
  stairForm.direction = info.dir;
  renderer.requestRender();
}

function cancelStairEdit() {
  editingStair.value = false;
  selectedStairId.value = null;
  renderer.requestRender();
}

function saveStairEdit() {
  const stair = currentStair.value;
  if (!stair || !currentFloorId.value) return;
  const patch = {
    width: Math.max(40, Number(stairForm.width) || STAIR_DEFAULTS.width),
    steps: Math.max(0, Math.round(Number(stairForm.steps) || 0)),
    direction: stairForm.direction === 'down' ? 'down' : 'up',
  };
  // 写口自带 guardWrite + 一条 undo
  store.updateStair(props.buildingNode.id, currentFloorId.value, stair.id, patch);
  editingStair.value = false;
  renderer.requestRender();
}

/**
 * 把这一跑收进房间（2026-11-15，用户反馈"楼梯超出墙壁边界"）。
 *
 * 为什么不画的时候直接夹住：夹住会**替用户改落点**，他点哪儿就该是哪儿；
 * 但越界这件事必须看得见 —— 所以是"提示 + 一键收进"，一次 undo 可回退。
 */
function fitStairIntoRooms() {
  const stair = currentStair.value;
  if (!stair || !currentFloorId.value) return;
  const fit = fitStairInside(stair, isPointInAnyRoom);
  if (!fit) {
    // 收不进去就是收不进去（梯段比房间还长 / 整段在室外），别假装成功
    setExportMsg('这跑收不进房间：梯段比房间还长，或整段都在墙外 —— 请改小梯宽、缩短，或删掉重画（房间还没围合时先画墙）', true);
    return;
  }
  store.updateStair(props.buildingNode.id, currentFloorId.value, stair.id, fit, JSON.parse(JSON.stringify(stair)));
  setExportMsg('已把这一跑收进房间（可撤销）');
  renderer.requestRender();
}

/** 翻转起止点（方向画反了不用重画）：一条 undo */
function flipStair() {
  const stair = currentStair.value;
  if (!stair || !currentFloorId.value) return;
  store.updateStair(props.buildingNode.id, currentFloorId.value, stair.id, {
    start: { x: stair.end.x, y: stair.end.y },
    end: { x: stair.start.x, y: stair.start.y },
  }, JSON.parse(JSON.stringify(stair)));
  renderer.requestRender();
}

function deleteSelectedStair() {
  const stair = currentStair.value;
  if (!stair || !currentFloorId.value) return;
  store.removeStair(props.buildingNode.id, currentFloorId.value, stair.id);
  selectedStairId.value = null;
  editingStair.value = false;
  renderer.requestRender();
}

/** 洞口草稿预览（2026-11-15，A16 余）：第一下之后跟着光标画虚线矩形 + 尺寸读数 */
function drawHoleDraftPreview(ctx) {
  const start = holeDraftStart.value;
  if (!start || interactionMode.value !== 'add_hole') return;
  const cursor = pointerWorld.value;
  if (!cursor) return;
  const z = renderer.getViewTransform().scale || 1;
  const p = gridSnapEnabled.value ? snapPoint({ x: cursor.x, y: cursor.y }) : { x: cursor.x, y: cursor.y };
  const rect = {
    x: Math.min(start.x, p.x),
    y: Math.min(start.y, p.y),
    w: Math.abs(p.x - start.x),
    h: Math.abs(p.y - start.y),
  };
  if (!(rect.w > 1) || !(rect.h > 1)) return;
  ctx.save();
  ctx.globalAlpha = 0.75;
  drawFloorHoles(ctx, [{ poly: holePolygon(rect), label: '洞口' }], {
    zoom: z,
    theme: 'print',
    showHoleLabels: false,
  });
  ctx.restore();
  // 尺寸读数（屏幕恒定字号，深底浅字：压在任何底色上都读得出）
  ctx.save();
  ctx.translate(rect.x + rect.w / 2, rect.y + rect.h / 2);
  ctx.scale(1 / z, 1 / z);
  const text = `${Math.round(rect.w)}×${Math.round(rect.h)}cm`;
  ctx.font = '11px "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const tw = ctx.measureText(text).width;
  ctx.fillStyle = 'rgba(18, 22, 28, 0.72)';
  ctx.fillRect(-tw / 2 - 4, -9, tw + 8, 18);
  ctx.fillStyle = '#e8eef6';
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

/**
 * 楼梯草稿预览：半透明的"画出来会是什么样" + 一行数字。
 * 数字只给三个用户真正会看的：几级、升高多少、梯段多长。
 */
function drawStairsDraftPreview(ctx) {
  const start = stairsDraftStart.value;
  if (!start || interactionMode.value !== 'add_stairs') return;
  const cursor = pointerWorld.value;
  if (!cursor) return;
  const z = renderer.getViewTransform().scale || 1;
  const p = resolvePlacement(cursor.x, cursor.y, { from: start }).xy;
  const len = Math.hypot(p.x - start.x, p.y - start.y);
  if (!(len > 1)) return;
  const ghost = { id: '__stair_draft__', start, end: p, width: stairWidth.value, steps: 0, direction: 'up' };
  const info = stairInfoOf(ghost);
  ctx.save();
  ctx.globalAlpha = 0.6;
  drawStairSymbol(ctx, ghost, {
    zoom: z,
    theme: 'print',
    ownElevation: info.own,
    targetElevation: info.targetElevation,
  });
  ctx.restore();

  // 画的时候就把"这一跑会伸出墙外"画出来（橙色虚线框）：等落完再报错就晚了
  const outside = stairOutsideInfo(ghost, isPointInAnyRoom);
  const fpDraft = stairFootprint(ghost);
  if (outside.outside > 0) {
    ctx.save();
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 2 / z;
    ctx.setLineDash([7 / z, 4 / z]);
    ctx.beginPath();
    ctx.moveTo(fpDraft.poly[0].x, fpDraft.poly[0].y);
    for (let i = 1; i < fpDraft.poly.length; i++) ctx.lineTo(fpDraft.poly[i].x, fpDraft.poly[i].y);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  // 起点小方块（"这里点下去就是起步端"）
  const s2 = 5 / z;
  ctx.save();
  ctx.fillStyle = '#2f6f95';
  ctx.fillRect(start.x - s2, start.y - s2, s2 * 2, s2 * 2);
  ctx.restore();

  const overPct = Math.max(1, Math.round(outside.ratio * 100));
  const label = outside.outside > 0
    ? `${info.steps} 级 · 升 ${formatLength(Math.abs(info.rise))} · 长 ${formatLength(len)} · ⚠ ${overPct}% 在房间外`
    : `${info.steps} 级 · 升 ${formatLength(Math.abs(info.rise))} · 长 ${formatLength(len)}`;
  const mx = (start.x + p.x) / 2;
  const my = (start.y + p.y) / 2;
  ctx.save();
  ctx.font = canvasFont(11 / z);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const tw = ctx.measureText(label).width;
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillRect(mx - tw / 2 - 4 / z, my - 8 / z, tw + 8 / z, 16 / z);
  ctx.fillStyle = outside.outside > 0 ? '#b45309' : '#2f6f95';
  ctx.fillText(label, mx, my);
  ctx.restore();
}

// ===== R5-3 跨楼层复制 / 移动 =====
const canTransfer = computed(() =>
  !!transferTargetFloorId.value
  && transferTargetFloorId.value !== currentFloorId.value
  && selectedFurnitureIds.value.length > 0
);

function openTransferDialog() {
  if (!selectedFurnitureIds.value.length) return;
  const others = floors.value.filter(f => f.id !== currentFloorId.value);
  if (!others.length) return;
  transferTargetFloorId.value = others[0].id;
  transferMode.value = 'copy';
  transferDialogOpen.value = true;
}

function confirmTransfer() {
  if (!canTransfer.value || !props.buildingNode) return;
  const ids = [...selectedFurnitureIds.value];
  const created = store.transferFurnitureBatch(
    props.buildingNode.id, currentFloorId.value, transferTargetFloorId.value, ids, transferMode.value,
  );
  transferDialogOpen.value = false;
  if (transferMode.value === 'move') {
    // 家具已离开当前层：清空选中，避免面板指向不存在的对象
    selectedFurnitureIds.value = [];
    selectedFurniture.value = null;
  } else {
    selectedFurnitureIds.value = created.map(c => c.id);
    selectedFurniture.value = created[created.length - 1] || null;
  }
  renderer.requestRender();
}

function confirmAddFurniture() {
  // 批次D2：此前空名称/楼层失效时静默 return（用户点了"放置"毫无反馈）
  if (!props.buildingNode) return;
  // 楼层缺失或指向旧建筑（建筑切换器换楼后 currentFloorId 过期）→ 自动补建一楼
  if (!currentFloorId.value || !floors.value.some(f => f.id === currentFloorId.value)) {
    const newFloor = store.addFloor(props.buildingNode.id, '一楼');
    currentFloorId.value = newFloor.id;
  }

  const pos = addFurnitureWorldPos.value;
  const typeMeta = FURNITURE_TYPES.find(t => t.type === newFurnitureType.value);
  const item = store.addFurniture(
    props.buildingNode.id,
    currentFloorId.value,
    {
      name: newFurnitureName.value.trim() || `新${typeMeta?.label || '家具'}`,
      type: newFurnitureType.value,
      x: Math.round(pos.x),
      y: Math.round(pos.y),
      width: newFurnitureWidth.value,
      height: newFurnitureHeight.value,
    }
  );
  if (!item) {
    console.warn('[InteriorView] 家具放置失败：目标楼层不存在', props.buildingNode.id, currentFloorId.value);
    return;
  }
  addFurnitureDialogOpen.value = false;
  renderer.requestRender();
}

function deleteSelected() {
  // 选中门窗 → 只删这一个洞（2026-11-14 台账 A11：以前放进去删不掉）
  if (selectedOpening.value && currentFloorId.value) {
    const bid = props.buildingNode.id;
    const fid = currentFloorId.value;
    const { kind, id } = selectedOpening.value;
    if (kind === 'doors') store.removeDoor(bid, fid, id);
    else store.removeWindow(bid, fid, id);
    selectedOpening.value = null;
    editingOpening.value = false;
    renderer.requestRender();
    return;
  }
  // 选中楼梯 → 删这一跑（2026-11-15，A24）
  if (selectedStairId.value && currentFloorId.value) {
    deleteSelectedStair();
    return;
  }
  // 选中柱 → 删这一根（2026-11-15，A24 余）
  if (selectedColumnId.value && currentFloorId.value) {
    deleteSelectedColumn();
    return;
  }
  // 选中洞口 → 删这一个（2026-11-15，A16 余）
  if (selectedHoleId.value && currentFloorId.value) {
    deleteSelectedHole();
    return;
  }
  // 选中墙 → 删墙（连带挂在上面的门窗，数据层已处理）
  if (selectedWallId.value && currentFloorId.value) {
    store.removeWall(props.buildingNode.id, currentFloorId.value, selectedWallId.value);
    selectedWallId.value = null;
    selectedWallIds.value = [];
    recalcRooms();
    renderer.requestRender();
    return;
  }
  if (!selectedFurniture.value || !currentFloorId.value) return;
  if (!confirm(`确定删除“${selectedFurniture.value.name}”？`)) return;
  store.removeFurniture(props.buildingNode.id, currentFloorId.value, selectedFurniture.value.id);
  selectedFurniture.value = null;
  renderer.requestRender();
}

function rotateSelected() {
  if (!selectedFurniture.value || !currentFloorId.value) return;
  const item = selectedFurniture.value;
  const oldRotation = item.rotation || 0;
  const newRotation = (oldRotation + 90) % 360;
  store.updateFurniture(
    props.buildingNode.id,
    currentFloorId.value,
    item.id,
    { rotation: newRotation },
    { rotation: oldRotation }
  );
  renderer.requestRender();
}

// ===== 家具详情浮窗编辑 =====
function startEditPopover() {
  if (!selectedFurniture.value) return;
  const item = selectedFurniture.value;
  editForm.name = item.name;
  editForm.type = item.type;
  editForm.width = item.width;
  editForm.height = item.height;
  editForm.rotation = item.rotation || 0;
  editingPopover.value = true;
}

function cancelEditPopover() {
  editingPopover.value = false;
  selectedFurniture.value = null;
}

function saveEditPopover() {
  if (!selectedFurniture.value || !currentFloorId.value) return;
  const item = selectedFurniture.value;
  const updates = {};
  const oldSnapshot = {};

  if (editForm.name !== item.name) {
    updates.name = editForm.name;
    oldSnapshot.name = item.name;
  }
  if (editForm.type !== item.type) {
    updates.type = editForm.type;
    oldSnapshot.type = item.type;
  }
  if (editForm.width !== item.width) {
    updates.width = editForm.width;
    oldSnapshot.width = item.width;
  }
  if (editForm.height !== item.height) {
    updates.height = editForm.height;
    oldSnapshot.height = item.height;
  }
  if (editForm.rotation !== (item.rotation || 0)) {
    updates.rotation = editForm.rotation;
    oldSnapshot.rotation = item.rotation || 0;
  }

  if (Object.keys(updates).length > 0) {
    store.updateFurniture(
      props.buildingNode.id,
      currentFloorId.value,
      item.id,
      updates,
      oldSnapshot
    );
  }
  editingPopover.value = false;
  renderer.requestRender();
}

function undo() {
  store.undo();
  renderer.requestRender();
}

function redo() {
  store.redo();
  renderer.requestRender();
}

// ===== 编辑模式 =====
function enterEditMode() {
  // 只读态（无项目）：内存编辑同样被拦 —— 改了不落盘 = 静默丢数据（拒绝理由由全局提示条给出）
  if (!guardWrite('进入编辑模式').ok) return;
  editMode.value = true;
  interactionMode.value = 'pan';
}
// 模态输入（批次D1）：楼层重命名等，替代 Electron 不支持的 window.prompt
const promptDialog = usePromptDialog();

function exitEditMode() {
  editMode.value = false;
  // 批次D2：退出编辑时重置工具，否则浏览态点击画布仍会触发放置对话框
  interactionMode.value = 'pan';
  selectedFurniture.value = null;
  selectedFurnitureIds.value = [];
  addFurnitureDialogOpen.value = false;
}

// ===== 面包屑与视图边界 =====
/**
 * 本层内容的外接框（**墙 + 家具**，cm）。
 *
 * 🔴 2026-11-14：原来只看家具 —— 只画了墙还没摆家具的楼层，边界退化成默认 ±500，
 * 而房子可能是 900×650 且从 (0,0) 起画 → 一进建筑内部，房子在**屏幕右下角露出四分之一**
 * （用户原话："做出来的东西根本不值得看"）。现在墙端点（±半墙厚）也算进来。
 */
function floorContentBounds(floor) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const eat = (x0, y0, x1, y1) => {
    minX = Math.min(minX, x0, x1); maxX = Math.max(maxX, x0, x1);
    minY = Math.min(minY, y0, y1); maxY = Math.max(maxY, y0, y1);
  };
  for (const w of (floor && floor.walls) || []) {
    const t = (Number(w.thickness) || 12) / 2;
    const ax = Number(w.start?.x) || 0, ay = Number(w.start?.y) || 0;
    const bx = Number(w.end?.x) || 0, by = Number(w.end?.y) || 0;
    eat(ax - t, ay - t, bx + t, by + t);
  }
  for (const f of (floor && floor.furniture) || []) {
    eat(Number(f.x) || 0, Number(f.y) || 0, (Number(f.x) || 0) + (Number(f.width) || 0), (Number(f.y) || 0) + (Number(f.height) || 0));
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

const viewBounds = computed(() => {
  const b = floorContentBounds(currentFloor.value);
  if (!b) return { minX: -500, minY: -500, maxX: 500, maxY: 500 };
  const padding = 100;
  return {
    minX: b.minX - padding,
    minY: b.minY - padding,
    maxX: b.maxX + padding,
    maxY: b.maxY + padding,
  };
});

const worldBounds = computed(() => viewBounds.value);

// P0-4：视口边界（镜头当前看到的世界矩形）≠ 内容边界
const viewportBounds = computed(() => computeViewBounds(renderer, canvas.value, viewBounds.value));

const eyeElements = computed(() => {
  return currentFurniture.value.map(f => ({
    type: 'circle',
    x: f.x + f.width / 2,
    y: f.y + f.height / 2,
    r: Math.max(3, Math.min(9, Math.max(f.width, f.height) / 2)),
    color: '#8B7355',
  }));
});

function handleEagleEyeNavigate(world) {
  renderer.focusOn(world.x, world.y, renderer.getViewTransform().scale);
}

/**
 * 把当前楼层铺满视口（进入视图 / 切层 / 切建筑时调用）。
 * 用户自己平移缩放之后**不再打扰**（只在上述三个时机调）。
 */
function fitToFloor(padding = 0.86) {
  const el = canvas.value;
  if (!el || !el.clientWidth || !el.clientHeight) return;
  const b = floorContentBounds(currentFloor.value);
  if (!b) {
    renderer.focusOn(0, 0, 1);
    return;
  }
  const w = Math.max(100, b.maxX - b.minX);
  const h = Math.max(100, b.maxY - b.minY);
  const zoom = fitZoom({ w, h }, { w: el.clientWidth, h: el.clientHeight }, padding);
  // 夹一层：沙发那么小的内容别放到 40px/cm（会糊），宫殿别缩到 0.001（看不见线）
  const z = Math.min(6, Math.max(0.01, zoom));
  renderer.focusOn((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, z);
}

// ===== 生命周期 =====
// E2: 撤销历史跳转后重绘画布（历史面板广播）
function onHistoryJump() {
  renderer.requestRender();
}

onMounted(() => {
  renderer.initCanvas();
  // 墙的写口在 undo/redo 之后回调这里重算房间（rooms 是派生数据，不单独入 undo 栈 ——
  // 否则画一面墙要按两次撤销）。只认当前建筑 + 当前层。
  store.setFloorChangeHook((buildingId, floorId) => {
    if (buildingId !== props.buildingNode?.id) return;
    if (floorId !== currentFloorId.value) return;
    recalcRooms();
    renderer.requestRender();
  });
  window.addEventListener('keydown', handleKeydown);
  window.addEventListener('keyup', handleKeyup);
  window.addEventListener('sitian:history-jump', onHistoryJump);
  window.addEventListener('sitian:label-styles-changed', onHistoryJump); // P0-2 标签样式
  window.addEventListener('sitian:marker-types-changed', onHistoryJump);  // P1-4 标记类型

  // A21：旧项目 / 旧版本的项目文件里没有占地字段 —— 打开这栋楼时补算一次。
  // 只改内存（随后续正常保存落盘），不单独占一条 undo；只读态由 store 自己拒绝。
  if (props.buildingNode && props.buildingNode.id) store.refreshFootprint(props.buildingNode.id);

  // 初始取景：等画布尺寸就绪（同一帧里 clientWidth 可能是 0）
  requestAnimationFrame(() => fitToFloor());

  // 初始化：如果没有楼层则创建一个
  if (props.buildingNode && floors.value.length === 0) {
    const newFloor = store.addFloor(props.buildingNode.id, '一楼');
    currentFloorId.value = newFloor.id;
  } else if (floors.value.length > 0) {
    currentFloorId.value = floors.value[0].id;
  }
});

// 建筑切换器换建筑时 viewLevel 不变、组件不重挂（批次D2）：
// 此前 currentFloorId 仍指向旧建筑楼层 → addFurniture 找不到楼层静默丢弃，家具放置"无效"
watch(() => props.buildingNode?.id, (newId, oldId) => {
  if (!newId || newId === oldId) return;
  selectedFurniture.value = null;
  selectedFurnitureIds.value = [];
  editingPopover.value = false;
  if (floors.value.length === 0) {
    const newFloor = store.addFloor(newId, '一楼');
    currentFloorId.value = newFloor.id;
  } else {
    currentFloorId.value = floors.value[0]?.id || null;
  }
  fitToFloor();
  renderer.requestRender();
});

onUnmounted(() => {
  renderer.cleanupCanvas();
  // 卸载时必须摘掉回调：否则切到别的建筑后，旧组件还在替新楼层重算房间
  store.setFloorChangeHook(null);
  window.removeEventListener('keydown', handleKeydown);
  window.removeEventListener('keyup', handleKeyup);
  window.removeEventListener('sitian:history-jump', onHistoryJump);
  window.removeEventListener('sitian:label-styles-changed', onHistoryJump);
  window.removeEventListener('sitian:marker-types-changed', onHistoryJump);
});

/**
 * 执行一条快捷键。返回 true 表示"已处理，别再往下走"。
 *
 * 注意几个 `return false`：条件不满足时（比如只读态下不许改数据）**不吞键**，
 * 让后面的分支继续跑（例如 Esc 还能关别的东西）。
 */
function runShortcut(id) {
  if (!id) return false;
  if (id === 'help') {
    shortcutsHelpOpen.value = !shortcutsHelpOpen.value;
    return true;
  }
  if (shortcutsHelpOpen.value && id !== 'help') {
    // 帮助开着时，其它键只用来关它（否则用户按 1 会突然切工具，帮助还盖在上面）
    shortcutsHelpOpen.value = false;
    return true;
  }
  if (id === 'undo') {
    if (store.isReadOnly) { setExportMsg(store.readOnlyReason || '当前为只读状态', true); return true; }
    store.undo();
    renderer.requestRender();
    return true;
  }
  if (id === 'redo') {
    if (store.isReadOnly) { setExportMsg(store.readOnlyReason || '当前为只读状态', true); return true; }
    store.redo();
    renderer.requestRender();
    return true;
  }
  if (id.startsWith('tool:')) {
    if (!editMode.value) return false;    // 浏览态不切工具（那里没有工具栏，切了用户也看不见）
    interactionMode.value = id.slice(5);
    wallDraftStart.value = null;
    stairsDraftStart.value = null;
    // 切工具就放下“选中柱”（柱的设置组只在放柱模式或选中时出现，留着会闪一下又消失）
    if (id !== 'tool:add_column') selectedColumnId.value = null;
    if (id !== 'tool:add_hole') selectedHoleId.value = null;
    clearAlignGuides();
    renderer.requestRender();
    return true;
  }
  if (id === 'view:fit') {
    fitToFloor();
    renderer.requestRender();
    return true;
  }
  if (id === 'view:grid') {
    gridSnapEnabled.value = !gridSnapEnabled.value;
    renderer.requestRender();
    return true;
  }
  if (id === 'view:dims') {
    showDimensions.value = !showDimensions.value;
    renderer.requestRender();
    return true;
  }
  return false;
}

function handleKeyup(e) {
  if (e.key === 'Shift') {
    shiftDown.value = false;
    // 松开 Shift 后参考线可能已经不对了，交给下一次 move 重算；这里只重画一帧
    renderer.requestRender();
  }
}

function handleKeydown(e) {
  // Shift = 正交（画墙 / 拖墙角）。用 keydown 而不是读事件的 e.shiftKey：
  // 画布点击回调只给坐标，拿不到修饰键（lib 的 onClick 签名就是 hit/wx/wy）。
  if (e.key === 'Shift') shiftDown.value = true;

  const tag = document.activeElement?.tagName;
  const isEditingInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

  // Esc：先关外观浮层（它压在最上面），再处理画墙收尾
  // 家具自绘（2026-11-14）：Enter 闭合、Esc 取消、Backspace 撤一点
  // 必须在最前 —— 否则 Backspace 会走到别的分支、Delete 会把家具删掉
  if (shapeEdit.active && !isEditingInput) {
    if (e.key === 'Enter') {
      e.preventDefault();
      finishShapeEdit();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      cancelShapeEdit();
      return;
    }
    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      undoShapePoint();
      return;
    }
    return;   // 自绘期间吞掉其它快捷键（R 旋转、方向键微调都不该在画形状时生效）
  }

  // ===== 快捷键表分发（A27）=====
  // 只处理“新键”（撤销/重做、工具切换、视图开关、帮助）；Del/R/方向键/Esc 分层仍在下面原处，
  // 那些路径已经跑绿了，不为了"统一"去重写。
  if (!isEditingInput) {
    const hit = findShortcut(e);
    if (hit && runShortcut(hit.id)) return;
  }

  if (e.key === 'Escape' && shortcutsHelpOpen.value) {
    shortcutsHelpOpen.value = false;
    return;
  }

  if (e.key === 'Escape' && showExterior.value) {
    showExterior.value = false;
    return;
  }

  // Esc：取消选中的门窗（浮窗一起关）
  if (e.key === 'Escape' && selectedOpening.value) {
    cancelOpeningEdit();
    return;
  }

  // Esc：取消选中的楼梯（浮窗一起关）
  if (e.key === 'Escape' && editingStair.value) {
    cancelStairEdit();
    return;
  }

  // Esc：拖动中 → 取消这次拖动（把内存改回拖动前，松手前的值不落库）
  if (e.key === 'Escape' && stairDrag.value) {
    const d = stairDrag.value;
    stairDrag.value = null;
    const floor = currentFloor.value;
    const st = floor && (floor.stairs || []).find((x) => x.id === d.stairId);
    if (st) { st.start = d.origin.start; st.end = d.origin.end; }
    renderer.requestRender();
    return;
  }

  // Esc：结束当前这跑楼梯（草稿起点）
  if (e.key === 'Escape' && !isEditingInput && stairsDraftStart.value) {
    stairsDraftStart.value = null;
    clearAlignGuides();
    renderer.requestRender();
    return;
  }

  // Esc：结束“放柱”（回到拖手）—— 别把整个编辑模式关掉（用户只是想停止放柱）
  if (e.key === 'Escape' && !isEditingInput && interactionMode.value === 'add_column') {
    interactionMode.value = 'pan';
    selectedColumnId.value = null;
    renderer.requestRender();
    return;
  }

  // Esc：取消洞口草稿（第一下之后），再按一次才退出“画洞口”
  if (e.key === 'Escape' && !isEditingInput && holeDraftStart.value) {
    holeDraftStart.value = null;
    renderer.requestRender();
    return;
  }
  if (e.key === 'Escape' && !isEditingInput && interactionMode.value === 'add_hole') {
    interactionMode.value = 'pan';
    selectedHoleId.value = null;
    renderer.requestRender();
    return;
  }

  // Esc：先放下房间选中（A29），再按才走其它 Esc 语义（别一按 Esc 就退出整个编辑模式）
  if (e.key === 'Escape' && !isEditingInput && selectedRoomId.value) {
    selectedRoomId.value = null;
    renderer.requestRender();
    return;
  }

  // Esc：放下墙的多选（A30）
  if (e.key === 'Escape' && !isEditingInput && selectedWallIds.value.length) {
    clearWallSelection();
    return;
  }

  // Esc：结束当前这段墙（画墙是连续画的，必须有个明确的收尾键）
  if (e.key === 'Escape' && !isEditingInput && wallDraftStart.value) {
    wallDraftStart.value = null;
    clearAlignGuides();
    renderer.requestRender();
    return;
  }

  if (!isEditingInput && selectedFurniture.value && editMode.value) {
    // 方向键微调家具位置
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      const step = e.shiftKey ? gridSize.value * 5 : gridSize.value;
      let dx = 0, dy = 0;
      if (e.key === 'ArrowLeft') dx = -step;
      if (e.key === 'ArrowRight') dx = step;
      if (e.key === 'ArrowUp') dy = -step;
      if (e.key === 'ArrowDown') dy = step;
      
      const item = selectedFurniture.value;
      const oldX = item.x;
      const oldY = item.y;
      item.x += dx;
      item.y += dy;
      store.updateFurniture(
        props.buildingNode.id,
        currentFloorId.value,
        item.id,
        { x: item.x, y: item.y },
        { x: oldX, y: oldY }
      );
      renderer.requestRender();
      return;
    }
  }
  
  if (e.key === 'Delete' && !isEditingInput) {
    // 多选墙（A30）：一次删掉（一条 undo）—— 优先于其它单选分支
    if (selectedWallIds.value.length > 1) {
      deleteSelectedWalls();
      return;
    }
    if (selectedFurnitureIds.value.length > 1) {
      if (confirm(`确定删除选中的 ${selectedFurnitureIds.value.length} 件家具？`)) {
        for (const id of [...selectedFurnitureIds.value]) {
          store.removeFurniture(props.buildingNode.id, currentFloorId.value, id);
        }
        selectedFurnitureIds.value = [];
        selectedFurniture.value = null;
        renderer.requestRender();
      }
    } else if (selectedFurniture.value) {
      deleteSelected();
    } else if (selectedStairId.value || selectedWallId.value || selectedOpening.value || selectedColumnId.value || selectedHoleId.value) {
      // 墙 / 门窗 / 楼梯 / 柱 / 洞口的删除也认 Del（以前只认家具，选中墙按 Del 没反应）
      deleteSelected();
    }
  }
  if (e.key === 'Escape' && !isEditingInput) {
    if (editMode.value) exitEditMode();
    else {
      selectedFurniture.value = null;
      selectedFurnitureIds.value = [];
    }
    renderer.requestRender();
  }
  if (e.key === 'r' && selectedFurniture.value && editMode.value) {
    rotateSelected();
  }
}

// 换工具时清掉对齐参考线（不然切走后洋红虚线还挂在画布上）
// 顺带丢掉两个"点了第一下、还没点第二下"的草稿起点 —— 换工具就该从头开始
watch(interactionMode, () => {
  clearAlignGuides();
  wallDraftStart.value = null;
  stairsDraftStart.value = null;
  editingStair.value = false;
  renderer.requestRender();
});

// 监听楼层变化自动重绘
watch(currentFurniture, () => {
  renderer.requestRender();
});

// 对外暴露 `renderer` / `canvas`：App 的视口书签（R5）需要取相机与聚焦（见 PlanetMap 同名注释）
defineExpose({ canvas, renderer });
</script>

<style scoped>
.interior-container {
  display: flex;
  flex-direction: column;
  height: 100%;
  /* `--bg-primary` 从未定义（见 .form-row 注释）→ 改用已定义的 `--app-bg` */
  background: var(--ui-background);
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

/* A21（2026-11-16）：整栋占地，如“整栋 9.1 × 6.6 m · 60.4 ㎡”。等宽数字，改墙时不抖。 */
.building-size {
  flex: 0 0 auto;
  font-size: 12px;
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  background: var(--ui-secondary);
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  padding: 1px 8px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.back-btn {
  background: none;
  border: 1px solid var(--ui-border);
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  cursor: pointer;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  font-size: 12px;
}

.back-btn:hover {
  background: var(--ui-secondary);
}

.interior-container h2 {
  font-size: 15px;
  color: var(--ui-foreground);
  margin: 0;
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

.hint a:hover {
  text-decoration: underline;
}

.edit-hint {
  color: var(--ui-primary);
}

.header-actions {
  display: flex;
  gap: 8px;
  align-items: center;
}

/* 出图状态：成功淡出，失败常驻（不设 TTL，免得用户没看见就消失） */
.export-msg {
  font-size: 12px;
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  max-width: 260px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.export-msg.err {
  color: var(--ui-destructive);
}

.export-btn,
.exterior-btn {
  min-width: 64px;
}

.adopt-btn {
  padding: 5px 10px;
  border: 1px solid var(--ui-border);
  background: var(--ui-secondary);
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 12px;
}

.adopt-btn:hover {
  background: var(--ui-accent);
  color: var(--ui-foreground);
}

.adopt-btn.ghost {
  background: transparent;
}

.edit-entry-btn {
  background: var(--ui-primary);
  color: white;
  border-color: var(--ui-primary);
  font-weight: 600;
}

.edit-entry-btn:hover {
  background: var(--ui-primary);
  color: white;
  filter: brightness(1.15);
}

/* 楼层切换栏 */
.floor-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 16px;
  border-bottom: 1px solid var(--ui-border);
  background: var(--ui-card);
}

.floor-tabs {
  display: flex;
  gap: 4px;
  flex: 1;
  overflow-x: auto;
}

.floor-tab {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border: 1px solid var(--ui-border);
  background: var(--ui-secondary);
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 12px;
  white-space: nowrap;
}

.floor-tab.active {
  background: var(--ui-primary);
  color: white;
  border-color: var(--ui-primary);
}

.floor-tab:hover:not(.active) {
  background: var(--ui-accent);
}

.floor-level {
  font-weight: bold;
  font-size: 12px;
}

.floor-actions {
  display: flex;
  gap: 4px;
  align-items: center;
}

/* A14：本层标高（2026-11-15）。做成"读数"而不是按钮：不可点，只让人知道自己在几米 */
.floor-elev {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  padding: 2px 6px;
  border: 1px dashed var(--ui-border);
  border-radius: var(--radius-sm);
  margin-right: 2px;
  white-space: nowrap;
}

.floor-btn {
  padding: 4px 8px;
  border: 1px solid var(--ui-border);
  background: var(--ui-secondary);
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 12px;
}

.floor-btn:hover:not(:disabled) {
  background: var(--ui-accent);
}

.floor-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.floor-btn.danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ui-destructive) 10%, transparent);
  color: var(--ui-destructive);
}

/* 相邻建筑切换器 */
.building-switcher {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.building-switch-btn {
  padding: 4px 8px;
  border: 1px solid var(--ui-border);
  background: var(--ui-secondary);
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 12px;
  transition: background 0.1s ease;
}

.building-switch-btn:hover {
  background: var(--ui-accent);
  color: var(--ui-foreground);
}

.building-menu {
  position: absolute;
  top: 100%;
  left: 0;
  min-width: 160px;
  max-height: 240px;
  overflow-y: auto;
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-lg);
  z-index: 1000;
  margin-top: 4px;
  padding: 4px 0;
}

.building-menu div {
  padding: 6px 12px;
  cursor: pointer;
  font-size: 12px;
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
}

.building-menu div:hover {
  background: var(--ui-accent);
  color: var(--ui-foreground);
}

.building-menu div.current {
  color: var(--ui-primary);
  background: var(--ui-row-explicit);
  font-weight: 600;
}

/* 编辑工具栏 */
.edit-toolbar-wrap {
  border-bottom: 1px solid var(--ui-border);
  background: var(--ui-card);
  padding: 6px 16px;
}

.edit-toolbar {
  display: flex;
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
}

.toolbar-group {
  display: flex;
  gap: 4px;
  align-items: center;
}

.toolbar-group button {
  padding: 4px 8px;
  border: 1px solid var(--ui-border);
  background: var(--ui-secondary);
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 12px;
}

.toolbar-group button.active {
  background: var(--ui-primary);
  color: white;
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

/* 工具栏里的下拉/数字输入（房间材质，2026-11-15 A23/A15）：
   与按钮同一行时要矮一号、带边框，否则和普通文字混在一起看不出能点 */
.toolbar-field {
  display: flex;
  align-items: center;
  gap: 3px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  white-space: nowrap;
}
.toolbar-field select,
.toolbar-field input {
  height: 20px;
  font-size: 12px;
  padding: 0 3px;
  border: 1px solid var(--ui-border);
  background: var(--ui-secondary);
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  border-radius: var(--radius-sm);
}
.toolbar-field input[type="number"] {
  width: 48px;
}
.toolbar-field .unit {
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

/* 工具栏里的"读数"（楼梯自动级数）：不是按钮，所以不画边框、不抢焦点 */
.toolbar-hint {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  padding: 0 2px;
  white-space: nowrap;
}

.toolbar-group-exit {
  margin-left: auto;
}

.toolbar-close {
  background: var(--ui-success) !important;
  color: white !important;
  border-color: var(--ui-success) !important;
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

/* ===== 快捷键一览（A27）===== */
.shortcut-btn { min-width: 86px; }

.shortcuts-overlay {
  position: absolute;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--ui-overlay);
}
.shortcuts-dialog {
  width: min(760px, calc(100% - 40px));
  max-height: calc(100% - 60px);
  overflow: auto;
  background: var(--ui-card);
  border-radius: 12px;
  box-shadow: var(--shadow-lg);
  padding: 16px 20px 12px;
}
.sc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}
.sc-head h4 { margin: 0; font-size: 15px; color: var(--ui-foreground); }
.sc-groups {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px 26px;
}
.sc-group h5 {
  margin: 8px 0 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ui-muted-foreground);
  letter-spacing: 0.04em;
}
.sc-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 4px 0;
  border-bottom: 1px solid var(--ui-border-soft);
}
.sc-keys { flex: 0 0 118px; display: flex; flex-wrap: wrap; gap: 3px; align-items: center; }
.sc-keys kbd {
  font-family: inherit;
  font-size: 12px;
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid var(--ui-border);
  border-bottom-width: 2px;
  background: var(--ui-field);
  color: var(--ui-foreground);
}
.sc-or { font-size: 12px; color: var(--ui-muted-foreground); }
.sc-text { display: flex; flex-direction: column; gap: 1px; }
.sc-text b { font-size: 12px; font-weight: 600; color: var(--ui-foreground); }
.sc-text i { font-size: 12px; font-style: normal; color: var(--ui-muted-foreground); }
.sc-foot {
  margin: 12px 0 0;
  padding-top: 8px;
  border-top: 1px solid var(--ui-border-soft);
  font-size: 12px;
  color: var(--ui-muted-foreground);
}
.sc-foot kbd {
  font-family: inherit;
  font-size: 12px;
  padding: 0 4px;
  border-radius: 3px;
  border: 1px solid var(--ui-border);
  background: var(--ui-field);
}

/* ===== 家具自绘（2026-11-14）===== */
.shape-edit-bar {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 60;              /* 在 eagle-eye 之上，别被小地图压住 */
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  border-radius: 8px;
  background: var(--ui-card);
  border: 1px solid var(--ui-warning);
  box-shadow: var(--shadow-md);
  font-size: 12px;
  color: var(--ui-warning);
  max-width: calc(100% - 32px);
  flex-wrap: wrap;
}
.shape-hint b { color: var(--ui-foreground); font-weight: 600; }
.shape-count {
  font-variant-numeric: tabular-nums;
  padding: 1px 7px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--ui-warning) 22%, transparent);
  color: var(--ui-warning);
}
.shape-btn {
  /* 工具栏按钮一律“图标/文字 + 最小宽度”（项目纪律：用 min-width 不用 width） */
  min-width: 56px;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--ui-border);
  background: var(--ui-field);
  color: var(--ui-warning);
  font-size: 12px;
  cursor: pointer;
}
.shape-btn:hover:not(:disabled) { background: var(--ui-accent); }
.shape-btn.primary {
  background: var(--ui-primary);
  border-color: var(--ui-primary);
  color: var(--ui-primary-foreground);
}
.shape-btn.primary:hover:not(:disabled) { background: color-mix(in srgb, var(--ui-primary) 86%, var(--ui-foreground)); }
.shape-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.shape-tip { color: var(--ui-muted-foreground); font-size: 12px; }

.shape-actions {
  display: flex;
  gap: 6px;
  margin-top: 6px;
}

.shape-tpl-row {
  display: flex;
  gap: 6px;
  margin-top: 6px;
  align-items: center;
}
.shape-tpl-row .popover-select { flex: 1 1 auto; min-width: 0; }
.shape-btn.active {
  background: var(--ui-row-explicit);
  border-color: var(--ui-primary);
  color: var(--ui-warning);
}

/* 家具详情浮窗 */
.opening-popover {
  /* 门窗浮窗放在画布区右上（header + 楼层条下面），不压住标题与工具栏 */
  top: 132px;
}

/* 楼梯浮窗与门窗浮窗同位（两者互斥，不会同时出现） */
.stair-popover {
  top: 132px;
}

/* 楼梯越界：橙色字（不是红色 —— 数据没坏，只是位置不对，可以一键收进） */
.detail-value.warn {
  color: var(--ui-warning);
  font-weight: 600;
}

.stair-warn .detail-label {
  color: var(--ui-warning);
}

/* 浮窗里的一句灰字说明：写"怎么用"，不写"内部实现" */
.detail-hint {
  margin: 2px 0 6px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  line-height: 1.4;
}

.opening-range {
  width: 118px;
}

.node-detail-popover {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 240px;
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
  z-index: 30;
}

.popover-header-actions {
  display: flex;
  gap: 4px;
  align-items: center;
}

.edit-btn {
  background: none;
  border: 1px solid var(--ui-border);
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  cursor: pointer;
  font-size: 12px;
  padding: 2px 6px;
  border-radius: var(--radius-sm);
  line-height: 1;
  /* 2026-11-05：从纯铅笔改成“铅笔 + 编辑”，要按内容撑开，不许裁字。 */
  display: inline-flex;
  align-items: center;
  gap: 3px;
  white-space: nowrap;
}

.edit-btn:hover {
  background: var(--ui-secondary);
  color: var(--ui-foreground);
}

/* 见下方 .form-row 的说明：`--bg-primary` 全仓从未定义 → 这几处输入框背景同样失效、
   暗色主题下落成 UA 白底 + 近白文字。统一改成已定义的 `--input-bg`。 */
.popover-title-input {
  flex: 1;
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  color: var(--ui-foreground);
  padding: 4px 6px;
  border-radius: var(--radius-sm);
  font-size: 12px;
  font-weight: 600;
}

.popover-select,
.popover-number {
  flex: 1;
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  color: var(--ui-foreground);
  padding: 4px 6px;
  border-radius: var(--radius-sm);
  font-size: 12px;
}

.size-inputs {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1;
}

.size-input {
  width: 50px;
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  color: var(--ui-foreground);
  padding: 3px 5px;
  border-radius: var(--radius-sm);
  font-size: 12px;
}

.size-sep {
  color: var(--ui-muted-foreground);
  font-size: 12px;
}

.rotation-input {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1;
}

.unit-label {
  color: var(--ui-muted-foreground);
  font-size: 12px;
}

.popover-actions {
  display: flex;
  gap: 6px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--ui-border);
}

.popover-actions .adopt-btn {
  flex: 1;
  text-align: center;
}

.popover-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 12px;
  border-bottom: 1px solid var(--ui-border);
}

.popover-header h4 {
  margin: 0;
  font-size: 13px;
  color: var(--ui-foreground);
}

.close-btn {
  background: none;
  border: none;
  color: var(--ui-muted-foreground);
  cursor: pointer;
  font-size: 15px;
}

.close-btn:hover {
  color: var(--ui-foreground);
}

.popover-body {
  padding: 10px 12px;
}

.detail-row {
  display: flex;
  gap: 8px;
  margin-bottom: 6px;
}

.detail-label {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  min-width: 50px;
}

.detail-value {
  font-size: 12px;
  color: var(--ui-foreground);
}

/* 添加家具对话框 */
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
  z-index: 900;
}

.modal-dialog {
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-lg);
  padding: 20px;
  width: 320px;
  box-shadow: var(--shadow-lg);
}

.modal-dialog h3 {
  margin: 0 0 16px 0;
  font-size: 15px;
  color: var(--ui-foreground);
}

.form-row {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 12px;
}

.form-row label {
  font-size: 12px;
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  min-width: 50px;
}

/* 🔴 2026-11-25：这里原来是 `background: var(--ui-card)`，而 `--bg-primary` **全仓从未定义过**
   （90 个已定义变量里没有它）→ 整条声明在计算值阶段失效 → 背景回落成浏览器默认白底，
   而 color 是 `var(--ui-foreground)`（暗色主题 = var(--ui-foreground) 近白）→ **白底白字，字看不见**。
   这就是用户报的“下拉框白底黑字看不清”。改用**已定义**的 `--input-bg`（暗色 var(--ui-field) / 亮色 var(--ui-card)），
   与全仓其它输入框同一口径；不新增变量（避免再造一套并行命名）。 */
.form-row input,
.form-row select {
  flex: 1;
  padding: 6px 8px;
  border: 1px solid var(--ui-input);
  background: var(--ui-field);
  color: var(--ui-foreground);
  border-radius: var(--radius-sm);
  font-size: 12px;
}

.modal-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  margin-top: 16px;
}
</style>
