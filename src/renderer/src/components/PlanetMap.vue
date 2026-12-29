<template>
  <div class="planet-map-container" @mousedown="handlePanelHeaderDrag">
    <div class="map-header">
      <div class="header-left">
        <div class="header-title-row">
          <Button variant="ghost" size="xs" class="back-btn" @click="$emit('back')" title="返回域内恒星系总览">← 返回</Button>
          <h2>{{ planet?.name }} — 行星地图</h2>
        </div>
        <p class="hint">
          <template v-if="!editMode">
            点击地形块选中 · 点击地点查看详情 · 双击在 Obsidian 打开 · 滚动缩放 · 拖拽平移 · <a href="#" @click.prevent="enterEditMode">编辑地图</a>
          </template>
          <template v-else>
            <strong>编辑模式</strong> —
            <template v-if="interactionMode === 'cluster'">{{ clusterSelectMode ? '簇框选中：按住左键拖一个框圈住地点，松开完成选择' : '簇工具：从工具栏“地点簇”进入后按住拖动框选地点 → 弹窗创建簇' }}</template>
            <template v-else-if="interactionMode === 'marker'">选择类型后点击画布放置标记</template>
            <template v-else-if="interactionMode === 'route'">{{ autoRoadEnabled ? '自动寻路：点起点 → 点终点，沿等高线生成道路（右键取消）' : '点击放置路线顶点，双击结束' }}</template>
            <template v-else-if="interactionMode === 'river'">河流编辑器：连续点击描点 → 双击完成（自动从高到低排序，保持流向）；点击已有河流可选中，拖中间节点调整路径（不会反向），空格脱离拖动</template>
            <template v-else-if="interactionMode === 'settle'">智能聚落 — 点击放置，自动吸附到附近最优位置（避开海洋/高山，偏好缓坡近水）</template>
            <template v-else-if="interactionMode === 'text'">点击画布放置文本</template>
            <template v-else-if="interactionMode === 'region'">按住拖动圈画区域</template>
            <template v-else-if="interactionMode === 'terrain'">地形笔刷 — 在画布上涂抹地形（海洋/草地/森林/沙漠/山脉等）</template>
            <template v-else-if="interactionMode === 'move'">点击选中对象并拖动（Shift 多选）</template>
            <template v-else>{{ isDrawing ? '正在绘制...' : '按住拖动绘制地形块边界，松开自动闭合' }}</template>
            · <a href="#" @click.prevent="exitEditMode">退出编辑</a>
          </template>
        </p>
      </div>
      <div class="header-actions" v-if="!editMode">
        <Button variant="ghost" size="xs" class="adopt-btn edit-entry-btn" @click="enterEditMode" :disabled="store.isReadOnly"
                :title="store.isReadOnly ? store.readOnlyReason : '进入编辑模式：绘制地形/区域/标记/路线/文本等'"><Icon name="pencil" :size="14"/> 编辑地图</Button>
        <template v-if="autoRegions.length > 0">
          <Button variant="ghost" size="xs" class="adopt-btn" @click="adoptAutoRegions" title="将自动生成的区域边界转为正式区域，可继续编辑">
            <Icon name="sparkles" :size="13"/> 采用自动区域 ({{ autoRegions.length }})
          </Button>
          <Button variant="ghost" size="xs" class="adopt-btn ghost" @click="regenerateAutoRegions" title="重新按地点聚类生成区域边界">
            ↻ 重新生成
          </Button>
        </template>
      </div>
    </div>

    <!-- 视图级动作条（非编辑模式）：地点簇 / 对象 / 快照 / 导出
         ⚠️ 必须**在流内**（此前是 position:absolute;top:12px;right:16px + z-index:5），
         与 .map-header 右侧的“编辑地图 / 采用自动区域 / 重新生成”同处右上角 →
         后者被整片压住、完全不可见也点不到（用户反馈“行星图无法编辑地图”的真因，2026-09-22 实测命中栈确认）。
         不要在流内恢复绝对定位；下面的 .view-actions 样式也不再设 position。 -->
    <div v-if="!editMode" class="view-actions">
      <Button variant="ghost" size="xs" class="adopt-btn" @click="openPlanetPanel('cluster')" title="地点簇大纲"><Icon name="folder-open" :size="13"/> 地点簇</Button>
      <Button variant="ghost" size="xs" class="adopt-btn" :class="{ active: objectPanelOpen }" @click="openPlanetPanel('object')" title="对象列表"><Icon name="list" :size="13"/> 对象</Button>
      <Button variant="ghost" size="xs" class="adopt-btn" :class="{ active: snapshotPanelOpen }" @click="openPlanetPanel('snapshot')" title="地图版本快照"><Icon name="camera" :size="13"/> 快照</Button>
      <Button variant="ghost" size="xs" class="adopt-btn" @click="exportFullMapPNG" title="导出全图高清 PNG"><Icon name="export" :size="13"/> 导出全图</Button>
      <Button variant="ghost" size="xs" class="adopt-btn" @click="exportFullMapSVG" title="导出全图 SVG 矢量图" data-testid="export-full-svg-view"><Icon name="layers" :size="13"/> 导出 SVG</Button>
    </div>

    <!-- 编辑选项栏 -->
    <div v-if="editMode" class="edit-toolbar-wrap">
      <div class="edit-toolbar">
        <template v-if="interactionMode === 'draw'">
          <div class="toolbar-group toolbar-group-sub">
            <Button variant="ghost" size="xs" :class="{ active: drawMode && !floodFillMode }" @click="drawMode = true; floodFillMode = false" title="按住拖动绘制"><Icon name="pencil" :size="13"/> 自由绘制</Button>
            <Button variant="ghost" size="xs" :class="{ active: !drawMode && !floodFillMode }" @click="drawMode = false; floodFillMode = false" title="点击放置顶点"><Icon name="crosshair" :size="13"/> 点击描点</Button>
            <Button variant="ghost" size="xs" :class="{ active: floodFillMode }" @click="floodFillMode = !floodFillMode" title="点击空白处生成区域">▣ 区域填充</Button>
          </div>
        </template>

        <template v-if="interactionMode === 'region'">
          <div class="toolbar-group toolbar-group-sub">
            <Button variant="ghost" size="xs" :class="{ active: drawMode && !floodFillMode }" @click="drawMode = true; floodFillMode = false" title="按住拖动绘制区域"><Icon name="pencil" :size="13"/> 自由绘制</Button>
            <Button variant="ghost" size="xs" :class="{ active: !drawMode && !floodFillMode }" @click="drawMode = false; floodFillMode = false" title="点击放置顶点"><Icon name="crosshair" :size="13"/> 点击描点</Button>
            <Button variant="ghost" size="xs" :class="{ active: floodFillMode }" @click="floodFillMode = !floodFillMode" title="点击空白处自动生成区域">▣ 区域填充</Button>
          </div>
        </template>

        <template v-if="interactionMode === 'route'">
          <div class="toolbar-group toolbar-group-sub">
            <Button variant="ghost" size="xs" :class="{ active: !routeDashed }" @click="routeDashed = false" title="实线（道路/边界）"><Icon name="minus" :size="13"/> 实线</Button>
            <Button variant="ghost" size="xs" :class="{ active: routeDashed }" @click="routeDashed = true" title="虚线（航线/秘密路线）"><Icon name="activity" :size="13"/> 虚线</Button>
            <span class="toolbar-label">颜色</span>
            <Button variant="ghost" size="xs"
              v-for="c in routeEditor.ROUTE_COLORS"
              :key="c"
              :class="{ active: routeColor === c }"
              :style="{ background: c }"
              @click="routeColor = c"
              class="color-btn"
            ></Button>
            <Button variant="ghost" size="xs" :class="{ active: autoRoadEnabled }" @click="autoRoadEnabled = !autoRoadEnabled; roadStart = null; routeEditor.routeDraftPoints.value = []" title="自动寻路：点两个端点，A* 沿等高线生成道路（避开陡崖）"><Icon name="route" :size="13"/> 自动寻路</Button>
            <span class="toolbar-label">↗ {{ autoRoadEnabled ? '点起点 → 点终点' : '点击放置顶点 · 双击完成 · 右键取消' }}</span>
          </div>
          <!-- P1-2 道路样式预设（Shift+J 进入道路模式后生效于新生成的道路） -->
          <div class="toolbar-group" title="道路样式（作用于新生成的道路；选中道路后点样式可改现有道路）">
            <span class="toolbar-label">样式</span>
            <Button variant="ghost" size="xs"
              v-for="k in ROAD_STYLE_KEYS" :key="k"
              :class="{ active: roadStyle === k }"
              :data-testid="'road-style-' + k"
              @click="applyRoadStyle(k)"
              :title="ROAD_STYLES[k].note"
            >{{ ROAD_STYLES[k].label }}</Button>
          </div>
        </template>

        <template v-if="interactionMode === 'text'">
          <div class="toolbar-group toolbar-group-sub">
            <span class="toolbar-label">字号</span>
            <Button variant="ghost" size="xs" v-for="s in [12, 16, 22, 30]" :key="s" :class="{ active: textFontSize === s }" @click="textFontSize = s">{{ s }}px</Button>
            <Button variant="ghost" size="xs"
              v-for="c in textEditor.TEXT_COLORS"
              :key="c"
              :class="{ active: textColor === c }"
              :style="{ background: c }"
              @click="textColor = c"
              class="color-btn"
            ></Button>
            <span class="toolbar-label">↗ 点击放置文本</span>
          </div>
        </template>

        <template v-if="interactionMode === 'height'">
          <div class="toolbar-group toolbar-group-sub">
            <Button variant="ghost" size="xs" :class="{ active: heightTool === 'raise' }" @click="heightTool = 'raise'" title="左键抬高地形"><Icon name="trending-up" :size="13"/> 抬高</Button>
            <Button variant="ghost" size="xs" :class="{ active: heightTool === 'lower' }" @click="heightTool = 'lower'" title="左键降低地形"><Icon name="trending-down" :size="13"/> 降低</Button>
            <Button variant="ghost" size="xs" :class="{ active: heightTool === 'smooth' }" @click="heightTool = 'smooth'" title="平滑地形"><Icon name="activity" :size="13"/> 平滑</Button>
            <Button variant="ghost" size="xs" :class="{ active: heightTool === 'biome' }" @click="heightTool = 'biome'" title="涂抹生物群系"><Icon name="palette" :size="13"/> 群系</Button>
            <Button variant="ghost" size="xs" :class="{ active: heightTool === 'lake' }" @click="heightTool = 'lake'" title="湖泊工具：按住挖湖盆（平底 18/19，松手后海陆重标；临海会灌穿成海湾）" data-testid="height-tool-lake"><Icon name="droplet" :size="13"/> 湖泊</Button>
            <template v-if="heightTool === 'biome'">
              <span class="toolbar-label">群系</span>
              <select v-model="planetHeightBrush.brushBiome.value" class="brush-biome-select">
                <option v-for="(color, key) in BIOME_COLORS" :key="key" :value="key">{{ key }}</option>
              </select>
            </template>
            <span class="toolbar-label">着色</span>
            <select
              v-model="heightmapRasterKind"
              class="brush-biome-select"
              data-testid="heightmap-raster-kind"
              title="高度图显示方式：群系（矢量轮廓，默认）/ 陆海底色 / 海拔 / 温度 / 降水（栅格 —— 与剧本底图图层同一套配色与实现）"
            >
              <option v-for="o in RASTER_KIND_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
            <span class="toolbar-label">半径</span>
            <input type="range" v-model.number="planetHeightBrush.brushRadius.value" min="20" max="300" step="10" class="brush-slider" />
            <!-- 湖泊是平底（18/19 两档）→ 强度对它没有任何作用；旧版照样显示滑杆，
                 用户拖了没反应（§3.6 欠账）。只在非湖泊时给强度。 -->
            <template v-if="heightTool !== 'lake'">
              <span class="toolbar-label">强度</span>
              <input type="range" v-model.number="planetHeightBrush.brushStrength.value" min="0.5" max="10" step="0.5" class="brush-slider" />
            </template>
            <span v-else class="toolbar-label" title="湖泊是平底（盆底 18 / 浅缘 19），没有强度可调">平底</span>
            <!-- 补高度图的入口（2026-10-17）：自动寻路 / 智能聚落会说“无高度图数据”，
                 而这句话曾经指向一个**行星视图里不存在**的入口。现在入口就在这个面板里。 -->
            <Button variant="ghost" size="xs"
              data-testid="planet-import-map-height"
              @click="triggerPlanetMapImport()"
              :disabled="store.isReadOnly || mapImportBusy"
              :title="store.isReadOnly
                ? store.readOnlyReason
                : '选一份 Azgaar（FMG）导出的 .map：把高度图（连同地形块 / 河流 / 道路）装进这张行星地图'"
            ><Icon name="upload" :size="13"/> 导入 .map</Button>
            <!-- A6（2026-10-29）：行星侧自己的“地形起点”——以前只有导入 .map 才有地形，
                 “地形生成参数”那套（种子/山脉/高原/裂谷 + 候选缩略图）只有剧本底图能用。 -->
            <Button variant="ghost" size="xs"
              data-testid="planet-gen-terrain"
              :disabled="store.isReadOnly"
              :title="store.isReadOnly
                ? store.readOnlyReason
                : '按这颗行星的地貌轮廓推演一份地形高度图：种子/起伏/山脉/高原/裂谷可调，3 张候选，一条 Ctrl+Z 可撤回'"
              @click="terrainGenOpen = true"
            ><Icon name="sparkles" :size="13"/> 生成地形</Button>
            <!-- B 阶段 2（2026-10-29）：FMG 模板地形（14 套 Azgaar 模板；与“生成地形”共用落库写口） -->
            <Button variant="ghost" size="xs"
              data-testid="planet-fmg-terrain"
              :disabled="store.isReadOnly"
              :title="store.isReadOnly
                ? store.readOnlyReason
                : 'FMG 模板地形：14 套 Azgaar 模板（大陆 / 群岛 / 环礁 / 地中海…）直接出高度图，3 张候选，一条 Ctrl+Z 可撤回'"
              @click="fmgOpen = true"
            ><Icon name="globe" :size="13"/> FMG 地形</Button>
          </div>
          <div class="brush-wheel-hint">滚轮调半径 · Shift+滚轮调强度 · Ctrl+滚轮缩放 · 空格+拖动平移</div>
        </template>

        <template v-if="interactionMode === 'terrain'">
          <div class="toolbar-group toolbar-group-sub">
            <span class="toolbar-label">地形</span>
            <select v-model.number="terrainBrushType" class="brush-biome-select">
              <option v-for="(t, i) in TERRAIN_TYPES" :key="i" :value="i">{{ t.name }}</option>
              <option :value="255">橡皮擦</option>
            </select>
            <span class="toolbar-label">大小</span>
            <input type="range" v-model.number="terrainBrushSize" min="1" max="30" step="1" class="brush-slider" />
            <span class="toolbar-label">{{ terrainBrushSize }} 格（{{ cellWorldSize }}m/格）</span>
            <span class="toolbar-label">硬度</span>
            <input type="range" v-model.number="terrainBrushHardness" min="0" max="1" step="0.05" class="brush-slider" />
            <span class="toolbar-label">↗ 按住拖动涂抹地形</span>
          </div>
          <div class="brush-wheel-hint">滚轮调大小 · Shift+滚轮调硬度 · Ctrl+滚轮缩放 · 空格+拖动平移</div>
        </template>

        <!-- A3（2026-10-08）文化 / 宗教逐格笔刷。着色下拉与高度面板共用 RASTER_KIND_OPTIONS，
             下拉本身在两处渲染同一份 ref —— 只在其中一个模式里出现，不会同时存在两个 testid -->
        <template v-if="interactionMode === 'culture' || interactionMode === 'religion'">
          <div class="toolbar-group toolbar-group-sub">
            <span class="toolbar-label">{{ interactionMode === 'culture' ? '文化' : '宗教' }}</span>
            <select
              :value="planetChannelBrush.valueByChannel.value[interactionMode]"
              @change="onChannelValueChange($event)"
              class="brush-biome-select"
              data-testid="channel-value"
              title="要涂的文化 / 宗教（条目来自该行星的文化·宗教表，可在聚落详情面板改名改色）"
            >
              <option v-for="o in channelOptions" :key="o.value" :value="o.value">{{ o.name }}</option>
            </select>
            <Button variant="ghost" size="xs" @click="planetChannelBrush.createEntry(interactionMode)" title="新建一条文化 / 宗教（自动轮转取色）" data-testid="channel-add"><Icon name="plus" :size="13"/><span class="td-label">新建</span></Button>
            <Button variant="ghost" size="xs"
              :class="{ active: planetChannelBrush.pickMode.value === interactionMode }"
              @click="planetChannelBrush.armPick(interactionMode)"
              title="吸管 — 点一下地图上已有的文化 / 宗教，把它的值取回笔刷（取完直接涂）"
              data-testid="channel-picker"
            ><Icon name="target" :size="13"/> 吸管</Button>
            <span class="toolbar-label">着色</span>
            <select
              v-model="heightmapRasterKind"
              class="brush-biome-select"
              data-testid="heightmap-raster-kind"
              title="高度图显示方式：群系（矢量轮廓，默认）/ 陆海底色 / 海拔 / 温度 / 降水 / 文化 / 宗教（栅格 —— 与剧本底图图层同一套配色与实现）"
            >
              <option v-for="o in RASTER_KIND_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
            <span class="toolbar-label">半径</span>
            <input type="range" v-model.number="planetChannelBrush.brushRadius.value" min="20" max="300" step="10" class="brush-slider" />
            <span class="toolbar-label">硬度</span>
            <input type="range" v-model.number="planetChannelBrush.brushHardness.value" min="0" max="0.9" step="0.05" class="brush-slider" />
          </div>
          <div class="brush-wheel-hint">滚轮调半径 · Shift+滚轮调硬度 · Ctrl+滚轮缩放 · 空格+拖动平移 · 一次拖动 = 一条撤销（Ctrl+Z）</div>
        </template>

        <div class="toolbar-group" title="绘制辅助">
          <Button variant="ghost" size="xs" v-if="interactionMode === 'draw'" :class="{ active: snapEnabled }" @click="snapEnabled = !snapEnabled" title="边缘吸附到相邻地形块"><Icon name="magnet" :size="13"/> 吸附</Button>
          <Button variant="ghost" size="xs" :class="{ active: smartGuidesEnabled }" @click="smartGuidesEnabled = !smartGuidesEnabled" title="E5 智能参考线">⇔ 对齐</Button>
          <Button variant="ghost" size="xs" :class="{ active: gridSnapEnabled }" @click="gridSnapEnabled = !gridSnapEnabled" title="对齐网格">⊞ 网格</Button>
          <template v-if="gridSnapEnabled">
            <span class="toolbar-label">间距</span>
            <Button variant="ghost" size="xs" v-for="s in [100, 500, 1000]" :key="s" :class="{ active: gridSize === s }" @click="gridSize = s">{{ s >= 1000 ? (s/1000)+'km' : s+'m' }}</Button>
          </template>
          <Button variant="ghost" size="xs" :class="{ active: gridLabels }" @click="gridLabels = !gridLabels" title="显示/隐藏网格距离标签"><Icon name="hash" :size="13"/> 标签</Button>
          <Button variant="ghost" size="xs" :class="{ active: mirrorMode }" @click="mirrorMode = !mirrorMode" title="对称绘制">⇌ 对称</Button>
          <template v-if="mirrorMode">
            <Button variant="ghost" size="xs" :class="{ active: mirrorAxis === 'y' }" @click="mirrorAxis = 'y'" title="左右镜像">⇋ 左右</Button>
            <Button variant="ghost" size="xs" :class="{ active: mirrorAxis === 'x' }" @click="mirrorAxis = 'x'" title="上下镜像">⇵ 上下</Button>
            <span class="toolbar-label">轴</span>
            <input type="number" class="mirror-axis-input" v-model.number="mirrorAxisOffset" step="50" title="对称轴位置" />
          </template>
        </div>

        <div class="toolbar-group" title="对象操作">
          <Button variant="ghost" size="xs" v-if="selectedProvince" :class="{ active: splitSelectMode }" @click="startSplitMode" title="拆分地形块"><Icon name="scissors" :size="13"/> 拆分</Button>
          <Button variant="ghost" size="xs" v-if="selectedProvince" :class="{ active: mergeSelectMode }" @click="startMergeMode" title="合并地形块"><Icon name="link" :size="13"/> 合并</Button>
          <Button variant="ghost" size="xs" @click="deleteSelected" :disabled="!selectedProvince && !selectedRegion && !selectedMarker && !selectedRoute && !selectedTextLabel && selectedPlaceIds.size === 0 && multiSel.length === 0" title="删除选中对象 (Del)"><Icon name="trash" :size="13"/> 删除</Button>
          <Button variant="ghost" size="xs" v-if="selectedPlaceIds.size > 1" @click="openArrangeDialog(selectedPlaceIds)" title="批量排列选中节点">⊞ 排列</Button>
          <template v-if="selectedPlaceIds.size >= 2">
            <div class="toolbar-group" title="对齐与分布 (E3)">
              <Button variant="ghost" size="xs" @click="alignSelected('left', selectedPlaceIds)" title="左对齐">⇤ 左</Button>
              <Button variant="ghost" size="xs" @click="alignSelected('hcenter', selectedPlaceIds)" title="水平居中对齐">⇹ 中</Button>
              <Button variant="ghost" size="xs" @click="alignSelected('right', selectedPlaceIds)" title="右对齐">⇥ 右</Button>
              <Button variant="ghost" size="xs" @click="alignSelected('top', selectedPlaceIds)" title="顶对齐">⇧ 顶</Button>
              <Button variant="ghost" size="xs" @click="alignSelected('vcenter', selectedPlaceIds)" title="垂直居中对齐">⇳ 中</Button>
              <Button variant="ghost" size="xs" @click="alignSelected('bottom', selectedPlaceIds)" title="底对齐">⇩ 底</Button>
              <Button variant="ghost" size="xs" @click="distributeSelected('h', selectedPlaceIds)" title="水平等间距分布">⋯ 横</Button>
              <Button variant="ghost" size="xs" @click="distributeSelected('v', selectedPlaceIds)" title="垂直等间距分布">⋮ 纵</Button>
            </div>
          </template>
          <Button variant="ghost" size="xs" v-if="selectedPlaceIds.size > 0" @click="openReparentDialog(selectedPlaceIds)" title="批量移入区域"><Icon name="arrow-up" :size="13"/> 移入区域</Button>
          <Button variant="ghost" size="xs" v-if="selectedProvince || selectedRegion" @click="smoothPolygonBoundary" title="平滑边界"><Icon name="activity" :size="13"/> 平滑</Button>
          <Button variant="ghost" size="xs" @click="undo" :disabled="!store.canUndo" :title="'撤销: ' + undoLabel">↶ 撤销</Button>
          <Button variant="ghost" size="xs" @click="redo" :disabled="!store.canRedo">↷ 重做</Button>
          <Button variant="ghost" size="xs" :class="{ active: historyPanelOpen }" @click="historyPanelOpen = !historyPanelOpen" title="撤销历史面板（列出全部操作，可跳到任意一步）"><Icon name="history" :size="13"/> 历史</Button>
          <Button variant="ghost" size="xs" @click="saveMap" title="保存地图"><Icon name="save" :size="13"/> 保存</Button>
          <Button variant="ghost" size="xs" @click="confirmClear" title="清空所有地形块"><Icon name="trash" :size="13"/> 清空</Button>
        </div>

        <div class="toolbar-group" title="视图与输出">
          <Button variant="ghost" size="xs" :class="{ active: showRefImagePanel }" @click="openPlanetPanel('refimage')" title="参考底图"><Icon name="image" :size="13"/> 参考图</Button>
          <select class="boundary-select" v-model="canvasSizePreset" title="行星地图边界">
            <option value="auto">边界：自动</option>
            <option value="500">边界: ±500</option>
            <option value="800">边界: ±800</option>
            <option value="1000">边界: ±1000</option>
          </select>
          <Button variant="ghost" size="xs" :class="{ active: rulerVisible }" @click="rulerVisible = !rulerVisible" title="显示/隐藏画布边缘标尺"><Icon name="ruler" :size="13"/> 标尺</Button>
          <Button variant="ghost" size="xs" :class="{ active: compassVisible }" @click="compassVisible = !compassVisible" title="显示/隐藏指北针"><Icon name="compass" :size="13"/> 指北针</Button>
          <Button variant="ghost" size="xs" :class="{ active: scaleBarVisible }" @click="scaleBarVisible = !scaleBarVisible" title="显示/隐藏比例尺"><Icon name="ruler" :size="13"/> 比例尺</Button>
          <Button variant="ghost" size="xs" @click="exportFullMapPNG" title="导出全图高清 PNG"><Icon name="export" :size="13"/> 导出全图</Button>
          <Button variant="ghost" size="xs" @click="exportFullMapSVG" title="导出全图 SVG 矢量图（可进 Illustrator/Inkscape 继续加工）" data-testid="export-full-svg"><Icon name="layers" :size="13"/> 导出 SVG</Button>
        </div>
        
        <div class="toolbar-group" title="图层可见性">
          <Button variant="ghost" size="xs" :class="{ active: layers.isVisible('planet', 'terrain') }" @click="layers.toggleLayer('planet', 'terrain')" title="地形总开关：有高度图时以高度图为主表示，没有高度图时显示地形多边形">▣ 地形</Button>
          <Button variant="ghost" size="xs" :class="{ active: layers.isVisible('planet', 'terrainPolygons') }" @click="layers.toggleLayer('planet', 'terrainPolygons')" title="地形多边形（覆盖物）：有高度图时默认隐藏，打开后**半透明**叠在高度图上，便于对照两者" data-testid="layer-terrain-polygons">▦ 多边形</Button>
          <Button variant="ghost" size="xs" :class="{ active: layers.isVisible('planet', 'terrainLabels') }" @click="toggleTerrainNameLayer" title="切换地形名称显示（名字来自“地形多边形”的 name；用笔刷涂出来的地形格没有名字）"><Icon name="mountain" :size="13"/> 地名</Button>
          <Button variant="ghost" size="xs" :class="{ active: layers.isVisible('planet', 'regions') }" @click="layers.toggleLayer('planet', 'regions')" title="切换区域图层显示">▥ 区域</Button>
          <Button variant="ghost" size="xs" @click="showExtraLayers = !showExtraLayers" title="更多图层（海拔/气候/降水）"><Icon name="more-horizontal" :size="13"/> 更多</Button>
        </div>
      </div>
    </div>
    
    <!-- 非编辑模式的导出按钮已上移到视图级动作条（见 .map-header 之后） -->
    
    <!-- 导出状态提示 -->
    <div v-if="exportStatus" class="export-status"><Icon name="info" :size="12" style="margin-right:5px"/>{{ exportStatus }}</div>
    
    <!-- 地形类型选择器 -->
    <div v-if="editMode && interactionMode === 'draw'" class="terrain-picker">
      <span class="picker-label">地形类型：</span>
      <Button variant="ghost" size="xs" 
        v-for="t in provinceEditor.terrainTypes" 
        :key="t.type"
        :class="{ active: selectedTerrain === t.type }"
        :style="{ background: t.color }"
        @click="selectedTerrain = t.type"
      >{{ t.label }}</Button>
    </div>
    
    <!-- 更多图层面板 -->
    <div v-if="editMode && showExtraLayers" class="terrain-picker">
      <span class="picker-label">更多图层：</span>
      <Button variant="ghost" size="xs" :class="{ active: layers.isVisible('planet', 'elevation') }" @click="layers.toggleLayer('planet', 'elevation')" title="显示海拔等高线"><Icon name="mountain" :size="13"/> 海拔</Button>
      <Button variant="ghost" size="xs" :class="{ active: layers.isVisible('planet', 'climate') }" @click="layers.toggleLayer('planet', 'climate')" title="显示气候带"><Icon name="sun" :size="13"/> 气候</Button>
      <Button variant="ghost" size="xs" :class="{ active: layers.isVisible('planet', 'precipitation') }" @click="layers.toggleLayer('planet', 'precipitation')" title="显示降水"><Icon name="cloud" :size="13"/> 降水</Button>
    </div>

    <!-- Azgaar .map 参考图层（C → A → B → D）-->
    <div v-if="hasAzgaarData" class="toolbar-group azgaar-layers" title="Azgaar 参考图层">
      <Button variant="ghost" size="xs" :class="{ active: layers.isVisible('planet', 'politicalBorders') }" @click="layers.toggleLayer('planet', 'politicalBorders')" title="政治实体边界（虚线参考）"><Icon name="flag" :size="13"/> 政治</Button>
      <Button variant="ghost" size="xs" :class="{ active: layers.isVisible('planet', 'biomeContours') }" @click="layers.toggleLayer('planet', 'biomeContours')" title="自然区划轮廓（生物群系边界）"><Icon name="grid" :size="13"/> 自然</Button>
      <Button variant="ghost" size="xs" :class="{ active: layers.isVisible('planet', 'coastlineRidges') }" @click="layers.toggleLayer('planet', 'coastlineRidges')" title="海岸线与山脊线"><Icon name="waves" :size="13"/> 海岸</Button>
      <Button variant="ghost" size="xs" :class="{ active: layers.isVisible('planet', 'cultureReligion') }" @click="layers.toggleLayer('planet', 'cultureReligion')" title="文化/宗教区域（半透明叠加）"><Icon name="users" :size="13"/> 文化</Button>
    </div>

    <!-- 区域颜色选择器 -->
    <div v-if="editMode && interactionMode === 'region'" class="terrain-picker">
      <span class="picker-label">区域颜色：</span>
      <Button variant="ghost" size="xs" 
          v-for="c in regionEditor.REGION_COLORS" 
          :key="c"
          :class="{ active: regionColor === c }"
          :style="{ background: c }"
          @click="regionColor = c"
          class="color-btn"
        ></Button>
    </div>
    
    <!-- 标记类型选择器 -->
    <div v-if="editMode && interactionMode === 'marker'" class="terrain-picker">
      <span class="picker-label">标记类型：</span>
      <Button variant="ghost" size="xs" 
        v-for="m in markerTypeList" 
        :key="m.type"
        :class="{ active: selectedMarkerType === m.type }"
        @click="selectedMarkerType = m.type"
      ><span class="marker-icon"><Icon :name="m.icon" :size="13"/></span> {{ m.label }}</Button>
    </div>
    
    <!-- P0-1 地貌图标笔刷子面板 -->
    <div v-if="editMode && interactionMode === 'relief'" class="terrain-picker relief-picker" data-testid="relief-panel">
      <span class="picker-label">地貌类型：</span>
      <Button variant="ghost" size="xs"
        v-for="t in RELIEF_TYPES" :key="t.key"
        :class="{ active: reliefBrush.reliefType.value === t.key }"
        :data-testid="'relief-type-' + t.key"
        @click="reliefBrush.reliefType.value = t.key"
      ><Icon :name="t.icon" :size="13"/> {{ t.label }}</Button>
      <span class="picker-label">大小</span>
      <input type="range" class="relief-range" min="16" max="48" step="1"
             :value="reliefBrush.reliefSize.value"
             @input="reliefBrush.reliefSize.value = Number($event.target.value)"
             title="图标大小 (16–48px)" />
      <span class="relief-num">{{ reliefBrush.reliefSize.value }}</span>
      <span class="picker-label">间距</span>
      <input type="range" class="relief-range" min="8" max="120" step="1"
             :value="reliefBrush.reliefSpacing.value"
             @input="reliefBrush.reliefSpacing.value = Number($event.target.value)"
             title="散布间距 (滚轮也可调)" />
      <span class="relief-num">{{ reliefBrush.reliefSpacing.value }}</span>
      <span class="picker-label">密度</span>
      <Button variant="ghost" size="xs" v-for="(d, k) in RELIEF_DENSITY" :key="k"
              :class="{ active: reliefBrush.reliefDensity.value === k }"
              @click="reliefBrush.reliefDensity.value = k">{{ d.label }}</Button>
      <Button variant="ghost" size="xs" :class="{ active: reliefBrush.reliefRandomRotation.value }"
              @click="reliefBrush.reliefRandomRotation.value = !reliefBrush.reliefRandomRotation.value"
              title="随机旋转角度（0–359°）"><Icon name="rotate" :size="13"/> 随机角度</Button>
      <span class="relief-hint">左键散布 · 右键擦除 · 滚轮调间距 · 共 {{ reliefBrush.reliefCount.value }} 个</span>
      <Button variant="ghost" size="xs" v-if="reliefBrush.reliefCount.value > 0" @click="reliefBrush.clearAll()" title="清空本行星全部地貌图标"><Icon name="trash" :size="13"/> 清空</Button>
    </div>

    <!-- P1-1 河流编辑器子面板 -->
    <div v-if="editMode && interactionMode === 'river'" class="terrain-picker relief-picker" data-testid="river-panel">
      <span class="picker-label">河流：</span>
      <span class="relief-hint">
        描点 {{ riverDraftPoints.length }} · 共 {{ (currentMapData?.rivers || []).length }} 条<template v-if="selectedRiver"> · 选中“{{ selectedRiver.name || '未命名' }}”</template>
      </span>
      <span class="picker-label">线宽</span>
      <input type="range" class="relief-range" min="1" max="12" step="0.5"
             :value="riverWidth" data-testid="river-width"
             @input="riverWidth = Number($event.target.value)"
             @change="applyRiverWidth(Number($event.target.value))" />
      <span class="relief-num">{{ riverWidth }}</span>
      <Button variant="ghost" size="xs" :class="{ active: riverWidthByFlowEnabled }"
              @click="riverWidthByFlowEnabled = !riverWidthByFlowEnabled; applyRiverWidth()"
              title="按流量（节点数：越长=干流越宽）自动分级线宽"><Icon name="activity" :size="13"/> 按流量</Button>
      <Button variant="ghost" size="xs" v-if="riverDraftPoints.length >= 2" @click="finishRiverDraft()" data-testid="river-finish"><Icon name="check" :size="13"/> 完成描点</Button>
      <Button variant="ghost" size="xs" v-if="riverDraftPoints.length > 0" @click="cancelRiverDraft()">取消</Button>
      <Button variant="ghost" size="xs" v-if="selectedRiver" @click="deleteSelectedRiver()" data-testid="river-delete"><Icon name="trash" :size="13"/> 删除河流</Button>
      <span v-if="riverFlowHint" class="river-flow-hint" data-testid="river-flow-hint">{{ riverFlowHint }}</span>
    </div>

    <div class="canvas-wrapper" @dragover.prevent="handleDragOver" @drop.prevent="handleDrop"
         @wheel.capture="onWrapperWheel"
         @mousemove="onWrapperMouseMove" @mouseleave="onWrapperMouseLeave" @mouseenter="onWrapperMouseEnter"
         @mousedown="tipSuppressed = true" @mouseup="tipSuppressed = false">
      <canvas ref="canvas"></canvas>
      <!-- R6 悬停提示：跟随鼠标显示当前对象名/层级（pointer-events:none，不干扰命中与点击） -->
      <div v-if="hoverTip.visible && !tipSuppressed && !isSpacebarDown" ref="hoverTipEl"
           class="hover-tooltip" :class="`hover-tip-${hoverTip.kind}`">
        <div class="hover-tooltip-name">{{ hoverTip.title }}</div>
        <div v-if="hoverTip.meta" class="hover-tooltip-meta">{{ hoverTip.meta }}</div>
      </div>
      <transition name="skeleton-fade"><canvas-skeleton v-if="!skeletonReady" /></transition>
      <!-- U1 工具箱 dock -->
      <div v-if="editMode" class="tool-dock" @mousedown.stop @dblclick.stop @wheel.stop>
        <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'pan' }" @click="setInteractionMode('pan')" title="拖动画布 (空格临时切换)"><Icon name="hand" :size="15"/><span class="td-label">拖动</span></Button>
        <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'move' }" @click="setInteractionMode('move')" title="移动对象"><Icon name="move" :size="15"/><span class="td-label">移动</span></Button>
        <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'draw' }" @click="setInteractionMode('draw')" title="绘制地形块"><Icon name="pencil" :size="15"/><span class="td-label">地形块</span></Button>
        <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'region' }" @click="setInteractionMode('region')" title="圈画区域"><Icon name="map" :size="15"/><span class="td-label">区域</span></Button>
        <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'marker' }" @click="setInteractionMode('marker')" title="放置标记"><Icon name="map-pin" :size="15"/><span class="td-label">标记</span></Button>
        <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'route' }" @click="setInteractionMode('route')" title="绘制路线（路线工具内可开“自动寻路”）"><Icon name="route" :size="15"/><span class="td-label">道路</span></Button>
        <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'settle' }" @click="setInteractionMode('settle')" title="智能聚落 — 点击放置，自动吸附到最优位置（避开海洋/高山，偏好缓坡近水）"><Icon name="home" :size="15"/><span class="td-label">聚落</span></Button>
        <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'text' }" @click="setInteractionMode('text')" title="放置浮动文本"><Icon name="type" :size="15"/><span class="td-label">文字</span></Button>
        <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'cluster' }" @click="setInteractionMode('cluster'); openPlanetPanel('cluster')" title="框选地点创建簇"><Icon name="folder-open" :size="15"/><span class="td-label">聚簇</span></Button>
        <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'height' }" @click="setInteractionMode('height')" title="高度 / 群系笔刷（14.4m 格，改高度自动派生温度降水群系）"><Icon name="trending-up" :size="15"/><span class="td-label">高度</span></Button>
        <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'terrain' }" @click="setInteractionMode('terrain')" title="地形涂色笔刷（同 14.4m 格，直接铺地表类型：海洋/草地/森林…）"><Icon name="brush" :size="15"/><span class="td-label">涂色</span></Button>
        <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'culture' }" @click="setInteractionMode('culture')" title="文化笔刷 (Shift+C) — 拖动涂抹文化区域；滚轮调半径、Shift+滚轮调硬度；一次拖动 = 一条撤销" data-testid="tool-culture"><Icon name="users" :size="15"/><span class="td-label">文化</span></Button>
        <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'religion' }" @click="setInteractionMode('religion')" title="宗教笔刷 (Shift+G) — 拖动涂抹宗教区域；一次拖动 = 一条撤销" data-testid="tool-religion"><Icon name="church" :size="15"/><span class="td-label">宗教</span></Button>
        <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'relief' }" @click="setInteractionMode('relief')" title="地貌图标笔刷 (R) — 左键拖动散布山脉/树木/沙漠/岩石，右键拖动擦除，滚轮调间距"><Icon name="mountain" :size="15"/><span class="td-label">地貌</span></Button>
        <Button variant="ghost" size="xs" :class="{ active: interactionMode === 'river' }" @click="setInteractionMode('river')" title="河流编辑器 (Shift+R) — 连续点击描点、双击完成（自动按高度从高到低排序），拖节点保持流向"><Icon name="waves" :size="15"/><span class="td-label">河流</span></Button>
        <Button variant="ghost" size="xs" v-if="hasAzgaarData" :class="{ active: interactionMode === 'political' }" @click="setInteractionMode('political')" title="编辑政治实体边界"><Icon name="flag" :size="15"/><span class="td-label">边界</span></Button>
        <div class="tool-dock-sep"></div>
        <Button variant="ghost" size="xs" :class="{ active: objectPanelOpen }" @click="openPlanetPanel('object')" title="对象列表"><Icon name="list" :size="15"/><span class="td-label">对象</span></Button>
        <Button variant="ghost" size="xs" :class="{ active: snapshotPanelOpen }" @click="openPlanetPanel('snapshot')" title="地图版本快照"><Icon name="camera" :size="15"/><span class="td-label">快照</span></Button>
        <div class="tool-dock-flex"></div>
        <Button variant="ghost" size="xs" class="tool-dock-exit" @click="exitEditMode" title="退出编辑模式"><Icon name="check" :size="15"/><span class="td-label">完成</span></Button>
      </div>
      <!-- E9 内联文本编辑覆盖层 -->
      <div v-if="inlineEdit" class="inline-text-edit" :style="{ left: inlineEdit.sx + 'px', top: inlineEdit.sy + 'px' }" @mousedown.stop @dblclick.stop @wheel.stop>
        <input
          ref="inlineEditInput"
          v-model="inlineEdit.value"
          :style="{ fontSize: inlineEdit.fontSize + 'px', color: inlineEdit.color, width: Math.max(120, (inlineEdit.value.length * inlineEdit.fontSize * 0.62) + 32) + 'px' }"
          @keydown.enter.exact.prevent="commitInlineEdit"
          @keydown.esc.prevent="cancelInlineEdit"
          @blur="commitInlineEdit"
        />
        <div class="inline-text-hint">Enter 确认 · Esc 取消</div>
      </div>
      <!-- 右键菜单 -->
      <context-menu :state="ctxMenu.state" @close="ctxMenu.close()" />
      <!-- 在这里新建地点（2026-11-24）：右键空白处 → 带坐标打开创建对话框。
           复用项目面板的同一个 EntityCreator（同一个创建口 = 同一条 undo + 自动保存），
           只是把"右边这块地方"的坐标与父级预先填好。 -->
      <entity-creator
        v-if="newPlaceOpen"
        :open="newPlaceOpen"
        :preset="newPlaceHere"
        @close="newPlaceOpen = false"
        @goto="onCreatedPlaceGoto"
      />
      <eagle-eye
        :view-bounds="viewBounds"
        :elements="eagleEyeElements"
        :world-bounds="worldBounds"
        @navigate="handleEagleEyeNavigate"
      />
      <zoom-controls :renderer="renderer" :on-fit-all="fitAllContent" :on-fit-selection="fitSelection" />
      <!-- 空地图引导。
           🔴 2026-10-17：这里必须给出**当刻就能点的起步入口**（暮雨点名要修的“起步闭环”）——
           旧版只有一句"点击“编辑地图”开始绘制"，而高度笔刷还会提示"先导入 Azgaar .map"，
           指向一个行星视图里根本不存在的入口。现在两条路都摆在这里：导入 .map / 从零画。 -->
      <div v-if="!editMode && fogMode" class="empty-map-hint" data-testid="planet-empty-hint">
        <div class="empty-map-icon"><Icon name="map" :size="34"/></div>
        <div class="empty-map-title">这张行星地图还是空的</div>
        <div class="empty-map-desc">
          导入一份 Azgaar（FMG）导出的 <b>.map</b> —— 会带进地形块、地形高度图、河流与道路；<br />
          或者直接从零手绘（先画地形块，再用高度笔刷推演地形）。
        </div>
        <div class="empty-map-actions">
          <Button variant="ghost" size="xs"
            class="adopt-btn empty-primary"
            data-testid="planet-import-map"
            @click="triggerPlanetMapImport()"
            :disabled="store.isReadOnly || mapImportBusy"
            :title="store.isReadOnly
              ? store.readOnlyReason
              : '选一份 Azgaar（FMG）导出的 .map：把地形块 / 高度图 / 河流 / 道路装进这张行星地图（一整次导入 = 一条 Ctrl+Z 可撤回）'"
          ><Icon name="upload" :size="14"/> 导入 .map 底图</Button>
          <Button variant="ghost" size="xs"
            class="adopt-btn"
            data-testid="planet-empty-draw"
            @click="enterEditMode"
            :disabled="store.isReadOnly"
            :title="store.isReadOnly ? store.readOnlyReason : '进入编辑模式：绘制地形/区域/标记/路线/文本等'"
          ><Icon name="pencil" :size="14"/> 从零开始画</Button>
        </div>
        <div class="empty-map-note">
          两个容器各存一份：这里导入的是<b>这张行星地图</b>；历史剧本侧的底图要在那边另行导入
        </div>
      </div>
      <cluster-panel
        :planet="props.planet"
        :open="clusterPanelOpen"
        :active-cluster-id="activeClusterId"
        :hover-member-id="hoverMemberId"
        @create-cluster="enterClusterMode"
        @focus-cluster="focusCluster"
        @toggle-collapse="toggleClusterCollapse"
        @hover-member="hoverMemberId = $event; renderer.requestRender()"
        @select-member="selectClusterMember"
        @edit-cluster="openClusterEditor"
        @disband-cluster="disbandCluster"
        @close="clusterPanelOpen = false"
      />
      <object-list-panel
        :planet="props.planet"
        :open="objectPanelOpen"
        :active-object-id="activeObjectId"
        @focus-object="focusObject"
        @rename-object="renameObject"
        @delete-object="deleteObject"
        @close="objectPanelOpen = false"
      />
      <!-- 版本快照面板 -->
      <snapshot-panel
        :open="snapshotPanelOpen"
        :snapshots="mapSnapshots"
        @close="snapshotPanelOpen = false"
        @take="takeSnapshot"
        @restore="restoreSnapshot"
        @remove="removeSnapshot"
      />
      <!-- P0-3 撤销历史面板（可折叠；点任意步跳转） -->
      <history-panel :open="historyPanelOpen" @close="historyPanelOpen = false" />
      <!-- 缩放控件组 -->
      <div class="zoom-controls" @mousedown.stop @wheel.stop>
        <Button variant="ghost" size="xs" @click="zoomBy(-0.2)" title="缩小">−</Button>
        <input type="range" min="20" max="300" step="5" v-model.number="zoomPercent" @input="onZoomSlider" title="缩放级别" />
        <Button variant="ghost" size="xs" @click="zoomBy(0.2)" title="放大">＋</Button>
        <Button variant="ghost" size="xs" @click="applyZoom(100)" title="重置为 100%">重置</Button>
        <Button variant="ghost" size="xs" @click="zoomFit" title="适屏显示全部内容">⤢</Button>
        <input type="number" class="zoom-input" min="20" max="300" v-model.number="zoomPercent" @change="onZoomSlider" title="输入缩放百分比" />
        <span class="zoom-value">%</span>
      </div>
      <!-- 保存状态横幅 -->
      <div v-if="saveStatus" class="save-banner" :class="{ error: saveStatusKind === 'err', warn: saveStatusKind === 'warn' }"
           :data-testid="'planet-save-banner-' + (saveStatusKind || 'ok')"><Icon :name="saveStatusKind === 'err' ? 'x-circle' : saveStatusKind === 'busy' ? 'loader' : saveStatusKind === 'warn' ? 'clock' : 'check-circle'" :size="13" style="margin-right:5px"/>{{ saveStatus }}</div>
      <!-- 光标世界坐标 -->
      <div v-if="cursorCoord.visible" class="cursor-coords">X: {{ cursorCoord.x }} · Y: {{ cursorCoord.y }}</div>
      <!-- 画布边缘标尺 -->
      <div v-if="rulerVisible" class="ruler ruler-top">
        <div v-for="tick in hTicks" :key="tick.left" class="ruler-tick" :style="{ left: tick.left + 'px' }">
          <span>{{ tick.label }}</span>
        </div>
      </div>
      <div v-if="rulerVisible" class="ruler ruler-left">
        <div v-for="tick in vTicks" :key="tick.top" class="ruler-tick" :style="{ top: tick.top + 'px' }">
          <span>{{ tick.label }}</span>
        </div>
      </div>
    </div>
    
    <!-- 创建/编辑地点簇对话框 -->
    <div v-if="clusterEditorOpen" class="cluster-dialog-backdrop">
      <div class="cluster-dialog">
        <div class="editor-header">
          <h3>{{ editingCluster ? '编辑地点簇' : '创建地点簇' }}</h3>
          <Button variant="ghost" size="xs" class="close-btn" @click="clusterEditorOpen = false">×</Button>
        </div>
        <div class="editor-field">
          <label>名称</label>
          <input v-model="editingClusterName" placeholder="簇名称（如：周边村落）" />
        </div>
        <div class="editor-field">
          <label>颜色</label>
          <div class="terrain-selector">
            <Button variant="ghost" size="xs" 
              v-for="c in clusterEditor.CLUSTER_COLORS" 
              :key="c"
              :class="{ active: editingClusterColor === c }"
              :style="{ background: c }" 
              @click="editingClusterColor = c"
              class="color-btn"
            ></Button>
          </div>
        </div>
        <div v-if="editingCluster" class="editor-field">
          <label>成员 ({{ editingCluster?.memberIds?.length || 0 }})</label>
          <div class="members-list">
            <span v-for="memberId in editingCluster?.memberIds || []" :key="memberId" class="member-tag">
              {{ getPlaceName(memberId) }}
            </span>
          </div>
        </div>
        <div class="dialog-actions">
          <Button variant="ghost" size="xs" class="adopt-btn" @click="saveCluster">{{ editingCluster ? '保存' : '创建' }}</Button>
          <Button variant="ghost" size="xs" v-if="editingCluster" class="adopt-btn ghost" @click="disbandCluster(editingCluster.id)">解散簇</Button>
        </div>
      </div>
    </div>
    
    <!-- 选中省份的属性编辑面板 -->
    <div v-if="editMode && selectedProvince" class="province-editor">
      <div class="editor-header">
        <h3>编辑地形块</h3>
        <Button variant="ghost" size="xs" class="close-btn" @click="selectedProvince = null">×</Button>
      </div>
      <div class="editor-field">
        <label>名称</label>
        <input v-model="editingName" @input="updateProvinceName" placeholder="地形块名称" />
      </div>
      <div class="editor-field">
        <label>地形</label>
        <div class="terrain-selector">
          <Button variant="ghost" size="xs" 
            v-for="t in provinceEditor.terrainTypes" 
            :key="t.type"
            :class="{ active: selectedProvince?.type === t.type }"
            :style="{ background: t.color }" 
            @click="updateTerrainType(t.type)"
          >{{ t.label }}</Button>
        </div>
      </div>
      <div class="editor-field">
        <label>描述</label>
        <textarea v-model="editingDescription" @input="updateProvinceDescription" placeholder="地形块描述（可选）" rows="3"></textarea>
      </div>
      <div class="editor-field">
        <label>海拔</label>
        <select :value="selectedProvince?.elevation || ''" @change="updateTerrainField('elevation', $event.target.value)">
          <option value="">未指定</option>
          <option value="深海">深海 (-2000m 以下)</option>
          <option value="浅海">浅海 (-200~0m)</option>
          <option value="平原">平原 (0~200m)</option>
          <option value="丘陵">丘陵 (200~500m)</option>
          <option value="高原">高原 (500~2000m)</option>
          <option value="山地">山地 (2000~4000m)</option>
          <option value="高山">高山 (4000m+)</option>
        </select>
      </div>
      <div class="editor-field">
        <label>气候</label>
        <select :value="selectedProvince?.climate || ''" @change="updateTerrainField('climate', $event.target.value)">
          <option value="">未指定</option>
          <option value="热带">热带</option>
          <option value="亚热带">亚热带</option>
          <option value="温带">温带</option>
          <option value="寒温带">寒温带</option>
          <option value="寒带">寒带</option>
          <option value="干旱">干旱</option>
          <option value="湿润">湿润</option>
        </select>
      </div>
      <div class="editor-field">
        <label>生态</label>
        <input type="text" :value="selectedProvince?.ecology || ''" @input="updateTerrainField('ecology', $event.target.value)" placeholder="生态描述（如：温带落叶林）" />
      </div>
    </div>
    
    <!-- 选中区域的属性编辑面板 -->
    <div v-if="editMode && selectedRegion" class="province-editor region-editor">
      <div class="editor-header">
        <h3>编辑区域</h3>
        <Button variant="ghost" size="xs" class="close-btn" @click="selectedRegion = null">×</Button>
      </div>
      <div class="editor-field">
        <label>名称</label>
        <input v-model="editingRegionName" @input="updateRegionName" placeholder="区域名称" />
      </div>
      <div class="editor-field">
        <label>颜色</label>
        <div class="terrain-selector">
          <Button variant="ghost" size="xs" 
            v-for="c in regionEditor.REGION_COLORS" 
            :key="c"
            :class="{ active: selectedRegion?.color === c }"
            :style="{ background: c }" 
            @click="updateRegionColor(c)"
            class="color-btn"
          ></Button>
        </div>
      </div>
      <div class="editor-field">
        <label>描述</label>
        <textarea v-model="editingRegionDescription" @input="updateRegionDescription" placeholder="区域描述（可选）" rows="3"></textarea>
      </div>
      <div class="editor-field" v-if="selectedRegion?.members?.length">
        <label>包含地点 ({{ selectedRegion.members.length }})</label>
        <div class="members-list">
          <span v-for="memberId in selectedRegion.members" :key="memberId" class="member-tag">
            {{ getPlaceName(memberId) }}
          </span>
        </div>
      </div>
    </div>
    
    <!-- 选中标记的属性编辑面板 -->
    <div v-if="editMode && selectedMarker && !batchPanelVisible" class="province-editor marker-editor">
      <div class="editor-header">
        <h3>编辑标记</h3>
        <Button variant="ghost" size="xs" class="close-btn" @click="selectedMarker = null">×</Button>
      </div>
      <div class="editor-field">
        <label>名称</label>
        <input v-model="editingMarkerName" @input="updateMarkerName" placeholder="标记名称（如：辉石矿脉）" />
      </div>
      <div class="editor-field">
        <label>类型</label>
        <div class="terrain-selector">
          <Button variant="ghost" size="xs" 
            v-for="m in markerTypeList" 
            :key="m.type"
            :class="{ active: selectedMarker?.type === m.type }"
            @click="updateMarkerType(m.type)"
          ><span class="marker-icon"><Icon :name="m.icon" :size="13"/></span> {{ m.label }}</Button>
        </div>
      </div>
      <div class="editor-field">
        <label>图标</label>
        <div class="icon-input-row">
          <input v-model="editingMarkerIcon" @input="updateMarkerIcon" placeholder="自定义图标（图标名或 emoji）" maxlength="4" />
          <Button variant="ghost" size="xs"
            v-for="m in markerTypeList"
            :key="'ic_' + m.type"
            class="icon-pick-btn"
            :class="{ active: editingMarkerIcon === m.icon }"
            @click="editingMarkerIcon = m.icon; updateMarkerIcon()"
          ><Icon :name="m.icon" :size="13"/></Button>
        </div>
      </div>
      <div class="editor-field">
        <label>颜色</label>
        <div class="terrain-selector">
          <Button variant="ghost" size="xs" 
            v-for="c in markerEditor.MARKER_COLORS" 
            :key="c"
            :class="{ active: selectedMarker?.color === c }"
            :style="{ background: c }" 
            @click="updateMarkerColor(c)"
            class="color-btn"
          ></Button>
        </div>
      </div>
      <div class="editor-field">
        <label>描述</label>
        <textarea v-model="editingMarkerDesc" @input="updateMarkerDesc" placeholder="标记描述（可选）" rows="3"></textarea>
      </div>
    </div>
    
    <!-- 选中路线的属性编辑面板 -->
    <div v-if="editMode && selectedRoute" class="province-editor route-editor">
      <div class="editor-header">
        <h3>编辑路线</h3>
        <Button variant="ghost" size="xs" class="close-btn" @click="selectedRoute = null">×</Button>
      </div>
      <div class="editor-field">
        <label>名称</label>
        <input v-model="editingRouteName" @input="updateRouteName" placeholder="路线名称（如：商路）" />
      </div>
      <div class="editor-field">
        <label>文字标签（显示在路线中点）</label>
        <input v-model="editingRouteLabel" @input="updateRouteLabel" placeholder="如：贸易路线·7日路程" />
      </div>
      <div class="editor-field">
        <label>标签偏移</label>
        <div class="offset-row">
          <span>X</span>
          <input type="number" v-model.number="editingRouteOffsetX" @input="updateRouteOffset" placeholder="0" />
          <span>Y</span>
          <input type="number" v-model.number="editingRouteOffsetY" @input="updateRouteOffset" placeholder="0" />
          <Button variant="ghost" size="xs" class="mini-reset" @click="resetRouteOffset" title="重置偏移">↺ 重置</Button>
        </div>
        <p class="ref-hint">调整标签相对路线的位置（世界坐标像素）</p>
      </div>
      <div class="editor-field">
        <label>线型</label>
        <div class="line-style-row">
          <Button variant="ghost" size="xs" :class="{ active: !selectedRoute?.dashed }" @click="updateRouteDashed(false)"><Icon name="minus" :size="13"/> 实线</Button>
          <Button variant="ghost" size="xs" :class="{ active: selectedRoute?.dashed }" @click="updateRouteDashed(true)"><Icon name="activity" :size="13"/> 虚线</Button>
        </div>
      </div>
      <div class="editor-field">
        <label>颜色</label>
        <div class="terrain-selector">
          <Button variant="ghost" size="xs" 
            v-for="c in routeEditor.ROUTE_COLORS" 
            :key="c"
            :class="{ active: selectedRoute?.color === c }"
            :style="{ background: c }" 
            @click="updateRouteColor(c)"
            class="color-btn"
          ></Button>
        </div>
      </div>
      <div class="editor-field">
        <label>描述</label>
        <textarea v-model="editingRouteDesc" @input="updateRouteDesc" placeholder="路线描述（可选）" rows="3"></textarea>
      </div>
    </div>
    
    <!-- 选中浮动文本的属性编辑面板 -->
    <div v-if="editMode && selectedTextLabel && !batchPanelVisible" class="province-editor text-editor">
      <div class="editor-header">
        <h3>编辑文本</h3>
        <Button variant="ghost" size="xs" class="close-btn" @click="selectedTextLabel = null">×</Button>
      </div>
      <div class="editor-field">
        <label>内容</label>
        <textarea v-model="editingTextContent" @input="updateTextContent" placeholder="浮动文本内容（如：迷雾森林）" rows="3"></textarea>
      </div>
      <div class="editor-field">
        <label>字号</label>
        <div class="line-style-row">
          <Button variant="ghost" size="xs" v-for="s in [12, 16, 22, 30]" :key="s" :class="{ active: selectedTextLabel?.fontSize === s }" @click="updateTextFontSize(s)">{{ s }}px</Button>
        </div>
      </div>
      <div class="editor-field">
        <label>颜色</label>
        <div class="terrain-selector">
          <Button variant="ghost" size="xs"
            v-for="c in textEditor.TEXT_COLORS"
            :key="c"
            :class="{ active: selectedTextLabel?.color === c }"
            :style="{ background: c }"
            @click="updateTextColor(c)"
            class="color-btn"
          ></Button>
        </div>
      </div>
    </div>

    <!-- E7 批量属性编辑面板 -->
    <div v-if="batchPanelVisible" class="province-editor batch-editor">
      <div class="editor-header">
        <h3>批量编辑（{{ multiSelObjs.length }} 个对象）</h3>
        <Button variant="ghost" size="xs" class="close-btn" @click="multiSel = []" title="取消批量选择">×</Button>
      </div>
      <p class="ref-hint">拖动任一组成员可整组移动；此处统一修改共有属性</p>

      <template v-if="multiMarkers.length >= 1">
        <div class="editor-field">
          <label>标记类型（{{ multiMarkers.length }} 个标记）</label>
          <div class="terrain-selector">
            <Button variant="ghost" size="xs"
              v-for="m in markerTypeList"
              :key="m.type"
              :class="{ active: multiMarkers.every(o => o.obj.type === m.type) }"
              @click="batchApply('marker', { type: m.type, color: null })"
              :title="'统一设为' + m.label"
            ><span class="marker-icon"><Icon :name="m.icon" :size="13"/></span> {{ m.label }}</Button>
          </div>
        </div>
      </template>

      <template v-if="multiLabels.length >= 1">
        <div class="editor-field">
          <label>文本字号（{{ multiLabels.length }} 个文本）</label>
          <div class="line-style-row">
            <Button variant="ghost" size="xs"
              v-for="s in [12, 16, 22, 30]"
              :key="s"
              :class="{ active: multiLabels.every(o => (o.obj.fontSize || 16) === s) }"
              @click="batchApply('textLabel', { fontSize: s })"
            >{{ s }}px</Button>
          </div>
        </div>
        <div class="editor-field">
          <label>文本颜色</label>
          <div class="terrain-selector">
            <Button variant="ghost" size="xs"
              v-for="c in textEditor.TEXT_COLORS"
              :key="c"
              :class="{ active: multiLabels.every(o => (o.obj.color || '#2D3436') === c) }"
              :style="{ background: c }"
              @click="batchApply('textLabel', { color: c })"
              class="color-btn"
            ></Button>
          </div>
        </div>
      </template>

      <div class="editor-field">
        <label>变换（E4 旋转/缩放）</label>
        <div class="line-style-row">
          <Button variant="ghost" size="xs" @click="batchSelection.batchResetTransform" title="旋转归零、缩放恢复 100%">↺ 重置变换</Button>
        </div>
      </div>

      <div class="editor-field">
        <label>对齐与分布（P2）</label>
        <div class="line-style-row">
          <Button variant="ghost" size="xs" @click="alignMultiSel('left')" title="左对齐">⇤ 左</Button>
          <Button variant="ghost" size="xs" @click="alignMultiSel('hcenter')" title="水平居中对齐">⇹ 中</Button>
          <Button variant="ghost" size="xs" @click="alignMultiSel('right')" title="右对齐">⇥ 右</Button>
          <Button variant="ghost" size="xs" @click="alignMultiSel('top')" title="顶对齐">⇧ 顶</Button>
          <Button variant="ghost" size="xs" @click="alignMultiSel('vcenter')" title="垂直居中对齐">⇳ 中</Button>
          <Button variant="ghost" size="xs" @click="alignMultiSel('bottom')" title="底对齐">⇩ 底</Button>
          <Button variant="ghost" size="xs" @click="distributeMultiSel('h')" title="水平等间距分布">⋯ 横</Button>
          <Button variant="ghost" size="xs" @click="distributeMultiSel('v')" title="垂直等间距分布">⋮ 纵</Button>
        </div>
      </div>

      <div class="editor-field">
        <Button variant="ghost" size="xs" class="adopt-btn batch-delete-btn" @click="deleteSelected" title="删除全部批量选中对象"><Icon name="trash" :size="13"/> 删除所选（{{ multiSelObjs.length }}）</Button>
      </div>
    </div>
    
    <!-- 参考图控制面板 -->
    <div v-if="editMode && showRefImagePanel" class="province-editor refimage-editor">
      <div class="editor-header">
        <h3>参考底图</h3>
        <Button variant="ghost" size="xs" class="close-btn" @click="showRefImagePanel = false">×</Button>
      </div>
      <div class="editor-field">
        <label>导入草图 / 大陆轮廓</label>
        <Button variant="ghost" size="xs" class="adopt-btn" style="width:100%" @click="importReferenceImage" :disabled="refImageLoading">
          {{ refImageLoading ? '加载中...' : (referenceImages.length > 0 ? '添加底图' : '选择图片') }}
        </Button>
        <p class="ref-hint">点击“编辑地图”后，从“更多”图层旁打开此面板或从工具栏进入</p>
      </div>
      <div class="editor-field" v-if="referenceImages.length > 0">
        <label>底图列表（{{ referenceImages.length }}）</label>
        <div class="ref-list">
          <div
            v-for="(img, idx) in referenceImages"
            :key="img.id"
            class="ref-item"
            :class="{ active: idx === activeRefIndex }"
            @click="activeRefIndex = idx"
            :title="'选中底图 ' + (idx + 1) + '（属性编辑作用于该图）'"
          >
            <span class="ref-item-name">{{ img.name || '底图 ' + (idx + 1) }}</span>
            <Button variant="ghost" size="xs" class="ref-item-del" @click.stop="removeRefListItem(idx)" title="删除该底图">×</Button>
          </div>
        </div>
      </div>
      <template v-if="activeRefImage">
        <div class="editor-field">
          <label>透明度</label>
          <input type="range" min="0.05" max="1" step="0.05" v-model.number="refOpacity" @input="updateRefOpacity" />
          <span class="ref-value">{{ Math.round(refOpacity * 100) }}%</span>
        </div>
        <div class="editor-field">
          <label>缩放（围绕中心）</label>
          <input type="range" min="0.05" max="5" step="0.05" v-model.number="refScale" @input="updateRefScale" />
          <span class="ref-value">{{ Math.round(refScale * 100) }}%</span>
        </div>
        <div class="editor-field">
          <label>方向</label>
          <div class="line-style-row">
            <Button variant="ghost" size="xs" class="adopt-btn" @click="rotateRefImage" title="顺时针旋转 90°">↻ 旋转</Button>
            <Button variant="ghost" size="xs" class="adopt-btn" @click="flipRefImageH" title="水平镜像（左右翻转）">⇋ 镜像</Button>
          </div>
        </div>
        <div class="editor-field">
          <label>锁定位置</label>
          <div class="line-style-row">
            <Button variant="ghost" size="xs" :class="{ active: activeRefImage.locked }" @click="toggleRefLocked"><Icon name="lock" :size="13"/> 已锁定</Button>
            <Button variant="ghost" size="xs" :class="{ active: !activeRefImage.locked }" @click="toggleRefLocked"><Icon name="unlock" :size="13"/> 可拖动</Button>
          </div>
          <p class="ref-hint">锁定后底图不可拖动，避免描摹时误触</p>
        </div>
        <div class="editor-field" v-if="!activeRefImage.locked">
          <label>拖动调整位置</label>
          <Button variant="ghost" size="xs" class="adopt-btn" style="width:100%" @click="refDragMode = !refDragMode" :class="{ 'active-btn': refDragMode }">
            {{ refDragMode ? '拖动模式已开启（拖动画布移动底图）' : '开启拖动模式' }}
          </Button>
        </div>
        <div class="editor-field">
          <label>校准（对齐到世界坐标）</label>
          <Button variant="ghost" size="xs" class="adopt-btn" style="width:100%" @click="startCalibration" :class="{ 'active-btn': calibrationMode }">
            {{ calibrationMode ? `校准中 (点 ${calibrationPoints.length}/2)` : '两点校准' }}
          </Button>
          <p class="ref-hint">点击画布上的两个已知距离的点，自动对齐底图比例</p>
          <div v-if="calibrationMode" class="calibration-input">
            <span class="toolbar-label">两点距离</span>
            <input type="number" v-model.number="calibrationDist" min="0.1" step="0.5" style="width:60px" />
            <span class="toolbar-label">km</span>
          </div>
        </div>
        <div class="editor-field" v-if="activeRefImage.calibrated">
          <label>校准状态</label>
          <span class="ref-value" style="color:#3fb950"><Icon name="check" :size="12"/> 已校准 ({{ (activeRefImage.ppm || 0).toFixed(1) }} px/km)</span>
        </div>
        <div class="editor-field">
          <label>移除底图</label>
          <Button variant="ghost" size="xs" class="adopt-btn ghost" style="width:100%" @click="removeReferenceImage"><Icon name="trash" :size="13"/> 移除</Button>
        </div>
      </template>
    </div>
  </div>

  <!-- 批量移入区域对话框 -->
  <div v-if="reparentDialogOpen" class="modal-overlay" @click.self="reparentDialogOpen = false">
    <div class="modal-dialog">
      <h3>批量移入区域</h3>
      <p class="modal-desc">将选中的 <strong>{{ selectedPlaceIds.size }}</strong> 个地点移入目标区域。</p>
      <div class="form-row">
        <label>目标区域</label>
        <select v-model="reparentTargetId">
          <option value="">请选择...</option>
          <option v-for="candidate in reparentCandidates" :key="candidate.id" :value="candidate.id">
            {{ candidate.displayName || candidate.name }}（{{ store.layerLabels[candidate.layer] || candidate.layer }}）
          </option>
        </select>
      </div>
      <p class="reparent-warning"><Icon name="alert-triangle" :size="13"/> 移动后这些地点将从行星地图消失，仅在区域地图中显示。</p>
      <div class="modal-actions">
        <Button variant="ghost" size="xs" class="adopt-btn" @click="confirmReparent(selectedPlaceIds)" :disabled="!reparentTargetId">确认移入</Button>
        <Button variant="ghost" size="xs" class="adopt-btn ghost" @click="reparentDialogOpen = false">取消</Button>
      </div>
    </div>
  </div>

  <!-- 批量排列对话框 -->
  <div v-if="arrangeDialogOpen" class="modal-overlay" @click.self="arrangeDialogOpen = false">
    <div class="modal-dialog">
      <h3>批量排列节点 ({{ selectedPlaceIds.size }})</h3>
      <div class="form-row">
        <label>排列方式</label>
        <select v-model="arrangeMode">
          <option value="grid">网格</option>
          <option value="circle">圆形</option>
          <option value="line_h">水平线</option>
          <option value="line_v">垂直线</option>
        </select>
      </div>
      <div class="form-row" v-if="arrangeMode === 'grid'">
        <label>列数</label>
        <input type="number" v-model.number="arrangeCols" min="1" max="20" />
      </div>
      <div class="form-row">
        <label>间距 (km)</label>
        <input type="number" v-model.number="arrangeSpacing" min="1" max="10000" step="10" />
      </div>
      <div class="modal-actions">
        <Button variant="ghost" size="xs" class="adopt-btn" @click="confirmArrange(selectedPlaceIds)">应用</Button>
        <Button variant="ghost" size="xs" class="adopt-btn ghost" @click="arrangeDialogOpen = false">取消</Button>
      </div>
    </div>
  </div>
  <!-- A6（2026-10-29）：行星侧“生成地形”浮面板 —— 与剧本视图**共用** TerrainGenPanel，
       只把目标从 baseMapKey 换成 planetId（store 侧同一份推演实现）。 -->
  <Teleport to="body">
    <div v-if="terrainGenOpen" class="planet-gen-float" data-testid="planet-gen-terrain-wrap">
      <TerrainGenPanel
        :planet-id="terrainGenTargetId"
        @apply="onTerrainGenerated"
        @close="terrainGenOpen = false"
      />
    </div>
  </Teleport>
  <!-- B 阶段 2（2026-10-29）：行星侧 FMG 模板地形浮面板（与剧本侧同一个 FmgPanel，只换 target） -->
  <Teleport to="body">
    <div v-if="fmgOpen" class="planet-gen-float" data-testid="planet-fmg-wrap">
      <FmgPanel
        :planet-id="terrainGenTargetId"
        @apply="onTerrainGenerated"
        @close="fmgOpen = false"
      />
    </div>
  </Teleport>
