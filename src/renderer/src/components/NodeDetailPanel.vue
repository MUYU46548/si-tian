<template>
  <div v-if="node" class="detail-panel">
    <!-- 头部：图标 + 名称 + 层级 -->
    <div class="panel-hero" :style="heroStyle">
      <div class="hero-icon" :data-icon="layerIcon"><Icon :name="layerIcon" :size="22"/></div>
      <div class="hero-info">
        <h2 class="hero-title">{{ node.displayName || node.name }}</h2>
        <span v-if="node.displayName" class="hero-source-name">原文名：{{ node.name }}</span>
        <span class="hero-layer">{{ node.layerLabel || node.layer }}</span>
      </div>
      <Button variant="ghost" size="icon-sm" class="close-btn" @click="store.clearSelection()">×</Button>
    </div>

    <div class="panel-content" @click="handlePanelClick">
      <!-- 回退按钮（浏览历史非空时显示） -->
      <Button v-if="nodeHistory.length > 0" variant="outline" size="xs" class="history-back-btn" @click="goBackToNode" title="返回上一个查看的节点">
        ← 返回“{{ nodeHistory[nodeHistory.length - 1].displayName || nodeHistory[nodeHistory.length - 1].name }}”
      </Button>

      <!-- 操作按钮（高频前置，任何 tab 下常驻可见） -->
      <section v-if="!isPseudoNode" class="actions-section actions-section-top">
        <Button v-if="!isDraftNode" variant="default" size="xs" class="action-btn primary" @click="openSourceInObsidian">
          <span class="btn-icon"><Icon name="file-text" :size="14"/></span> 在 Obsidian 中打开
        </Button>
        <Button v-else variant="default" size="xs" class="action-btn primary" @click="promoteDraft" :disabled="promoting || store.isReadOnly"
                :title="store.isReadOnly ? store.readOnlyReason : '暂存节点尚无 Obsidian 词条：创建笔记后即可在知识库中检索/双链'">
          <span class="btn-icon"><Icon name="file-text" :size="14"/></span> {{ promoting ? '创建中…' : '创建 Obsidian 笔记' }}
        </Button>
        <Button v-if="!isDraftNode && node.sourcePath" variant="outline" size="xs" class="action-btn" @click="openSourceInReader"
                title="在司天内部读这篇笔记（双链也在应用内跳，不拉起 Obsidian）">
          <span class="btn-icon"><Icon name="book" :size="14"/></span> 在资料阅读器中打开
        </Button>
        <Button variant="outline" size="xs" class="action-btn locate-btn" @click="focusOnMap" :disabled="!canFocusOnMap"
                :title="boundBurgInfo ? '镜头定位到该节点绑定的聚落' : '镜头定位到该节点在地图上的位置'">
          <span class="btn-icon"><Icon name="target" :size="14"/></span> 在地图上定位
        </Button>
        <Button v-if="!isDraftNode" variant="outline" size="xs" class="action-btn" @click="revealInExplorer">
          <span class="btn-icon"><Icon name="folder" :size="14"/></span> 在文件夹中显示
        </Button>
        <Button variant="outline" size="xs" class="action-btn" @click="toggleLock" :title="isLocked ? '解除锁定（可拖拽/微调）' : '锁定位置（防误拖）'">
          <span class="btn-icon"><Icon :name="isLocked ? 'unlock' : 'lock'" :size="14"/></span> {{ isLocked ? '解除锁定' : '锁定位置' }}
        </Button>
        <Button variant="destructive" size="xs" class="action-btn danger" @click="removeFromMap" title="从地图移除该节点及其关联航道（可撤销）">
          <span class="btn-icon"><Icon name="trash" :size="14"/></span> 从地图移除
        </Button>
        <p v-if="promoteNotice" class="promote-notice" :class="promoteNotice.kind" data-testid="promote-notice">{{ promoteNotice.text }}</p>
      </section>

      <!-- 信息分区 tab（批次A5：概览=读、关系=跳转/归属、编辑=写操作） -->
      <div class="detail-tab-bar">
        <Button variant="ghost" size="xs" class="detail-tab-btn" :class="{ active: activeTab === 'overview' }" @click="activeTab = 'overview'">概览</Button>
        <Button variant="ghost" size="xs" class="detail-tab-btn" :class="{ active: activeTab === 'relations' }" @click="activeTab = 'relations'">
          关系<span v-if="relationsCount" class="tab-count">{{ relationsCount }}</span>
        </Button>
        <Button v-if="!isPseudoNode" variant="ghost" size="xs" class="detail-tab-btn" :class="{ active: activeTab === 'edit' }" @click="activeTab = 'edit'">编辑</Button>
      </div>

      <!-- ===== Tab 概览：元信息 + frontmatter(默认折叠) + 正文 ===== -->
      <template v-if="activeTab === 'overview'">
        <!-- 元数据区域：仅显示 TAGS + 层级 -->
        <section v-if="node.tags?.length || node.layer" class="meta-section meta-section-compact">
          <div class="meta-row" v-if="node.layer">
            <span class="meta-key">层级</span>
            <span class="meta-val">{{ node.layerLabel || node.layer }}</span>
          </div>
          <div class="meta-row" v-if="node.tags?.length">
            <span class="meta-key">TAGS</span>
            <span class="meta-val meta-tags">{{ node.tags.join(', ') }}</span>
          </div>
        </section>

        <!-- 正文区域 -->
        <section v-if="note" class="content-section">
          <div v-if="note.frontmatter && Object.keys(note.frontmatter).length" class="frontmatter-block" :class="{ collapsed: !isFmExpanded }">
            <div v-for="(val, key) in note.frontmatter" :key="key" class="fm-row">
              <span class="fm-key">{{ key }}:</span>
              <span class="fm-val">{{ formatFmValue(val) }}</span>
            </div>
            <Button variant="outline" size="xs" class="expand-btn" @click="isFmExpanded = !isFmExpanded">
              {{ isFmExpanded ? '收起详情' : `展开详情 (${Object.keys(note.frontmatter).length} 项)` }}
            </Button>
          </div>

          <div v-if="note.content" class="content-body" :class="{ collapsed: isContentLong && !isContentExpanded }">
            <div class="markdown-body" v-html="renderedContent"></div>
            <Button v-if="isContentLong" variant="outline" size="xs" class="expand-btn" @click="isContentExpanded = !isContentExpanded">
              {{ isContentExpanded ? '收起全文' : '展开全文' }}
            </Button>
          </div>
        </section>

        <!-- 设定卡读不到笔记时的**可读回落**（读料桥，2026-10-24）：
             库被切换 / 笔记被改名或删除时，`sourcePath` 会指向一个不存在的文件。
             以前这里只是 `note = null` → 正文区静默消失（用户以为"内容没了"）。
             现在给出来源路径 + 原因 + 两个出口（重试 / 全库搜这个名字），并且**绝不写任何东西**。 -->
        <section v-if="!isDraftNode && node.sourcePath && !loading && !note"
                 class="lore-missing" data-testid="lore-missing">
          <div class="section-header"><span class="section-title">设定卡</span></div>
          <p class="lore-missing-line">这篇笔记现在读不到：<code>{{ node.sourcePath }}</code></p>
          <p v-if="noteError" class="lore-missing-reason" data-testid="lore-missing-reason">{{ noteError }}</p>
          <p class="lore-missing-hint">可能是库已切换、或笔记被改名/删除。归属与坐标仍以项目文件为准，这里只读展示。</p>
          <div class="lore-missing-actions">
            <Button variant="outline" size="xs" class="action-btn" data-testid="lore-retry" @click="loadNote">重试</Button>
            <Button variant="outline" size="xs" class="action-btn" data-testid="lore-search" @click="searchVaultByName"
                    title="在全库资料里按这个名字找（只读检索，不改笔记）">全库搜索“{{ node.name }}”</Button>
          </div>
        </section>

        <!-- 关联资料（D2）：主笔记 = sourcePath；附加笔记存项目文件，不写笔记 -->
        <section v-if="!isDraftNode" class="linked-notes-section" data-testid="linked-notes">
          <div class="section-header">
            <span class="section-title">关联资料</span>
            <Button variant="outline" size="xs" class="expand-btn" :disabled="store.isReadOnly" @click="notePickerOpen = true"
                    title="把另一篇笔记挂到这个节点上（只存路径，不改笔记）">+ 绑定笔记</Button>
          </div>
          <div v-if="linkedNotes.length" class="linked-note-list">
            <div v-for="p in linkedNotes" :key="p" class="linked-note-row">
              <a class="linked-note" :title="p" @click="openLinkedNote(p)">
                <Icon name="file-text" :size="12"/> <span class="linked-note-path">{{ p }}</span>
              </a>
              <Button variant="destructive" size="xs" class="linked-note-remove" :disabled="store.isReadOnly" title="解除绑定" @click="removeLinkedNote(p)">解绑</Button>
            </div>
          </div>
          <p v-else class="linked-note-empty">还没有附加笔记；主笔记就是该节点的词条。</p>
        </section>

        <!-- 库内资料（读料桥，N3a-3）：按节点名做**只读**检索（主进程索引，不读正文）。
             传了 node-id 才出现“绑定 / 导入为节点”两个写口 —— 两者各一条撤销、只读态灰禁；
             不传就与省份/标记面板完全同形（纯只读）。实现只有 VaultLoreSection 一份。 -->
        <vault-lore-section
          :query="node.name"
          testid="node-vault"
          :node-id="node.id"
        />
      </template>

      <!-- ===== Tab 关系：节点间跳转 + 层级迁移 ===== -->
      <template v-else-if="activeTab === 'relations'">
        <!-- 伪节点提示 -->
        <div v-if="isPseudoNode" class="pseudo-node-tip">
          <div class="tip-icon"><Icon name="info" :size="16"/></div>
          <div class="tip-content">
            <p>太空标记/部队卡片为系内信息标识，无层级归属关系。</p>
            <p class="tip-sub">在单系地图中可查看其位置与标签信息。</p>
          </div>
        </div>
        <!-- 关系区域 -->
        <section v-else class="relations-section">
        <div class="section-header">
          <span class="section-title">关系</span>
        </div>
        
        <!-- 上级节点 -->
        <div v-if="node.parentId && parentNode" class="relation-group">
          <div class="relation-label">上级</div>
          <a class="relation-link parent-link" @click="navigateToNode(parentNode)">
            <span class="relation-icon">{{ getLayerIcon(parentNode.layer) }}</span>
            <span class="relation-name">{{ parentNode.displayName || parentNode.name }}</span>
          </a>
        </div>

        <!-- 子节点 -->
        <div v-if="childNodes.length" class="relation-group">
          <div class="relation-label">子节点 ({{ childNodes.length }})</div>
          <a 
            v-for="child in childNodes.slice(0, 6)" 
            :key="child.id" 
            class="relation-link child-link"
            @click="navigateToNode(child)"
          >
            <span class="relation-icon">{{ getLayerIcon(child.layer) }}</span>
            <span class="relation-name">{{ child.displayName || child.name }}</span>
          </a>
          <span v-if="childNodes.length > 6" class="relation-more">+{{ childNodes.length - 6 }} 更多...</span>
        </div>

        <!-- Wikilinks 关联 -->
        <div v-if="wikilinksFromContent.length" class="relation-group">
          <div class="relation-label">关联链接</div>
          <a 
            v-for="link in wikilinksFromContent.slice(0, 8)" 
            :key="link" 
            class="relation-link wikilink-item"
            @click="openInObsidian(link)"
          >
            <span class="relation-icon"><Icon name="link" :size="13"/></span>
            <span class="relation-name">{{ link }}</span>
          </a>
        </div>

        <!-- 关联航道 -->
        <div v-if="relatedHyperlanes.length" class="relation-group">
          <div class="relation-label">航道</div>
          <div v-for="h in relatedHyperlanes.slice(0, 6)" :key="h.id" class="relation-link hyperlane-link">
            <span class="relation-icon"><Icon name="route" :size="13"/></span>
            <span class="relation-name">{{ getNodeName(h.fromId === node.id ? h.toId : h.fromId) }}</span>
            <!-- 航道类型 / 删除同样是写入口（走 store → saveGeodata → guardWrite）：与上方
                 层级迁移下拉同口径灰禁并给原因（A-3 收尾，待决① C）。 -->
            <select
              class="hyperlane-type-select"
              :value="h.type"
              :disabled="store.isReadOnly"
              :title="store.isReadOnly ? (store.readOnlyReason || '只读：未打开项目') : `航道类型：${hyperlaneTypeLabels[h.type] || h.type}`"
              @change="updateHyperlaneType(h, $event.target.value)"
              @click.stop
            >
              <option v-for="t in hyperlaneTypes" :key="t.value" :value="t.value">{{ t.label }}</option>
            </select>
            <Button variant="destructive" size="xs" class="hyperlane-remove" :disabled="store.isReadOnly"
                    :title="store.isReadOnly ? (store.readOnlyReason || '只读：未打开项目') : '删除航道'"
                    @click.stop="removeHyperlane(h.id)">删除</Button>
          </div>
        </div>
      </section>

      <!-- 层级迁移 -->
      <section class="reparent-section">
        <div class="section-header">
          <span class="section-title">层级迁移</span>
          <span class="section-note">修改上级节点归属</span>
        </div>
        <div class="reparent-control">
          <label>上级节点</label>
          <input
            v-model="reparentSearchQuery"
            type="text"
            class="reparent-search-input"
            placeholder="搜索节点名称或层级..."
          />
          <!-- 挂靠迁移同样是写入口（走 store → saveGeodata → guardWrite）：无项目只读态
               画布仍可浏览 vault 数据、本面板可达，须与叙事状态下拉同口径灰禁并给原因。 -->
          <select :value="node.parentId ?? ''" :disabled="store.isReadOnly"
                  :title="store.isReadOnly ? (store.readOnlyReason || '只读：未打开项目') : '修改上级节点归属'"
                  @change="handleReparent($event.target.value || null)">
            <option value="">无（顶层 — 直接挂载于行星/星系下）</option>
            <option
              v-for="candidate in filteredParentCandidates"
              :key="candidate.id"
              :value="candidate.id"
            >
              {{ getLayerIcon(candidate.layer) }} {{ candidate.displayName || candidate.name }}（{{ store.layerLabels[candidate.layer] || candidate.layer }}）
            </option>
          </select>
          <p class="reparent-hint">
            {{ filteredParentCandidates.length }} / {{ parentCandidates.length }} 个可选目标 · 选择后立即生效，可撤销
          </p>
        </div>
      </section>
      </template>

      <!-- ===== Tab 编辑：标签 + 属性 + 坐标（全部写操作收拢） ===== -->
      <template v-else-if="activeTab === 'edit'">
        <!-- 标签云 -->
        <section v-if="node.tags?.length" class="tags-section">
        <div class="section-header">
          <span class="section-title">标签</span>
        </div>
        <div class="tags-cloud">
          <span 
            v-for="tag in node.tags" 
            :key="tag" 
            class="tag-badge"
            @click="searchByTag(tag)"
          >{{ tag }}</span>
        </div>
      </section>

      <!-- 属性编辑 -->
      <section class="property-section">
        <div class="section-header">
          <span class="section-title">属性</span>
          <span class="section-note">仅存缓存，重新提取后还原</span>
        </div>
        <!-- 2026-11-03 用户实测：“新建了一个世界，完全无法编辑，想重命名都做不到。点进去也没地方编辑。”
             真因：这个输入框**永远 disabled**，理由是“名称 = Markdown 文件名，去 Obsidian 改”。
             可项目态下实体的名字存在 `.sitian` 项目文件里，跟笔记文件名毫无关系 ——
             于是项目里新建的世界/星域是**任何地方都改不了名**的。项目态放开，走 renameEntity（一条 undo）。 -->
        <div class="prop-field">
          <label>名称</label>
          <input
            ref="nameInputEl"
            type="text"
            :value="node.name"
            :disabled="!canRenameEntity"
            data-testid="entity-name-input"
            :title="canRenameEntity
              ? '改的是项目文件里的实体名（不动 Markdown 笔记文件名）；Ctrl+Z 可撤销'
              : '名称对应 Markdown 文件名，请在 Obsidian 中重命名'"
            @change="updateName($event.target.value)"
          />
        </div>
        <div v-if="nameError" class="prop-field" data-testid="entity-name-error">
          <span class="name-error">{{ nameError }}</span>
        </div>
        <div class="prop-field">
          <label>显示名称</label>
          <input type="text" :value="node.displayName || ''" @change="updateDisplayName($event.target.value)" placeholder="留空使用原文名（如 时间钟楼（建筑）→ 时间钟楼）" />
        </div>
        <div class="prop-field">
          <label>层级</label>
          <select :value="node.layer" @change="updateLayer($event.target.value)">
            <option v-for="l in editableLayers" :key="l.value" :value="l.value">{{ l.label }}</option>
          </select>
        </div>
        <div class="prop-field" v-if="isPlaceNode">
          <label>地点类型</label>
          <select :value="node.placeType || ''" @change="updatePlaceType($event.target.value)">
            <option value="">未设置（回落默认样式）</option>
            <!-- 选项 = 8 枚举 ∪ 当前值（placeTypeOptions）：只给 8 枚举会把笔记手写的第 9 种值
                 静默显示成“未设置”，用户一动下拉就把它抹掉（A-3 补刀①） -->
            <option v-for="t in placeTypeOptions(node.placeType)" :key="t" :value="t">{{ t }}</option>
          </select>
        </div>
        <div class="prop-field" v-if="isStarNode">
          <label>光谱类型</label>
          <select :value="node.starType || 'G'" @change="updateStarType($event.target.value)">
            <option v-for="t in starTypes" :key="t.value" :value="t.value">{{ t.label }}</option>
          </select>
        </div>
        <!-- 2027-01-02 非恒星天体类型：行星层节点的形态（行星 / 矮行星 / 小行星 / 彗星 / 星云 / 星团） -->
        <div class="prop-field" v-if="isPlanetBodyNode">
          <label>天体形态</label>
          <select :value="bodyFormValue" data-testid="node-body-form" @change="updateBodyForm($event.target.value)">
            <option v-for="f in bodyFormOptions" :key="f.id" :value="f.id">{{ f.label }}</option>
          </select>
        </div>
        <!-- P1-3 聚落：人口 / 文化归属 / Burg Editor -->
        <div class="prop-field" v-if="isSettlementNode" data-testid="settlement-pop-field">
          <label>人口</label>
          <div class="pop-row">
            <input
              type="range" min="0" max="100" step="1" class="pop-slider"
              data-testid="settlement-pop-slider"
              :value="popSlider"
              @input="onPopSlider($event.target.value, false)"
              @change="onPopSlider($event.target.value, true)"
            />
            <input
              type="number" class="pop-number" data-testid="settlement-pop-input"
              :value="settlementPop" :min="POP_MIN" :max="POP_MAX" step="100"
              @change="onPopNumber($event.target.value)"
            />
          </div>
          <div class="pop-hint" data-testid="settlement-tier">{{ tierLabel }} · 图标 ×{{ tierScale }}</div>
        </div>
        <div class="prop-field" v-if="isSettlementNode">
          <label>文化归属</label>
          <div class="culture-row">
            <select :value="cultureId" data-testid="settlement-culture" @change="onCultureChange($event.target.value)">
              <option :value="-1">无归属</option>
              <option v-for="c in cultures" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
            <span
              v-if="currentCulture" class="culture-swatch"
              :style="{ background: currentCulture.color }" :title="currentCulture.name"
            ></span>
            <Button variant="outline" size="xs" class="mini-add" title="新建文化" data-testid="settlement-add-culture" @click="createCulture">新建</Button>
          </div>
        </div>
        <div class="prop-field" v-if="isSettlementNode">
          <label>高级编辑</label>
          <Button variant="outline" size="xs" class="burg-editor-btn" data-testid="open-burg-editor" @click="burgEditorOpen = true">
            <Icon name="castle" :size="13"/> 聚落编辑（规模 / 人口 / 文化）
          </Button>
        </div>
        <div class="prop-field" v-if="isSettlementNode" data-testid="settlement-burg-binding">
          <label>场景聚落</label>
          <span v-if="boundBurgInfo" class="binding-value">{{ boundBurgInfo.burg.name || boundBurgInfo.burg.id }}</span>
          <span v-else class="binding-empty">未绑定（在历史剧本的聚落面板里绑定）</span>
        </div>
        <!-- 叙事状态（2026-09-24）：用户决策“毁灭只是叙事状态，不是数据删除”——
             状态只影响**怎么显示**（画布/列表淡化），坐标 / 地图 / 剧本数据一律完整保留。
             清空数据才是真的毁掉历史地图，所以这里绝不联动任何删除。 -->
        <div class="prop-field" data-testid="entity-status-field">
          <label>叙事状态</label>
          <select
            class="status-select"
            :value="currentStatus"
            :disabled="store.isReadOnly"
            :title="statusHint"
            @change="onStatusChange($event.target.value)"
          >
            <option v-for="s in statusChoices" :key="s.id" :value="s.id">{{ s.label }}</option>
          </select>
          <p class="status-hint">{{ statusHint }}</p>
        </div>

        <div class="prop-field">
          <label>标签</label>
          <div class="tag-editor">
            <span v-for="tag in node.tags || []" :key="tag" class="tag-badge removable">
              {{ tag }}
              <Button variant="destructive" size="xs" class="tag-remove" @click="removeTag(tag)" title="移除标签">移除</Button>
            </span>
            <span v-if="!(node.tags || []).length" class="tag-empty">无标签</span>
            <input
              v-model="newTagInput"
              class="tag-input"
              placeholder="+ 添加标签"
              @keydown.enter.prevent="addTag"
              @keydown.tab.prevent="addTag"
              @blur="addTag"
            />
          </div>
        </div>
      </section>

      <!-- 坐标编辑 -->
      <section v-if="!isPseudoNode" class="coordinate-section">
        <div class="section-header">
          <span class="section-title">坐标</span>
        </div>
        <div class="coordinate-inputs">
          <div class="coord-field">
            <label>X</label>
            <input 
              type="number" 
              :value="node.coordinate?.x" 
              @input="updateCoordinate('x', $event.target.value)"
              step="1"
              placeholder="0"
            />
          </div>
          <div class="coord-field">
            <label>Y</label>
            <input 
              type="number" 
              :value="node.coordinate?.y" 
              @input="updateCoordinate('y', $event.target.value)"
              step="1"
              placeholder="0"
            />
          </div>
        </div>
      </section>
      </template>

    </div>
  
  <!-- P1-3 Burg Editor（双击面板标题也可打开；专业编辑窗口） -->
  <div v-if="burgEditorOpen && node" class="burg-editor-backdrop" @click.self="burgEditorOpen = false">
    <div class="burg-editor" data-testid="burg-editor">
      <div class="burg-header">
        <h3><Icon name="castle" :size="16"/> 聚落编辑 — {{ node.displayName || node.name }}</h3>
        <Button variant="outline" size="xs" class="burg-close" @click="burgEditorOpen = false">关闭</Button>
      </div>
      <div class="burg-body">
        <div class="burg-row">
          <label>人口</label>
          <input
            type="range" min="0" max="100" step="1" class="pop-slider"
            data-testid="burg-pop-slider"
            :value="popSlider"
            @input="onPopSlider($event.target.value, false)"
            @change="onPopSlider($event.target.value, true)"
          />
          <input
            type="number" class="pop-number" data-testid="burg-pop-input"
            :value="settlementPop" :min="POP_MIN" :max="POP_MAX" step="100"
            @change="onPopNumber($event.target.value)"
          />
        </div>
        <div class="burg-row">
          <label>文化</label>
          <select :value="cultureId" data-testid="burg-culture" @change="onCultureChange($event.target.value)">
            <option :value="-1">无归属</option>
            <option v-for="c in cultures" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
          <Button variant="outline" size="xs" class="mini-add" @click="createCulture" title="新建文化">新建</Button>
          <span v-if="currentCulture" class="culture-swatch" :style="{ background: currentCulture.color }"></span>
        </div>
        <div class="burg-row">
          <label>缩放</label>
          <input
            type="range" min="0.5" max="2" step="0.05" class="pop-slider"
            data-testid="burg-size-slider"
            :value="settlementSize" @input="onSizeInput($event.target.value)" @change="onSizeInput($event.target.value)"
          />
          <span class="burg-num">×{{ settlementSize }}</span>
        </div>
        <div class="burg-summary" data-testid="burg-summary">
          <div class="burg-summary-tier">{{ tierLabel }}</div>
          <div class="burg-summary-hint">
            预计地图尺寸 ×{{ (tierScale * settlementSize).toFixed(2) }} ·
            {{ currentCulture ? ('文化：' + currentCulture.name) : '无文化归属' }}
          </div>
        </div>
      </div>
      <div class="burg-footer">
        <Button variant="default" size="xs" class="adopt-btn" @click="burgEditorOpen = false">完成</Button>
      </div>
    </div>
  </div>

  <!-- 绑定附加笔记（D2）：主笔记 = sourcePath；附加笔记存项目文件，不写笔记 -->
  <note-picker
    :visible="notePickerOpen"
    title="绑定附加资料"
    :exclude-paths="linkedNoteExclude"
    @pick="addLinkedNote"
    @close="notePickerOpen = false"
  />