</template>

<script setup>
import { targetMatches, targetClosest } from '../utils/eventTarget';
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { ref, computed, watch, reactive, onMounted, onUnmounted, nextTick } from 'vue';
import { useGeodataStore } from '../store/geodata';
// 单一写闸门：转正会新建 .md → 属落盘写，只读态必须拦（Phase 2.4 接线）
import { guardWrite } from '../store/writeGate';
import { useLayersStore } from '../store/layers';
import { usePanelsStore } from '../store/panels';
import { useCanvasRenderer } from '../composables/useCanvasRenderer';
import { DirtyRectTracker, brushSegmentRect } from '../utils/dirtyRect';
import { createPlanetDrawing } from '../composables/planetDrawing';
import { createPlanetHitTest } from '../composables/planetHitTest';
import { resolveTerrainRepresentation } from '../utils/terrainRepresentation';
import { createPlanetInteractions } from '../composables/planetInteractions';
import { useProvinceEditor } from '../composables/useProvinceEditor';
import { useRegionEditor } from '../composables/useRegionEditor';
import { useMarkerEditor } from '../composables/useMarkerEditor';
import { effectiveMarkerStyle } from '../utils/markerTypes';
import { useRouteEditor } from '../composables/useRouteEditor';
import { useTextEditor } from '../composables/useTextEditor';
import { useReferenceImage } from '../composables/useReferenceImage';
import { useClusterEditor } from '../composables/useClusterEditor';
import { useBatchSelection } from '../composables/useBatchSelection';
import { usePanelManager } from '../composables/usePanelManager';
import { useObjectPanel } from '../composables/useObjectPanel';
import { useSnapshotPanel } from '../composables/useSnapshotPanel';
import { useBatchArrange } from '../composables/useBatchArrange';
import { useTerrainCanvasBrush } from '../composables/useTerrainCanvasBrush';
import { useReliefBrush } from '../composables/useReliefBrush';
import { RELIEF_TYPES, RELIEF_DENSITY } from '../utils/reliefIcons';
// 群系 → 颜色：唯一实现在 `utils/biomeColors.js`（与 ScenarioMap 同源，2026-11-05 收口）
import { BIOME_COLORS } from '../utils/biomeColors';
import { ROAD_STYLES, ROAD_STYLE_KEYS, DEFAULT_ROAD_STYLE } from '../utils/roadStyles';
import {
  sampleNodes, normalizeRiverFlow, clampRiverNode, finalizeRiverNodes,
  findRiverPointIndex, clampRiverWidth, widthByFlow,
  // 🔴 2026-10-16（保底项）：给已有河**加拐点**的两个依赖 —— 见 handleRiverClick
  findRiverSegment, insertNodeBetween,
  // 🔴 2026-10-17：点到折线的最短距离**下沉到纯函数层**（剧本底图的河身命中也用它）——
  //    两处各写一份就会出现"两张图里点河身的手感不一样"，而这类偏差不会报错
  distanceToPolyline, hitTestRiver,
  RIVER_DEFAULT_WIDTH, RIVER_WIDTH_MIN, RIVER_WIDTH_MAX,
} from '../utils/rivers';
// 🔴 2026-10-16（画河保底）：手画河的抽稀 + 带高度平滑（与剧本底图**共用同一份实现**）
import { decimatePolyline, smoothRiverNodes, smoothWhileDrawing } from '../utils/polylineSmooth';
import { useProvinceSplitMerge } from '../composables/useProvinceSplitMerge';
import { usePlanetHeightBrush } from '../composables/usePlanetHeightBrush';
import { usePlanetChannelBrush } from '../composables/usePlanetChannelBrush';
import { useAutoRegions } from '../composables/useAutoRegions';
import { useZoomControls } from '../composables/useZoomControls';
import { useRuler } from '../composables/useRuler';
import { useInlineEdit } from '../composables/useInlineEdit';
import { useFocusHighlight } from '../composables/useFocusHighlight';
import { useFullMapExport } from '../composables/useFullMapExport';
import { useKeyboardShortcuts } from '../composables/useKeyboardShortcuts';
import { getLastCommandLabel, execute } from '../store/undo';
import { getTexturePattern, prewarmTextures } from '../utils/textures';
import { snapPolygonToNeighbors } from '../utils/snap';
import { alignItems, distributeItems, diffPositions } from '../utils/align';
import { setClipboard, getClipboard, cloneItem } from '../utils/clipboard';
import { showStatusBar, hideStatusBar, setStatusThrottled, setStatus } from '../composables/useStatusBar';
import { useContextMenu } from '../composables/useContextMenu';
import { createProvinceByFloodFill } from '../utils/floodfill';
import { generateRoadPath, findOptimalBurgPosition, findNearestGridPoint } from '../utils/placement';
import { validatePolygon, pointInPolygon as geoPointInPolygon, convexHull, expandPolygon, splitPolygon, mergePolygons, simplifyPath, mirrorPointAcross } from '../utils/geometry';
import { validateRegionTrace } from '../utils/regionTrace';
// `.map` 导入（2026-10-17）：行星视图自己的起步入口。
// ⚠️ “文件名 → 底图名”“原文留底”与剧本视图**共用** utils/mapImportSource.js；
//    “解析产物 → 行星容器”的映射在 utils/planetMapBundle.js（纯函数，Node 有单测）。
import { parseMapFile } from '../utils/azgaar-parser';
import { mapNameFromFileName, backupMapSourceFile, readMapSourceText } from '../utils/mapImportSource';
import {
  buildPlanetMapBundle, describePlanetImportReceipt, planetMapContentCounts,
} from '../utils/planetMapBundle';
// 保存回执的**唯一判定**：staged（只交给了项目）≠ persisted（真进磁盘）—— 见 utils/saveStatusText.js
import { describeSaveAction } from '../utils/saveStatusText';
import CanvasSkeleton from './CanvasSkeleton.vue';
// A6（2026-10-29）：地形生成参数面板（与剧本视图共用；只换 target = planetId）
import TerrainGenPanel from './TerrainGenPanel.vue';
// B 阶段 2（2026-10-29）：FMG 模板地形面板（与剧本视图同一个组件）
import FmgPanel from './FmgPanel.vue';
import EagleEye from './EagleEye.vue';
import ClusterPanel from './ClusterPanel.vue';
import ObjectListPanel from './ObjectListPanel.vue';
import SnapshotPanel from './SnapshotPanel.vue';
import HistoryPanel from './HistoryPanel.vue';
import ZoomControls from './ZoomControls.vue';
import ContextMenu from './ContextMenu.vue';
import EntityCreator from './EntityCreator.vue';

const store = useGeodataStore();
const layers = useLayersStore();
const panelsStore = usePanelsStore();

const props = defineProps({
  planet: { type: Object, default: null },
});

const emit = defineEmits(['back', 'select-node', 'dirty']);

// ===== 基础状态 =====
const canvas = ref(null);
const skeletonReady = ref(false);
const drawMode = ref(true);
const heightTool = ref('raise');
// A6（2026-10-29）：行星侧“生成地形”浮面板开关（候选 → 应用 = 一条 undo，走 store 唯一实现）
const terrainGenOpen = ref(false);
/** B 阶段 2（2026-10-29）：FMG 模板地形面板开关 */
const fmgOpen = ref(false);
const floodFillMode = ref(false);
const currentPath = ref([]);
const hoveredNode = ref(null);
// ===== R6 悬停提示（DOM 层，指针事件穿透）=====
// 内容（title/meta）仅在命中目标变化时更新（onHover 本就只在 hit 变化时触发）；
// 位置在 mousemove 里直接写 style.transform，不走响应式 —— 否则每次鼠标移动都会
// 重渲染这个 3000 行的组件（帧时间会被拖垮，见 test_16 的 perf 阈值）。
const hoverTip = ref({ visible: false, kind: '', title: '', meta: '' });
const hoverTipEl = ref(null);
const tipSuppressed = ref(false);   // 拖拽/平移期间抑制（mousedown→mouseup）
const tipSize = { w: 0, h: 0 };     // 尺寸缓存：避免每次 mousemove 触发强制重排
const tipMouse = { x: 0, y: 0 };    // 鼠标在 canvas-wrapper 内的相对坐标
let tipWrapRect = null;             // wrapper 视口矩形缓存（mouseenter 时取一次，避免每次 mousemove 触发重排）

/** 把提示框放到鼠标右下（空间不足则翻转到左上）；直接写 transform，不触发响应式 */
function syncTipPos() {
  const el = hoverTipEl.value;
  if (!el) return;
  const wrap = el.parentElement;
  const rect = tipWrapRect || (wrap && wrap.getBoundingClientRect());
  if (!rect) return;
  const w = tipSize.w || el.offsetWidth;
  const h = tipSize.h || el.offsetHeight;
  const flipX = tipMouse.x + 14 + w > rect.width;
  const flipY = tipMouse.y + 16 + h > rect.height;
  el.style.transform = `translate(${Math.round(tipMouse.x + (flipX ? -14 - w : 14))}px, `
    + `${Math.round(tipMouse.y + (flipY ? -16 - h : 16))}px)`;
}

/** 命中目标 → 提示内容。仅命中变化时更新（onHover 只在 hit 变化时触发） */
function updateHoverTip(hit) {
  const t = hit && hit.type;
  let next = null;
  if (t === 'place' && hit.node) {
    const n = hit.node;
    next = {
      kind: 'place',
      title: n.displayName || n.name,
      meta: [n.layerLabel || store.layerLabels?.[n.layer], n.placeType, (n.tags || []).slice(0, 3).join(' ')]
        .filter(Boolean).join(' · '),
    };
  } else if (t === 'province' && hit.polygon) {
    const p = hit.polygon;
    const meta = [p.elevation, p.climate, p.ecology].filter(Boolean).join(' · ');
    // 全匿名地形（本库有 20+ 个空名多边形）不弹提示 —— 只有“(未命名地形) · 地形”是噪声
    if (!p.name && !meta) return;
    next = { kind: 'province', title: p.name || '(未命名地形)', meta: meta || '地形' };
  } else if (t === 'region' && hit.region) {
    const g = hit.region;
    if (!g.name && !g.type) return;
    next = { kind: 'region', title: g.name || '(未命名区域)', meta: g.type || '区域' };
  } else if (t === 'marker' && hit.marker) {
    const m = hit.marker;
    next = { kind: 'marker', title: m.name || '(未命名标记)', meta: [m.type, '标记'].filter(Boolean).join(' · ') };
  } else if (t === 'textLabel' && hit.label) {
    next = { kind: 'textLabel', title: hit.label.text || '(空文本)', meta: '浮动文本' };
  } else if ((t === 'route' || t === 'route-endpoint') && hit.route) {
    const rt = hit.route;
    next = { kind: 'route', title: rt.name || '(未命名路线)', meta: [rt.style, '路线'].filter(Boolean).join(' · ') };
  }
  if (!next) {
    if (hoverTip.value.visible) hoverTip.value = { visible: false, kind: '', title: '', meta: '' };
    return;
  }
  const cur = hoverTip.value;
  if (cur.visible && cur.kind === next.kind && cur.title === next.title && cur.meta === next.meta) return;
  hoverTip.value = { visible: true, ...next };
  // 等 DOM 换内容后再量尺寸并定位（尺寸变化会让翻转判定失效）
  nextTick(() => {
    const el = hoverTipEl.value;
    if (!el) return;
    tipSize.w = el.offsetWidth;
    tipSize.h = el.offsetHeight;
    syncTipPos();
  });
}

function onWrapperMouseEnter(e) {
  tipWrapRect = e.currentTarget.getBoundingClientRect();
}

function onWrapperMouseMove(e) {
  const rect = tipWrapRect || e.currentTarget.getBoundingClientRect();
  tipMouse.x = e.clientX - rect.left;
  tipMouse.y = e.clientY - rect.top;
  if (hoverTip.value.visible && !tipSuppressed.value) syncTipPos();
}

function onWrapperMouseLeave() {
  tipSuppressed.value = false;
  tipWrapRect = null;
  if (hoverTip.value.visible) hoverTip.value = { visible: false, kind: '', title: '', meta: '' };
}

const floodPreview = ref(null);
const editMode = ref(false);
const selectedTerrain = ref('land');
// ===== R4 统一笔刷/智能工具 =====
const autoRoadEnabled = ref(false);  // 路线工具内的“自动寻路”开关
const roadStyle = ref(DEFAULT_ROAD_STYLE);  // P1-2 道路样式预设（官道/普通/山路/小径）
// ===== P1-1 河流编辑器状态 =====
const selectedRiver = ref(null);
const riverDraftPoints = ref([]);       // 正在描的河流（世界坐标 + 采样高度）
const riverDrag = ref(null);            // { riverId, index, oldNodes }
const riverWidth = ref(RIVER_DEFAULT_WIDTH);
const riverWidthByFlowEnabled = ref(false);
const riverFlowHint = ref('');          // 流向校验提示（"已贴到上游高度"等）
const roadStart = ref(null);         // 自动寻路起点（世界坐标）
const selectedProvince = ref(null);
const drawingPolygon = ref(null);
const isBoxSelecting = ref(false);
const boxSelectStart = ref(null);
const boxSelectEnd = ref(null);
const selectedPlaceIds = ref(new Set());
const isDraggingPlaces = ref(false);
const placesDragStart = ref(null);
const editingVertex = ref(null);
const hoveredVertex = ref(null);
const selectedRegion = ref(null);
const regionColor = ref('#FF6B6B');
const interactionMode = ref('pan');
// M2/A2（2026-09-25）：高度图的**显示方案**。
//   · 'biome'（默认）= 原有的矢量群系着色（`drawHeightmap`：平滑闭合环 + 反马赛克）
//   · 其余四种 = `drawHeightmapRaster` 走 `utils/heightmapRaster.js` ——
//     **与 ScenarioMap 底图图层同一套配色与实现**（M2 的目标：同一份高度图，两个视图一个观感）
// 为什么默认不改：矢量那套是为解决“逐格绘制 + 画布滤镜卡死”重写的（见 planetDrawing 352 行），
// 群系着色信息量也更大；栅格是**补上**“与剧本视图对齐”的那一档选择，不是替代。
// 2026-10-27（SP-1025 集成 · 阶段 0）：新增“卫星影像 / 地形色”两个栅格档，
// 默认切到 `satellite` —— 海面是近岸青绿→深海的连续色带 + 卫星陆色/阴影，
// 这是用户参照的独立模块（SP-1025 planet-map）里那张海陆图的观感。
// `biome` 仍保留（矢量群系轮廓，海岸更锐利）。
const heightmapRasterKind = ref('satellite');
// 着色方案的**唯一选项表**（高度面板与文化/宗教面板共用；写两处必然漂移：
// 加一档只改一处 → 另一个面板里那档就是"看不见的"）
const RASTER_KIND_OPTIONS = [
  { value: 'satellite', label: '卫星影像' },
  { value: 'terrain', label: '地形色' },
  { value: 'biome', label: '群系' },
  { value: 'landsea', label: '陆海底色' },
  { value: 'height', label: '海拔' },
  { value: 'temp', label: '温度' },
  { value: 'prec', label: '降水' },
  { value: 'culture', label: '文化' },
  { value: 'religion', label: '宗教' },
];
const dragObject = ref(null);
const dragRegionAnchor = ref(null);
const isSpacebarDown = ref(false);
const snapEnabled = ref(true);
const gridSnapEnabled = ref(true);
const gridSize = ref(500);
const gridLabels = ref(true);
const edgeSnapPreview = ref(null);
const mirrorMode = ref(false);
const mirrorAxis = ref('y');
const mirrorAxisOffset = ref(0);
const selectedMarker = ref(null);
const selectedRoute = ref(null);
const selectedTextLabel = ref(null);
const isDrawingActive = ref(false);
const refDragStart = ref(null);
const refDragStartWorld = ref(null);
const vertexDragKind = ref(null);
const vertexDragOld = ref(null);
const objectPanelOpen = ref(false);
// P0-3 撤销历史面板（读 store/undo.js 线性历史 + 指针，点击任意步跳转）
const historyPanelOpen = ref(false);
const activeObjectId = ref(null);
const canvasSizePreset = ref('auto');
const highlightedPlaceId = ref(null);
const cursorCoord = ref({ x: 0, y: 0, visible: false });
const lodRef = ref(1);

try {
  const saved = localStorage.getItem('sitian-canvas-size');
  if (saved) canvasSizePreset.value = saved;
} catch (e) { /* ignore */ }
watch(canvasSizePreset, (v) => {
  try { localStorage.setItem('sitian-canvas-size', v); } catch (e) { /* ignore */ }
});

// ===== 当前地图数据 =====
const currentMapData = computed(() => {
  if (!props.planet) return null;
  return store.mapData[props.planet.id] || { planetId: props.planet.id, version: 1, terrain: [], regions: [], markers: [], routes: [], textLabels: [] };
});