</div>
</template>

<script setup>
import { targetMatches, targetClosest } from '../utils/eventTarget';
import { iconSvg } from '../utils/iconSvg';
import Icon from './Icon.vue';
import NotePicker from './NotePicker.vue';
import { Button } from './ui/button';
// 读料桥（N3a-3）：库内资料段的**唯一实现**（省份 / 标记 / 节点三处共用；这里传 node-id 才有写口）
import VaultLoreSection from './VaultLoreSection.vue';
import { openNote, openNoteSearch } from '../utils/noteReader';
import { usePromptDialog } from '../composables/usePromptDialog';
import { ref, computed, watch } from 'vue';
import { marked } from 'marked';
import { useGeodataStore } from '../store/geodata';
// 项目态改名：走桥接的动态 import 入口（2026-11-03）；本文件不静态 import projectStore
import { renameEntityInProject } from '../store/canvasBridge';
// 单一写闸门：转正会新建 .md → 属落盘写，只读态必须拦（Phase 2.4 接线）
import { guardWrite } from '../store/writeGate';
import { openObsidianUri } from '../utils/vault';
import { nodeIdFromNoteResult } from '../utils/normalizeId';
import { findBurgForNode } from '../utils/burgBinding';
import {
  POP_MIN, POP_MAX, CULTURE_NONE_ID, CULTURE_COLORS,
  popToSlider, sliderToPop, tierOf, tierLabelOf, formatPop,
  isSettlementLayer, defaultSettlementMeta, resolveCulture,
} from '../utils/settlement';

// marked 配置
marked.setOptions({ gfm: true, breaks: true });

const store = useGeodataStore();
const { askText } = usePromptDialog();
const note = ref(null);
const noteError = ref('');      // 读不到笔记时的原因（读料桥的可读回落用）
const loading = ref(false);
const isContentExpanded = ref(false);
const isFmExpanded = ref(false); // frontmatter 默认折叠（批次A5）
const activeTab = ref('overview'); // overview=概览 | relations=关系 | edit=编辑（批次A5）
const newTagInput = ref('');
const reparentSearchQuery = ref('');

const node = computed(() => store.selectedNode);

// ── 项目态改名（2026-11-03）──────────────────────────────────────────────────
// 项目文件的实体名归 projectStore 所有（renameEntity 不改 id、不级联引用、一条 undo）；
// 只在项目打开时放开输入框 —— 知识库态的 name 真的是文件名，改了只会造成两份事实源。
// 走 canvasBridge 的动态 import 入口（不在本文件静态 import projectStore：store 是惰性实例化的，
// 一个属性面板不该在启动时就把它拉起来）。
const canRenameEntity = computed(() => !store.isReadOnly && !!node.value);
const nameError = ref('');
const nameInputEl = ref(null);

async function updateName(value) {
  if (!node.value || !canRenameEntity.value) return;
  const target = node.value;
  const next = String(value || '').trim();
  nameError.value = '';
  const restore = () => { if (nameInputEl.value) nameInputEl.value.value = target.name || ''; };
  if (!next || next === target.name) { restore(); return; }
  const res = await renameEntityInProject(target.id, next);
  if (!res || !res.success) {
    nameError.value = (res && (res.error || res.reason)) || '改名失败';
    restore();
    return;
  }
  window.dispatchEvent(new CustomEvent('sitian:coordinate-updated'));
}

// ===== 关联资料（D2）：主笔记 = sourcePath；附加笔记 = notePaths（项目字段，不写笔记）=====
const notePickerOpen = ref(false);
const linkedNotes = computed(() => {
  const list = node.value && node.value.notePaths;
  return Array.isArray(list) ? list.filter((p) => typeof p === 'string' && p) : [];
});
const linkedNoteExclude = computed(() => {
  const main = node.value && node.value.sourcePath;
  return [main, ...linkedNotes.value].filter(Boolean);
});

function openSourceInReader() {
  if (node.value && node.value.sourcePath) openNote(node.value.sourcePath);
}

function openLinkedNote(path) {
  if (path) openNote(path);
}

function addLinkedNote(path) {
  if (!path || !node.value) return;
  if (store.isReadOnly) return;
  const next = [...linkedNotes.value, path];
  store.updateNode(node.value.id, { notePaths: next });
  notePickerOpen.value = false;
}

function removeLinkedNote(path) {
  if (!node.value || store.isReadOnly) return;
  const next = linkedNotes.value.filter((p) => p !== path);
  store.updateNode(node.value.id, { notePaths: next });
}