/** A6（2026-10-29）：“生成地形”的写入目标 —— 与 `currentMapData` 同一套解析口径
 *  （有真实条目就用行星 id 这个键；旧数据缺 `planetId` 也不回空串） */
const terrainGenTargetId = computed(() => {
  if (!props.planet) return '';
  if (store.mapData[props.planet.id]) return props.planet.id;
  return (currentMapData.value && currentMapData.value.planetId) || props.planet.id;
});

// ===== 地形表示（M2/A2 第二步）=====
// 数据驱动：有高度图 → 高度图是**地形主表示**，`terrain[]` 退为可选覆盖物；
// 没有高度图（自建底图 / 旧多边形地图）→ 多边形照旧是主表示（**零行为变更**，兼容性底线）。
// ⚠️ 图层开关是全局单例，而“有没有高度图”是每颗行星各自的 —— 所以只能数据驱动判定，
//    不能靠改某个开关的默认值。判定与命中检测 / 导出（PNG·SVG）**共用同一份**：
//    `utils/terrainRepresentation.js`
const terrainRep = computed(() => resolveTerrainRepresentation({
  heightmap: currentMapData.value?.heightmap,
  terrainVisible: layers.isVisible('planet', 'terrain'),
  polygonsVisible: layers.isVisible('planet', 'terrainPolygons'),
  // 正在画/移多边形 → 强制显示，否则“看不见也点不到”
  editing: editMode.value && (interactionMode.value === 'draw' || interactionMode.value === 'move'),
  // 高度笔刷进行中强制显示高度图（涂了必须看得见）—— A3：文化/宗教同属"涂了必须看得见"
  forceHeightmap: editMode.value && (
    interactionMode.value === 'height'
    || interactionMode.value === 'culture'
    || interactionMode.value === 'religion'
  ),
}));
// 多边形命中 = 正在被渲染（`drawPolygons`）且总开关未锁定。
// “降为覆盖物”的必然推论：**看得见才点得到** —— 关掉图层后不该还能点中它。
const terrainHit = computed(() => terrainRep.value.drawPolygons && !layers.isLocked('planet', 'terrain'));

// Azgaar .map 参考数据是否可用
const hasAzgaarData = computed(() => {
  const md = currentMapData.value;
  return !!(md?.azgaarProvinces?.length || md?.heightmap?.biome?.length || md?.azgaarStates?.length);
});

// ===== 地点集合 =====
const PLACE_LAYERS = ['location', 'city', 'town', 'village', 'facility'];
const places = computed(() => {
  if (!props.planet) return [];
  return store.nodes.filter(p => PLACE_LAYERS.includes(p.layer) && p.parentId === props.planet.id);
});

// ===== 节点样式 =====
const NODE_COLORS = { city: '#5B8DEF', town: '#4ECDC4', village: '#4ECDC4', location: '#95E1D3', facility: '#B8A6D9' };
const NODE_RADIUS = { city: 10, town: 7, village: 7, location: 5, facility: 5 };
const LABEL_SIZE = { city: 13, town: 12, village: 12, location: 11, facility: 11 };
const LABEL_WEIGHT = { city: 'bold', town: 'normal', village: 'normal', location: 'normal', facility: 'normal' };
const PLACE_TYPE_COLORS = { '自然': '#4CAF50', '宗教': '#9B59B6', '皇室': '#F1C40F', '商业': '#E67E22', '工业': '#7F8C8D', '居住': '#1ABC9C', '公共': '#3498DB', '特殊': '#E91E63' };

function getNodeColor(layer) { return NODE_COLORS[layer] || '#95E1D3'; }
function getNodeRadius(layer) { return NODE_RADIUS[layer] || 5; }
function getLabelSize(layer) { return LABEL_SIZE[layer] || 11; }
function getLabelWeight(layer) { return LABEL_WEIGHT[layer] || 'normal'; }
function getPlaceColor(place) { return place.placeType && PLACE_TYPE_COLORS[place.placeType] ? PLACE_TYPE_COLORS[place.placeType] : getNodeColor(place.layer); }

// ===== 属性编辑器 composables =====
const provinceEditor = useProvinceEditor({ store, props, emit, selectedProvince });
const regionEditor = useRegionEditor({ store, props, emit, selectedRegion });
const markerEditor = useMarkerEditor({ store, props, emit, selectedMarker });
// P1-4：类型注册表（utils/markerTypes.js）。提升为顶层绑定以便模板自动解包 ref。
const markerTypeList = markerEditor.markerTypes;
const textEditor = useTextEditor({ store, props, emit, selectedTextLabel });

// ===== 解构 composables 到组件作用域 =====
// 这些需要在 renderer 创建前声明，以便传递给 composables
const exportStatus = ref('');
const zoomPercent = ref(100);

// ===== 辅助函数 =====
function getPlaceName(placeId) { const place = places.value.find(p => p.id === placeId); return place?.name || placeId; }
function captureVertexSnapshot(kind) {
  const target = kind === 'route' ? selectedRoute.value : (kind === 'region' ? selectedRegion.value : selectedProvince.value);
  if (!target) return null;
  return { kind, id: target.id, points: (target.points || []).map(p => ({ ...p })) };
}

// ===== 命中测试 =====
function polygonOverlapRatio(a, b) {
  if (!a || !b || a.length < 3 || b.length < 3) return 0;
  const minX = Math.min(...a.map(p => p.x)), maxX = Math.max(...a.map(p => p.x));
  const minY = Math.min(...a.map(p => p.y)), maxY = Math.max(...a.map(p => p.y));
  const span = Math.max(maxX - minX, maxY - minY);
  const STEP = Math.max(6, Math.round(span / 60));
  let total = 0, inside = 0;
  for (let x = minX; x <= maxX; x += STEP) {
    for (let y = minY; y <= maxY; y += STEP) {
      if (geoPointInPolygon(x, y, a)) { total++; if (geoPointInPolygon(x, y, b)) inside++; }
    }
  }
  return total === 0 ? 0 : inside / total;
}

// ===== Undo/Redo label =====
const undoLabel = computed(() => getLastCommandLabel());
const isDrawing = computed(() => currentPath.value.length > 0);

// ===== 鹰眼导航数据 =====
/** 高度图网格的世界包围盒（按 points 引用缓存）—— `worldBounds` 必须带上它，
 *  否则 `zoomFit` 只按地形/标记算，真实行星图会被缩成屏幕角落的一小块（2026-10-27）。 */
let _hmBoundsCache = { pts: null, b: null };
function heightmapBounds(md) {
  const pts = md?.heightmap?.grid?.points;
  if (!Array.isArray(pts) || !pts.length) return null;
  if (_hmBoundsCache.pts === pts) return _hmBoundsCache.b;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    const x = Array.isArray(p) ? p[0] : p?.x;
    const y = Array.isArray(p) ? p[1] : p?.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const b = Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
  _hmBoundsCache = { pts, b };
  return b;
}

const worldBounds = computed(() => {
  const preset = Number(canvasSizePreset.value);
  const elements = [];
  for (const poly of currentMapData.value?.terrain || []) { if (poly.points) elements.push(...poly.points); }
  for (const region of currentMapData.value?.regions || []) { if (region.points) elements.push(...region.points); }
  for (const route of currentMapData.value?.routes || []) { if (route.points) elements.push(...route.points); }
  for (const marker of currentMapData.value?.markers || []) { elements.push({ x: marker.x, y: marker.y }); }
  for (const label of currentMapData.value?.textLabels || []) { elements.push({ x: label.x, y: label.y }); }
  for (const place of places.value) { if (place.coordinate?.x !== null && place.coordinate?.x !== undefined) elements.push({ x: place.coordinate.x, y: place.coordinate.y }); }
  const hb = heightmapBounds(currentMapData.value);
  if (hb) elements.push({ x: hb.minX, y: hb.minY }, { x: hb.maxX, y: hb.maxY });
  if (elements.length === 0) { if (preset > 0) return { minX: -preset, maxX: preset, minY: -preset, maxY: preset }; return { minX: -300, maxX: 300, minY: -300, maxY: 300 }; }
  let minX = preset > 0 ? -preset : Infinity, maxX = preset > 0 ? preset : -Infinity, minY = preset > 0 ? -preset : Infinity, maxY = preset > 0 ? preset : -Infinity;
  for (const p of elements) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
  const padding = 50;
  return { minX: minX - padding, maxX: maxX + padding, minY: minY - padding, maxY: maxY + padding };
});

const viewBounds = computed(() => {
  const vt = renderer.viewTransform;
  const cvs = canvas.value;
  if (!cvs) return worldBounds.value;
  const w = cvs.clientWidth / vt.scale, h = cvs.clientHeight / vt.scale;
  const cx = -vt.x / vt.scale, cy = -vt.y / vt.scale;
  return { minX: cx - w / 2, maxX: cx + w / 2, minY: cy - h / 2, maxY: cy + h / 2 };
});

const eagleEyeElements = computed(() => {
  const elements = [];
  for (const poly of currentMapData.value?.terrain || []) { elements.push({ type: 'polygon', points: poly.points, color: provinceEditor.terrainTypes.find(t => t.type === poly.type)?.color || '#A3C4BC', id: poly.id }); }
  for (const region of currentMapData.value?.regions || []) { elements.push({ type: 'polygon', points: region.points, color: region.color || '#FF6B6B', id: region.id }); }
  for (const place of places.value) { elements.push({ type: 'node', x: place.coordinate?.x || 0, y: place.coordinate?.y || 0, r: getNodeRadius(place.layer), color: getPlaceColor(place), glow: false }); }
  for (const marker of currentMapData.value?.markers || []) { elements.push({ type: 'marker', x: marker.x, y: marker.y, r: 6, color: effectiveMarkerStyle(marker).color, glow: true }); }
  for (const route of currentMapData.value?.routes || []) { if (route.points && route.points.length >= 2) { for (let i = 0; i < route.points.length - 1; i++) { elements.push({ type: 'line', from: route.points[i], to: route.points[i + 1], color: route.color || '#E67E22', dashed: !!route.dashed }); } } }
  return elements;
});

function handleEagleEyeNavigate(world) { renderer.focusOn(world.x, world.y, renderer.getViewTransform().scale); }

// ===== 绘制逻辑 =====
watch(() => { const p = layers.layers.planet; return Object.keys(p).map(k => p[k].visible).join(','); }, () => { renderer.requestRender(); });

function onRender(ctx, w, h) {
  const scale = renderer.getViewTransform().scale;
  lodRef.value = Math.min(1, Math.max(0, (scale - 0.5) / 0.5));
  drawing.drawBackground(ctx, w, h);
  drawing.drawReferenceImage(ctx);
  if (fogMode.value) drawing.drawFog(ctx, w, h);
  // 地形表示（M2/A2 第二步）：**数据驱动** —— 有高度图则以高度图为主表示，多边形退为可选覆盖物。
  // ⚠️ 这里与命中检测 / 导出三处必须读同一份判定（`utils/terrainRepresentation.js`）；
  //    各写一套 `if` 就是“改一处另两处不变”的又一个双源，而且不会报错。
  const rep = terrainRep.value;
  if (rep.drawHeightmap) {
    if (heightmapRasterKind.value === 'biome') drawing.drawHeightmap(ctx, rep.heightmapAlpha);
    else drawing.drawHeightmapRaster(ctx, heightmapRasterKind.value, rep.heightmapAlpha);
  }
  if (rep.drawPolygons) drawing.drawTerrain(ctx, { alpha: rep.polygonAlpha });
  if (layers.isVisible('planet', 'elevation')) drawing.drawElevation(ctx);
  if (layers.isVisible('planet', 'climate')) drawing.drawClimate(ctx);
  if (layers.isVisible('planet', 'precipitation')) drawing.drawPrecipitation(ctx);
  if (layers.isVisible('planet', 'terrainLabels')) drawing.drawTerrainLabels(ctx);
  // P0-1 地貌图标层：地形之上、聚落/区域之下
  if (editMode.value && reliefBrush.reliefDrag.value && reliefBrush.reliefInstanceIcons.value) {
    // 拖着某一颗实例：画**预览列表**（被拖的那颗在手指位置），再画选中环 —— 松手才落库
    drawing.drawReliefIcons(ctx, reliefBrush.reliefInstanceIcons.value);
    drawing.drawReliefSelection(ctx, reliefBrush.selectedReliefIcon.value);
  } else if (editMode.value && reliefBrush.isReliefBrushing.value && reliefBrush.reliefLiveIcons.value) {
    // L2 笔迹层（第 2 件首落）：先画这一笔的淡色轨迹，再画图标（图标在上，不被轨迹糊住）。
    // 纯渲染：路径只来自 `reliefBrush.reliefPath`，落库仍只有"松手那一条 undo"。
    drawing.drawReliefTrail(ctx, reliefBrush.reliefPath.value, {
      erase: reliefBrush.reliefEraseMode.value,
      size: reliefBrush.reliefSize.value,
    });
    drawing.drawReliefIcons(ctx, reliefBrush.reliefLiveIcons.value);
  } else if (layers.isVisible('planet', 'reliefIcons')) {
    drawing.drawReliefIcons(ctx);
    // 选中态（不拖也在）：画在地貌层之上、聚落/区域之下
    if (editMode.value && reliefBrush.selectedReliefIcon.value) {
      drawing.drawReliefSelection(ctx, reliefBrush.selectedReliefIcon.value);
    }
  }
  if (layers.isVisible('planet', 'regions')) drawing.drawRegions(ctx);
  if (layers.isVisible('planet', 'rivers')) drawing.drawRivers(ctx);
  if (layers.isVisible('planet', 'routes')) drawing.drawRoutes(ctx);
  if (layers.isVisible('planet', 'places')) drawing.drawPlaces(ctx);
  if (layers.isVisible('planet', 'markers')) drawing.drawMarkers(ctx);
  if (layers.isVisible('planet', 'clusters')) drawing.drawClusters(ctx);
  if (layers.isVisible('planet', 'textLabels')) drawing.drawTextLabels(ctx);
  // Azgaar .map 参考图层（C → A → B → D）
  if (layers.isVisible('planet', 'politicalBorders')) {
    drawing.drawPoliticalBorders(ctx);
  }
  if (layers.isVisible('planet', 'biomeContours')) {
    drawing.drawBiomeContours(ctx);
  }
  if (layers.isVisible('planet', 'coastlineRidges')) {
    drawing.drawCoastlineAndRidges(ctx);
  }
  if (layers.isVisible('planet', 'cultureReligion')) {
    drawing.drawCultureReligionRegions(ctx);
  }

  // 画布地形笔刷网格渲染（P3 验证通过的原型集成）
  // M2/A2 第二步：涂色网格属于“地形显示”的一部分 —— 它有**自己的**开关（`terrainGridEnabled`），
  // 所以只要地形有显示（高度图 或 多边形覆盖物）就画，而不是死绑在“地形”总开关上。
  // （死绑的后果：关掉总开关改看多边形覆盖物时，涂色层凭空消失。）
  if ((layers.isVisible('planet', 'terrain') || layers.isVisible('planet', 'terrainPolygons'))
      && terrainGridEnabled.value) {
    terrainCanvasBrush.drawTerrainGridToCtx(ctx);
  }

  if (editMode.value) drawing.drawEditHelpers(ctx);
  drawing.drawSelectedHighlight(ctx);
  drawing.drawSelectionHandles(ctx);
  // 笔刷预览（最上层）
  // L2 笔迹层（第 2 件）：两支笔都在拖动中画**真笔迹**（淡色轨迹），松手由各自 end* 清掉。
  // 线宽压在脏矩形半径内（各笔的 markDirtyRect 用 brushSegmentRect(prev,cur,半径)），否则局部重绘会裁边。
  if (editMode.value && interactionMode.value === 'height') {
    if (planetHeightBrush.strokePath.value.length > 1) {
      drawing.drawBrushTrail(ctx, planetHeightBrush.strokePath.value, {
        color: '#FFD700', width: Math.max(6, planetHeightBrush.brushRadius.value * 1.4),
      });
    }
    drawing.drawHeightBrushPreview(ctx);
  }
  // A3：文化 / 宗教笔刷也画预览圈（复用同一渲染通道，见 usePlanetChannelBrush 的 previewSink）
  if (editMode.value && (interactionMode.value === 'culture' || interactionMode.value === 'religion')) {
    drawing.drawHeightBrushPreview(ctx);
  }
  if (editMode.value && interactionMode.value === 'terrain') {
    // L3“将涂格”高亮（第 4 件）：拖动中先把"这笔会填哪些格"以半透明叠出来，
    // **松手才落库** —— 数据判据是"预览格集 == 落库格集"（test_140）。
    terrainCanvasBrush.drawTerrainPendingToCtx(ctx);
    if (terrainCanvasBrush.strokePath.value.length > 1) {
      drawing.drawBrushTrail(ctx, terrainCanvasBrush.strokePath.value, {
        color: '#E8C66A', width: Math.max(6, terrainCanvasBrush.brushWorldRadius() * 1.2),
      });
    }
    drawing.drawTerrainBrushPreview(ctx);
  }
  if (focusHighlightNode.value) focusHighlight.drawFocusHighlight(ctx, focusHighlightNode.value);
}

// ===== 命中检测 =====
const ctxMenu = useContextMenu();

// 「在这里新建地点」（2026-11-24）：右键空白处打开创建对话框，带上该处的世界坐标。
// 用户报怨"想加个地点都没地方加"——入口此前只在项目面板里，而人的心智是"看着这块地方
// 就想在这儿放个点"。这里只负责**打开对话框并预填**，创建仍走 store.createEntity 同一条口。
const newPlaceOpen = ref(false);
const newPlaceHere = ref({});     // { x, y, parentId, layer } —— 传给 EntityCreator 的 preset

/** 创建完成后把画布定位到新地点（与面板里的 @goto 同一语义） */
function onCreatedPlaceGoto(payload) {
  const id = payload && (payload.id || (payload.entity && payload.entity.id));
  if (!id) { newPlaceOpen.value = false; return; }
  const node = store.nodes.find((n) => n && n.id === id);
  if (node) { try { renderer.focusOn(node.coordinate?.x ?? 0, node.coordinate?.y ?? 0, 1); } catch (e) { /* 定位失败不该影响创建结果 */ } }
  newPlaceOpen.value = false;
  renderer.requestRender();
}
const hitTestModule = createPlanetHitTest(() => ({
  layers, currentMapData: currentMapData.value, places: places.value,
  terrainHit: terrainHit.value,
  selectedProvince: selectedProvince.value, selectedRegion: selectedRegion.value,
  selectedRoute: selectedRoute.value, selectedMarker: selectedMarker.value,
  selectedTextLabel: selectedTextLabel.value, editMode: editMode.value,
  zoom: renderer.viewTransform.scale, getNodeRadius,
}));

// ===== Canvas Renderer =====
const EMPTY_REGION_MAP = new Map();
function getRenderViewport() {
  const cvs = canvas.value;
  if (!cvs) return null;
  const tl = renderer.screenToWorld(0, 0);
  const br = renderer.screenToWorld(cvs.clientWidth, cvs.clientHeight);
  return { minX: Math.min(tl.x, br.x), minY: Math.min(tl.y, br.y), maxX: Math.max(tl.x, br.x), maxY: Math.max(tl.y, br.y) };
}

const drawing = createPlanetDrawing(() => ({
  lodRef: lodRef.value, editMode: editMode.value, interactionMode: interactionMode.value,
  currentMapData: currentMapData.value, places: places.value, autoRegions: autoRegions.value,
  selectedProvince: selectedProvince.value, selectedRegion: selectedRegion.value,
  selectedMarker: selectedMarker.value, selectedRoute: selectedRoute.value,
  selectedTextLabel: selectedTextLabel.value, selectedTerrain: selectedTerrain.value,
  selectedPlaceIds: selectedPlaceIds.value, hoveredNode: hoveredNode.value,
  hoveredVertex: hoveredVertex.value, hoverMemberId: clusterEditor.hoverMemberId.value,
  highlightedPlaceId: highlightedPlaceId.value, activeClusterId: clusterEditor.activeClusterId.value,
  activeRefIndex: referenceImage.activeRefIndex.value, refDragMode: referenceImage.refDragMode.value,
  referenceImages: referenceImage.referenceImages.value, refImageObjs: referenceImage.refImageObjs,
  gridSize: gridSize.value, gridLabels: gridLabels.value, routeDashed: routeEditor.routeDashed.value, routeColor: routeEditor.routeColor.value,
  calibrationPoints: referenceImage.calibrationPoints.value, calibrationMode: referenceImage.calibrationMode.value,
  compassVisible: compassVisible.value, scaleBarVisible: scaleBarVisible.value,
  routeDraftPoints: routeEditor.routeDraftPoints.value, isDrawing: isDrawing.value,
  drawingPolygon: drawingPolygon.value, currentPath: currentPath.value,
  mirrorMode: mirrorMode.value,
  mirrorAxis: mirrorAxis.value, mirrorAxisOffset: mirrorAxisOffset.value,
  splitSelectMode: splitSelectMode.value, splitPoints: splitPoints.value,
  clusterBoxStart: clusterEditor.clusterBoxStart.value, clusterBoxEnd: clusterEditor.clusterBoxEnd.value,
  boxSelectStart: boxSelectStart.value, boxSelectEnd: boxSelectEnd.value,
  isBoxSelecting: isBoxSelecting.value, edgeSnapPreview: edgeSnapPreview.value,
  placeRegionMap: renderer.isFastMode() ? EMPTY_REGION_MAP : placeRegionMap.value,
  terrainTypes: provinceEditor.terrainTypes, markerTypes: markerTypeList.value,
  isFastMode: renderer.isFastMode(), viewport: getRenderViewport(),
  screenToWorld: renderer.screenToWorld, zoom: renderer.viewTransform.scale, smartGuides: smartGuides,
  planetHeightBrush,
  terrainCanvasBrush,
  reliefBrush,
}));

// ===== 交互状态机 =====
function isShiftToggleActive(id, type) {
  const t = batchSelection.lastShiftToggle.value;
  return !!(t && t.id === id && t.type === type && Date.now() - t.t < 600);
}

function setPrimarySelection(kind, obj) {
  selectedProvince.value = null; selectedRegion.value = null; selectedMarker.value = null; selectedRoute.value = null; selectedTextLabel.value = null;
  if (kind === 'province') selectedProvince.value = obj;
  else if (kind === 'region') selectedRegion.value = obj;
  else if (kind === 'marker') selectedMarker.value = obj;
  else if (kind === 'route') selectedRoute.value = obj;
  else if (kind === 'textLabel') selectedTextLabel.value = obj;
  else if (kind === 'place') selectedPlaceIds.value = new Set([obj]);
}

const getState = () => ({
  interactionMode: interactionMode.value, isSpacebarDown: isSpacebarDown.value, editMode: editMode.value,
  splitSelectMode: splitSelectMode.value, mergeSelectMode: mergeSelectMode.value,
  refDragMode: referenceImage.refDragMode.value, drawMode: drawMode.value,
  isBoxSelecting: isBoxSelecting.value, boxSelectStart: boxSelectStart.value, boxSelectEnd: boxSelectEnd.value,
  isDrawingActive: isDrawingActive.value, currentPath: currentPath.value,
  clusterBoxStart: clusterEditor.clusterBoxStart.value, clusterBoxEnd: clusterEditor.clusterBoxEnd.value,
  dragObject: dragObject.value, dragRegionAnchor: dragRegionAnchor.value,
  selectedProvince: selectedProvince.value, selectedRegion: selectedRegion.value,
  selectedMarker: selectedMarker.value, selectedRoute: selectedRoute.value,
  selectedTextLabel: selectedTextLabel.value, selectedPlaceIds: selectedPlaceIds.value,
  selectedMarkerType: markerEditor.selectedMarkerType.value, splitPoints: splitPoints.value,
  mergeTargetId: mergeTargetId.value, drawingPolygon: drawingPolygon.value,
  refDragStart: refDragStart.value, refDragStartWorld: refDragStartWorld.value,
  isDraggingPlaces: isDraggingPlaces.value, placesDragStart: placesDragStart.value,
  referenceImage: referenceImage.referenceImage.value, currentMapData: currentMapData.value, places: places.value,
  planetId: props.planet.id, textFontSize: textEditor.textFontSize.value,
  textColor: textEditor.textColor.value, markerTypes: markerTypeList.value, zoom: renderer.viewTransform.scale,
  multiSel: multiSel.value, smartGuidesEnabled: smartGuidesEnabled.value,
  transformDrag: batchSelection.transformDrag.value, isShiftToggled: (id, type) => isShiftToggleActive(id, type),
  hitTestSelectionHandle: (wx, wy) => hitTestModule.hitTestSelectionHandle(wx, wy),
  hitTest: (wx, wy) => hitTestModule.hitTest(wx, wy),
  hitTestVertex: (wx, wy) => hitTestModule.hitTestVertex(wx, wy),
  captureVertexSnapshot, snapPoint, snapDrawPoint, store,
  planetHeightBrush, heightTool: heightTool.value,
  // A3：文化 / 宗教逐格笔刷（交互层 composable；数据层是 store.channelBrush）
  channelBrush: planetChannelBrush,
  terrainCanvasBrush, terrainGridEnabled: terrainGridEnabled.value,
  // P0-1 Relief 笔刷：拖动中绘制层优先用 reliefLiveIcons（含本次新增/擦除的实时效果）
  reliefBrush,
  // P1-1 河流编辑器
  selectedRiver: selectedRiver.value,
  riverDraftPoints: riverDraftPoints.value,
  // 🔴 2026-10-17：**拖动中的笔迹预览**（平滑后）。
  //    此前拖笔画河在画布上**什么都看不到** —— `riverBrushPath` 只进 `riverBrushEnd`
  //    （落库那一刻才用），绘制层读的是 `riverDraftPoints`（描点式那条路）→
  //    用户按住拖了半天，屏幕上一点反应都没有，松手才突然出现一条河。
  //    现在两条路都经 `riverDraftPreview` 进绘制层：拖笔期间看得见、且**画的就是最终形状**
  //    （`smoothWhileDrawing` 只平滑尾部窗口，与落库同一份 Chaikin）。
  riverDraftPreview: riverDraftPreview.value,
  riverDrag: riverDrag.value,
  hitRiverPoint,
  beginRiverDrag,
  moveRiverNode,
  endRiverDrag,
});

const interactions = createPlanetInteractions(getState, {
  setVertexDrag(kind, snapshot) { vertexDragKind.value = kind; vertexDragOld.value = snapshot; },
  clearVertexDrag() { vertexDragKind.value = null; vertexDragOld.value = null; },
  setRefDragStart(start, world) { refDragStart.value = start; refDragStartWorld.value = world; },
  clearRefDragStart() { refDragStart.value = null; },
  startDrawing(p) { isDrawingActive.value = true; currentPath.value = [p]; },
  clearDrawing() { isDrawingActive.value = false; edgeSnapPreview.value = null; currentPath.value = []; },
  setClusterBox(p) { clusterEditor.clusterBoxStart.value = { ...p }; clusterEditor.clusterBoxEnd.value = { ...p }; },
  setClusterBoxEnd(p) { clusterEditor.clusterBoxEnd.value = { ...p }; },
  startBoxSelect(p) { isBoxSelecting.value = true; boxSelectStart.value = { ...p }; boxSelectEnd.value = { ...p }; },
  setBoxSelectEnd(p) { boxSelectEnd.value = { ...p }; },
  clearBoxSelect() { isBoxSelecting.value = false; boxSelectStart.value = null; boxSelectEnd.value = null; },
  setMoveObject(obj) { dragObject.value = obj; },
  setDragRegionAnchor(p) { dragRegionAnchor.value = p; },
  clearMoveObject() { dragObject.value = null; dragRegionAnchor.value = null; },
  selectOnly(kind, obj) { multiSel.value = []; setPrimarySelection(kind, obj); },
  selectOnlyKeepGroup(kind, obj) { setPrimarySelection(kind, obj); },
  shiftSelect(kind, obj) {
    const idx = multiSel.value.findIndex(m => m.type === kind && m.id === obj.id);
    if (idx >= 0) multiSel.value = multiSel.value.filter((_, i) => i !== idx);
    else multiSel.value = [...multiSel.value, { type: kind, id: obj.id }];
    batchSelection.lastShiftToggle.value = { type: kind, id: obj.id, t: Date.now() };
    setPrimarySelection(kind, obj);
  },
  isShiftToggled(id, type) { const t = batchSelection.lastShiftToggle.value; return !!(t && t.id === id && t.type === type && Date.now() - t.t < 600); },
  beginMultiObjectDrag(start) {
    const members = [];
    multiSel.value.forEach(m => {
      const obj = m.type === 'marker' ? currentMapData.value?.markers?.find(o => o.id === m.id) : currentMapData.value?.textLabels?.find(o => o.id === m.id);
      if (obj) members.push({ type: m.type, id: m.id, obj, old: { x: obj.x, y: obj.y } });
    });
    if (members.length === 0) return;
    dragObject.value = { type: 'multi', start: { ...start }, members };
  },
  setSmartGuides(guides) { smartGuides.value = guides; },
  clearSmartGuides() { smartGuides.value = []; },
  setSelectedPlaces(set) { selectedPlaceIds.value = set; },
  startPlacesDrag(start, ids) { isDraggingPlaces.value = true; placesDragStart.value = { ...start }; if (ids.length > 1) store.beginMultiNodePositionCapture(ids); else store.beginNodePositionCapture(ids[0]); },
  setPlacesDragStart(p) { placesDragStart.value = { ...p }; },
  endPlacesDrag() { isDraggingPlaces.value = false; placesDragStart.value = null; if (selectedPlaceIds.value.size > 1) store.endMultiNodePositionCapture(); else selectedPlaceIds.value.forEach(id => store.endNodePositionCapture(id)); emit('dirty', true); },
  commitMove() {
    const obj = dragObject.value;
    if (!obj) return;
    if (obj.type === 'marker') store.updateMarker(props.planet.id, obj.id, { x: obj.marker.x, y: obj.marker.y }, obj.old);
    else if (obj.type === 'textLabel') store.updateTextLabel(props.planet.id, obj.id, { x: obj.label.x, y: obj.label.y }, obj.old);
    else if (obj.type === 'multi') {
      const entries = obj.members.filter(m => m.obj.x !== m.old.x || m.obj.y !== m.old.y).map(m => ({ kind: m.type, id: m.id, updates: { x: m.obj.x, y: m.obj.y }, old: { x: m.old.x, y: m.old.y } }));
      if (entries.length > 0) store.batchUpdateMapObjects(props.planet.id, entries);
    } else if (obj.type === 'region') store.updateRegion(props.planet.id, obj.id, { points: obj.region.points.map(p => ({ ...p })) }, { points: obj.old });
    dragObject.value = null; dragRegionAnchor.value = null; emit('dirty', true);
  },
  setTransformDrag(info) { batchSelection.transformDrag.value = info; },
  commitTransform() {
    const info = batchSelection.transformDrag.value; batchSelection.transformDrag.value = null;
    if (!info) return;
    const list = info.kind === 'marker' ? currentMapData.value?.markers : currentMapData.value?.textLabels;
    const target = list?.find(o => o.id === info.id);
    if (!target) return;
    const updates = {}; const newRotation = target.rotation || 0; const newScale = target.scale || 1;
    if (newRotation !== info.old.rotation) updates.rotation = newRotation;
    if (newScale !== info.old.scale) updates.scale = newScale;
    if (Object.keys(updates).length === 0) return;
    const oldSnapshot = { rotation: info.old.rotation, scale: info.old.scale };
    if (info.kind === 'marker') store.updateMarker(props.planet.id, info.id, updates, oldSnapshot);
    else store.updateTextLabel(props.planet.id, info.id, updates, oldSnapshot);
    emit('dirty', true);
  },
  commitVertexDrag() {
    if (vertexDragOld.value) {
      const { kind, id, points } = vertexDragOld.value;
      const target = kind === 'route' ? selectedRoute.value : (kind === 'region' ? selectedRegion.value : selectedProvince.value);
      if (target?.points) {
        const newPoints = target.points.map(p => ({ ...p }));
        if (kind === 'province') store.updateTerrainPolygon(props.planet.id, id, { points: newPoints }, { points });
        else if (kind === 'region') store.updateRegion(props.planet.id, id, { points: newPoints }, { points });
        else if (kind === 'route') store.updateRoute(props.planet.id, id, { points: newPoints }, { points });
        emit('dirty', true);
      }
    }
    vertexDragKind.value = null; vertexDragOld.value = null;
  },
  finishDraw() { finishDrawing(); },
  finishTerrainBrush() { terrainCanvasBrush.endTerrainBrush(); },
  clearTerrainBrush() { terrainCanvasBrush.clearTerrainBrush(); },
  endHeightStroke() { planetHeightBrush.endHeightStroke(); },
  finishCluster(wx, wy) { clusterEditor.finishClusterBox(wx, wy); },
  setSplitPoint(p) { splitPoints.value = [p]; },
  doSplit(pA, pB) { provinceSplitMerge.performSplit(pA, pB, selectedProvince); },
  doMerge(idA, idB) { provinceSplitMerge.performMerge(idA, idB, selectedProvince); },
  setStatus(msg) { exportStatus.value = msg; },
  clusterClick(wx, wy) { clusterEditor.handleClusterCanvasClick(wx, wy); },
  routeClick(wx, wy) { handleRouteClick(wx, wy); },
  pointClick(wx, wy, mode) { handlePointClick(wx, wy, mode); },
  addTextLabel(label) { store.addTextLabel(props.planet.id, label); selectedTextLabel.value = label; emit('dirty', true); renderer.requestRender(); },
  addMarker(marker) { store.addMarker(props.planet.id, marker); selectedMarker.value = marker; emit('dirty', true); renderer.requestRender(); },
  emitSelectNode(node) { emit('select-node', node); },
  requestRender() { renderer.requestRender(); },
});

// P2-3 脏矩形：笔刷拖动期间只重绘受影响区域（全画布兜底见 utils/dirtyRect.js）
// 只给 PlanetMap 开：它是笔刷主场，AreaMap/InteriorView 场景小、改动风险大于收益
const planetDirtyTracker = new DirtyRectTracker({ marginPx: 3 });

const renderer = useCanvasRenderer(canvas, {
  dirtyTracker: planetDirtyTracker,
  onRender,
  onHitTest: (wx, wy) => hitTestModule.hitTest(wx, wy),
  onPointerMove: (wx, wy) => {
    setStatusThrottled({ mouseWorld: { x: wx, y: wy }, zoom: renderer.viewTransform.scale * 100 });
    // R4 自动寻路：已设起点时实时预览直线（真实路径在第二次点击时算）
    if (autoRoadEnabled.value && roadStart.value && interactionMode.value === 'route') {
      routeEditor.routeDraftPoints.value = [roadStart.value, { x: wx, y: wy }];
      renderer.requestRender();
    }
    // 笔刷光标预览（世界坐标）：让用户看到实际会涂到哪里
    const hoverMode = isSpacebarDown.value ? 'pan' : interactionMode.value;
    if (editMode.value && hoverMode === 'height') {
      planetHeightBrush.updateBrushPreview(wx, wy);
      if (terrainCanvasBrush.terrainBrushPreview.value) terrainCanvasBrush.clearBrushPreview();
      renderer.requestRender();
    } else if (editMode.value && hoverMode === 'terrain') {
      terrainCanvasBrush.updateBrushPreview(wx, wy);
      if (planetHeightBrush.brushPreview.value) planetHeightBrush.clearBrushPreview();
      renderer.requestRender();
    } else {
      if (planetHeightBrush.brushPreview.value) planetHeightBrush.clearBrushPreview();
      if (terrainCanvasBrush.terrainBrushPreview.value) terrainCanvasBrush.clearBrushPreview();
    }
  },
  onHover: (hit, wx, wy) => {
    cursorCoord.value = { x: Math.round(wx), y: Math.round(wy), visible: true };
    setStatusThrottled({ selectionCount: selectedPlaceIds.value.size });
    hoveredNode.value = hit?.type === 'place' ? hit.node : null;
    updateHoverTip(hit);
    const hoverMode = isSpacebarDown.value ? 'pan' : interactionMode.value;
    if (hoverMode === 'move') {
      const movable = hit && (hit.type === 'place' || hit.type === 'marker' || hit.type === 'textLabel' || hit.type === 'region');
      renderer.setCursorOverride(movable ? 'move' : null);
    } else { renderer.setCursorOverride(null); }
    if (editMode.value && (selectedProvince.value || selectedRegion.value || selectedRoute.value)) {
      const vHit = hitTestModule.hitTestVertex(wx, wy);
      hoveredVertex.value = vHit ? { vertexIndex: vHit.vertexIndex } : null;
    } else { hoveredVertex.value = null; }
  },
  onClick: (hit, wx, wy) => {
    if (referenceImage.refDragMode.value && referenceImage.referenceImage.value && !referenceImage.referenceImage.value.locked) return;
    if (referenceImage.calibrationMode.value && referenceImage.handleCalibrationClick(wx, wy)) return;
    // R4：自动寻路 / 智能聚落（在通用命中分发之前拦截，二者都是“点画布做事”的工具）
    if (editMode.value && !isSpacebarDown.value) {
      if (interactionMode.value === 'route' && autoRoadEnabled.value) { handleAutoRoadClick(wx, wy); return; }
      if (interactionMode.value === 'river') { handleRiverClick(wx, wy); return; }
      if (interactionMode.value === 'settle') { handleSmartSettle(wx, wy); return; }
    }
    interactions.handleCanvasClick(hit, wx, wy);
  },
  onDblClick: (hit, wx, wy) => {
    if (interactionMode.value === 'route') { finishRouteDraft(); roadStart.value = null; return; }
    if (interactionMode.value === 'river') { finishRiverDraft(); return; }
    if ((interactionMode.value === 'draw' || interactionMode.value === 'region') && !drawMode.value && drawingPolygon.value) { finishPointDrawing(); return; }
    if (hit?.type === 'textLabel' && hit.label) { selectedTextLabel.value = hit.label; startInlineTextEdit(hit.label); return; }
    if (hit?.type === 'place' && hit.node) { store.selectArea(hit.node); }
  },
  onContextMenu: (wx, wy) => {
    // P0-1：地貌笔刷模式下右键 = 擦除，不弹菜单
    if (interactionMode.value === 'relief' && editMode.value) return;
    if (interactionMode.value === 'river') {
      if (cancelRiverDraft()) return;               // 描点中 → 取消描点
      if (selectedRiver.value) { deleteSelectedRiver(); return; }  // 已选中 → 删除整条
      return;
    }
    if (interactionMode.value === 'route') { cancelRouteDraft(); roadStart.value = null; return; }
    if ((interactionMode.value === 'draw' || interactionMode.value === 'region') && drawingPolygon.value) { drawingPolygon.value = null; renderer.requestRender(); return; }
    if (!editMode.value) return;
    const hit = hitTestModule.hitTest(wx, wy);
    const items = [];
    if (hit?.type === 'place') {
      const place = hit.node; const isDraft = !place.sourcePath;
      if (isDraft) {
        items.push({ key: 'ctx-place-create-note', label: store.isReadOnly ? '创建 Obsidian 笔记（只读：打开项目后可编辑）' : '创建 Obsidian 笔记', icon: 'file-text', disabled: store.isReadOnly, action: async () => {
          const gate = guardWrite('创建 Obsidian 笔记');
          if (!gate.ok) return;
          const result = await window.sitianAPI.createObsidianNote({ name: place.name, layer: place.layer, parentId: place.parentId, parentName: (store.nodes.find((x) => x && x.id === place.parentId) || {}).name || '', tags: place.tags || [], content: `# ${place.name}\n\n` });
          if (result?.success) { store.updateNode(place.id, { sourcePath: result.path }); emit('dirty', true); renderer.requestRender(); } else if (result?.error) { console.error('创建笔记失败:', result.error); }
        } });
        items.push({ separator: true });
      }
    }
    if (hit?.type === 'marker') {
      const m = hit.marker;
      items.push({ key: 'ctx-marker-edit', label: '编辑标记', icon: 'pencil', action: () => { multiSel.value = []; setPrimarySelection('marker', m); } });
      items.push({ key: 'ctx-marker-copy', label: '复制标记', icon: 'clipboard', action: () => { setClipboard('markers', [m], 'planet'); } });
      items.push({ key: 'ctx-marker-del', label: '删除标记', icon: 'trash', danger: true, action: () => { if (!confirm(`确定删除标记“${m.name || '未命名'}”吗？`)) return; store.removeMarker(props.planet.id, m.id); if (selectedMarker.value?.id === m.id) selectedMarker.value = null; emit('dirty', true); renderer.requestRender(); } });
    } else if (hit?.type === 'textLabel') {
      const l = hit.label;
      items.push({ key: 'ctx-text-edit', label: '编辑文本', icon: 'pencil', action: () => { multiSel.value = []; setPrimarySelection('textLabel', l); startInlineTextEdit(l); } });
      items.push({ key: 'ctx-text-copy', label: '复制文本', icon: 'clipboard', action: () => { setClipboard('textLabels', [l], 'planet'); } });
      items.push({ key: 'ctx-text-del', label: '删除文本', icon: 'trash', danger: true, action: () => { if (!confirm(`确定删除文本“${l.text || l.name || '未命名'}”吗？`)) return; store.removeTextLabel(props.planet.id, l.id); if (selectedTextLabel.value?.id === l.id) selectedTextLabel.value = null; emit('dirty', true); renderer.requestRender(); } });
    } else if (!hit) {
      const clip = getClipboard();
      if (clip && ['markers', 'textLabels', 'planetObjects'].includes(clip.kind)) { items.push({ key: 'ctx-paste', label: '粘贴', icon: 'clipboard', action: () => pasteClipboard() }); }
      // 🔴 在这里新建地点（2026-11-24）：用户报怨"想加个地点用来测试都没地方加"——
      //    此前唯一的入口是**项目面板 → + 新建实体**，而人的心智是"我看着这块地方就想在这儿放个点"。
      //    这里把**右键处的世界坐标**一起带进创建对话框（省掉再去手填坐标），
      //    父级默认当前行星（地点的自然归属）。不写盘、不进 undo —— 只是打开对话框；
      //    真正的创建仍走 store.createEntity（一条 undo + 自动保存），与面板入口完全同一条路。
      items.push({ separator: true });
      items.push({
        key: 'ctx-place-new-here',
        label: store.isReadOnly ? '在这里新建地点（只读：先打开项目）' : '在这里新建地点…',
        icon: 'map-pin',
        disabled: store.isReadOnly,
        action: () => {
          newPlaceHere.value = {
            x: Math.round(wx),
            y: Math.round(wy),
            parentId: props.planet?.id || '',
            layer: 'location',
          };
          newPlaceOpen.value = true;
        },
      });
    }
    if (!items.length) return;
    const vt = renderer.viewTransform; const cvs = canvas.value; if (!cvs) return;
    ctxMenu.open(items, { x: wx * vt.scale + vt.x + cvs.clientWidth / 2, y: wy * vt.scale + vt.y + cvs.clientHeight / 2 }, cvs.parentElement);
  },
  // 🔴 2026-10-16（画河保底）：河流模式的**拖笔收点**包在既有 interactions 回调外面。
  //    顺序很关键（读 `useCanvasRenderer` 确认过）：
  //      onDragStart → onDragMove* → onDragEnd →（位移足够时抑制）onClick
  //    所以在 onDragEnd 里决定"这是画河还是点击"，并把结果留在 `riverBrushDrawn` 给 onClick 看。
  onDragStart: (wx, wy, button, shiftKey, ctrlKey, panTry) => {
    const r = interactions.onDragStart(wx, wy, button, shiftKey, ctrlKey, panTry);
    // 只在"左键 + 河流模式 + 可编辑 + 没拖到节点"时接笔刷（拖节点优先，见 interactions 内部）
    if (button === 0 && editMode.value && interactionMode.value === 'river' && !riverDrag.value) {
      riverBrushStart(wx, wy);
    }
    return r;
  },
  onDragMove: (wx, wy, dragInfo) => {
    if (riverBrushPath.value.length) riverBrushMove(wx, wy);
    return interactions.onDragMove(wx, wy, dragInfo);
  },
  onDragEnd: (wx, wy, dragInfo) => {
    if (riverBrushPath.value.length) riverBrushEnd();
    return interactions.onDragEnd(wx, wy, dragInfo);
  },
  onWheel: (e, newScale) => { zoomOnWheel(newScale); },
  drawMode, currentPath, interactionMode, isSpacebarDown,
});

/**
 * A6（2026-10-29）：行星“生成地形”应用后的收口。
 * 三件事，缺一件用户都会以为"没生效"：
 *   ① 着色档切到**海拔**（不切就还是群系矢量图，看不出地形来了）；
 *   ② 把回执原样打到状态行（保留了几格手绘、含多少山脉/裂谷 —— store 已经写好了）；
 *   ③ 强制整帧重画（高度图换了引用，脏矩形猜不到）。
 */
function onTerrainGenerated(r) {
  terrainGenOpen.value = false;
  fmgOpen.value = false;
  exportStatus.value = (r && r.message) ? String(r.message) : '地形已生成';
  heightmapRasterKind.value = 'height';
  if (typeof renderer?.markFullRedraw === 'function') renderer.markFullRedraw();
  renderer?.requestRender();
  emit('dirty', true);
}

// ===== 其他 composables（需要 renderer）=====
const routeEditor = useRouteEditor({ store, props, emit, selectedRoute, renderer });
const referenceImage = useReferenceImage({ store, props, emit, renderer, currentMapData });
const clusterEditor = useClusterEditor({ store, props, emit, renderer, places, interactionMode });
const batchSelection = useBatchSelection({ store, props, emit, renderer, currentMapData, exportStatus });

// ===== 快照面板 composable =====
const snapshotPanel = useSnapshotPanel({ store, props, emit, renderer, currentMapData });

// ===== 面板管理 composable =====
const panelManager = usePanelManager({
  panelsStore, clusterEditor, objectPanelOpen,
  snapshotPanelOpen: snapshotPanel.snapshotPanelOpen,
  referenceImage, renderer,
});

// ===== 对象面板 composable =====
const objectPanel = useObjectPanel({
  store, props, emit, renderer, drawing, currentMapData,
  selectedProvince, selectedRegion, selectedMarker, selectedRoute, selectedTextLabel,
});

// ===== 批量排列 composable =====
const batchArrange = useBatchArrange({ store, props, emit, renderer, currentMapData, batchSelection });

// ===== 省份拆分合并 composable =====
const provinceSplitMerge = useProvinceSplitMerge({ store, props, emit, renderer, currentMapData, exportStatus });

// ===== 高度图笔刷 composable =====
const planetHeightBrush = usePlanetHeightBrush({ store, renderer, currentMapData });

// ===== A3（2026-10-08）文化 / 宗教逐格笔刷 =====
// 与高度笔刷并列的一支：数据层在 `store/geodataModules/channelBrush.js`（抬手 diff），
// 这里只负责半径/硬度/当前值/预览/吸管。`onStatus` 复用组件的状态栏提示。
const planetChannelBrush = usePlanetChannelBrush({
  store, renderer, currentMapData,
  onStatus: (text) => setStatus({ toolLabel: text }),
  previewSink: planetHeightBrush,     // 预览圈复用高度笔刷那条渲染通道
});

/** 当前模式下要显示的下拉选项（`<select>` 的 v-model 落在 composable 的 valueByChannel 上，
 *  所以用 :value + @change 而不是 v-model —— 嵌套 ref 直接 v-model 绑不到） */
const channelOptions = computed(() => (
  interactionMode.value === 'religion' ? planetChannelBrush.religionOptions.value
    : planetChannelBrush.cultureOptions.value
));

function onChannelValueChange(e) {
  const v = e.target.value;
  if (interactionMode.value === 'religion') planetChannelBrush.setValue('religion', v);
  else planetChannelBrush.setValue('culture', v);
  renderer.requestRender();
}

// ===== 画布地形笔刷 composable =====
// `getWorldBounds` 让涂色网格的范围能覆盖**整张地图**（地形/区域/路线/标记/文本/地点坐标），
// 否则地图上会留下“看得见却涂不上”的真空区（详见 useTerrainCanvasBrush 的 targetGeometry）
const terrainCanvasBrush = useTerrainCanvasBrush({
  store, props, renderer, canvas,
  getWorldBounds: () => worldBounds.value,
});

// ===== P0-1 地貌图标笔刷 composable =====
const reliefBrush = useReliefBrush({ store, currentMapData, renderer });

// 笔刷类工具的**统一滚轮契约**（A6）—— 与剧本视图（`ScenarioMap.onWheel`）对齐：
//   · 滚轮 = 笔刷半径 / 大小
//   · Shift + 滚轮 = 强度 / 硬度
//   · **上滚增大**（`deltaY < 0`）
// 必须用捕获阶段（模板上的 `@wheel.capture`）拦截，否则同一次滚轮会**同时**触发画布缩放。
// 范围与步进取各笔刷**滑块自身的 min/max/step**（不另立一套数字，避免"滚轮能调出滑块调不出的值"）。
function onWrapperWheel(e) {
  if (!editMode.value) return;
  // 🔴 Ctrl/⌘ + 滚轮 = **画布缩放**（画笔模式也放行），必须在下面各分支 preventDefault 之前返回。
  //    原来滚轮在 height/terrain/culture/religion/relief 五个模式里被彻底吃掉（preventDefault +
  //    stopPropagation，且没有修饰键分支）→ 一进画笔就再也缩放不了图（2026-10-09 暮雨实测：
  //    “鼠标滚轮锁死只能调画笔半径”）。“滚轮=半径”仍是默认手感，这里只是补一个逃生口。
  if (e.ctrlKey || e.metaKey) return;
  const up = e.deltaY < 0;
  const d = up ? 1 : -1;
  const mode = interactionMode.value;

  const clampStep = (v, step, min, max) => Math.min(max, Math.max(min, v + d * step));

  if (mode === 'height') {
    e.preventDefault();
    e.stopPropagation();
    const b = planetHeightBrush;
    if (e.shiftKey) {
      b.brushStrength.value = +clampStep(b.brushStrength.value, 0.5, 0.5, 10).toFixed(2);
      setStatus({ toolLabel: `高度笔刷 · 强度 ${b.brushStrength.value}` });
    } else {
      b.brushRadius.value = clampStep(b.brushRadius.value, 10, 20, 300);
      setStatus({ toolLabel: `高度笔刷 · 半径 ${b.brushRadius.value}` });
    }
    renderer.requestRender();
    return;
  }

  if (mode === 'terrain') {
    e.preventDefault();
    e.stopPropagation();
    if (e.shiftKey) {
      terrainBrushHardness.value = +clampStep(terrainBrushHardness.value, 0.05, 0, 1).toFixed(2);
      setStatus({ toolLabel: `地形笔刷 · 硬度 ${terrainBrushHardness.value}` });
    } else {
      terrainBrushSize.value = clampStep(terrainBrushSize.value, 1, 1, 30);
      setStatus({ toolLabel: `地形笔刷 · 大小 ${terrainBrushSize.value} 格` });
    }
    renderer.requestRender();
    return;
  }

  // A3：文化 / 宗教笔刷（与高度笔刷同一手感：滚轮 = 半径，Shift+滚轮 = 硬度）
  if (mode === 'culture' || mode === 'religion') {
    e.preventDefault();
    e.stopPropagation();
    const b = planetChannelBrush;
    const label = mode === 'culture' ? '文化笔刷' : '宗教笔刷';
    if (e.shiftKey) {
      b.brushHardness.value = +clampStep(b.brushHardness.value, 0.05, 0, 0.9).toFixed(2);
      setStatus({ toolLabel: `${label} · 硬度 ${b.brushHardness.value}` });
    } else {
      b.brushRadius.value = clampStep(b.brushRadius.value, 10, 20, 300);
      setStatus({ toolLabel: `${label} · 半径 ${b.brushRadius.value}` });
    }
    renderer.requestRender();
    return;
  }

  if (mode === 'relief') {
    e.preventDefault();
    e.stopPropagation();
    const spacing = reliefBrush.adjustSpacing(up ? -1 : 1);
    setStatus({ toolLabel: `地貌笔刷 · 间距 ${spacing}` });
    renderer.requestRender();
    return;
  }
  // 其余模式（pan/move/draw/region/marker/route/settle/text/cluster/river/political）不拦截：
  // 滚轮留给画布缩放 —— 与从前一致。
}