// 可编辑层级列表（与 LAYER_ORDER 一致，排除 world 顶层容器避免误改）
const editableLayers = [
  { value: 'star_domain', label: '星域' },
  { value: 'galaxy', label: '星系' },
  { value: 'star', label: '恒星' },
  { value: 'planet', label: '行星' },
  { value: 'moon', label: '卫星' },
  { value: 'region', label: '区域' },
  { value: 'city', label: '城市' },
  { value: 'town', label: '城镇' },
  { value: 'village', label: '村庄' },
  { value: 'facility', label: '设施' },
  { value: 'location', label: '地点' },
  { value: 'unknown', label: '未知' },
];

// 地点类型（第二维度，与提取脚本一致）—— 枚举与层级口径**单源**在 utils/placeTypes.js（A-3）
import { PLACE_TYPE_LAYERS, placeTypeOptions } from '../utils/placeTypes';
const isPlaceNode = computed(() => !!node.value && PLACE_TYPE_LAYERS.includes(node.value.layer));
const isStarNode = computed(() => node.value?.layer === 'star');

// 2027-01-02 非恒星天体类型：行星层节点的形态（行星 / 矮行星 / 小行星 / 彗星 / 星云 / 星团；空间站不是天体形态）
import { BODY_FORMS, normalizeBodyForm } from '../utils/system3dScene.js';
const bodyFormOptions = BODY_FORMS;
const isPlanetBodyNode = computed(() => !!node.value && node.value.layer === 'planet'
  && !(Array.isArray(node.value.tags) && node.value.tags.includes('空间站')));
const bodyFormValue = computed(() => normalizeBodyForm(node.value?.bodyForm));

// 恒星光谱类型（与 systemOrbit.js 的 STAR_TYPES 共用一份口径，B1；2027-01-02 补全白矮/红巨/褐矮/脉冲星）
const starTypes = [
  { value: 'O', label: 'O型（蓝星）' },
  { value: 'B', label: 'B型（蓝白星）' },
  { value: 'A', label: 'A型（白星）' },
  { value: 'F', label: 'F型（黄白星）' },
  { value: 'G', label: 'G型（黄星）' },
  { value: 'K', label: 'K型（橙星）' },
  { value: 'M', label: 'M型（红星）' },
  { value: 'WD', label: '白矮星' },
  { value: 'RG', label: '红巨星' },
  { value: 'BD', label: '褐矮星' },
  { value: 'NS', label: '中子星（特殊天体）' },
  { value: 'PSR', label: '脉冲星（特殊天体）' },
  { value: 'BH', label: '黑洞（特殊天体）' },
];

// 航道类型选项
const hyperlaneTypes = [
  { value: 'local', label: '域内' },
  { value: 'cross_domain', label: '跨域' },
  { value: 'hyperjump', label: '跳跃' },
  { value: 'trade', label: '贸易路线' },
];
const hyperlaneTypeLabels = Object.fromEntries(hyperlaneTypes.map(t => [t.value, t.label]));

// 层级图标映射
const LAYER_ICONS = {
  world: 'globe', star_domain: 'orbit', galaxy: 'sun', star: 'sparkles',
  planet: 'globe', moon: 'moon', region: 'map', city: 'building',
  town: 'home', village: 'home', facility: 'building', location: 'map-pin', unknown: 'help-circle',
  space_marker: 'crosshair', fleet_card: 'flag',
};

const layerIcon = computed(() => LAYER_ICONS[node.value?.layer] || 'help-circle');

// 伪节点（太空标记/部队卡片）：无 Obsidian 正文、无层级关系，需简化面板
const isPseudoNode = computed(() =>
  node.value?.layer === 'space_marker' || node.value?.layer === 'fleet_card'
);

// 暂存（draft）节点：司天内创建、尚无 Obsidian 词条 —— 无 sourcePath
// （兼容两种标记：新建入口写 draft:true；旧数据仅凭 sourcePath 为空判定）
const isDraftNode = computed(() =>
  !!node.value && !isPseudoNode.value && (node.value.draft === true || !node.value.sourcePath)
);
const promoting = ref(false);
// 转正结果提示：id 同步成功 / 同名冲突降级 —— 用状态字段而非 emoji 前缀（便于断言与样式化）
const promoteNotice = ref(null);

// 头部背景样式（根据层级）
const heroStyle = computed(() => {
  const colors = {
    world: 'linear-gradient(135deg, #1a1a2e 0%, #16213e 100%)',
    star_domain: 'linear-gradient(135deg, #0f3460 0%, #16213e 100%)',
    galaxy: 'linear-gradient(135deg, #533483 0%, #1a1a2e 100%)',
    planet: 'linear-gradient(135deg, #2d6a4f 0%, #1b4332 100%)',
    city: 'linear-gradient(135deg, #386fa4 0%, #1b3a5c 100%)',
    town: 'linear-gradient(135deg, #5c8001 0%, #3a5001 100%)',
  };
  const bg = colors[node.value?.layer] || 'linear-gradient(135deg, #1a1a2e 0%, #0d1117 100%)';
  return { background: bg };
});

// ===== P1-3 聚落（人口 / 文化归属 / Burg Editor） =====
const burgEditorOpen = ref(false);
const popDraft = ref(null);   // 拖动滑块期间的本地预览值（松手才落 undo 栈）

const isSettlementNode = computed(() => isSettlementLayer(node.value?.layer));
// 聚落 ↔ 场景节点（2026-12-24）：节点侧只读反查；绑定字段只在 burg.nodeId 一处。
const boundBurgInfo = computed(() => (
  isSettlementNode.value ? findBurgForNode(store.baseMaps, node.value?.id) : null
));

/** 聚落所属行星 id：沿 parentId 向上找 layer === 'planet' 的祖先 */
const settlementPlanetId = computed(() => {
  const n = node.value;
  if (!n) return null;
  if (n.layer === 'planet') return n.id;
  let cur = n;
  const seen = new Set();
  while (cur?.parentId && !seen.has(cur.parentId)) {
    seen.add(cur.parentId);
    const p = store.nodes.find(x => x.id === cur.parentId);
    if (!p) return null;
    if (p.layer === 'planet') return p.id;
    cur = p;
  }
  return null;
});

const cultures = computed(() => {
  const pid = settlementPlanetId.value;
  return (pid && store.mapData?.[pid]?.cultures) || [];
});

const settlementPop = computed(() => {
  if (popDraft.value !== null) return popDraft.value;
  const n = node.value;
  if (!n) return POP_MIN;
  if (Number.isFinite(n.population) && n.population > 0) return n.population;
  return defaultSettlementMeta(n.layer).population;
});

const popSlider = computed(() => popToSlider(settlementPop.value));
const tierLabel = computed(() => tierLabelOf(settlementPop.value));
const tierScale = computed(() => tierOf(settlementPop.value).scale);

const cultureId = computed(() => {
  const n = node.value;
  if (!n || n.cultureId === undefined || n.cultureId === null) return CULTURE_NONE_ID;
  return n.cultureId;
});
const currentCulture = computed(() => resolveCulture(cultures.value, cultureId.value));

const settlementSize = computed(() => {
  const n = node.value;
  return Number.isFinite(n?.sizeScale) && n.sizeScale > 0 ? n.sizeScale : 1;
});

/** commit=false：只更新预览（滑块拖动中，避免刷屏 undo）；commit=true：写入节点（一条 undo） */
function onPopSlider(value, commit) {
  const pop = sliderToPop(value);
  popDraft.value = pop;
  if (commit) {
    popDraft.value = null;
    store.updateNode(node.value.id, { population: pop });
  }
}

function onPopNumber(value) {
  const pop = Math.round(Math.min(POP_MAX, Math.max(POP_MIN, Number(value) || POP_MIN)));
  popDraft.value = null;
  store.updateNode(node.value.id, { population: pop });
}

function onCultureChange(value) {
  const id = Number(value);
  store.updateNode(node.value.id, { cultureId: Number.isFinite(id) ? id : CULTURE_NONE_ID });
}

function onSizeInput(value) {
  const v = Math.min(2, Math.max(0.5, Number(value) || 1));
  store.updateNode(node.value.id, { sizeScale: Math.round(v * 100) / 100 });
}

async function createCulture() {
  const pid = settlementPlanetId.value;
  if (!pid) { alert('请先在地图上进入该聚落所属的行星'); return; }
  const name = await askText({ title: '文化名称', defaultValue: '新文化' });
  if (!name) return;
  // 关键：文化列表存在 mapData 里，而 mapData 是“进入行星视图才懒加载”的。
  // 从左侧树直接点开聚落详情时缓存可能为空 —— 先按需加载，否则写进去的文化会被当成
  // 空 mapData 覆盖写回磁盘（丢数据）。
  await store.loadMapData(pid);
  const existing = cultures.value.length;
  const item = store.addCulture(pid, {
    id: Date.now(),
    name: name.trim(),
    color: CULTURE_COLORS[existing % CULTURE_COLORS.length],
  });
  if (item) store.updateNode(node.value.id, { cultureId: item.id });
}

// 打开聚落详情时按需加载所属行星的 mapData（文化列表来源）
watch(settlementPlanetId, (pid) => { if (pid) store.loadMapData(pid); }, { immediate: true });

// 获取层级图标
function getLayerIcon(layer) {
  return LAYER_ICONS[layer] || 'help-circle';
}

// 计算 frontmatter 是否有内容
const hasFrontmatter = computed(() => {
  return note.value?.frontmatter && Object.keys(note.value.frontmatter).length > 0;
});

// 提取 wikilinks（从正文中解析）
const wikilinksFromContent = computed(() => {
  if (!note.value?.content) return [];
  const links = new Set();
  const regex = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
  let match;
  while ((match = regex.exec(note.value.content)) !== null) {
    links.add(match[1].trim());
  }
  return [...links];
});

// 预处理 Obsidian 语法
function preprocessObsidianSyntax(content) {
  if (!content) return '';
  let processed = content;
  
  // ![[image.png]] → 图片占位
  processed = processed.replace(/!\[\[([^\]]+)\]\]/g, 
    '<span class="obsidian-image">' + iconSvg('camera', { size: 14, style: 'margin-right:4px' }) + '$1</span>');
  
  // [[显示名|链接]] → 可点击链接
  processed = processed.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, 
    '<a class="wikilink" data-link="$2">$1</a>');
  
  // [[链接]] → 可点击链接（名称=链接）
  processed = processed.replace(/\[\[([^\]]+)\]\]/g, 
    '<a class="wikilink" data-link="$1">$1</a>');
  
  // Obsidian callout 语法转换
  processed = processed.replace(/^>\s\[!(\w+)\]\s*(.*)$/gm, (match, type, title) => {
    return `<div class="callout callout-${type}" data-type="${type}"><div class="callout-title">${title || type.toUpperCase()}</div><div class="callout-content">`;
  });
  processed = processed.replace(/^>\s(?!\[)(.*)$/gm, '$1');
  
  return processed;
}

const renderedContent = computed(() => {
  if (!note.value?.content) return '';
  const preprocessed = preprocessObsidianSyntax(note.value.content);
  return marked.parse(preprocessed);
});

// 内容过长时显示折叠按钮
const isContentLong = computed(() => {
  return (note.value?.content?.length || 0) > 800;
});

// 关联航道
const relatedHyperlanes = computed(() => {
  if (!node.value) return [];
  return store.getHyperlanesForNode(node.value.id);
});

// 父节点
const parentNode = computed(() => {
  if (!node.value?.parentId) return null;
  return store.nodes.find(n => n.id === node.value.parentId);
});

// 子节点
const childNodes = computed(() => {
  if (!node.value) return [];
  return store.nodes.filter(n => n.parentId === node.value.id);
});

// 关系 tab 徽标计数（子节点 + 关联链接 + 航道）
const relationsCount = computed(() =>
  childNodes.value.length + wikilinksFromContent.value.length + relatedHyperlanes.value.length
);

// 计算当前节点的所有后代节点 ID（用于过滤父节点候选）
function getDescendantIds(nodeId) {
  const descendants = new Set();
  const queue = [nodeId];
  while (queue.length > 0) {
    const current = queue.shift();
    const children = store.nodes.filter(n => n.parentId === current);
    for (const child of children) {
      if (!descendants.has(child.id)) {
        descendants.add(child.id);
        queue.push(child.id);
      }
    }
  }
  return descendants;
}

// 父节点候选列表：排除自身和后代，按层级分组排序
const parentCandidates = computed(() => {
  if (!node.value) return [];
  const descendants = getDescendantIds(node.value.id);
  return store.nodes
    .filter(n => n.id !== node.value.id && !descendants.has(n.id))
    .sort((a, b) => {
      const order = ['world', 'star_domain', 'galaxy', 'planet', 'region', 'city', 'town', 'village', 'facility', 'location'];
      return order.indexOf(a.layer) - order.indexOf(b.layer);
    });
});

// 搜索过滤后的候选列表
const filteredParentCandidates = computed(() => {
  const candidates = parentCandidates.value;
  const query = reparentSearchQuery.value.trim().toLowerCase();
  if (!query) return candidates;
  return candidates.filter(c => {
    const name = (c.displayName || c.name || '').toLowerCase();
    const layer = (store.layerLabels[c.layer] || c.layer || '').toLowerCase();
    return name.includes(query) || layer.includes(query) || c.layer.toLowerCase().includes(query);
  });
});

function getParentName(parentId) {
  const parent = store.nodes.find(n => n.id === parentId);
  return parent?.name || parentId;
}

// 层级迁移处理
function handleReparent(newParentId) {
  if (!node.value) return;
  const currentParentId = node.value.parentId ?? null;
  if ((newParentId === null && currentParentId === null) || newParentId === currentParentId) return;

  const targetName = newParentId ? (store.nodes.find(n => n.id === newParentId)?.name || '未知') : '无（顶层）';
  const currentName = currentParentId ? (store.nodes.find(n => n.id === currentParentId)?.name || '未知') : '无（顶层）';
  
  // 确认迁移
  const confirmed = confirm(`确定将“${node.value.name}”的上级节点从“${currentName}”修改为“${targetName}”？`);
  if (!confirmed) return;

  const result = store.reparentNode(node.value.id, newParentId);
  if (!result.success) {
    alert('迁移失败：' + result.reason);
    const selectEl = document.querySelector('.reparent-control select');
    if (selectEl) selectEl.value = currentParentId ?? '';
  }
}

function getNodeName(nodeId) {
  const n = store.nodes.find(x => x.id === nodeId);
  return n?.name || nodeId;
}

function formatFmValue(val) {
  if (Array.isArray(val)) return val.join(', ');
  return String(val);
}

// 节点浏览历史（用于回退按钮）
const nodeHistory = ref([]);

// 导航到节点（记录历史）
function navigateToNode(targetNode) {
  if (targetNode) {
    // 将当前节点压入历史栈
    if (node.value && node.value.id !== targetNode.id) {
      nodeHistory.value.push(node.value);
      // 限制历史栈长度，防止无限增长
      if (nodeHistory.value.length > 20) {
        nodeHistory.value.shift();
      }
    }
    store.selectNode(targetNode);
  }
}

// 返回上一个查看的节点
function goBackToNode() {
  if (nodeHistory.value.length > 0) {
    const prevNode = nodeHistory.value.pop();
    store.selectNode(prevNode);
  }
}

// ── 叙事状态（2026-09-24）────────────────────────────────────────────────────
// 决策：**毁灭只是叙事状态**，不是数据删除。实体可以保留（用状态标记），也可以根本不建
// （那种情况走“剧本底图自持高度图”，见 docs/A1_DATA_MODEL_DECISION.md 第六节）。
import { statusOptions, resolveStatus, statusMeta } from '../utils/entityStatus';

const statusChoices = statusOptions();
const currentStatus = computed(() => resolveStatus(node.value && node.value.status));
const statusHint = computed(() => statusMeta(node.value && node.value.status).hint);

/** 走 updateNode（通用 patch + 一条 undo）——与其它属性编辑同一条路径 */
function onStatusChange(next) {
  if (!node.value) return;
  store.updateNode(node.value.id, { status: resolveStatus(next) });
}

// 标签搜索
function searchByTag(tag) {
  const event = new CustomEvent('sitian:search-tag', { detail: tag });
  window.dispatchEvent(event);
}

// 加载 Obsidian 内容（**只读**：只有 readObsidianNote，绝不写笔记）
async function loadNote() {
  noteError.value = '';
  if (!node.value?.sourcePath) {
    note.value = null;
    return;
  }

  loading.value = true;
  try {
    const result = await window.sitianAPI.readObsidianNote(node.value.sourcePath);
    if (result.success) {
      note.value = result.data;
    } else {
      note.value = null;
      noteError.value = (result && result.error) || '读取失败（原因未知）';
    }
  } catch (e) {
    console.error('Failed to load note:', e);
    note.value = null;
    noteError.value = (e && e.message) || '读取时抛错';
  } finally {
    loading.value = false;
  }
}

/** 读不到笔记时的出口：拿节点名去全库搜（只读检索；搜索面板自己会打开阅读器） */
function searchVaultByName() {
  openNoteSearch(node.value && node.value.name ? node.value.name : '');
}

watch(node, () => {
  isContentExpanded.value = false;
  isFmExpanded.value = false;
  activeTab.value = 'overview';
  loadNote();
}, { immediate: true });

// 同一节点**就地**改 sourcePath 时也要重读（读料桥：换库/重连会把路径换掉，
// 而 `updateNode` 是就地改对象 → `watch(node)` 看不到引用变化，正文会停在旧内容上）。
watch(() => (node.value && node.value.sourcePath) || '', (path, prev) => {
  if (path !== prev) loadNote();
});

// 操作
async function openSourceInObsidian() {
  if (!node.value?.sourcePath) return;
  await openObsidianUri(node.value.sourcePath);
}

// 暂存节点转正：创建 Obsidian 笔记 → 回填 sourcePath（转正后不再是 draft）
// ★ id 连续性（2026-09-16）：笔记落盘后把节点 id 从随机 id 切换为 normalizeId(文件名)，
//   并级联更新全部引用（子节点 parentId / 地图数据 / 剧本归属 / 建筑内部 …）。否则下次
//   extract-data 会按文件名再生成一个同义节点，而引用仍指向旧 id（幽灵引用）。
//   目标 id 已被占用时降级为“只回填 sourcePath，id 不变”，不阻断转正，并在面板内提示。
async function promoteDraft() {
  const n = node.value;
  if (!n || promoting.value) return;
  // 只读态（无项目 + 严格模式）拒绝落盘写；正常态 guard 恒 ok，行为零变化
  const gate = guardWrite('创建 Obsidian 笔记');
  if (!gate.ok) { promoteNotice.value = { kind: 'warn', text: gate.error }; return; }
  promoting.value = true;
  promoteNotice.value = null;
  try {
    const result = await window.sitianAPI.createObsidianNote({
      name: n.name, layer: n.layer, parentId: n.parentId,
      // 上层区域要写成能解析的 wikilink → 优先给父节点**名字**（父 id 只是兜底）
      parentName: parentNode.value ? parentNode.value.name : '',
      tags: n.tags || [],
      // 🔴 不传 coordinate：坐标是编辑器元数据，永不写入 frontmatter（AGENTS 红线）
      content: `# ${n.name}\n\n`,
    });
    if (!result?.success) {
      alert('创建笔记失败：' + (result?.error || '未知错误'));
      return;
    }
    const newId = nodeIdFromNoteResult(result, n.name);
    const changeResult = store.changeNodeId(n.id, newId);
    // 注意：changeNodeId 成功时是**就地**改 id，n.id 已变为 newId —— 后续按 n.id 查找仍有效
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
    await loadNote();
  } catch (e) {
    alert('创建笔记失败：' + e.message);
  } finally {
    promoting.value = false;
  }
}

// 在地图上定位：节点有坐标且当前视图能展示时才可用
const canFocusOnMap = computed(() => {
  const n = node.value;
  if (isSettlementNode.value && boundBurgInfo.value) return true;
  if (!n || n.coordinate?.x === null || n.coordinate?.x === undefined) return false;
  return ['world', 'star_domain', 'galaxy', 'planet', 'location', 'city', 'town', 'village', 'facility'].includes(n.layer);
});