// R 切换地貌笔刷（Shift+R 留给河流编辑器）；Esc 取消当前笔迹
function onReliefKeydown(e) {
  if (!editMode.value || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  if (e.shiftKey && (e.key === 'R' || e.key === 'r')) {
    // P1-1 河流模式
    setInteractionMode('river');
    riverDraftPoints.value = [];
    setStatus({ toolLabel: '河流模式：连续点击描点 → 双击完成（自动从高到低流向）' });
    e.preventDefault();
  } else if (e.shiftKey && (e.key === 'J' || e.key === 'j')) {
    // P1-2 道路模式：路线工具 + 自动寻路（沿等高线 A*），Shift+J 一键进入
    setInteractionMode('route');
    autoRoadEnabled.value = true;
    roadStart.value = null;
    setStatus({ toolLabel: `道路模式（${(ROAD_STYLES[roadStyle.value] || {}).label || '道路'}）：点起点 → 点终点沿等高线生成` });
    e.preventDefault();
  } else if ((e.key === 'r' || e.key === 'R') && !e.shiftKey) {
    setInteractionMode(interactionMode.value === 'relief' ? 'pan' : 'relief');
    e.preventDefault();
  } else if (e.shiftKey && (e.key === 'C' || e.key === 'c')) {
    // A3：文化笔刷（与 Shift+R 河流 / Shift+J 道路同一套"Shift 直达"约定）
    setInteractionMode('culture');
    e.preventDefault();
  } else if (e.shiftKey && (e.key === 'G' || e.key === 'g')) {
    setInteractionMode('religion');
    e.preventDefault();
  } else if (e.key === 'Escape' && reliefBrush.isReliefBrushing.value) {
    reliefBrush.cancelStroke();
    renderer.requestRender();
    e.preventDefault();
  }
}

// ===== 自动区域 composable =====
const autoRegionsMgr = useAutoRegions({ store, props, emit, renderer, currentMapData });

// ===== 缩放控件 composable =====
const zoomControls = useZoomControls({ renderer });

// ===== 标尺 composable =====
const ruler = useRuler({ renderer, canvas });

// ===== 内联编辑 composable =====
const inlineEditMgr = useInlineEdit({ store, props, emit, renderer, currentMapData, canvas });

// ===== 定位高亮 composable =====
const focusHighlight = useFocusHighlight({ renderer });

// ===== 全图导出 composable =====
const fullMapExport = useFullMapExport({
  store, props, emit, renderer, currentMapData, layers,
  drawing, referenceImage, places, provinceEditor, markerEditor, lodRef, ruler,
  // M2/A2 第二步：导出与画布读**同一份**地形表示判定，否则“导出图 ≠ 画布”会再次分叉
  terrainRep, heightmapRasterKind,
});

// ===== 解构 composables 到组件作用域 =====
const { zoomBy, applyZoom, onWheel: zoomOnWheel, onZoomSlider } = zoomControls;
const rulerVisible = ruler.rulerVisible;
const compassVisible = ruler.compassVisible;
const scaleBarVisible = ruler.scaleBarVisible;
const hTicks = ruler.hTicks;
const vTicks = ruler.vTicks;
const { inlineEdit, inlineEditInput, startInlineTextEdit, commitInlineEdit, cancelInlineEdit } = inlineEditMgr;
const focusHighlightNode = focusHighlight.focusHighlightNode;
const snapshotPanelOpen = snapshotPanel.snapshotPanelOpen;
const mapSnapshots = snapshotPanel.mapSnapshots;
const saveStatus = snapshotPanel.saveStatus;
const saveStatusKind = snapshotPanel.saveStatusKind;
const { takeSnapshot, restoreSnapshot, removeSnapshot } = snapshotPanel;
const autoRegions = autoRegionsMgr.autoRegions;
const fogMode = autoRegionsMgr.fogMode;
const placeRegionMap = autoRegionsMgr.placeRegionMap;
const { adoptAutoRegions, regenerateAutoRegions } = autoRegionsMgr;
const terrainBrushSize = terrainCanvasBrush.terrainBrushSize;
const terrainBrushHardness = terrainCanvasBrush.terrainBrushHardness;
const terrainBrushType = terrainCanvasBrush.terrainBrushType;
const isTerrainBrushing = terrainCanvasBrush.isTerrainBrushing;
const terrainGridEnabled = terrainCanvasBrush.terrainGridEnabled;
const cellWorldSize = terrainCanvasBrush.cellWorldSize;
const TERRAIN_TYPES = terrainCanvasBrush.TERRAIN_TYPES;
const splitSelectMode = provinceSplitMerge.splitSelectMode;
const splitPoints = provinceSplitMerge.splitPoints;
const mergeSelectMode = provinceSplitMerge.mergeSelectMode;
const mergeTargetId = provinceSplitMerge.mergeTargetId;
const { startSplitMode, startMergeMode } = provinceSplitMerge;
const arrangeDialogOpen = batchArrange.arrangeDialogOpen;
const arrangeMode = batchArrange.arrangeMode;
const arrangeCols = batchArrange.arrangeCols;
const arrangeSpacing = batchArrange.arrangeSpacing;
const reparentDialogOpen = batchArrange.reparentDialogOpen;
const reparentTargetId = batchArrange.reparentTargetId;
const reparentCandidates = batchArrange.reparentCandidates;
const { openArrangeDialog, confirmArrange, alignSelected, distributeSelected, openReparentDialog, confirmReparent, getSelectedPlaceItems } = batchArrange;
const { openPlanetPanel } = panelManager;
const { focusObject, renameObject, deleteObject } = objectPanel;
const { exportFullMapPNG, exportFullMapSVG, buildFullMapSVG } = fullMapExport;

// ===== 批量选择短名委托（tests、模板与 getState 使用的旧顶层名）=====
const multiSel = batchSelection.multiSel;
const smartGuides = batchSelection.smartGuides;
const smartGuidesEnabled = batchSelection.smartGuidesEnabled;
const batchApply = batchSelection.batchApply;
const alignMultiSel = batchSelection.alignMultiSel;
const distributeMultiSel = batchSelection.distributeMultiSel;
const batchPanelVisible = batchSelection.batchPanelVisible;
const multiSelObjs = batchSelection.multiSelObjs;
const multiMarkers = batchSelection.multiMarkers;
const multiLabels = batchSelection.multiLabels;
// 拆分/合并：包一层默认注入 selectedProvince（旧签名 performSplit(pA, pB) 的兼容形态）
const performSplit = (pA, pB) => provinceSplitMerge.performSplit(pA, pB, selectedProvince);
const performMerge = (idA, idB) => provinceSplitMerge.performMerge(idA, idB, selectedProvince);
const terrainTypes = provinceEditor.terrainTypes;

// ===== 编辑器 ref 成员顶层解构（陷阱 #54：setupState 嵌套 ref 不自动解包 =====
// 模板中 clusterEditor.editingClusterName 这类嵌套 ref 拿到的是 Ref 壳（恒真/恒 undefined），
// 曾导致簇编辑对话框永久挂载锁死全屏、v-model 显示 [object Object]。
// 顶层解构后模板自动解包，v-model 赋值也回到正常 ref 语义。
const clusterEditorOpen = clusterEditor.clusterEditorOpen;
const editingCluster = clusterEditor.editingCluster;
const editingClusterName = clusterEditor.editingClusterName;
const editingClusterColor = clusterEditor.editingClusterColor;
const clusterPanelOpen = clusterEditor.clusterPanelOpen;
const activeClusterId = clusterEditor.activeClusterId;
const hoverMemberId = clusterEditor.hoverMemberId;
const clusterSelectMode = clusterEditor.clusterSelectMode;
const { saveCluster, enterClusterMode, focusCluster, toggleClusterCollapse, openClusterEditor, disbandCluster, selectClusterMember } = clusterEditor;
// 省份/区域/标记/路线/文本编辑器同类隐患统一解构
const editingName = provinceEditor.editingName;
const editingDescription = provinceEditor.editingDescription;
const { updateProvinceName, updateProvinceDescription, updateTerrainType, updateTerrainField } = provinceEditor;
const editingRegionName = regionEditor.editingRegionName;
const editingRegionDescription = regionEditor.editingRegionDescription;
const { updateRegionName, updateRegionColor, updateRegionDescription } = regionEditor;
const editingMarkerName = markerEditor.editingMarkerName;
const editingMarkerDesc = markerEditor.editingMarkerDesc;
const editingMarkerIcon = markerEditor.editingMarkerIcon;
const selectedMarkerType = markerEditor.selectedMarkerType;
const { updateMarkerName, updateMarkerType, updateMarkerIcon, updateMarkerColor, updateMarkerDesc } = markerEditor;
const editingRouteName = routeEditor.editingRouteName;
const editingRouteLabel = routeEditor.editingRouteLabel;
const editingRouteDesc = routeEditor.editingRouteDesc;
const editingRouteOffsetX = routeEditor.editingRouteOffsetX;
const editingRouteOffsetY = routeEditor.editingRouteOffsetY;
const routeColor = routeEditor.routeColor;
const routeDashed = routeEditor.routeDashed;
const { updateRouteName, updateRouteLabel, updateRouteDesc, updateRouteColor, updateRouteOffset, updateRouteDashed, resetRouteOffset } = routeEditor;
const editingTextContent = textEditor.editingTextContent;
const textFontSize = textEditor.textFontSize;
const textColor = textEditor.textColor;
const { updateTextContent, updateTextFontSize, updateTextColor } = textEditor;
// 参考图面板（referenceImage 同名嵌套引用丑陋且踩同一陷阱，全部顶层化）
const showRefImagePanel = referenceImage.showRefImagePanel;
const refImageLoading = referenceImage.refImageLoading;
const refDragMode = referenceImage.refDragMode;
const showExtraLayers = referenceImage.showExtraLayers;
const refOpacity = referenceImage.refOpacity;
const refScale = referenceImage.refScale;
const activeRefIndex = referenceImage.activeRefIndex;
const referenceImages = referenceImage.referenceImages;
const activeRefImage = referenceImage.referenceImage;
const calibrationMode = referenceImage.calibrationMode;
const calibrationPoints = referenceImage.calibrationPoints;
const calibrationDist = referenceImage.calibrationDist;
const { importReferenceImage, updateRefOpacity, updateRefScale, rotateRefImage, flipRefImageH, removeRefListItem, removeReferenceImage, toggleRefLocked, startCalibration } = referenceImage;

// ===== 键盘快捷键 composable =====
const keyboardShortcuts = useKeyboardShortcuts({
  store, props, emit, renderer,
  selectedProvince, selectedMarker, selectedTextLabel,
  exportStatus, splitSelectMode, mergeSelectMode, editMode,
  copySelection, pasteClipboard, deleteSelected,
});

// ===== 网格吸附 =====
function snapPoint(p) { if (!gridSnapEnabled.value || keyboardShortcuts.isSnapCtrlHeld()) return p; const g = gridSize.value; return { x: Math.round(p.x / g) * g, y: Math.round(p.y / g) * g }; }

function closestPointOnSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1; const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return { x: x1, y: y1 };
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq; t = Math.max(0, Math.min(1, t));
  return { x: x1 + t * dx, y: y1 + t * dy };
}

function snapToNearestEdge(p, threshold = 12) {
  if (!snapEnabled.value) return p;
  const terrain = currentMapData.value?.terrain || []; let best = null; let bestDist = threshold;
  for (const poly of terrain) { const pts = poly.points || []; if (pts.length < 2) continue; for (let i = 0; i < pts.length; i++) { const a = pts[i]; const b = pts[(i + 1) % pts.length]; const cp = closestPointOnSegment(p.x, p.y, a.x, a.y, b.x, b.y); const d = Math.hypot(cp.x - p.x, cp.y - p.y); if (d < bestDist) { bestDist = d; best = cp; } } }
  return best || p;
}

function snapDrawPoint(p) { const edge = snapToNearestEdge(p); if (edge !== p) { edgeSnapPreview.value = edge; return edge; } edgeSnapPreview.value = null; return snapPoint(p); }

// ===== 对称绘制 =====
// 镜像数学在 `utils/geometry.mirrorPointAcross`（**唯一实现**）：绘图层
// （composables/planetDrawing.js 的镜像预览）也直接用它 —— 此前绘图层引的是本文件里这个名字，
// 而它在那个模块的作用域之外（未声明标识符）。这里只保留“组件态 → 纯函数参数”的适配。
function mirrorPoint(p) { if (!mirrorMode.value) return p; return mirrorPointAcross(p, mirrorAxis.value, mirrorAxisOffset.value); }
function getMirroredPath(points) { if (!mirrorMode.value || points.length < 2) return points; const mirrored = points.map(mirrorPoint).reverse(); return [...points, ...mirrored]; }

// ===== 切换交互模式 =====
watch(interactionMode, (mode) => { if (mode !== 'route') routeEditor.routeDraftPoints.value = []; });

function setInteractionMode(mode) {
  interactionMode.value = mode;
  const labelOf = {
    pan: '浏览', move: '移动', terrain: '地形笔刷', height: '高度/群系笔刷',
    settle: '智能聚落', route: '路线', marker: '标记', text: '文本', region: '区域', draw: '绘制',
    relief: '地貌图标笔刷', river: '河流编辑器',
  };
  setStatus({ toolLabel: labelOf[mode] || '绘制' });
  floodFillMode.value = false; drawingPolygon.value = null; isDrawingActive.value = false; currentPath.value = [];
  if (mode !== 'route') { autoRoadEnabled.value = false; roadStart.value = null; }
  clusterEditor.clusterSelectMode.value = false; clusterEditor.clusterBoxStart.value = null; clusterEditor.clusterBoxEnd.value = null;
  dragObject.value = null; dragRegionAnchor.value = null; edgeSnapPreview.value = null;
  splitSelectMode.value = false; splitPoints.value = []; mergeSelectMode.value = false; mergeTargetId.value = null;
  planetHeightBrush.clearBrushPreview(); terrainCanvasBrush.clearBrushPreview();
  if (mode !== 'river') { riverDraftPoints.value = []; riverDrag.value = null; }
  if (mode !== 'river') selectedRiver.value = null;
  renderer.requestRender();
}

// ===== 同层级切换行星时清空状态 =====
watch(() => props.planet?.id, () => {
  selectedProvince.value = null; selectedRegion.value = null; selectedMarker.value = null; selectedRoute.value = null; selectedTextLabel.value = null;
  selectedPlaceIds.value = new Set(); multiSel.value = []; batchSelection.lastShiftToggle.value = null; batchSelection.transformDrag.value = null; smartGuides.value = [];
  inlineEdit.value = null; dragObject.value = null; dragRegionAnchor.value = null; vertexDragKind.value = null; vertexDragOld.value = null; hoveredNode.value = null; hoveredVertex.value = null;
  isDrawingActive.value = false; currentPath.value = []; drawingPolygon.value = null; routeEditor.routeDraftPoints.value = []; splitPoints.value = [];
  isBoxSelecting.value = false; boxSelectStart.value = null; boxSelectEnd.value = null;
  renderer?.requestRender();
});

// ===== 导航树地点拖放到画布 =====
function handleDragOver(e) { if (e.dataTransfer?.types?.includes('text/sitian-node-id')) e.dataTransfer.dropEffect = 'copy'; }

function handleDrop(e) {
  const nodeId = e.dataTransfer.getData('text/sitian-node-id');
  if (!nodeId) return;
  const node = store.nodes.find(n => n.id === nodeId);
  if (!node || !['location', 'city', 'town', 'village', 'facility'].includes(node.layer)) return;
  if (!canvas.value) return;
  const rect = canvas.value.getBoundingClientRect();
  const world = renderer.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
  const sp = snapPoint({ x: world.x, y: world.y });
  store.updateNode(nodeId, { parentId: props.planet.id, coordinate: { x: Math.round(sp.x), y: Math.round(sp.y) }, userMoved: true });
  emit('dirty', true);
  const updated = store.nodes.find(n => n.id === nodeId);
  if (updated) emit('select-node', updated);
  renderer.requestRender();
  renderer.focusOn(sp.x, sp.y, Math.max(renderer.getViewTransform().scale, 1.2));
  highlightedPlaceId.value = nodeId;
  if (highlightTimer) clearTimeout(highlightTimer);
  highlightTimer = setTimeout(() => { highlightedPlaceId.value = null; renderer.requestRender(); }, 2500);
  saveStatus.value = `已放置“${node.displayName || node.name}”，镜头已定位`;
  saveStatusKind.value = 'ok';
  setTimeout(() => { saveStatus.value = ''; }, 2500);
}

// ===== 搜索/详情定位 =====
function onFocusNode(e) {
  const node = e.detail; if (!node) return;
  const place = places.value.find(p => p.id === node.id);
  if (place && place.coordinate?.x !== null && place.coordinate?.x !== undefined) {
    renderer.focusOn(place.coordinate.x, place.coordinate.y, Math.max(renderer.getViewTransform().scale, 1.2));
    renderer.requestRender(); focusHighlight.showFocusHighlight(place);
  }
}

function onHistoryJump() { renderer.requestRender(); }

// ===== 编辑面板拖拽 =====
function handlePanelHeaderDrag(e) {
  // `e.target` 不保证是元素（程序化派发时是 window）→ 防御式取，避免一次拖拽炸掉整帧
  if (targetMatches(e.target, 'button, input, select, textarea, a, label')) return;
  const header = targetClosest(e.target, '.province-editor .editor-header');
  if (!header) return;
  const panel = header.closest('.province-editor');
  if (!panel) return;
  e.preventDefault();
  const startX = e.clientX; const startY = e.clientY;
  const rect = panel.getBoundingClientRect();
  const containerRect = panel.parentElement?.getBoundingClientRect() || { left: 0, top: 0 };
  const origLeft = rect.left - containerRect.left; const origTop = rect.top - containerRect.top;
  panel.style.right = 'auto'; panel.style.left = origLeft + 'px'; panel.style.top = origTop + 'px';
  function onMove(ev) { panel.style.left = (origLeft + ev.clientX - startX) + 'px'; panel.style.top = (origTop + ev.clientY - startY) + 'px'; }
  function onUp() { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); }
  window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
}

// ===== 复制粘贴 =====
let pasteCount = 0;
const PASTE_OFFSET = 100;

function copySelection() {
  const places = Array.from(selectedPlaceIds.value).map(id => store.nodes.find(n => n.id === id)).filter(n => n && n.coordinate?.x != null);
  if (places.length) { setClipboard('places', places.map(n => ({ ...n })), 'planet'); pasteCount = 0; return; }
  if (multiSel.value.length >= 2 && multiSelObjs.value.length >= 2) {
    const items = multiSelObjs.value.map(({ type, obj }) => ({ type, data: JSON.parse(JSON.stringify(obj)) }));
    setClipboard('planetObjects', items, 'planet'); pasteCount = 0; exportStatus.value = `已复制 ${items.length} 个对象`; return;
  }
  if (selectedMarker.value) { setClipboard('markers', [selectedMarker.value], 'planet'); pasteCount = 0; }
  else if (selectedTextLabel.value) { setClipboard('textLabels', [selectedTextLabel.value], 'planet'); pasteCount = 0; }
}

function pasteClipboard() {
  const clip = getClipboard(); if (!clip) return;
  pasteCount += 1; const dx = PASTE_OFFSET * pasteCount; const dy = PASTE_OFFSET * pasteCount;
  if (clip.kind === 'places') { for (const item of clip.items) { const copy = cloneItem(item, dx, dy); copy.id = `${copy.id}_p`; copy.sourcePath = ''; copy.displayName = `${copy.displayName || copy.name} 副本`; store.addNode(copy); } emit('dirty', true); renderer.requestRender(); return; }
  if (clip.kind === 'planetObjects') {
    const planetId = props.planet?.id; if (!planetId) return;
    const newSel = [];
    for (const item of clip.items) {
      const copy = cloneItem(item.data, dx, dy);
      if (item.type === 'marker') { store.addMarker(planetId, copy); newSel.push({ type: 'marker', id: copy.id }); }
      else if (item.type === 'textLabel') { store.addTextLabel(planetId, copy); newSel.push({ type: 'textLabel', id: copy.id }); }
    }
    if (newSel.length) { selectedMarker.value = null; selectedTextLabel.value = null; multiSel.value = newSel; }
    exportStatus.value = `已粘贴 ${newSel.length} 个对象`; emit('dirty', true); renderer.requestRender(); return;
  }
  const planetId = props.planet?.id; if (!planetId) return;
  if (clip.kind === 'markers') { for (const item of clip.items) store.addMarker(planetId, cloneItem(item, dx, dy)); emit('dirty', true); renderer.requestRender(); }
  else if (clip.kind === 'textLabels') { for (const item of clip.items) store.addTextLabel(planetId, cloneItem(item, dx, dy)); emit('dirty', true); renderer.requestRender(); }
}

function duplicateSelection() { copySelection(); pasteClipboard(); }

// ===== 拆分时丢失的编辑模式与工具函数（2026-09-05 回填自 8c1962d）=====
function enterEditMode() {
  // 只读态（无项目）：内存编辑同样被拦 —— 改了不落盘 = 静默丢数据（拒绝理由由全局提示条给出）
  if (!guardWrite('进入编辑模式').ok) return;
  editMode.value = true;
  interactionMode.value = 'draw';
  drawMode.value = true;
  // 重置绘制子模式，避免上次退出残留导致自由绘制被拦截
  floodFillMode.value = false;
  drawingPolygon.value = null;
  isDrawingActive.value = false;
}

function exitEditMode() {
  editMode.value = false;
  isDrawingActive.value = false;
  currentPath.value = [];
  routeEditor.routeDraftPoints.value = [];
  autoRoadEnabled.value = false;
  roadStart.value = null;
  selectedProvince.value = null;
  selectedRegion.value = null;
  selectedMarker.value = null;
  selectedRoute.value = null;
  selectedTextLabel.value = null;
  referenceImage.refDragMode.value = false;
  clusterEditor.clusterSelectMode.value = false;
  clusterEditor.clusterBoxStart.value = null;
  clusterEditor.clusterBoxEnd.value = null;
  isBoxSelecting.value = false;
  boxSelectStart.value = null;
  boxSelectEnd.value = null;
  selectedPlaceIds.value = new Set();
  isDraggingPlaces.value = false;
  placesDragStart.value = null;
  dragObject.value = null;
  dragRegionAnchor.value = null;
  drawingPolygon.value = null;
  provinceSplitMerge.splitSelectMode.value = false;
  provinceSplitMerge.splitPoints.value = [];
  provinceSplitMerge.mergeSelectMode.value = false;
  provinceSplitMerge.mergeTargetId.value = null;
  planetHeightBrush.clearBrushPreview();
  terrainCanvasBrush.clearBrushPreview();
  renderer.requestRender();
}

function undo() { store.undo(); }
function redo() { store.redo(); }

function deleteSelected() {
  // P1-1：河流模式下优先删选中的河流
  if (interactionMode.value === 'river' && selectedRiver.value) { deleteSelectedRiver(); return; }
  // E7：批量删除 Shift 多选的标记/文本（逐个走 store，各生成一条 undo）
  if (multiSel.value.length > 0) {
    if (confirm(`确定删除选中的 ${multiSel.value.length} 个对象吗？`)) {
      multiSelObjs.value.forEach(({ type, id }) => {
        if (type === 'marker') store.removeMarker(props.planet.id, id);
        else store.removeTextLabel(props.planet.id, id);
      });
      multiSel.value = [];
      emit('dirty', true);
    }
    return;
  }
  // 批量删除选中的地点
  if (selectedPlaceIds.value.size > 0) {
    if (confirm(`确定从地图移除选中的 ${selectedPlaceIds.value.size} 个地点吗？`)) {
      selectedPlaceIds.value.forEach(id => store.removeNode(id));
      selectedPlaceIds.value = new Set();
      emit('dirty', true);
    }
    return;
  }
  if (selectedProvince.value) {
    if (confirm(`确定删除地形“${selectedProvince.value.name || '未命名'}”吗？`)) {
      store.removeTerrainPolygon(props.planet.id, selectedProvince.value.id);
      selectedProvince.value = null;
      emit('dirty', true);
    }
  }
  if (selectedRegion.value) {
    if (confirm(`确定删除区域“${selectedRegion.value.name || '未命名'}”吗？`)) {
      store.removeRegion(props.planet.id, selectedRegion.value.id);
      selectedRegion.value = null;
      emit('dirty', true);
    }
  }
  if (selectedMarker.value) {
    if (confirm(`确定删除标记“${selectedMarker.value.name || '未命名'}”吗？`)) {
      store.removeMarker(props.planet.id, selectedMarker.value.id);
      selectedMarker.value = null;
      emit('dirty', true);
    }
  }
  if (selectedRoute.value) {
    if (confirm(`确定删除路线“${selectedRoute.value.name || '未命名'}”吗？`)) {
      store.removeRoute(props.planet.id, selectedRoute.value.id);
      selectedRoute.value = null;
      emit('dirty', true);
    }
  }
  if (selectedTextLabel.value) {
    if (confirm(`确定删除文本“${selectedTextLabel.value.text || selectedTextLabel.value.name || '未命名'}”吗？`)) {
      store.removeTextLabel(props.planet.id, selectedTextLabel.value.id);
      selectedTextLabel.value = null;
      emit('dirty', true);
    }
  }
  renderer.requestRender();
}

function smoothPolygonBoundary() {
  const poly = selectedProvince.value || selectedRegion.value;
  if (!poly || poly.points.length < 3) return;

  const smoothed = [];
  const points = poly.points;
  const n = points.length;

  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const curr = points[i];
    const next = points[(i + 1) % n];

    smoothed.push({
      x: curr.x * 0.5 + (prev.x + next.x) * 0.25,
      y: curr.y * 0.5 + (prev.y + next.y) * 0.25,
    });
  }

  if (selectedProvince.value) {
    store.updateTerrainPolygon(props.planet.id, poly.id, { points: smoothed });
  } else {
    store.updateRegion(props.planet.id, poly.id, { points: smoothed });
  }
  emit('dirty', true);
  renderer.requestRender();
}

/**
 * 保存/导入横幅的计时器 —— **本组件自己的**（2026-10-17 修一个真缺陷）。
 *
 * 🔴 旧代码写 `snapshotPanel.saveStatusTimer.value = setTimeout(…)`：那个字段在
 *    `useSnapshotPanel` 里是普通 `let saveStatusTimer = null`，composable 返回时已经被
 *    快照成 `null` → **`.value` 必然抛 TypeError**。而 saveMap 里这段在 `.then()` 内、
 *    被 `.catch()` 接住 → 用户点“保存”，看到的是“保存失败”，即使保存其实成功了。
 *    （更糟：这个异常把"项目态只是 staged"的真问题一起盖住了。）
 * 现在统一走 setBanner：一个计时器、一条路径、失败也说得清。
 */
let bannerTimer = null;
function setBanner(text, kind = 'ok', ms = 3000) {
  saveStatus.value = text;
  saveStatusKind.value = kind;
  if (bannerTimer) clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => { saveStatus.value = ''; bannerTimer = null; }, ms);
}