function focusOnMap() {
  if (!node.value) return;
  if (isSettlementNode.value && boundBurgInfo.value) {
    window.dispatchEvent(new CustomEvent('sitian:focus-burg', {
      detail: { nodeId: node.value.id, baseMapKey: boundBurgInfo.value.baseMapKey },
    }));
    return;
  }
  window.dispatchEvent(new CustomEvent('sitian:focus-node', { detail: node.value }));
}

function openInObsidian(linkName) {
  if (!linkName) return;
  openObsidianUri(linkName);
}

// 事件委托处理点击
function handlePanelClick(e) {
  // `e.target` 可能是非元素（合成/程序化派发）→ 防御式取，别让一次点击炸掉整个面板
  const wikilink = targetClosest(e.target, '.wikilink');
  if (wikilink) {
    e.preventDefault();
    const linkName = wikilink.getAttribute('data-link');
    if (linkName) openInObsidian(linkName);
  }
}

async function revealInExplorer() {
  if (!node.value?.sourcePath) return;
  // 通过 IPC 获取用户配置的知识库路径，避免硬编码
  const vaultPath = await window.sitianAPI.getVaultPath?.() || '';
  const fullPath = vaultPath ? `${vaultPath}/${node.value.sourcePath}` : node.value.sourcePath;
  await window.sitianAPI.revealInExplorer(fullPath);
}

// 锁定/解锁节点位置
const isLocked = computed(() => !!node.value?.locked);

function toggleLock() {
  if (!node.value) return;
  store.toggleNodeLock(node.value.id);
}

// 从地图移除节点（仅移除 JSON 缓存，不删除 Obsidian 文件）
function removeFromMap() {
  if (!node.value) return;
  const target = node.value;
  const childCount = store.nodes.filter(n => n.parentId === target.id).length;
  const linkCount = store.getHyperlanesForNode(target.id).length;
  
  const msg = `确定从地图移除“${target.name}”吗？\n\n` +
    `将同时移除 ${linkCount} 条关联航道` +
    (childCount ? `，并把 ${childCount} 个子节点置为未归属` : '') +
    `。\n\n仅移除坐标缓存，不会删除 Obsidian 笔记。可用 Ctrl+Z 撤销。`;
  
  if (!confirm(msg)) return;
  
  store.removeNode(target.id);
  store.clearSelection();
  window.dispatchEvent(new CustomEvent('sitian:node-removed-from-map', { detail: target.id }));
}

// 更新层级（仅缓存层，可撤销）
function updateLayer(layer) {
  if (!node.value || node.value.layer === layer) return;
  store.updateNode(node.value.id, { layer, layerLabel: editableLayers.find(l => l.value === layer)?.label || layer });
  window.dispatchEvent(new CustomEvent('sitian:coordinate-updated'));
}

function updateDisplayName(value) {
  if (!node.value) return;
  const v = value.trim();
  store.updateNode(node.value.id, { displayName: v || null });
  window.dispatchEvent(new CustomEvent('sitian:coordinate-updated'));
}

function updatePlaceType(value) {
  if (!node.value) return;
  store.updateNode(node.value.id, { placeType: value || null });
  window.dispatchEvent(new CustomEvent('sitian:coordinate-updated'));
}

function updateStarType(value) {
  if (!node.value) return;
  store.updateNode(node.value.id, { starType: value || 'G' });
  window.dispatchEvent(new CustomEvent('sitian:coordinate-updated'));
}

/** 2027-01-02 非恒星天体类型：写 node.bodyForm（与 3D 编辑卡的形态下拉同一写口） */
function updateBodyForm(value) {
  if (!node.value) return;
  store.updateNode(node.value.id, { bodyForm: normalizeBodyForm(value) });
  window.dispatchEvent(new CustomEvent('sitian:coordinate-updated'));
}

// 添加标签
function addTag() {
  const tag = newTagInput.value.trim();
  if (!tag || !node.value) return;
  const tags = [...(node.value.tags || [])];
  if (!tags.includes(tag)) {
    tags.push(tag);
    store.updateNode(node.value.id, { tags });
  }
  newTagInput.value = '';
}

// 移除标签
function removeTag(tag) {
  if (!node.value) return;
  const tags = (node.value.tags || []).filter(t => t !== tag);
  store.updateNode(node.value.id, { tags });
}

// 更新航道类型（走 undo 栈）
function updateHyperlaneType(h, type) {
  if (!h || h.type === type) return;
  store.updateHyperlane(h.id, { type });
  window.dispatchEvent(new CustomEvent('sitian:coordinate-updated'));
}

// 删除航道（走 undo 栈）
function removeHyperlane(hyperlaneId) {
  store.removeHyperlane(hyperlaneId);
  window.dispatchEvent(new CustomEvent('sitian:coordinate-updated'));
}

// 更新坐标
function updateCoordinate(axis, value) {
  if (!node.value) return;
  const num = parseFloat(value);
  if (isNaN(num)) return;
  
  const nodeId = node.value.id;
  const existingCoord = node.value.coordinate || {};
  
  // 手动输入坐标视为用户意图，布局重算时保留（直接改响应式节点，不产生额外 undo 命令）
  if (node.value.userMoved !== true) {
    node.value.userMoved = true;
    store.scheduleAutoSave();
  }
  
  if (axis === 'x') {
    store.updateNodePosition(nodeId, num, existingCoord.y || 0);
  } else {
    store.updateNodePosition(nodeId, existingCoord.x || 0, num);
  }
  
  // 触发重新渲染
  window.dispatchEvent(new CustomEvent('sitian:coordinate-updated'));
}
</script>

<style scoped>
/* ===== P1-3 聚落编辑器 ===== */
.pop-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.pop-slider {
  flex: 1;
  accent-color: var(--ui-primary);
}
.pop-number {
  width: 90px;
  padding: 4px 6px;
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: 4px;
  color: var(--ui-foreground);
  font-size: 12px;
}
.pop-hint {
  margin-top: 4px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  font-variant-numeric: tabular-nums;
}
.culture-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.culture-row select {
  flex: 1;
  padding: 4px 6px;
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: 4px;
  color: var(--ui-foreground);
  font-size: 12px;
}
.culture-swatch {
  width: 16px;
  height: 16px;
  border-radius: 3px;
  border: 1px solid var(--ui-border);
  flex-shrink: 0;
}
/* 2026-11-05：不再锁死 22×22 —— “新建”两个字会被裁掉（UI 坑 #5） */
.mini-add {
  min-height: 28px;
  padding: 0 6px;
  font-size: 12px;
  white-space: nowrap;
  line-height: 1;
  background: var(--ui-secondary);
  border: 1px solid var(--ui-border);
  border-radius: 4px;
  color: var(--ui-muted-foreground);
  cursor: pointer;
  flex-shrink: 0;
}
.mini-add:hover {
  color: var(--ui-foreground);
  background: var(--ui-accent);
}
.burg-editor-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 10px;
  height: auto;
  min-height: 28px;
  background: var(--ui-secondary);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm, 4px);
  color: var(--ui-foreground);
  font-size: 12px;
  cursor: pointer;
}
.burg-editor-btn:hover {
  background: var(--ui-accent);
  border-color: var(--ui-primary);
}
.binding-value {
  font-size: 12px;
  color: var(--ui-foreground);
}
.binding-empty {
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

/* Burg Editor 弹窗 */
.burg-editor-backdrop {
  position: fixed;
  inset: 0;
  background: var(--ui-overlay);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1200;
}
.burg-editor {
  width: 520px;
  max-width: 92vw;
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-lg, 8px);
  box-shadow: var(--shadow-lg);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.burg-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--ui-border);
  background: var(--ui-secondary);
}
.burg-header h3 {
  margin: 0;
  font-size: 15px;
  color: var(--ui-foreground);
  display: flex;
  align-items: center;
  gap: 6px;
}
.burg-close {
  background: none;
  border: 1px solid var(--ui-border);
  border-radius: 3px;
  color: var(--ui-muted-foreground);
  font-size: 12px;
  cursor: pointer;
  line-height: 1;
  padding: 3px 8px;
}
.burg-body {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.burg-row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.burg-row > label {
  width: 46px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  flex-shrink: 0;
}
.burg-row select {
  padding: 4px 6px;
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: 4px;
  color: var(--ui-foreground);
  font-size: 12px;
}
.burg-num {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  font-variant-numeric: tabular-nums;
  min-width: 44px;
}
.burg-summary {
  margin-top: 4px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm, 4px);
  background: var(--ui-field);
}
.burg-summary-tier {
  font-size: 13px;
  font-weight: 600;
  color: var(--ui-foreground);
}
.burg-summary-hint {
  margin-top: 3px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
}
.burg-footer {
  display: flex;
  justify-content: flex-end;
  padding: 10px 16px;
  border-top: 1px solid var(--ui-border);
}
.detail-panel {
  position: fixed;
  right: 0;
  top: 0;
  width: 360px;
  height: 100vh;
  background: var(--ui-card);
  border-left: 1px solid var(--ui-border);
  display: flex;
  flex-direction: column;
  z-index: 100;
  box-shadow: var(--shadow-lg);
}

/* ===== 头部区域 ===== */
.panel-hero {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--ui-border);
  min-height: 80px;
}

.hero-icon {
  width: 48px;
  height: 48px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
  background: var(--ui-secondary);
  border-radius: var(--radius-lg);
  flex-shrink: 0;
}

.hero-info {
  flex: 1;
  min-width: 0;
}

.hero-title {
  font-size: 20px;
  font-weight: 600;
  color: var(--ui-foreground);
  margin: 0;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hero-source-name {
  display: block;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  margin-top: 1px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hero-layer {
  display: inline-block;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  margin-top: 4px;
  padding: 2px 8px;
  background: var(--ui-row-explicit);
  border-radius: var(--radius-lg);
  color: var(--ui-primary);
}

.close-btn {
  background: var(--ui-secondary);
  border: none;
  color: var(--ui-muted-foreground);
  font-size: 20px;
  cursor: pointer;
  padding: 6px 10px;
  border-radius: var(--radius-md);
  flex-shrink: 0;
}

.close-btn:hover {
  background: var(--ui-accent);
  color: var(--ui-foreground);
}

/* ===== 面板内容 ===== */
.panel-content {
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px;
}

/* ===== 元数据区域 ===== */
.meta-section {
  margin-bottom: 16px;
}

.meta-section-compact {
  display: flex;
  gap: 8px;
  padding: 8px 0;
}

.meta-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  background: var(--ui-secondary);
  border-radius: var(--radius-sm);
  border: 1px solid var(--ui-border);
}

.meta-section-compact .meta-key {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  text-transform: uppercase;
  letter-spacing: 0.3px;
}

.meta-section-compact .meta-val {
  font-size: 12px;
  color: var(--ui-foreground);
  font-weight: 500;
}

.meta-section-compact .meta-tags {
  font-size: 12px;
  color: var(--ui-primary);
}

.meta-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.meta-item {
  background: var(--ui-secondary);
  padding: 8px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--ui-border);
}

.meta-key {
  display: block;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  text-transform: uppercase;
  letter-spacing: 0.3px;
  margin-bottom: 2px;
}

.meta-val {
  display: block;
  font-size: 12px;
  color: var(--ui-foreground);
  font-weight: 500;
}

/* ===== Frontmatter 块 ===== */
.frontmatter-block {
  background: var(--ui-secondary);
  padding: 10px 14px;
  border-radius: var(--radius-md);
  border: 1px solid var(--ui-border);
  margin-bottom: 12px;
}

/* 默认折叠（批次A5）：只露前几行 + 底部渐隐，展开按钮见下 */
.frontmatter-block.collapsed .fm-row:nth-child(n+4) {
  display: none;
}

.frontmatter-block.collapsed {
  padding-bottom: 6px;
}

.fm-row {
  display: flex;
  gap: 8px;
  font-size: 12px;
  margin-bottom: 3px;
}

.fm-row:last-child {
  margin-bottom: 0;
}

.fm-key {
  color: var(--ui-muted-foreground);
  min-width: 60px;
  flex-shrink: 0;
}

.fm-val {
  color: var(--ui-foreground);
}

/* ===== 正文区域 ===== */
.content-section {
  margin-bottom: 16px;
}

/* 设定卡读不到笔记时的可读回落（读料桥）：只读、给出口，不写任何东西 */
.lore-missing {
  margin-bottom: 16px;
  padding: 8px 10px;
  border: 1px solid var(--ui-border-soft);
  border-left: 3px solid var(--ui-warning);
  border-radius: 6px;
  background: color-mix(in srgb, var(--ui-warning) 6%, transparent);
}
.lore-missing-line {
  margin: 4px 0 2px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  word-break: break-all;
}
.lore-missing-line code {
  font-size: 12px;
  color: var(--ui-foreground);
}
.lore-missing-reason {
  margin: 2px 0;
  font-size: 12px;
  color: var(--ui-destructive);
}
.lore-missing-hint {
  margin: 4px 0 6px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
}
.lore-missing-actions {
  display: flex;
  gap: 6px;
}

/* 关联资料（D2） */
.linked-notes-section {
  margin-bottom: 16px;
}
.linked-note-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 6px;
}
.linked-note-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.linked-note {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 5px 8px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  background: var(--ui-secondary);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  cursor: pointer;
}
.linked-note:hover {
  border-color: var(--ui-primary);
  color: var(--ui-foreground);
}
.linked-note-path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.linked-note-remove {
  flex: 0 0 auto;
  background: none;
  border: none;
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1;
  padding: 0 3px;
  white-space: nowrap;
  cursor: pointer;
}
.linked-note-remove:hover { color: var(--ui-destructive); }
.linked-note-empty {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.content-body {
  font-size: 12px;
  line-height: 1.6;
  background: var(--ui-secondary);
  padding: 14px;
  border-radius: var(--radius-md);
  border: 1px solid var(--ui-border);
}

.content-body.collapsed {
  max-height: 240px;
  overflow: hidden;
  position: relative;
}

.content-body.collapsed::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 50px;
  background: linear-gradient(transparent, var(--ui-secondary));
  pointer-events: none;
}

.expand-btn {
  display: block;
  width: 100%;
  margin-top: 10px;
  padding: 8px;
  height: auto;
  min-height: 28px;
  background: var(--ui-secondary);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  color: var(--ui-primary);
  cursor: pointer;
  font-size: 12px;
  text-align: center;
}

.expand-btn:hover {
  background: var(--ui-accent);
}

/* ===== 信息分区 tab（批次A5，样式对齐 ObjectListPanel tab-bar） ===== */
.detail-tab-bar {
  display: flex;
  gap: 2px;
  margin-bottom: 12px;
  border-bottom: 1px solid var(--ui-border);
}

.detail-tab-btn {
  flex: 1;
  padding: 7px 4px;
  height: auto;
  min-height: 28px;
  background: none;
  border: none;
  border-bottom: 2px solid transparent;
  color: var(--ui-muted-foreground);
  font-size: 12px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
}

.detail-tab-btn:hover {
  color: var(--ui-foreground);
}

.detail-tab-btn.active {
  color: var(--ui-primary);
  border-bottom-color: var(--ui-primary);
}

.tab-count {
  font-size: 12px;
  background: var(--ui-secondary);
  border-radius: 8px;
  padding: 0 5px;
  line-height: 14px;
}

/* ===== Markdown 渲染 ===== */
.markdown-body {
  color: var(--ui-muted-foreground);
}

.markdown-body h1,
.markdown-body h2,
.markdown-body h3,
.markdown-body h4 {
  color: var(--ui-foreground);
  margin: 14px 0 8px;
  font-weight: 600;
  line-height: 1.3;
}

.markdown-body h1 { font-size: 20px; border-bottom: 1px solid var(--ui-border); padding-bottom: 6px; }
.markdown-body h2 { font-size: 15px; }
.markdown-body h3 { font-size: 13px; }
.markdown-body h4 { font-size: 12px; }

.markdown-body p {
  margin: 0 0 10px;
}

.markdown-body a {
  color: var(--ui-primary);
  text-decoration: none;
}

.markdown-body a:hover {
  text-decoration: underline;
}

.markdown-body ul,
.markdown-body ol {
  padding-left: 22px;
  margin: 0 0 10px;
}

.markdown-body li {
  margin-bottom: 3px;
}

.markdown-body code {
  background: var(--ui-field);
  color: var(--ui-foreground);
  padding: 2px 5px;
  border-radius: 3px;
  font-size: 12px;
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
}

.markdown-body pre {
  background: var(--ui-field);
  padding: 10px;
  border-radius: var(--radius-md);
  overflow-x: auto;
  margin: 0 0 10px;
  border: 1px solid var(--ui-border-soft);
}

.markdown-body pre code {
  background: none;
  padding: 0;
}

.markdown-body blockquote {
  border-left: 3px solid var(--ui-border);
  padding-left: 12px;
  color: var(--ui-muted-foreground);
  margin: 0 0 10px;
}

.markdown-body table {
  border-collapse: collapse;
  width: 100%;
  margin: 0 0 10px;
  font-size: 12px;
}

.markdown-body th,
.markdown-body td {
  border: 1px solid var(--ui-border);
  padding: 5px 10px;
  text-align: left;
}

.markdown-body th {
  background: var(--ui-secondary);
  color: var(--ui-foreground);
  font-weight: 600;
}

.markdown-body hr {
  border: none;
  border-top: 1px solid var(--ui-border);
  margin: 14px 0;
}

.markdown-body strong { color: var(--ui-foreground); font-weight: 600; }
.markdown-body em { color: var(--ui-foreground); }

/* Wikilinks */
.wikilink {
  color: var(--ui-primary);
  text-decoration: none;
  border-bottom: 1px dashed var(--ui-primary);
  cursor: pointer;
}

.wikilink:hover {
  text-decoration: underline;
  border-bottom-style: solid;
}

/* Obsidian 图片占位 */
.obsidian-image {
  display: inline-block;
  background: var(--ui-secondary);
  color: var(--ui-muted-foreground);
  padding: 2px 6px;
  border-radius: 3px;
  font-size: 12px;
}

/* Obsidian Callouts */
.callout {
  margin: 0 0 10px;
  padding: 10px 14px;
  border-radius: var(--radius-md);
  border-left: 3px solid var(--ui-primary);
  background: var(--ui-row-explicit);
}

.callout-title {
  font-weight: 600;
  color: var(--ui-primary);
  margin-bottom: 4px;
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.callout-content {
  color: var(--ui-muted-foreground);
}

.callout-info { border-left-color: var(--ui-primary); background: var(--ui-row-explicit); }
.callout-info .callout-title { color: var(--ui-primary); }

.callout-warning, .callout-caution, .callout-attention { 
  border-left-color: var(--ui-warning); 
  background: color-mix(in srgb, var(--ui-warning) 8%, transparent); 
}
.callout-warning .callout-title, .callout-caution .callout-title, .callout-attention .callout-title { 
  color: var(--ui-warning); 
}

.callout-danger, .callout-error { 
  border-left-color: var(--ui-destructive); 
  background: color-mix(in srgb, var(--ui-destructive) 8%, transparent); 
}
.callout-danger .callout-title, .callout-error .callout-title { 
  color: var(--ui-destructive); 
}

.callout-success, .callout-check, .callout-done { 
  border-left-color: var(--ui-success); 
  background: color-mix(in srgb, var(--ui-success) 8%, transparent); 
}
.callout-success .callout-title, .callout-check .callout-title, .callout-done .callout-title { 
  color: var(--ui-success); 
}

.callout-note { border-left-color: var(--ui-info); background: color-mix(in srgb, var(--ui-info) 8%, transparent); }
.callout-note .callout-title { color: var(--ui-info); }

/* ===== 关系区域 ===== */
.relations-section {
  margin-bottom: 16px;
}

.section-header {
  display: flex;
  align-items: center;
  margin-bottom: 10px;
}

.section-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--ui-muted-foreground);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.relation-group {
  margin-bottom: 12px;
}