function saveMap() {
  // 异步保存 + 横幅反馈，避免用户无反馈狂点
  setBanner('正在保存...', 'busy', 60000);
  store.saveMapData(props.planet.id, currentMapData.value).then(result => {
    // 🔴 2026-10-17：文案必须按**返回值自己声明的语义**说。
    //    项目态下 `saveMapData` 返回 `{ success: true, staged: true, persisted: false }`
    //    —— 那只代表"已交给 projectStore"，真正的磁盘写入在它的 800ms 防抖里。
    //    旧实现只看 `result.success` 就报“保存成功”= 在数据还没进磁盘时说它进了（谎报）。
    const d = describeSaveAction(result);
    setBanner(d.text, d.kind, 3000);
  }).catch((err) => {
    setBanner(`保存失败：${(err && err.message) || '未知原因'}`, 'err', 6000);
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// 导入 `.map`（2026-10-17）：行星视图自己的“起步入口”
//
// 为什么必须在这里：`.map` 导入此前只有剧本视图一条路（装进**底图** baseMaps[key]），
// 而行星图看的是 `mapData[planetId]` —— 另一个容器、此前没有任何导入路径。
// 于是“空行星上想用自己那张 Azgaar 地图起步”在界面上做不到，而高度笔刷还会提示
// “先导入 Azgaar .map”——**指向一个当刻看不见的入口**（与剧本侧 0.2.9 修的是同一类问题）。
//
// 三个入口点（同一个函数）：空态主按钮、空态副按钮（data-testid 区分）、高度笔刷面板里的补数据按钮。
// ⚠️ 落库写口是 `store.importPlanetMapBundle`（一整次导入 = 一条撤销；8 个键以外一律不动）。
// ⚠️ 两个容器是**各存一份**（`mapData` ↔ `baseMaps` 的双向同步是已知未完成项）——
//    回执里必须说清，不能让用户以为"导一次两边都有"。
// ═══════════════════════════════════════════════════════════════════════════
const mapImportBusy = ref(false);

function _importBanner(text, kind = 'ok', ms = 6000) {
  setBanner(text, kind, ms);
}

async function triggerPlanetMapImport() {
  if (store.isReadOnly) {
    _importBanner(`只读：${store.readOnlyReason || '打开项目后可导入'}`, 'err', 8000);
    return;
  }
  if (mapImportBusy.value) return;
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.map';
  input.onchange = (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) importPlanetMapFile(f);
  };
  input.click();
}

/**
 * 把一份 `.map` 装进**当前行星**的地图（`mapData[planetId]`）。
 * @param {{name:string, text:()=>Promise<string>}} file 选文件得到的 File（或留底恢复的同形对象）
 */
async function importPlanetMapFile(file) {
  if (!file || mapImportBusy.value) return;
  mapImportBusy.value = true;
  try {
    const text = await readMapSourceText(file);
    if (!text) {
      _importBanner('导入失败：读不到文件内容', 'err', 8000);
      return;
    }
    // 先留底（在任何解析/写入之前）—— 解析失败也该留下这份素材；失败不阻断
    const srcNote = await backupMapSourceFile(file.name || 'map.map', text);
    const parsed = parseMapFile(text);
    const name = mapNameFromFileName(file.name) || '导入底图';
    const bundle = buildPlanetMapBundle(parsed);
    if (!bundle.stats.provinces && !bundle.heightmap && !bundle.stats.rivers) {
      _importBanner(`“${name}”里没有可导入的内容（地形块 / 高度图 / 河流都没有）—— 地图未改动`, 'err', 8000);
      return;
    }

    // 行星上已有内容 → 覆盖前问一次（一整次导入 = 一条 Ctrl+Z，不是不可逆）
    const cur = planetMapContentCounts(currentMapData.value);
    const hasOld = cur.provinces + cur.rivers + cur.routes > 0 || cur.hasHeightmap;
    if (hasOld) {
      const oldBits = [
        cur.provinces ? `地形块 ${cur.provinces} 块` : '',
        cur.rivers ? `河流 ${cur.rivers} 条` : '',
        cur.routes ? `道路 ${cur.routes} 条` : '',
        cur.hasHeightmap ? '高度图' : '',
      ].filter(Boolean).join(' / ');
      const go = confirm(
        `本行星地图上已经有 ${oldBits}。\n\n`
        + `导入“${name}”会用这份数据替换它们；`
        + '区域、标记、文本、地点簇、参考底图、地貌图标与地图快照**都会保留**。\n'
        + (bundle.heightmap ? '' : '这份 .map 里没有高度图 —— 现有高度图不会被删掉。\n')
        + '一整次导入 = 一条 Ctrl+Z（可整体撤回）。\n\n继续？',
      );
      if (!go) {
        _importBanner('导入已取消（地图未改动）', 'warn', 4000);
        return;
      }
    }

    const r = store.importPlanetMapBundle(props.planet.id, bundle);
    if (!r || r.ok === false) {
      _importBanner(`导入失败：${(r && r.message) || '写入口拒绝'}`, 'err', 8000);
      return;
    }

    // 回执：说清"导入了什么 / 哪些没导 / 在哪个容器里"
    // ⚠️ 横幅是**瞬时**的（12s 后消失），所以只放必要事实；长解释放 title。
    const receipt = describePlanetImportReceipt(name, bundle) + srcNote
      + '（本行星自己的地图；剧本侧要用同一份 .map 请那边再导一次 —— 两个容器各存一份）';
    _importBanner(receipt, bundle.heightmap ? 'ok' : 'warn', 12000);
    setStatus({ toolLabel: `已导入“${name}”：地形块 ${bundle.stats.provinces} 块` });
    emit('dirty', true);
    // 地形刚到 → 直接切到“海拔”着色档，让用户当场看见（与剧本侧“刷新后切地形高度”同一口径）
    if (bundle.heightmap) heightmapRasterKind.value = 'height';
    // 整张地图被换掉 → 请求**全画布重绘**（渲染器默认按脏矩形局部重绘；
    // 整批替换数据不属于"某个脏矩形"，不该让其它区域沿用上一帧）。
    // ⚠️ 诚实交代：出图时实测过 markFullRedraw() 在 headless 下没能清掉"渲染器背后直接改 mapData"
    //    留下的旧像素（那是出图工具绕过了 store；产品路径不这么干）。这里保留调用是因为意图正确，
    //    但**不要**把它当成"清屏保证"——真正的保证是：改地图数据一律走 store 写口。
    if (typeof renderer.markFullRedraw === 'function') renderer.markFullRedraw();
    else renderer.requestRender();
    setTimeout(() => { try { fitAllContent(); } catch (e) { /* 视图未就绪时忽略 */ } }, 60);
  } catch (err) {
    _importBanner(`导入失败：${(err && err.message) || err}`, 'err', 10000);
  } finally {
    mapImportBusy.value = false;
  }
}

function confirmClear() {
  // 🔴 2026-09-24 重写：旧实现**整体替换** `store.mapData[id]`（只列 7 个键）→ 连带丢掉
  //    heightmap / terrainGrid / azgaar* / rivers / cultures / reliefIcons / referenceImages / snapshots，
  //    而提示语只提"省份、区域、路线、标记、文本和地点簇" = **谎报范围**；
  //    同时它绕开写闸门与 undo 栈（只读态照改内存、可写态真的不可撤销）。
  //    现在：走 store 的受守卫方法（clearPlanetContent），一条 undo，且只清内容、不碰其余数据。
  if (store.isReadOnly) {
    setBanner('清空被拒绝：还没有打开项目（新建或打开项目后即可编辑）', 'err', 5000);
    return;
  }
  if (confirm('清空地形块、区域、路线、标记、文本与地点簇？\n\n高度图、涂色网格、河流、文化、地貌图标、参考图与地图快照都会保留。\n此操作可用 Ctrl+Z 撤销。')) {
    const r = store.clearPlanetContent(props.planet.id);
    if (r && r.success === false) {
      saveStatus.value = r.error || '清空失败';
      saveStatusKind.value = 'err';
      return;
    }
    selectedProvince.value = null;
    selectedRegion.value = null;
    selectedMarker.value = null;
    selectedRoute.value = null;
    selectedTextLabel.value = null;
    clusterEditor.activeClusterId.value = null;
    emit('dirty', true);
    // 整片内容消失 → 请求全画布重绘（同上：数据要走 store 写口，标记脏区由写口负责）
    if (typeof renderer.markFullRedraw === 'function') renderer.markFullRedraw();
    else renderer.requestRender();
  }
}

// ===== 路线草稿/描点绘制（2026-09-05 回填自 8c1962d，拆分时丢失）=====

/**
 * 区域“可绘制范围”多边形（Phase 2.6）。
 * = 行星地图边界：工具栏“行星地图边界”显式设定数字时才有固定范围；
 *   `auto` 模式下边界随内容增长（worldBounds 是内容的包围盒），不存在“画到范围外”这回事
 *   → 返回空数组表示**跳过**落地内检查（宁可不判，也不产生莫名其妙的拒绝）。
 */
function regionTraceContainers() {
  const preset = Number(canvasSizePreset.value);
  if (!(preset > 0)) return [];
  return [[
    { x: -preset, y: -preset }, { x: preset, y: -preset },
    { x: preset, y: preset }, { x: -preset, y: preset },
  ]];
}

/**
 * 区域落库前统一校验（Phase 2.6）：闭环保形简化 → 离屏校验“落地内 + 不重叠”。
 * @returns {{ ok:boolean, points:Array }} ok=false 时调用方应把 message 写到状态栏并放弃本次绘制
 */
function checkRegionTrace(points, { simplify = true } = {}) {
  const check = validateRegionTrace({
    points,
    containers: regionTraceContainers(),
    siblings: currentMapData.value?.regions || [],
    simplify,
  });
  if (check.ok && check.warnings.length) setStatus({ toolLabel: check.warnings[0] });
  if (!check.ok) setStatus({ toolLabel: check.message });
  return check;
}

function finishDrawing() {
  const isRegion = interactionMode.value === 'region';
  // 区域走闭环管道（closedRing + 闭环 RDP 在 validateRegionTrace 内，容差随尺寸缩放）；
  // 地形沿用既有的开曲线简化，行为一行不变。
  const simplified = isRegion ? currentPath.value.slice() : simplifyPath(currentPath.value, 2);
  const type = isRegion ? 'region' : selectedTerrain.value;
  const typeLabel = isRegion
    ? '区域'
    : (terrainTypes.find(t => t.type === type)?.label || '地形');
  // 默认命名：同类型数量 + 1（如"陆地 3"），供对象列表区分
  const count = isRegion
    ? (currentMapData.value?.regions?.length || 0) + 1
    : (currentMapData.value?.terrain?.filter(t => t.type === type).length || 0) + 1;
  let finalPoints = getMirroredPath(simplified);

  // Phase 2.6：区域先过“落地内 + 不重叠”的离屏校验，不通过就丢弃本次绘制（原因写到状态栏）
  if (isRegion) {
    const check = checkRegionTrace(finalPoints);
    if (!check.ok) return;
    finalPoints = check.points;
  }

  // 重叠检测（2026-08-16）：新地形与已有地形重叠 > 5% 时确认，避免互相覆盖
  if (!isRegion && finalPoints.length >= 3) {
    const existing = currentMapData.value?.terrain || [];
    const overlapList = existing.filter(t => polygonOverlapRatio(finalPoints, t.points) > 0.05);
    if (overlapList.length > 0) {
      const msg = `新地形与 ${overlapList.length} 个已有地形重叠（${overlapList.map(t => t.name).join('、')}）。\n重叠会互相覆盖，建议取消后用“边缘吸附”对齐边界。仍要创建吗？`;
      if (!confirm(msg)) {
        currentPath.value = [];
        renderer.requestRender();
        return;
      }
    }
  }

  const polygon = {
    id: `poly_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    // 对称模式：原路径 + 镜像路径合并成完整对称多边形
    points: finalPoints,
    type,
    name: `${typeLabel} ${count}`,
    description: '',
    elevation: '',
    climate: '',
    ecology: '',
    color: isRegion ? regionColor.value : undefined,
  };
  
  if (isRegion) {
    store.addRegion(props.planet.id, polygon);
  } else {
    store.addTerrainPolygon(props.planet.id, polygon);
  }
  
  emit('dirty', true);
}

function finishPointDrawing() {
  const poly = drawingPolygon.value;
  if (!poly || poly.points.length < 3) {
    drawingPolygon.value = null;
    renderer.requestRender();
    return;
  }
  // 对称模式：原路径 + 镜像路径合并
  const finalPoly = { ...poly, points: getMirroredPath(poly.points) };
  if (finalPoly.type === 'region') {
    // Phase 2.6：点描出来的区域同样过“落地内 + 不重叠”。
    // 这里 simplify=false —— 点描的顶点是用户刻意摆的，RDP 会把有意画的细节削掉。
    const check = checkRegionTrace(finalPoly.points, { simplify: false });
    if (!check.ok) {
      drawingPolygon.value = null;
      renderer.requestRender();
      return;
    }
    finalPoly.points = check.points;
    store.addRegion(props.planet.id, finalPoly);
  } else {
    // 重叠检测（2026-08-16）：新地形与已有地形重叠 > 5% 时确认
    if (finalPoly.points.length >= 3) {
      const existing = currentMapData.value?.terrain || [];
      const overlapList = existing.filter(t => polygonOverlapRatio(finalPoly.points, t.points) > 0.05);
      if (overlapList.length > 0) {
        const msg = `新地形与 ${overlapList.length} 个已有地形重叠（${overlapList.map(t => t.name).join('、')}）。\n重叠会互相覆盖，建议取消后用“边缘吸附”对齐边界。仍要创建吗？`;
        if (!confirm(msg)) {
          drawingPolygon.value = null;
          renderer.requestRender();
          return;
        }
      }
    }
    store.addTerrainPolygon(props.planet.id, finalPoly);
  }
  drawingPolygon.value = null;
  emit('dirty', true);
  renderer.requestRender();
}

function finishRouteDraft() {
  if (routeEditor.routeDraftPoints.value.length < 2) {
    routeEditor.routeDraftPoints.value = [];
    return;
  }
  
  const route = {
    id: `route_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    points: routeEditor.routeDraftPoints.value.map(p => ({ x: p.x, y: p.y, placeId: p.placeId || null })),
    dashed: routeEditor.routeDashed.value,
    color: routeEditor.routeColor.value,
    name: `路线 ${(currentMapData.value?.routes?.length || 0) + 1}`,
    label: '',
    description: '',
  };
  store.addRoute(props.planet.id, route);
  selectedRoute.value = route;
  routeEditor.routeDraftPoints.value = [];
  emit('dirty', true);
  renderer.requestRender();
}

function cancelRouteDraft() {
  if (routeEditor.routeDraftPoints.value.length > 0) {
    routeEditor.routeDraftPoints.value = [];
    renderer.requestRender();
    return true;
  }
  return false;
}

/**
 * R4-2 自动寻路：两次点击（起点→终点）沿等高线生成道路。
 * 用 placement.generateRoadPath（A*，优先缓坡、避开单步高差 > 15 的陡崖）。
 */
/** 采样世界坐标处的高度（河流流向判定的唯一依据） */
function heightAt(wx, wy) {
  const hm = planetHeightBrush.ensureHeightmap();
  if (!hm || !hm.grid || !hm.grid.points || !hm.h) return null;
  const idx = findNearestGridPoint(hm.h, hm.grid, wx, wy);
  return idx >= 0 ? hm.h[idx] : null;
}

/**
 * 命中的河流（自身坐标系阈值随缩放换算）。
 * 🔴 2026-10-17：判定下沉到 `utils/rivers.js#hitTestRiver`（剧本底图共用一份）。
 *    这里只负责**取哪份列表 + 容差怎么随缩放换算**。
 */
function hitRiver(wx, wy) {
  const list = (currentMapData.value?.rivers || []).filter((r) => r && r.nodes && r.nodes.length >= 2);
  const tol = 12 / (renderer.viewTransform.scale || 1);
  return hitTestRiver(list, wx, wy, tol, (r) => r.nodes);
}

/** P1-1：河流模式点击 —— 命中已有河流则选中；否则作为描点追加 */
function handleRiverClick(wx, wy) {
  // 🔴 2026-10-16（画河保底）：刚用笔刷画完一条河时，这次 click 是**同一次指针交互的尾巴**，
  //    不该再插一个描点（否则"画完立刻多一个孤立点"）。标志位用完即清。
  if (riverBrushDrawn.value) { riverBrushDrawn.value = false; return; }
  const hit = hitRiver(wx, wy);
  if (hit && riverDraftPoints.value.length === 0) {
    // 🔴 2026-10-16（保底项）：**点已选中河流的河身 = 在那一段插一个节点**。
    //    原来这里只有"选中"，想加拐点**只能删整条重画**（会换 id/名字、丢掉调好的 width）——
    //    而 `insertNodeBetween` 早就写好了却零调用（第五次“零调用死入口”）。
    //    现在接上：命中已选中的**同一条**河 → 在最近线段的投影处插点（一条 undo）。
    if (selectedRiver.value && hit.id === selectedRiver.value.id) {
      const tol = 14 / (renderer.viewTransform.scale || 1);
      const seg = findRiverSegment(hit.nodes, wx, wy, tol);
      if (seg) {
        const oldNodes = JSON.parse(JSON.stringify(hit.nodes));
        const nodes = insertNodeBetween(hit.nodes, seg.index, seg.point, heightAt);
        store.updateRiver(props.planet.id, hit.id, { nodes }, { nodes: oldNodes });
        const fresh = (currentMapData.value?.rivers || []).find((x) => x.id === hit.id);
        if (fresh) selectedRiver.value = fresh;
        emit('dirty', true);
        setStatus({
          toolLabel: `已在第 ${seg.index + 1} 段插入节点（现 ${nodes.length} 个）—— 继续点河身可加更多，拖节点可微调`,
        });
        renderer.requestRender();
        return;
      }
    }
    selectedRiver.value = hit;
    riverWidth.value = hit.width || RIVER_DEFAULT_WIDTH;
    // 提示里写明"再点河身加拐点" —— 不然这个能力照样没人知道（可发现性纪律）
    setStatus({
      toolLabel: `已选中河流“${hit.name || '未命名'}”（${hit.nodes.length} 个节点）— 再点河身=加拐点，拖节点=微调，Delete=删除`,
    });
    renderer.requestRender();
    return;
  }
  const h = heightAt(wx, wy);
  riverDraftPoints.value = riverDraftPoints.value.concat([{ x: wx, y: wy, h: Number.isFinite(h) ? h : 0 }]);
  setStatus({ toolLabel: `河流描点 ${riverDraftPoints.value.length} 个 — 双击完成（自动从高到低排序）` });
  renderer.requestRender();
}

/**
 * P1-1：双击完成 —— 按高度从高到低排序后落库（一次创建 = 一条 undo）。
 * 排序是"保持流向"的核心：用户点按顺序随意，落库时一律高→低。
 */
function finishRiverDraft() {
  const pts = riverDraftPoints.value;
  riverDraftPoints.value = [];
  if (!pts || pts.length < 2) {
    setStatus({ toolLabel: '河流至少需要 2 个点' });
    renderer.requestRender();
    return null;
  }
  const nodes = finalizeRiverNodes(pts, heightAt);
  if (nodes.length < 2) {
    setStatus({ toolLabel: '河流点过于集中，已丢弃' });
    renderer.requestRender();
    return null;
  }
  const river = {
    id: `river_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    name: `河流 ${(currentMapData.value?.rivers?.length || 0) + 1}`,
    width: clampRiverWidth(riverWidth.value),
    nodes,
  };
  store.addRiver(props.planet.id, river);
  selectedRiver.value = river;
  emit('dirty', true);
  setStatus({ toolLabel: `已生成河流（${nodes.length} 点，源头海拔 ${Math.round(nodes[0].h)} → 入海 ${Math.round(nodes[nodes.length - 1].h)}）` });
  renderer.requestRender();
  return river;
}

function cancelRiverDraft() {
  if (riverDraftPoints.value.length === 0) return false;
  riverDraftPoints.value = [];
  setStatus({ toolLabel: '已取消本次河流描点' });
  renderer.requestRender();
  return true;
}

function deleteSelectedRiver() {
  const r = selectedRiver.value;
  if (!r) return false;
  store.removeRiver(props.planet.id, r.id);
  selectedRiver.value = null;
  emit('dirty', true);
  setStatus({ toolLabel: `已删除河流“${r.name || '未命名'}”` });
  renderer.requestRender();
  return true;
}

/**
 * 设置选中河流的线宽（可按流量自动：节点越多代表干流越长）
 */
function applyRiverWidth(width = null) {
  const r = selectedRiver.value;
  const w = width !== null
    ? clampRiverWidth(width)
    : (riverWidthByFlowEnabled.value ? widthByFlow(r?.nodes?.length || 0, riverWidth.value) : clampRiverWidth(riverWidth.value));
  riverWidth.value = w;
  if (r) {
    store.updateRiver(props.planet.id, r.id, { width: w }, { width: r.width });
    const fresh = (currentMapData.value?.rivers || []).find(x => x.id === r.id);
    if (fresh) selectedRiver.value = fresh;
    emit('dirty', true);
  }
  renderer.requestRender();
  return w;
}

/** 命中选中河流的第几个节点（河流模式拖拽入口） */
function hitRiverPoint(wx, wy) {
  const r = selectedRiver.value;
  if (!r?.nodes) return -1;
  const tol = 14 / (renderer.viewTransform.scale || 1);
  return findRiverPointIndex(r.nodes, wx, wy, tol);
}

// ── 手画河：**拖笔收点**（2026-10-16，画河保底）────────────────────────────────
//
// 🔴 原来行星图河流模式**只能一次一个点地戳**（`handleRiverClick` 追加 `riverDraftPoints`）。
//    用户要的是"流畅的笔刷绘制 + 事后可编辑可撤除"：按住拖出笔迹 → 抬笔成一条河。
//
// 与既有能力的**分工**（不冲突，靠 `riverBrushDrawn` 区分）：
//   · 拖出**足够长**的笔迹 → 抬笔成河（抽稀 + Chaikin 平滑 + 按高度排序，一条 undo）
//   · 只是**点一下**（没拖动）→ 走原来的 `handleRiverClick`（放描点 / 选中 / 加拐点）
//   ⚠️ 用"抬笔时笔迹点数"判定，而不是"有没有发生 drag"：拖 2px 手抖不该被当成画河。
const riverBrushPath = ref([]);
const riverBrushDrawn = ref(false);
/** 收点最小间距（屏幕像素）—— 与 ScenarioMap 同一口径（见那里的注释） */
const RIVER_BRUSH_MIN_STEP_PX = 6;
/** 抬笔时低于这个点数视为"只是点击"，交给 handleRiverClick */
const RIVER_BRUSH_MIN_POINTS = 4;

/**
 * 绘制层该画的"正在画的河"（**唯一口径**）。
 *
 * 两条路都汇到这里，否则画布上必然有一条是瞎的：
 *   · 拖笔（`riverBrushPath`）—— 只带 `{x,y}`，走 `smoothWhileDrawing`
 *   · 描点（`riverDraftPoints`）—— 带 `{x,y,h}`，走 `smoothRiverNodes`
 * ⚠️ 半径/线宽等视觉参数仍由绘制层决定；这里只管**点列**。
 */
const riverDraftPreview = computed(() => {
  if (riverBrushPath.value.length > 1) {
    return smoothWhileDrawing(riverBrushPath.value, 2, 12);
  }
  const draft = riverDraftPoints.value || [];
  if (draft.length > 1) return smoothRiverNodes(draft, 2);
  return [];
});

function riverBrushStart(wx, wy) {
  riverBrushPath.value = [{ x: wx, y: wy, h: Number.isFinite(heightAt(wx, wy)) ? heightAt(wx, wy) : 0 }];
  riverBrushDrawn.value = false;
}

function riverBrushMove(wx, wy) {
  const path = riverBrushPath.value;
  const last = path[path.length - 1];
  const minStep = RIVER_BRUSH_MIN_STEP_PX / (renderer.viewTransform.scale || 1);
  if (last && Math.hypot(wx - last.x, wy - last.y) < minStep) return false;
  // 采样高度一起收：落库要靠它排序（"从高到低"），预览也就能显示源头/河口
  const h = heightAt(wx, wy);
  path.push({ x: wx, y: wy, h: Number.isFinite(h) ? h : (last ? last.h : 0) });
  renderer.requestRender();
  return true;
}

/** 抬笔：够长就落库（平滑后一条 undo），否则丢弃并交回点击逻辑 */
function riverBrushEnd() {
  const path = riverBrushPath.value;
  riverBrushPath.value = [];
  if (!path || path.length < RIVER_BRUSH_MIN_POINTS) return false;
  // 抽稀 → 采样高度 → 平滑（共用 `polylineSmooth.js`，与剧本底图同一份实现）
  // ⚠️ 收点时已采过 h，这里再采一次是**幂等**的（同一个点同一个高度图）——
  //    留着是为了"抽稀后剩下的点也各自重新采样"，不要改成沿用邻居的 h。
  const dec = decimatePolyline(path.map((p) => ({ x: p.x, y: p.y })), RIVER_BRUSH_MIN_STEP_PX / (renderer.viewTransform.scale || 1));
  const nodes = finalizeRiverNodes(dec, heightAt);        // 采样 h + 去重 + 按高度排序
  const smoothed = smoothRiverNodes(nodes, 2);
  if (smoothed.length < 2) {
    setStatus({ toolLabel: '笔迹太短，已丢弃' });
    return false;
  }
  const river = {
    id: `river_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    name: `河流 ${(currentMapData.value?.rivers?.length || 0) + 1}`,
    width: clampRiverWidth(riverWidth.value),
    nodes: smoothed,
  };
  store.addRiver(props.planet.id, river);
  selectedRiver.value = river;
  emit('dirty', true);
  // ⚠️ 顺手关掉"只是点击"那条路：真实拖拽后 useCanvasRenderer 会抑制 onClick，
  //    但**轻微移动**可能仍触发 —— 用标志位兜住，避免"画完又插了一个描点"。
  riverBrushDrawn.value = true;
  setStatus({
    toolLabel: `已画一条河流（笔迹 ${path.length} 点 → 抽稀 ${dec.length} → 平滑 ${smoothed.length} 点）`
      + ` — 拖节点可微调，点河身可加拐点，Ctrl+Z 可撤销`,
  });
  renderer.requestRender();
  return true;
}

function beginRiverDrag(wx, wy, index) {
  const r = selectedRiver.value;
  if (!r) return false;
  riverDrag.value = { riverId: r.id, index, oldNodes: JSON.parse(JSON.stringify(r.nodes)) };
  return true;
}

/** 拖动中：先按流向约束修正位置，再直接改内存（不入 undo，松手才提交） */
function moveRiverNode(wx, wy) {
  const drag = riverDrag.value;
  const r = selectedRiver.value;
  if (!drag || !r) return;
  const prev = r.nodes[drag.index] ? { x: r.nodes[drag.index].x, y: r.nodes[drag.index].y } : null;
  const res = clampRiverNode(r.nodes, drag.index, { x: wx, y: wy }, heightAt);
  r.nodes[drag.index] = res.point;
  riverFlowHint.value = res.clamped ? res.reason : '';
  if (res.clamped) setStatus({ toolLabel: res.reason });
  // P2-3 脏矩形：覆盖“拖动前 + 拖动后”节点位置（含节点高亮圆与河宽），否则节点会拖出残影
  renderer.markDirtyRect(brushSegmentRect(prev, res.point, Math.max(24, (r.width || riverWidth.value || 10) * 2)));
  renderer.requestRender();
}

/** 松手：一条 undo 提交（传操作前快照，否则 undo 会采到已改后的值） */
function endRiverDrag() {
  const drag = riverDrag.value;
  const r = selectedRiver.value;
  riverDrag.value = null;
  if (!drag || !r) return;
  const nodes = JSON.parse(JSON.stringify(r.nodes));
  store.updateRiver(props.planet.id, r.id, { nodes }, { nodes: drag.oldNodes });
  emit('dirty', true);
  renderer.requestRender();
}

/**
 * P1-2：选择道路样式。若当前有选中道路 → 立即改它（一条 undo）；否则作为"新道路默认样式"。
 */
function applyRoadStyle(key) {
  const st = ROAD_STYLES[key];
  if (!st) return;
  roadStyle.value = key;
  if (selectedRoute.value?.id) {
    store.setRouteStyle(props.planet.id, selectedRoute.value.id, key, { color: st.color, dashed: st.dashed });
    const r = (currentMapData.value?.routes || []).find(x => x.id === selectedRoute.value.id);
    if (r) selectedRoute.value = r;
    emit('dirty', true);
    setStatus({ toolLabel: `已把选中道路改为“${st.label}”` });
  } else {
    setStatus({ toolLabel: `道路样式：${st.label}（新生成的道路将使用该样式）` });
  }
  renderer.requestRender();
}

function handleAutoRoadClick(wx, wy) {
  const hm = planetHeightBrush.ensureHeightmap();
  if (!hm || !hm.grid || !hm.grid.points || !hm.h) {
    setStatus({ toolLabel: '无高度图数据：到高度笔刷面板点“导入 .map”补一份，或先用高度笔刷涂抹一笔' });
    return;
  }
  if (!roadStart.value) {
    roadStart.value = { x: wx, y: wy };
    routeEditor.routeDraftPoints.value = [{ x: wx, y: wy }];
    setStatus({ toolLabel: '已设起点 — 点第二个点生成道路（右键取消）' });
    renderer.requestRender();
    return;
  }
  const pts = hm.grid.points;
  const startIdx = findNearestGridPoint(hm.h, hm.grid, roadStart.value.x, roadStart.value.y);
  const endIdx = findNearestGridPoint(hm.h, hm.grid, wx, wy);
  const path = (startIdx >= 0 && endIdx >= 0 && startIdx !== endIdx)
    ? generateRoadPath(hm.h, hm.grid, startIdx, endIdx)
    : [];
  if (path.length < 2) {
    setStatus({ toolLabel: '两点之间没有可通行路径（海/高山阻隔）' });
    roadStart.value = null;
    routeEditor.routeDraftPoints.value = [];
    renderer.requestRender();
    return;
  }
  const gx = (i) => (Array.isArray(pts[i]) ? pts[i][0] : pts[i].x);
  const gy = (i) => (Array.isArray(pts[i]) ? pts[i][1] : pts[i].y);
  const route = {
    id: `route_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    points: path.map(i => ({ x: gx(i), y: gy(i), placeId: null })),
    dashed: (ROAD_STYLES[roadStyle.value] || {}).dashed ?? routeEditor.routeDashed.value,
    color: (ROAD_STYLES[roadStyle.value] || {}).color || routeEditor.routeColor.value,
    style: roadStyle.value,
    name: `道路 ${(currentMapData.value?.routes?.length || 0) + 1}`,
    label: '',
    description: '',
  };
  store.addRoute(props.planet.id, route);
  selectedRoute.value = route;
  roadStart.value = null;
  routeEditor.routeDraftPoints.value = [];
  setStatus({ toolLabel: `已生成道路（${path.length} 个路径点）` });
  emit('dirty', true);
  renderer.requestRender();
}

/**
 * R4-3 智能聚落：点击后自动把聚落吸附到附近最优位置
 * （避开海洋/高山，偏好中等海拔、缓坡、近水；算法见 utils/placement.js）
 */
function handleSmartSettle(wx, wy) {
  const hm = planetHeightBrush.ensureHeightmap();
  if (!hm || !hm.grid || !hm.grid.points || !hm.h) {
    setStatus({ toolLabel: '无高度图数据：到高度笔刷面板点“导入 .map”补一份，或先用高度笔刷涂抹一笔' });
    return;
  }
  const best = findOptimalBurgPosition(hm.h, hm.grid, wx, wy);
  if (!best) {
    setStatus({ toolLabel: '附近没有可建聚落的位置（海/高山）——换个地方点' });
    return;
  }
  const id = `node_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  const node = {
    id,
    name: `聚落 ${(currentMapData.value?.places?.length || store.nodes.filter(n => n.parentId === props.planet.id && n.layer === 'city').length) + 1}`,
    layer: 'city',
    parentId: props.planet.id,
    tags: [],
    sourcePath: '',
    coordinate: { x: Math.round(best.x), y: Math.round(best.y) },
    draft: true,
  };
  store.addNode(node);
  store.selectNode(store.nodes.find(n => n.id === id) || node);
  setStatus({ toolLabel: `已放置聚落（海拔 ${Math.round(best.h)}，偏离点击点 ${Math.round(Math.hypot(best.x - wx, best.y - wy))}m）` });
  emit('dirty', true);
  renderer.requestRender();
}

function handleRouteClick(wx, wy) {
  // 若命中已有路线端点，直接开始编辑该路线（选中）
  const hit = hitTestModule.hitTest(wx, wy);
  if (hit?.type === 'route' || hit?.type === 'route-endpoint') {
    selectedRoute.value = hit.route;
    routeEditor.routeDraftPoints.value = [];
    return;
  }
  
  // 吸附：地点优先（<20px 贴到地点坐标），否则网格吸附（开启时）
  let target = { x: wx, y: wy };
  for (const place of places.value) {
    const dx = wx - (place.coordinate?.x || 0);
    const dy = wy - (place.coordinate?.y || 0);
    if (dx * dx + dy * dy < 20 * 20) {
      target = { x: place.coordinate.x, y: place.coordinate.y, placeId: place.id };
      break;
    }
  }
  if (!target.placeId) target = snapPoint(target);
  
  routeEditor.routeDraftPoints.value.push(target);
  renderer.requestRender();
}

function handlePointClick(wx, wy, mode) {
  const sp = snapDrawPoint({ x: wx, y: wy });
  // 若已存在绘制中的多边形，继续追加顶点
  if (drawingPolygon.value) {
    const last = drawingPolygon.value.points[drawingPolygon.value.points.length - 1];
    if (Math.hypot(sp.x - last.x, sp.y - last.y) < 5) return; // 防止重复点击同一点
    drawingPolygon.value.points.push(sp);
    renderer.requestRender();
    return;
  }
  
  // 新建绘制中的多边形
  drawingPolygon.value = {
    id: `poly_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    points: [sp],
    type: mode === 'region' ? 'region' : selectedTerrain.value,
    name: '',
    description: '',
    color: mode === 'region' ? regionColor.value : undefined,
  };
  renderer.requestRender();
}



// ===== 适配全部 / 适配选中 =====
function fitAllContent() { if (worldBounds.value) renderer.fitView(worldBounds.value); }
function fitSelection() {
  const items = getSelectedPlaceItems(selectedPlaceIds);
  if (!items.length) return;
  renderer.fitView({ minX: Math.min(...items.map(i => i.x)), minY: Math.min(...items.map(i => i.y)), maxX: Math.max(...items.map(i => i.x)), maxY: Math.max(...items.map(i => i.y)) });
}

function zoomFit() {
  if (worldBounds.value) {
    const s = renderer.fitView(worldBounds.value);
    zoomPercent.value = Math.round(s * 100);
  }
}

/**
 * “地名”图层开关（2026-10-27，用户 B2“勾了地形名完全看不见”）。
 * 地名读的是 `terrain[].name`（地形**多边形**的名字）——笔刷涂的是 `terrainGrid` 色格，
 * 压根没有名字。没有名字时勾上只会"什么都没发生"，所以这里把原因说出来。
 */
function toggleTerrainNameLayer() {
  layers.toggleLayer('planet', 'terrainLabels');
  renderer.requestRender();
  if (!layers.isVisible('planet', 'terrainLabels')) return;
  const named = (currentMapData.value?.terrain || [])
    .filter((t) => t && String(t.name || '').trim()).length;
  if (!named) {
    setStatus({ toolLabel: '地名层已开，但这张行星图还没有命名地形 —— 地名来自“多边形”的名字，笔刷涂的地形格不带名字' });
  }
}

// ===== 地图数据加载 =====
watch(() => store.mapData[props.planet?.id], () => { renderer.requestRender(); }, { deep: true });

// 叙事状态变更 → 重绘（2026-09-24）。
// `places` 是 computed 只做 filter（元素即 store 的响应式对象，不拷贝）→ 绘制时读到最新 status，
// 只需一次 requestRender。用指纹而不是 `watch(places)`：节点是**就地改字段**，浅 watch 不会触发。
watch(() => store.statusRevision, () => { renderer.requestRender(); });
// M2/A2（2026-09-25）：切换高度图**着色方案**必须触发重绘。
// 漏了这条的后果是“下拉改了、画布没反应”——test_69 的像素断言实测抓到过（diffPixels: 0）。
watch(heightmapRasterKind, () => { renderer.requestRender(); });

// A3（2026-10-08）文化 / 宗教模式：进入时自动切到对应着色（否则“涂了看不见”），
// 并保证列表里有可涂条目；离开时**中止**未提交的笔画（半截编辑不该留在画布上）。
watch(interactionMode, (mode, prev) => {
  if (mode === 'culture' || mode === 'religion') {
    if (heightmapRasterKind.value !== mode) heightmapRasterKind.value = mode;
    if (prev !== mode) planetChannelBrush.ensureList(mode);
  } else if (prev === 'culture' || prev === 'religion') {
    planetChannelBrush.cancel();
  }
});

watch(() => props.planet?.id, async (id) => {
  if (!id) return;
  try {
    const data = await store.loadMapData(id);
    if (data) {
      renderer.requestRender();
      // 地形笔刷网格几何依赖地形包围盒 → 数据就绪后再初始化（挂载时数据可能还没加载完）
      terrainCanvasBrush.initTerrainGrid();
      if (data.terrain?.length > 0) { const types = [...new Set(data.terrain.map(t => t.type))]; const ctx = renderer.getContext?.(); if (ctx) prewarmTextures(types, ctx); }
    }
  } catch (e) { console.error('加载地图数据失败:', e); }
}, { immediate: true });

// ===== 生命周期 =====
let highlightTimer = null;
onMounted(() => {
  renderer.initCanvas(); renderer.requestRender();
  requestAnimationFrame(() => requestAnimationFrame(() => { skeletonReady.value = true; }));
  showStatusBar('行星地图'); setStatus({ toolLabel: '浏览' });
  requestAnimationFrame(() => { autoRegionsMgr.generateAutoRegions(); renderer.requestRender(); });
  window.addEventListener('keydown', keyboardShortcuts.handleKeydown); window.addEventListener('keyup', keyboardShortcuts.handleKeyup);
  window.addEventListener('sitian:focus-node', onFocusNode); window.addEventListener('sitian:history-jump', onHistoryJump);
  // P0-2：标签样式预设变化 → 重绘（不依赖深度 watch，避免每帧比对）
  window.addEventListener('sitian:label-styles-changed', onHistoryJump);
  // P1-4：标记类型注册表变化 → 重绘
  window.addEventListener('sitian:marker-types-changed', onHistoryJump);
  // P0-1：R 切换地貌笔刷 / Esc 取消笔迹
  window.addEventListener('keydown', onReliefKeydown);
  // 初始化画布地形笔刷网格
  terrainCanvasBrush.initTerrainGrid();
});

onUnmounted(() => {
  renderer.cleanupCanvas(); hideStatusBar();
  window.removeEventListener('keydown', keyboardShortcuts.handleKeydown); window.removeEventListener('keyup', keyboardShortcuts.handleKeyup);
  window.removeEventListener('sitian:focus-node', onFocusNode); window.removeEventListener('sitian:history-jump', onHistoryJump);
  window.removeEventListener('sitian:label-styles-changed', onHistoryJump);
  window.removeEventListener('sitian:marker-types-changed', onHistoryJump);
  window.removeEventListener('keydown', onReliefKeydown);
  if (highlightTimer) clearTimeout(highlightTimer);
  focusHighlight.clearFocusHighlightTimer();
});

// ⚠️ 对外暴露 `renderer` / `canvas`：App 的视口书签（R5）与“当前视图导出”都要靠它取相机。
// 此前**没有 defineExpose** → App 里 `ref="planetMapRef"` 拿到的是空对象（模板 ref 能绑上，
// 但没有可读属性）→ 行星图 / 区域图 / 建筑内部三层的书签**静默失效**（点了没反应也不报错）。
defineExpose({ canvas, renderer });
</script>

<style scoped>
.planet-map-container {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--ui-background);
}

.map-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 20px;
  background: color-mix(in srgb, var(--ui-card) 60%, transparent);
  border-bottom: 1px solid var(--ui-border);
}

.header-left {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.header-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.header-title-row h2 { margin: 0; }
.back-btn {
  padding: 3px 10px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--ui-card) 60%, transparent);
  color: var(--ui-foreground);
  cursor: pointer;
  font-size: 12px;
  transition: all 0.2s;
}
.back-btn:hover {
  background: var(--ui-secondary);
  border-color: var(--ui-primary);
  color: var(--ui-primary);
}

.map-header h2 {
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

.header-actions {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-shrink: 0;
}

.adopt-btn {
  padding: 6px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  background: var(--ui-field);
  cursor: pointer;
  font-size: 12px;
  color: var(--ui-foreground);
  transition: all 0.2s;
}

.adopt-btn:hover {
  background: var(--ui-secondary);
  border-color: var(--ui-primary);
}

.adopt-btn.ghost {
  background: transparent;
  opacity: 0.7;
}

.adopt-btn.ghost:hover {
  opacity: 1;
}

/* 编辑地图主入口（醒目按钮） */
.edit-entry-btn {
  background: var(--ui-primary);
  border-color: var(--ui-primary);
  color: var(--ui-primary-foreground);
  font-weight: 600;
}
.edit-entry-btn:hover {
  background: var(--ui-primary);
  filter: brightness(1.15);
  border-color: var(--ui-primary);
}

/* 画布边界预设下拉（P1-2） */
.boundary-select {
  padding: 5px 8px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  background: var(--ui-field);
  color: var(--ui-foreground);
  cursor: pointer;
  font-size: 12px;
  outline: none;
}
.boundary-select:hover {
  border-color: var(--ui-primary);
}

/* 对称轴偏移输入（P2-3） */
.mirror-axis-input {
  width: 56px;
  height: 26px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  background: var(--ui-field);
  color: var(--ui-foreground);
  font-size: 12px;
  text-align: center;
  outline: none;
}
.mirror-axis-input:focus {
  border-color: var(--ui-primary);
}

.edit-toolbar-wrap {
  display: flex;
  align-items: center;
  padding: 6px 16px;
  background: color-mix(in srgb, var(--ui-card) 80%, transparent);
  border-bottom: 1px solid var(--ui-border);
}

.toolbar-toggle {
  padding: 6px 16px;
  border: 1px dashed var(--ui-border);
  border-radius: var(--radius-md);
  background: var(--ui-field);
  color: var(--ui-foreground);
  cursor: pointer;
  font-size: 12px;
  transition: all 0.2s;
}
.toolbar-toggle:hover { background: var(--ui-secondary); }

.toolbar-close {
  color: var(--ui-foreground) !important;
  border-color: var(--ui-border) !important;
}

.edit-toolbar {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}

.edit-toolbar button {
  padding: 6px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  background: var(--ui-field);
  cursor: pointer;
  font-size: 12px;
  color: var(--ui-foreground);
}

.edit-toolbar button:hover {
  background: var(--ui-secondary);
}

.edit-toolbar button.active {
  background: var(--ui-primary);
  color: white;
  animation: pulse-glow 2s ease-in-out infinite;
}

@keyframes pulse-glow {
  0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--ui-primary) 40%, transparent); }
  50% { box-shadow: 0 0 0 6px transparent; }
}

.edit-toolbar button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.edit-toolbar button.separator-btn {
  width: 1px;
  padding: 0;
  border: none;
  background: transparent;
  pointer-events: none;
}

/* Azgaar 参考图层条（不随编辑模式隐藏，位置在编辑工具栏之外）
   ⚠️ 此前这些按钮只有 `:class="{ active: ... }"`、非激活态 class 为空 → 浏览器**默认按钮样式**
   （灰底 + 2px outset 边框），与周围工具栏格格不入（用户反馈“部分按钮风格不统一，疑似默认样式”）。
   这里把 .edit-toolbar button 那套视觉语言复制过来统一；不给它加呼吸动画（图层开关是常驻状态）。 */
.azgaar-layers {
  padding: 0 16px 8px;
}
.azgaar-layers button {
  padding: 6px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  background: var(--ui-field);
  cursor: pointer;
  font-size: 12px;
  color: var(--ui-foreground);
}
.azgaar-layers button:hover { background: var(--ui-secondary); }
.azgaar-layers button.active {
  background: var(--ui-primary);
  border-color: var(--ui-primary);
  color: white;
}

/* 工具栏分组（P0-1）：组间用分隔线 + 留白建立视觉层级 */
.toolbar-group {
  display: flex;
  align-items: center;
  gap: 4px;
}
.toolbar-group + .toolbar-group {
  border-left: 1px solid var(--ui-border);
  margin-left: 8px;
  padding-left: 8px;
}
/* 次级选项（自由绘制/描点/颜色等子模式）弱化底色，与主工具区分 */
.toolbar-group-sub button {
  background: var(--ui-secondary) !important;
  font-size: 12px !important;
  padding: 5px 10px !important;
}
/* 次级按钮选中态必须恢复强调背景，否则白字浅底看不见（background 被上方 !important 覆盖） */
.toolbar-group-sub button.active {
  background: var(--ui-primary) !important;
  border-color: var(--ui-primary) !important;
  color: white;
}
.toolbar-group-exit {
  margin-left: auto !important;
}

/* U1 工具箱 dock：左侧竖排主工具，悬浮于画布；顶部选项栏仅显示上下文组 */
.tool-dock {
  position: absolute;
  left: 12px;
  top: 12px;
  z-index: 30;
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 104px;
  max-height: calc(100% - 24px);
  padding: 7px 5px;
  background: color-mix(in srgb, var(--ui-card) 80%, transparent);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
  backdrop-filter: blur(10px);
  overflow-y: auto;
  scrollbar-width: none;
}
.tool-dock::-webkit-scrollbar { display: none; }
.tool-dock button {
  width: 100%;
  height: 30px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 7px;
  padding: 0 8px;
  font-size: 12px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  cursor: pointer;
  color: var(--ui-foreground);
  transition: background 0.15s, border-color 0.15s;
}
/* 2026-11-05：dock 从“纯图标 46px 竖条”改成 **图标 + 名字**（用户原话：
   “不要再让我看到一大堆乱七八糟的按钮和根本看不懂的文字”）。
   一个按钮只对应一个工具，不做“同一位置藏多个工具还要手动替换”的嵌套。 */
.tool-dock .td-label {
  font-size: 12px;
  white-space: nowrap;
  letter-spacing: 0.02em;
  opacity: 0.94;
}
.tool-dock button:hover { background: var(--ui-secondary); }
.tool-dock button.active {
  background: var(--ui-primary);
  border-color: var(--ui-primary);
  color: white;
  animation: pulse-glow 2s ease-in-out infinite;
}
.tool-dock-sep {
  height: 1px;
  flex-shrink: 0;
  margin: 4px 3px;
  background: var(--ui-border);
}
.tool-dock-flex { flex: 1; min-height: 6px; }
.tool-dock-exit { color: var(--ui-primary) !important; font-weight: bold; }

/* E9 内联文本编辑覆盖层：定位到文本世界坐标的屏幕投影点 */
.inline-text-edit {
  position: absolute;
  z-index: 45;
  transform: translate(-50%, -50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}
.inline-text-edit input {
  padding: 2px 6px;
  border: 2px solid var(--ui-primary);
  border-radius: var(--radius-sm);
  background: var(--ui-card);
  text-align: center;
  font-family: "Microsoft YaHei", sans-serif;
  outline: none;
  box-shadow: var(--shadow-sm);
}
.inline-text-hint {
  font-size: 12px;
  color: var(--ui-foreground);
  background: var(--ui-card);
  padding: 2px 8px;
  border-radius: 8px;
  user-select: none;
  white-space: nowrap;
}

/* E7 批量属性编辑面板 */
.batch-editor .terrain-selector button {
  background: var(--ui-secondary);
  color: var(--ui-foreground);
}
.batch-editor .terrain-selector button.active {
  background: var(--ui-primary);
  border-color: var(--ui-primary);
  color: white;
}
.batch-delete-btn {
  width: 100%;
  color: var(--ui-destructive);
}

.terrain-picker {
  display: flex;
  gap: 6px;
  padding: 8px 20px;
  background: color-mix(in srgb, var(--ui-card) 60%, transparent);
  border-bottom: 1px solid var(--ui-border);
  align-items: center;
  flex-wrap: wrap;
}

.picker-label {
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

/* P0-1 地貌图标笔刷子面板 */
.relief-picker {
  gap: 8px;
}
.relief-range {
  width: 96px;
  accent-color: var(--ui-primary);
}
.relief-num {
  min-width: 26px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  font-variant-numeric: tabular-nums;
}
.relief-hint {
  margin-left: auto;
  font-size: 12px;
  color: var(--ui-muted-foreground);
}
.river-flow-hint {
  margin-left: 8px;
  padding: 2px 8px;
  font-size: 12px;
  color: var(--ui-warning);
  border: 1px solid color-mix(in srgb, var(--ui-warning) 45%, transparent);
  border-radius: var(--radius-sm);
}

.terrain-picker button {
  padding: 4px 10px;
  border: 2px solid transparent;
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 12px;
  /* 默认深底浅字保证可读（此前无背景绑定的按钮白字透玻璃底不可读，2026-09-08 用户实测） */
  background: color-mix(in srgb, var(--ui-card) 95%, transparent);
  color: var(--ui-foreground);
  text-shadow: none;
}
/* 有自身彩底的按钮(区域颜色/地形类型)仍用白字 */
.terrain-picker button.color-btn,
.terrain-picker button[style*="background"] {
  color: var(--ui-primary-foreground);
  text-shadow: 0 1px 2px color-mix(in srgb, var(--ui-background) 60%, transparent);
}

.terrain-picker button.active {
  border-color: var(--ui-primary);
  box-shadow: 0 0 6px color-mix(in srgb, var(--ui-primary) 50%, transparent);
}

.color-btn {
  width: 28px;
  height: 28px;
  border-radius: 50% !important;
  padding: 0 !important;
}

.canvas-wrapper {
  flex: 1;
  position: relative;
  overflow: hidden;
}

/* R6 悬停提示：跟随鼠标显示对象名/层级 */
.hover-tooltip {
  position: absolute;
  left: 0;
  top: 0;
  pointer-events: none;      /* 关键：绝不能拦截画布命中与点击 */
  z-index: 30;
  max-width: 260px;
  padding: 6px 10px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--ui-card) 92%, transparent);
  border: 1px solid var(--ui-border);
  box-shadow: var(--shadow-md);
  will-change: transform;
}

.hover-tooltip-name {
  font-size: 12px;
  font-weight: 600;
  color: var(--ui-foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.hover-tooltip-meta {
  margin-top: 2px;
  font-size: 12px;
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
}

/* 空地图引导卡片（P1-3） */
.empty-map-hint {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 28px 40px;
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-xl);
  color: var(--ui-foreground);
  text-align: center;
  z-index: 15;
  box-shadow: var(--shadow-lg);
  max-width: 340px;
}
.empty-map-icon { font-size: 20px; line-height: 1; }
.empty-map-title { font-size: 15px; font-weight: 600; }
.empty-map-desc { font-size: 12px; color: var(--ui-muted-foreground); line-height: 1.6; }
/* 起步入口（2026-10-17）：两个真按钮 + 一行"容器各存一份"的说明 */
.empty-map-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; margin-top: 4px; }
/* 主入口（导入）稍作强调；⚠️ 类名刻意**不含** `edit-entry-btn` —— 测试助手与
   “进入编辑模式”都按那个类找按钮，混用会让"点导入"变成"进编辑" */
.empty-map-actions .empty-primary {
  border-color: var(--ui-primary);
  color: var(--ui-primary);
}
.empty-map-note { font-size: 12px; color: var(--ui-muted-foreground); line-height: 1.5; opacity: 0.85; }
.empty-map-hint .edit-entry-btn { margin-top: 0; }

canvas {
  display: block;
  width: 100%;
  height: 100%;
}

/* ===== 缩放控件组（P0-1）===== */
.zoom-controls {
  position: absolute;
  right: 14px;
  bottom: 14px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  background: color-mix(in srgb, var(--ui-card) 95%, transparent);
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  box-shadow: var(--shadow-md);
  z-index: 25;
  user-select: none;
}
.zoom-controls button {
  min-width: 28px;
  height: 28px;
  padding: 0 6px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ui-foreground);
  cursor: pointer;
  font-size: 13px;
  line-height: 1;
  transition: all 0.15s;
}
.zoom-controls button:hover {
  background: var(--ui-secondary);
  border-color: var(--ui-primary);
  color: var(--ui-primary);
}
.zoom-controls input[type="range"] {
  width: 110px;
  accent-color: var(--ui-primary);
  cursor: pointer;
}
.zoom-value {
  font-size: 12px;
  color: var(--ui-muted-foreground);
}
.zoom-input {
  width: 54px;
  height: 28px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ui-foreground);
  font-size: 12px;
  text-align: right;
  padding: 0 6px;
  outline: none;
}
.zoom-input:focus {
  border-color: var(--ui-primary);
}

/* ===== 保存状态横幅 ===== */
.save-banner {
  position: absolute;
  left: 50%;
  bottom: 22px;
  transform: translateX(-50%);
  padding: 8px 20px;
  border-radius: var(--radius-md);
  background: var(--ui-success);
  color: var(--ui-primary-foreground);
  font-size: 12px;
  font-weight: 600;
  z-index: 26;
  box-shadow: var(--shadow-md);
  pointer-events: none;
  /* 导入回执是多句说明（哪些导入了 / 哪些没导 / 两容器各存一份），必须允许换行 */
  max-width: 76%;
  white-space: normal;
  line-height: 1.5;
  text-align: left;
  animation: save-banner-in 0.18s ease-out;
}
.save-banner.error {
  background: var(--ui-destructive);
}
/* staged / 提示态（2026-10-17）：**不能是绿的** —— “已交给项目、还在等磁盘”与
   “已保存到磁盘”在界面上必须是两种颜色（保存诚实的基本要求） */
.save-banner.warn {
  background: var(--ui-warning);
}
@keyframes save-banner-in {
  from { opacity: 0; transform: translateX(-50%) translateY(6px); }
  to { opacity: 1; transform: translateX(-50%) translateY(0); }
}

/* ===== 光标坐标状态条（P1-1）===== */
.cursor-coords {
  position: absolute;
  left: 14px;
  bottom: 14px;
  padding: 4px 10px;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--ui-card) 75%, transparent);
  border: 1px solid color-mix(in srgb, var(--ui-foreground) 10%, transparent);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  z-index: 25;
  pointer-events: none;
  user-select: none;
}

/* ===== 画布边缘标尺（P2）===== */
.ruler {
  position: absolute;
  z-index: 5;
  pointer-events: none;
  user-select: none;
  overflow: hidden;
}
.ruler-top {
  top: 0;
  left: 0;
  right: 0;
  height: 20px;
  background: color-mix(in srgb, var(--ui-card) 55%, transparent);
  border-bottom: 1px solid color-mix(in srgb, var(--ui-foreground) 8%, transparent);
}
.ruler-left {
  top: 0;
  left: 0;
  bottom: 0;
  width: 20px;
  background: color-mix(in srgb, var(--ui-card) 55%, transparent);
  border-right: 1px solid color-mix(in srgb, var(--ui-foreground) 8%, transparent);
}
.ruler-tick {
  position: absolute;
  width: 1px;
  height: 6px;
  background: color-mix(in srgb, var(--ui-foreground) 35%, transparent);
}
.ruler-left .ruler-tick {
  width: 6px;
  height: 1px;
}
.ruler-tick span {
  position: absolute;
  top: 7px;
  left: 2px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  white-space: nowrap;
  transform: translateX(-50%);
}
.ruler-left .ruler-tick span {
  top: -4px;
  left: 8px;
  transform: none;
}

/* ===== 版本快照面板（P2）===== */

/* ===== 参考图底图列表（P2 多图）===== */
.ref-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 160px;
  overflow-y: auto;
}
.ref-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  background: var(--ui-field);
  border: 1px solid transparent;
  cursor: pointer;
}
.ref-item:hover {
  background: var(--ui-secondary);
}
.ref-item.active {
  border-color: var(--ui-primary);
  background: color-mix(in srgb, var(--ui-primary) 12%, transparent);
}
.ref-item-name {
  flex: 1;
  font-size: 12px;
  color: var(--ui-foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ref-item-del {
  width: 20px;
  height: 20px;
  border: none;
  background: transparent;
  color: var(--ui-muted-foreground);
  cursor: pointer;
  font-size: 13px;
  line-height: 1;
  border-radius: 3px;
}
.ref-item-del:hover {
  color: var(--ui-destructive);
  background: color-mix(in srgb, var(--ui-destructive) 12%, transparent);
}

/* ===== 版本快照面板（P2）===== */
.province-editor {
  position: absolute;
  right: 16px;
  top: 120px;
  width: 280px;
  background: color-mix(in srgb, var(--ui-card) 95%, transparent);
  border-radius: 8px;
  border: 1px solid var(--ui-border);
  box-shadow: var(--shadow-md);
  z-index: 100;
  cursor: default;
}
.province-editor .editor-header {
  cursor: move;
  user-select: none;
}
.editor-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 14px;
  border-bottom: 1px solid var(--ui-border);
}
.editor-header h3 {
  margin: 0;
  font-size: 13px;
  color: var(--ui-foreground);
  font-weight: 600;
}
.close-btn {
  background: none;
  border: none;
  font-size: 20px;
  cursor: pointer;
  color: var(--ui-muted-foreground);
  line-height: 1;
  padding: 0 4px;
}
.close-btn:hover { color: var(--ui-foreground); }
.editor-field {
  padding: 10px 14px;
  border-bottom: 1px solid var(--ui-border);
}
.editor-field:last-child { border-bottom: none; }
.editor-field label {
  display: block;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  margin-bottom: 4px;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}
.editor-field input,
.editor-field textarea {
  width: 100%;
  padding: 6px 8px;
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  font-size: 12px;
  font-family: "Microsoft YaHei", sans-serif;
  background: var(--ui-field);
  transition: border-color 0.15s;
}
.editor-field input:focus,
.editor-field textarea:focus {
  border-color: var(--ui-ring);
  outline: none;
}
.editor-field textarea { resize: vertical; }
.terrain-selector {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 4px;
}
.terrain-selector button {
  padding: 4px 0;
  border: 2px solid transparent;
  border-radius: 3px;
  font-size: 12px;
  cursor: pointer;
  opacity: 0.85;
  transition: all 0.15s;
  /* 默认深底兜底: 未带 style 彩底绑定的按钮白字不可读 */
  background: color-mix(in srgb, var(--ui-card) 95%, transparent);
  color: var(--ui-foreground);
}
.terrain-selector button[style*="background"] {
  color: var(--ui-primary-foreground);
}
.terrain-selector button:hover { opacity: 1; }
.terrain-selector button.active {
  opacity: 1;
  border-color: var(--ui-primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ui-primary) 30%, transparent);
}
.marker-icon {
  font-size: 15px;
  margin-right: 2px;
}

/* 区域编辑器样式 */
.region-editor .members-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 4px;
}
.member-tag {
  display: inline-block;
  padding: 2px 8px;
  background: var(--ui-muted);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-xl);
  font-size: 12px;
  color: var(--ui-foreground);
}

/* 工具栏小标签 */
.toolbar-label {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  margin: 0 2px;
  align-self: center;
}

/* A6：滚轮手势提示（笔刷参数区下方） */
.brush-wheel-hint {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  opacity: 0.75;
  margin: 2px 0 2px 2px;
  letter-spacing: 0.2px;
}

/* 线型/字号选择行 */
.line-style-row {
  display: flex;
  gap: 4px;
  /* 对齐/分布的按钮也走这一行，补了文字后会变宽 → 允许换行，别撑破面板 */
  flex-wrap: wrap;
}
.line-style-row button {
  padding: 4px 10px;
  border: 2px solid transparent;
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 12px;
  background: var(--ui-field);
  color: var(--ui-foreground);
}
.line-style-row button.active {
  border-color: var(--ui-primary);
  box-shadow: 0 0 6px color-mix(in srgb, var(--ui-primary) 50%, transparent);
}

/* 标签偏移输入行 */
.offset-row {
  display: flex;
  align-items: center;
  gap: 4px;
}
.offset-row span {
  font-size: 12px;
  color: var(--ui-muted-foreground);
}
.offset-row input {
  width: 56px;
  padding: 4px 6px;
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  font-size: 12px;
  background: var(--ui-field);
  color: var(--ui-foreground);
}
.mini-reset {
  background: none;
  border: 1px solid var(--ui-border);
  color: var(--ui-muted-foreground);
  cursor: pointer;
  font-size: 12px;
  /* 2026-11-05：按钮现在有文字（“↺ 重置”）→ 不能再锁 24×24，否则字被裁掉 */
  width: auto;
  height: 24px;
  padding: 0 8px;
  white-space: nowrap;
  border-radius: var(--radius-sm);
  line-height: 1;
}
.mini-reset:hover {
  color: var(--ui-foreground);
  background: var(--ui-secondary);
}

/* 标记图标输入 */
.icon-input-row {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}
.icon-input-row input {
  flex: 1;
  min-width: 80px;
}
.icon-pick-btn {
  width: 30px;
  height: 30px;
  border: 2px solid transparent;
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 15px;
  background: var(--ui-field);
}
.icon-pick-btn.active {
  border-color: var(--ui-primary);
}

/* 参考图面板 */
.ref-hint {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  margin: 4px 0 0;
  line-height: 1.4;
}
.ref-value {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  margin-left: 6px;
}
.refimage-editor input[type="range"] {
  width: 100%;
}
.active-btn {
  border-color: var(--ui-primary) !important;
  box-shadow: 0 0 6px color-mix(in srgb, var(--ui-primary) 50%, transparent);
  background: var(--ui-primary) !important;
  color: white !important;
}

/* 视图级动作条（非编辑模式）：地点簇 / 对象 / 快照 / 导出
   🔴 必须留在**文档流**内 —— 曾经的 position:absolute;top:12px;right:16px 会与
   .map-header 右侧的“编辑地图 / 采用自动区域 / 重新生成”重叠（同行同右边界必然撞），
   且因 DOM 顺序在后而把后者整片盖住 = 编辑入口完全不可见、点不到。 */
.view-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  flex-wrap: wrap;
  padding: 0 16px 8px;
}
.view-actions .adopt-btn {
  background: var(--ui-field);
}

/* 导出状态提示 */
.export-status {
  position: absolute;
  bottom: 16px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 90;
  background: var(--ui-card);
  color: var(--ui-foreground);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  padding: 8px 16px;
  font-size: 12px;
  max-width: 70%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  box-shadow: var(--shadow-md);
}

/* 地点簇对话框 */
.cluster-dialog-backdrop {
  position: absolute;
  inset: 0;
  background: var(--ui-overlay);
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: center;
}
.cluster-dialog {
  width: 320px;
  max-height: 80vh;
  overflow-y: auto;
  background: color-mix(in srgb, var(--ui-card) 95%, transparent);
  border-radius: 8px;
  border: 1px solid var(--ui-border);
  box-shadow: var(--shadow-lg);
}
.dialog-actions {
  display: flex;
  gap: 8px;
  padding: 12px 14px;
  justify-content: flex-end;
}
.dialog-actions .adopt-btn {
  padding: 6px 16px;
}

/* 批量移入区域对话框 */
.modal-overlay {
  position: fixed;
  inset: 0;
  background: var(--ui-overlay);
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
}
.modal-dialog {
  width: 380px;
  max-width: 90vw;
  background: var(--ui-card);
  border-radius: 10px;
  border: 1px solid var(--ui-border);
  box-shadow: var(--shadow-lg);
  padding: 20px;
}
.modal-dialog h3 {
  margin: 0 0 8px 0;
  font-size: 15px;
  color: var(--ui-foreground);
}
.modal-desc {
  margin: 0 0 16px 0;
  font-size: 13px;
  color: var(--ui-muted-foreground);
}
.form-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 14px;
}
.form-row label {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  font-weight: 500;
}
.form-row select,
.form-row input {
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid var(--ui-input);
  background: var(--ui-field);
  color: var(--ui-foreground);
  font-size: 13px;
}
.modal-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  margin-top: 16px;
}
.reparent-warning {
  font-size: 12px;
  color: var(--ui-warning);
  margin: 8px 0 0 0;
  line-height: 1.4;
}

/* A6（2026-10-29）：行星侧“生成地形”浮面板 —— 与剧本视图的 .gen-float 同口径（深色、不跟主题），
   因为它装的是深色参数面板（TerrainGenPanel），浅色主题下浅底会压成"读不出来的深字"。 */
.planet-gen-float {
  position: fixed;
  top: 72px;
  right: 18px;
  z-index: 60;
  width: 720px;
  max-width: 92vw;
  max-height: calc(100vh - 110px);
  overflow: auto;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-field);
  box-shadow: var(--shadow-lg);
}
</style>