.relation-label {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  margin-bottom: 6px;
  text-transform: uppercase;
  letter-spacing: 0.3px;
}

.relation-link {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: var(--radius-md);
  cursor: pointer;
  font-size: 12px;
  color: var(--ui-foreground);
  background: var(--ui-secondary);
  border: 1px solid var(--ui-border);
  margin-bottom: 4px;
  transition: background 0.1s ease, border-color 0.1s ease;
}

.relation-link:hover {
  background: var(--ui-accent);
  border-color: var(--ui-primary);
}

.relation-icon {
  font-size: 15px;
  flex-shrink: 0;
}

.relation-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.relation-type {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  padding: 1px 6px;
  background: var(--ui-field);
  border-radius: 3px;
}

.hyperlane-type-select {
  flex-shrink: 0;
  max-width: 64px;
  padding: 2px 4px;
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  color: var(--ui-primary);
  font-size: 12px;
  outline: none;
  cursor: pointer;
}

.hyperlane-type-select:focus {
  border-color: var(--ui-primary);
}

/* 只读灰禁要看得见：上面的 color: var(--ui-primary) 会盖掉浏览器的 disabled 默认灰
   （A-3 收尾，待决① C） */
.hyperlane-type-select:disabled {
  opacity: 0.45;
  cursor: default;
}

.hyperlane-remove {
  flex-shrink: 0;
  background: none;
  border: none;
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1;
  padding: 0 4px;
  white-space: nowrap;
  cursor: pointer;
  border-radius: 3px;
}

.hyperlane-remove:hover {
  color: var(--ui-destructive);
}

/* 同款：只读态不该还在悬停时变红（看起来能删）（A-3 收尾，待决① C） */
.hyperlane-remove:disabled,
.hyperlane-remove:disabled:hover {
  opacity: 0.4;
  color: var(--ui-muted-foreground);
  cursor: default;
}

.relation-more {
  display: block;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  padding: 6px 10px;
  text-align: center;
  font-style: italic;
}

.parent-link {
  border-color: color-mix(in srgb, var(--ui-primary) 27%, transparent);
}

.parent-link:hover {
  border-color: var(--ui-primary);
}

.wikilink-item {
  border-color: color-mix(in srgb, var(--ui-info) 27%, transparent);
}

.wikilink-item:hover {
  border-color: var(--ui-info);
}

/* ===== 标签云 ===== */
.tags-section {
  margin-bottom: 16px;
}

.tags-cloud {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.tag-badge {
  display: inline-block;
  padding: 4px 10px;
  background: var(--ui-row-explicit);
  color: var(--ui-primary);
  border-radius: 14px;
  font-size: 12px;
  cursor: pointer;
  transition: background 0.1s ease, transform 0.1s ease;
}

.tag-badge:hover {
  background: color-mix(in srgb, var(--ui-primary) 27%, transparent);
  transform: translateY(-1px);
}

.tag-badge:active {
  transform: translateY(0);
}

/* ===== 属性编辑 ===== */
.property-section {
  margin-bottom: 16px;
}

.section-note {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  font-weight: normal;
  margin-left: 8px;
}

.name-error {
  color: var(--ui-destructive);
  font-size: 12px;
}

.prop-field {
  margin-bottom: 10px;
}

.prop-field label {
  display: block;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  text-transform: uppercase;
  letter-spacing: 0.3px;
  margin-bottom: 4px;
}

.prop-field input[type="text"],
.prop-field select {
  width: 100%;
  padding: 6px 8px;
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  color: var(--ui-foreground);
  font-size: 12px;
  outline: none;
  transition: border-color 0.15s;
}

.prop-field input[type="text"]:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.prop-field select:focus,
.prop-field input[type="text"]:not(:disabled):focus {
  border-color: var(--ui-primary);
}

.tag-editor {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.tag-badge.removable {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: default;
}

.tag-badge.removable:hover {
  transform: none;
}

.tag-remove {
  background: none;
  border: none;
  color: var(--ui-primary);
  font-size: 12px;
  line-height: 1;
  padding: 0 3px;
  white-space: nowrap;
  cursor: pointer;
  border-radius: 3px;
}

.tag-remove:hover {
  color: var(--ui-destructive);
}

.tag-empty {
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.tag-input {
  flex: 1;
  min-width: 90px;
  padding: 4px 8px;
  background: transparent;
  border: 1px dashed var(--ui-border);
  border-radius: var(--radius-xl);
  color: var(--ui-foreground);
  font-size: 12px;
  outline: none;
  transition: border-color 0.15s;
}

.tag-input:focus {
  border-color: var(--ui-primary);
  border-style: solid;
}

.tag-input::placeholder {
  color: var(--ui-muted-foreground);
}

/* ===== 坐标编辑 ===== */
.coordinate-section {
  margin-bottom: 16px;
}

.coordinate-inputs {
  display: flex;
  gap: 8px;
}

.coord-field {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.coord-field label {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  text-transform: uppercase;
  letter-spacing: 0.3px;
}

.coord-field input {
  padding: 6px 8px;
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  color: var(--ui-foreground);
  font-size: 12px;
  font-family: 'SF Mono', Monaco, Consolas, monospace;
  outline: none;
  transition: border-color 0.15s;
}

.coord-field input:focus {
  border-color: var(--ui-primary);
}

.coord-field input::placeholder {
  color: var(--ui-muted-foreground);
}

/* ===== 操作按钮 ===== */
.actions-section {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.actions-section-top {
  margin-bottom: 16px;
}

.pseudo-node-tip {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  margin-bottom: 16px;
  background: var(--ui-secondary);
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  border-left: 3px solid var(--ui-primary);
}

.pseudo-node-tip .tip-icon {
  font-size: 20px;
  line-height: 1.3;
  flex-shrink: 0;
}

.pseudo-node-tip .tip-content p {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted-foreground);
}

.pseudo-node-tip .tip-content .tip-sub {
  margin-top: 4px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

/* 回退按钮：返回上一个查看的节点 */
.history-back-btn {
  width: 100%;
  padding: 6px 12px;
  height: auto;
  min-height: 28px;
  margin-bottom: 12px;
  border: 1px dashed var(--ui-border);
  border-radius: var(--radius-md);
  background: var(--ui-secondary);
  color: var(--ui-muted-foreground);
  cursor: pointer;
  font-size: 12px;
  text-align: left;
  transition: background 0.1s ease, color 0.1s ease;
}

.history-back-btn:hover {
  background: var(--ui-accent);
  color: var(--ui-foreground);
}

.action-btn {
  flex: 1;
  padding: 10px 14px;
  height: auto;
  min-height: 28px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  background: var(--ui-secondary);
  color: var(--ui-foreground);
  cursor: pointer;
  font-size: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  transition: background 0.1s ease, border-color 0.1s ease;
}

.action-btn:hover {
  background: var(--ui-accent);
}

/* 定位按钮高亮（金色呼吸光圈） */
.action-btn.locate-btn {
  border-color: color-mix(in srgb, var(--ui-warning) 33%, transparent);
  background: color-mix(in srgb, var(--ui-warning) 8%, transparent);
  color: var(--ui-warning);
  animation: locate-pulse 2.5s ease-in-out infinite;
}

.action-btn.locate-btn:hover {
  background: color-mix(in srgb, var(--ui-warning) 16%, transparent);
}

@keyframes locate-pulse {
  0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--ui-warning) 30%, transparent); }
  50% { box-shadow: 0 0 0 5px transparent; }
}

.action-btn.danger {
  border-color: color-mix(in srgb, var(--ui-destructive) 20%, transparent);
  background: color-mix(in srgb, var(--ui-destructive) 8%, transparent);
  color: var(--ui-destructive);
}

.action-btn.danger:hover {
  background: color-mix(in srgb, var(--ui-destructive) 20%, transparent);
  border-color: var(--ui-destructive);
}

.action-btn.primary {
  background: var(--ui-success);
  border-color: var(--ui-success);
  color: var(--ui-primary-foreground);
}

.action-btn.primary:hover {
  background: var(--ui-success);
}

.btn-icon {
  font-size: 15px;
}

/* 层级迁移 */
.reparent-section {
  padding: 16px 18px;
  border-top: 1px solid var(--ui-border-soft);
}

.reparent-control {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.reparent-control label {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  font-weight: 500;
}

.reparent-control select {
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid var(--ui-input);
  background: var(--ui-field);
  color: var(--ui-foreground);
  font-size: 13px;
  cursor: pointer;
  max-width: 100%;
}

.reparent-search-input {
  padding: 6px 10px;
  border-radius: 6px;
  border: 1px solid var(--ui-input);
  background: var(--ui-field);
  color: var(--ui-foreground);
  font-size: 13px;
  outline: none;
}

.reparent-search-input:focus {
  border-color: var(--ui-primary);
}

.reparent-search-input::placeholder {
  color: var(--ui-muted-foreground);
}

.reparent-control select:hover {
  border-color: var(--ui-primary);
}

.reparent-hint {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  margin: 0;
}

/* 转正提示：id 同步结果（ok）/ 同名冲突降级（warn） */
.promote-notice {
  grid-column: 1 / -1;
  margin: 6px 0 0;
  padding: 6px 8px;
  border-radius: 6px;
  font-size: 12px;
  line-height: 1.5;
}
.promote-notice.ok { background: color-mix(in srgb, var(--ui-success) 14%, transparent); color: var(--ui-success); }
.promote-notice.warn { background: color-mix(in srgb, var(--ui-warning) 16%, transparent); color: var(--ui-warning); }
/* 叙事状态（2026-09-24） */
.status-select {
  width: 100%;
  padding: 5px 8px;
  font-size: 12px;
  border-radius: 6px;
  border: 1px solid var(--ui-border);
  background: var(--ui-field);
  color: var(--ui-foreground);
}
.status-hint {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ui-muted-foreground);
}
</style>
