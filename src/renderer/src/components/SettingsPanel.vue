<template>
  <div v-if="isOpen" class="settings-overlay" @click.self="close">
    <div class="settings-panel">
      <div class="settings-header">
        <h2><Icon name="settings" :size="18" style="margin-right:6px"/>设置</h2>
        <Button variant="ghost" size="icon-sm" class="close-btn" title="关闭" @click="close">×</Button>
      </div>

      <div class="settings-content">
        <!-- P0-2 / P1-4：设置分页（标签样式 / 标记类型各自一页） -->
        <div class="settings-tabs">
          <Button
            v-for="t in TABS" :key="t.key"
            variant="ghost" size="xs"
            class="settings-tab" :class="{ active: tab === t.key }"
            :data-testid="'settings-tab-' + t.key"
            @click="tab = t.key"
          >{{ t.label }}</Button>
        </div>

        <template v-if="tab === 'general'">
        <!-- 通用设置 -->
        <section class="settings-section">
          <h3>通用</h3>
          
          <div class="setting-item">
            <div class="setting-info">
              <span class="setting-name">自动保存</span>
              <span class="setting-desc">编辑后自动保存到 JSON 缓存</span>
            </div>
            <label class="toggle-switch">
              <input type="checkbox" v-model="settings.autoSave" @change="saveSettings" />
              <span class="toggle-slider"></span>
            </label>
          </div>

          <div class="setting-item">
            <div class="setting-info">
              <span class="setting-name">边缘吸附</span>
              <span class="setting-desc">绘制省份时自动贴合相邻边界</span>
            </div>
            <label class="toggle-switch">
              <input type="checkbox" v-model="settings.snapEnabled" @change="saveSettings" />
              <span class="toggle-slider"></span>
            </label>
          </div>

          <div class="setting-item">
            <div class="setting-info">
              <span class="setting-name">显示编辑辅助线</span>
              <span class="setting-desc">在编辑模式下显示控制点和预览</span>
            </div>
            <label class="toggle-switch">
              <input type="checkbox" v-model="settings.showEditHelpers" @change="saveSettings" />
              <span class="toggle-slider"></span>
            </label>
          </div>

          <div class="setting-item">
            <div class="setting-info">
              <span class="setting-name">关闭时退出应用</span>
              <span class="setting-desc">关闭窗口直接退出程序（默认关闭窗口仅最小化到托盘，右键托盘可退出）</span>
            </div>
            <label class="toggle-switch">
              <input type="checkbox" v-model="closeQuitsApp" @change="onCloseQuitsAppChange" />
              <span class="toggle-slider"></span>
            </label>
          </div>
          <div class="setting-item">
            <div class="setting-info">
              <span class="setting-name">免责声明</span>
              <span class="setting-desc">许可、内容合规责任与数据安全条款（共 13 节）</span>
            </div>
            <Button variant="outline" size="sm" data-testid="settings-open-disclaimer" @click="openDisclaimer">
              查看
            </Button>
          </div>
        </section>

        <!-- 视图设置 -->
        <section class="settings-section">
          <h3>视图</h3>
          
          <div class="setting-item">
            <div class="setting-info">
              <span class="setting-name">动画效果</span>
              <span class="setting-desc">启用画布动画（可能影响性能）</span>
            </div>
            <label class="toggle-switch">
              <input type="checkbox" v-model="settings.animateCanvas" @change="saveSettings" />
              <span class="toggle-slider"></span>
            </label>
          </div>

          <div class="setting-item">
            <div class="setting-info">
              <span class="setting-name">显示 FPS</span>
              <span class="setting-desc">在画布角落显示帧率统计</span>
            </div>
            <label class="toggle-switch">
              <input type="checkbox" v-model="settings.showFPS" @change="saveSettings" />
              <span class="toggle-slider"></span>
            </label>
          </div>

          <div class="setting-item">
            <div class="setting-info">
              <span class="setting-name">首都星标</span>
              <span class="setting-desc">地图上首都的星标：自动 = 缩到整图/远档时隐藏，放大到近档才显示</span>
            </div>
            <select class="setting-input" v-model="settings.capitalStars" data-testid="setting-capital-stars" @change="saveSettings">
              <option value="auto">自动（近档才显示）</option>
              <option value="always">始终显示</option>
              <option value="never">始终隐藏</option>
            </select>
          </div>

          <div class="setting-item">
            <div class="setting-info">
              <span class="setting-name">纹理填充</span>
              <span class="setting-desc">省份使用纹理而非纯色填充</span>
            </div>
            <label class="toggle-switch">
              <input type="checkbox" v-model="settings.useTextures" @change="saveSettings" />
              <span class="toggle-slider"></span>
            </label>
          </div>
          <div class="setting-item" v-if="windowMode !== null">
            <div class="setting-info">
              <span class="setting-name">启动窗口</span>
              <span class="setting-desc">应用启动时的窗口模式（立即生效并记忆）</span>
            </div>
            <select class="setting-input window-mode-select" v-model="windowMode" @change="onWindowModeChange">
              <option value="maximized">最大化</option>
              <option value="fullscreen">全屏</option>
              <option value="default">默认 1600×900</option>
            </select>
          </div>
        </section>

        <!-- 数据设置 -->
        <section class="settings-section">
          <h3>数据</h3>
          
          <div class="setting-item">
            <div class="setting-info">
              <span class="setting-name">Vault 监听</span>
              <span class="setting-desc">监听 Obsidian 文件变更自动刷新（下次打开本面板时生效；应用启动时会先按默认开启监听一段）</span>
            </div>
            <label class="toggle-switch">
              <input
                type="checkbox"
                v-model="settings.vaultWatcher"
                data-testid="vault-watcher-toggle"
                @change="onVaultWatcherChange"
              />
              <span class="toggle-slider"></span>
            </label>
          </div>

          <div class="setting-item">
            <div class="setting-info">
              <span class="setting-name">自动保存延迟</span>
              <span class="setting-desc">编辑后等待多久自动保存（毫秒）</span>
            </div>
            <input 
              type="number" 
              class="setting-input" 
              v-model.number="settings.autoSaveDelay" 
              @change="saveSettings"
              min="200" 
              max="5000" 
              step="100"
            />
          </div>
        </section>

        <!-- 快捷键参考 -->
        <section class="settings-section">
          <h3>快捷键参考</h3>
          <div class="shortcuts-list">
            <div class="shortcut-row">
              <kbd>Ctrl</kbd>+<kbd>Z</kbd>
              <span>撤销</span>
            </div>
            <div class="shortcut-row">
              <kbd>Ctrl</kbd>+<kbd>Y</kbd>
              <span>重做</span>
            </div>
            <div class="shortcut-row">
              <kbd>Ctrl</kbd>+<kbd>F</kbd>
              <span>搜索</span>
            </div>
            <div class="shortcut-row">
              <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>
              <span>搜索过滤</span>
            </div>
            <div class="shortcut-row">
              <kbd>F1</kbd>
              <span>帮助</span>
            </div>
            <div class="shortcut-row">
              <kbd>L</kbd>
              <span>图层面板</span>
            </div>
            <div class="shortcut-row">
              <kbd>Del</kbd>
              <span>删除选中</span>
            </div>
            <div class="shortcut-row">
              <kbd>Esc</kbd>
              <span>取消/关闭</span>
            </div>
            <div class="shortcut-row">
              <kbd>空格</kbd>
              <span>临时拖手</span>
            </div>
            <div class="shortcut-row">
              <kbd>/</kbd>
              <span>聚焦搜索</span>
            </div>
          </div>
        </section>

        <!-- 数据管理 -->
        <section class="settings-section">
          <h3>数据管理</h3>
          <!-- 知识库路径（2026-08-16 可配置化） -->
          <div class="setting-item">
            <div class="setting-info">
              <span class="setting-name">知识库路径</span>
              <span class="setting-desc">Obsidian 库根目录（需包含 .obsidian 文件夹），更改后自动重新提取</span>
            </div>
            <div class="vault-path-row">
              <span class="vault-path-text" :title="vaultPath">{{ vaultPath || '未设置（使用默认库）' }}</span>
              <Button variant="outline" size="xs" class="vault-btn" @click="chooseVaultPath" title="选择知识库目录"><Icon name="folder" :size="14"/> 选择</Button>
            </div>
          </div>
          <!-- 新笔记目录（2026-10-24）：司天自己创建笔记时落在哪 -->
          <div class="setting-item" data-testid="note-target-section">
            <div class="setting-info">
              <span class="setting-name">新笔记目录</span>
              <span class="setting-desc">转正 / 批量导入新建的笔记放在库里哪个目录。留空 = 自动：有“03 设定”就用层级子目录，否则放在库根目录；填了就必须在知识库内</span>
            </div>
            <div class="vault-path-row">
              <input class="note-target-input" data-testid="note-target-dir" v-model="noteTargetDir"
                     placeholder="留空 = 自动（例：99 我的沙盒）" />
              <Button variant="outline" size="xs" class="vault-btn" data-testid="save-note-target" @click="saveNoteTarget"
                      title="保存到 <库>/.sitian/config/note-target.json（只影响司天自己创建笔记）">
                <Icon name="check" :size="14"/> 保存
              </Button>
            </div>
            <span v-if="noteTargetStatus" class="setting-desc" data-testid="note-target-status">{{ noteTargetStatus }}</span>
          </div>
          <div class="data-actions">
            <Button variant="outline" size="sm" class="data-btn" @click="openVaultNow" title="在 Obsidian 里打开当前知识库（打不开时自动改为在文件管理器中打开库目录）">
              <Icon name="book" :size="14"/> 打开 Obsidian 知识库
            </Button>
            <Button variant="outline" size="sm" class="data-btn" @click="openVaultFolder" title="在文件管理器中打开知识库根目录">
              <Icon name="folder" :size="14"/> 打开知识库文件夹
            </Button>
            <Button variant="outline" size="sm" class="data-btn" @click="reextractData" :disabled="canReextractBlocked" :title="canReextractBlocked ? reextractBlockedHint : '把知识库最新内容读进来'">
              <Icon name="refresh" :size="14"/> 重新提取数据
            </Button>
            <Button variant="outline" size="sm" class="data-btn" @click="validateData">
              <Icon name="search" :size="14"/> 数据完整性检查
            </Button>
            <Button variant="outline" size="sm" class="data-btn" @click="backupCache" title="将 .sitian/ 缓存备份到 backups/（带时间戳，保留最近 10 批）">
              <Icon name="package" :size="14"/> 立即备份
            </Button>
            <Button variant="outline" size="sm" class="data-btn" @click="openBatchImport" title="批量创建笔记（只创建不修改，已存在自动跳过）">
              <Icon name="download" :size="14"/> 批量导入
            </Button>
            <Button variant="outline" size="sm" class="data-btn danger" @click="clearCache" :disabled="gateReadOnly"
                    :title="gateReadOnly ? gateReason : '删除 .sitian/ 坐标缓存，下次启动自动从 Obsidian 重新提取'">
              <Icon name="trash" :size="14"/> 清除坐标缓存
            </Button>
          </div>
        </section>

        <!-- 资料索引（D1）：全库只读索引 + 实体候选；不改笔记、不碰画布 -->
        <section class="settings-section" data-testid="vault-index-section">
          <h3>资料索引（全库只读）</h3>
          <div class="setting-item">
            <div class="setting-info">
              <span class="setting-name">索引状态</span>
              <span class="setting-desc">{{ vaultIndexStatusText }}</span>
            </div>
            <Button variant="outline" size="xs" class="vault-btn" @click="buildVaultIndex" :disabled="vaultIndexBusy"
                    title="扫描全库 .md 建立只读索引（不改笔记、不碰画布）">
              <Icon name="refresh" :size="14"/> {{ vaultIndexBusy ? '建立中…' : '重建索引' }}
            </Button>
          </div>
          <!-- 按目录补上层（2026-11-08）：**留空 = 不猜**，缺口一律列进“待人工”；不弹必填。
               ⚠️ 不要套 .setting-item（那是横排 flex）—— 说明 + 输入 + 按钮必须竖排，否则文字会被压成一列字。 -->
          <div class="geo-dirs-block" data-testid="geo-parent-dirs">
            <div class="geo-dirs-head">
              <span class="setting-name">按目录补上层</span>
              <span class="setting-desc">
                有些条目没写“上层区域”，但归档在以地名命名的目录里。填上这些目录，它们就会挂到目录同名的节点下；
                <b>留空就不猜</b>，缺口全部列进下面那份“待人工”，不影响任何操作。
              </span>
            </div>
            <textarea class="geo-dirs-input" data-testid="geo-dirs-input"
                      v-model="geoContainerDirsText" rows="3" spellcheck="false"
                      aria-label="容器目录，一行一个"
                      placeholder="一行一个目录，相对知识库根目录。例：03 设定/02 场景地点"></textarea>
            <div class="geo-dirs-actions">
              <Button variant="outline" size="xs" class="vault-btn" data-testid="geo-dirs-save" @click="saveGeoDirs" :disabled="geoDirsBusy">
                <Icon name="check" :size="14"/> {{ geoDirsBusy ? '保存中…' : '保存' }}
              </Button>
              <Button variant="link" size="xs" class="link-btn" data-testid="geo-dirs-suggest" @click="fillGeoDirsFromSuggestion"
                      title="把“缺上层的条目集中在哪个目录”填进上面的框（只填，不保存）">用建议填上</Button>
              <Button variant="link" size="xs" class="link-btn" data-testid="geo-dirs-clear" @click="clearGeoDirs">清空</Button>
            </div>
            <span class="setting-desc geo-dirs-status" data-testid="geo-dirs-status">{{ geoDirsStatusText }}</span>
          </div>
          <div v-if="vaultIndexError" class="index-error">{{ vaultIndexError }}</div>
          <div v-if="vaultIndexTotal" class="index-summary">
            <span>候选地图实体：<b>{{ vaultCandidates.length }}</b></span>
            <span v-if="vaultHighCount">高置信 {{ vaultHighCount }}</span>
            <span v-if="vaultReportCounts" data-testid="vault-classify-counts">
              地图 <b>{{ vaultReportCounts.geo }}</b> / 资料 <b>{{ vaultReportCounts.lore }}</b>
              / 待人工 <b>{{ vaultReportCounts.needsHuman }}</b>
              <template v-if="vaultReportCounts.inferred">（推断 {{ vaultReportCounts.inferred }}）</template>
            </span>
            <Button variant="link" size="xs" class="link-btn" @click="toggleVaultCandidates">{{ showVaultCandidates ? '收起' : '查看候选' }}</Button>
            <Button variant="link" size="xs" class="link-btn" data-testid="toggle-vault-missing" @click="toggleVaultMissing">
              {{ showVaultMissing ? '收起待人工' : '待人工' }}
            </Button>
            <Button variant="link" size="xs" class="link-btn" data-testid="open-note-search" @click="openNoteSearchPanel">全库搜索</Button>
          </div>
          <div v-if="showVaultCandidates" class="vault-candidate-list">
            <div v-for="c in vaultCandidates.slice(0, 40)" :key="c.path" class="vault-candidate">
              <span class="vc-layer">{{ c.layerLabel || '未知' }}</span>
              <span class="vc-title">{{ c.name || c.title }}</span>
              <span class="vc-path">{{ c.path }}</span>
            </div>
            <p v-if="!vaultCandidates.length" class="setting-desc">没有候选；先重建索引。</p>
          </div>
          <!-- 待人工：认不出的**每一条**都在这里，附“为什么”（不静默吞） -->
          <div v-if="showVaultMissing" class="vault-candidate-list" data-testid="vault-missing-list">
            <div v-for="m in vaultNeedsHuman.slice(0, 30)" :key="m.path + '|' + (m.reasons || []).join('；')" class="vault-candidate">
              <span class="vc-title">{{ m.name || m.title || m.path }}</span>
              <span class="vc-reason">{{ (m.reasons || []).join('；') }}</span>
            </div>
            <p v-if="!vaultNeedsHuman.length" class="setting-desc">没有待人工条目。</p>
            <p v-else-if="vaultNeedsHuman.length > 30" class="setting-desc">
              其余 {{ vaultNeedsHuman.length - 30 }} 条在命令行工具的清单文件里（待人工.md）。
            </p>
          </div>
          <p class="setting-desc">只读索引：不改笔记、不碰画布。</p>
        </section>

        <!-- 配置管理（对外发布打磨 P1.2）：导出 / 导入 / 恢复默认 -->
        <section class="settings-section">
          <h3>配置管理</h3>
          <div class="data-actions">
            <Button variant="outline" size="sm" class="data-btn" @click="exportSettings" title="将当前设置导出为 JSON 文件（便于备份或多机同步）">
              <Icon name="export" :size="14"/> 导出设置
            </Button>
            <Button variant="outline" size="sm" class="data-btn" @click="triggerImportSettings" title="从 JSON 文件导入设置（仅覆盖可识别的设置项）">
              <Icon name="download" :size="14"/> 导入设置
            </Button>
            <Button variant="outline" size="sm" class="data-btn danger" @click="resetSettings" title="将所有设置项恢复为默认值">
              <Icon name="refresh" :size="14"/> 恢复默认设置
            </Button>
            <input
              ref="settingsFileInput"
              type="file"
              accept="application/json,.json"
              class="hidden-file-input"
              @change="onSettingsFileChosen"
            />
          </div>
        </section>
        </template>

        <!-- ===== P0-2 标签样式 ===== -->
        <template v-else-if="tab === 'labels'">
          <section class="settings-section">
            <h3>标签样式预设</h3>
            <p class="setting-desc hint-block">
              所有地图视图（行星 / 区域 / 建筑内部）的标签共用这套预设；按节点层级自动匹配，
              改动即时生效并保存到 <code>.sitian/config/label-presets.json</code>。
            </p>
            <div class="preset-tabs" data-testid="label-preset-list">
              <Button
                v-for="p in presetList" :key="p.key"
                variant="outline" size="xs"
                class="preset-tab" :class="{ active: activeKey === p.key }"
                :data-testid="'label-preset-' + p.key"
                @click="selectPreset(p.key)"
              >{{ p.name }}<span v-if="!p.builtin" class="preset-user">自定</span></Button>
            </div>
          </section>

          <section class="settings-section">
            <h3>实时预览 · {{ activePreset?.name }}</h3>
            <canvas ref="previewCanvas" class="label-preview" data-testid="label-preview" width="620" height="132"></canvas>
            <div class="setting-desc preview-caption">{{ describePreset(activePreset) }}</div>
          </section>

          <section class="settings-section">
            <h3>样式编辑</h3>
            <div class="setting-item">
              <div class="setting-info">
                <span class="setting-name">字体族</span>
                <span class="setting-desc">衬线 / 无衬线 / 等宽</span>
              </div>
              <select class="setting-input label-select" :value="activePreset?.fontFamily"
                      @change="patch('fontFamily', $event.target.value)">
                <option v-for="f in FONT_FAMILIES" :key="f.value" :value="f.value">{{ f.label }}</option>
              </select>
            </div>

            <div class="setting-item">
              <div class="setting-info">
                <span class="setting-name">字号</span>
                <span class="setting-desc">{{ activePreset?.fontSize }} px（8 – 32）</span>
              </div>
              <input type="range" class="setting-range" min="8" max="32" step="1"
                     :value="activePreset?.fontSize"
                     @input="patch('fontSize', Number($event.target.value), false)"
                     @change="patch('fontSize', Number($event.target.value))" />
            </div>

            <div class="setting-item">
              <div class="setting-info">
                <span class="setting-name">加粗</span>
                <span class="setting-desc">city 预设默认加粗</span>
              </div>
              <label class="toggle-switch">
                <input type="checkbox" :checked="activePreset?.weight === 'bold'"
                       @change="patch('weight', $event.target.checked ? 'bold' : 'normal')" />
                <span class="toggle-slider"></span>
              </label>
            </div>

            <div class="setting-item">
              <div class="setting-info">
                <span class="setting-name">颜色</span>
                <span class="setting-desc">文字填充色</span>
              </div>
              <input type="color" class="setting-color" :value="activePreset?.color"
                     @input="patch('color', $event.target.value, false)"
                     @change="patch('color', $event.target.value)" />
            </div>

            <div class="setting-item">
              <div class="setting-info">
                <span class="setting-name">描边</span>
                <span class="setting-desc">深色描边提高对比度</span>
              </div>
              <div class="inline-controls">
                <input type="color" class="setting-color" :value="activePreset?.stroke?.color"
                       @input="patchPart('stroke', 'color', $event.target.value, false)"
                       @change="patchPart('stroke', 'color', $event.target.value)" />
                <input type="range" class="setting-range small" min="1" max="8" step="0.5"
                       :value="activePreset?.stroke?.width"
                       @input="patchPart('stroke', 'width', Number($event.target.value), false)"
                       @change="patchPart('stroke', 'width', Number($event.target.value))" />
                <label class="toggle-switch">
                  <input type="checkbox" :checked="activePreset?.stroke?.enabled"
                         @change="patchPart('stroke', 'enabled', $event.target.checked)" />
                  <span class="toggle-slider"></span>
                </label>
              </div>
            </div>

            <div class="setting-item">
              <div class="setting-info">
                <span class="setting-name">投影 / 外发光</span>
                <span class="setting-desc">城市预设默认开启外发光</span>
              </div>
              <div class="inline-controls">
                <input type="color" class="setting-color" :value="toHex(activePreset?.shadow?.color)"
                       @input="patchPart('shadow', 'color', $event.target.value, false)"
                       @change="patchPart('shadow', 'color', $event.target.value)" />
                <input type="range" class="setting-range small" min="0" max="24" step="1"
                       :value="activePreset?.shadow?.blur"
                       @input="patchPart('shadow', 'blur', Number($event.target.value), false)"
                       @change="patchPart('shadow', 'blur', Number($event.target.value))" />
                <label class="toggle-switch">
                  <input type="checkbox" :checked="activePreset?.shadow?.enabled"
                         @change="patchPart('shadow', 'enabled', $event.target.checked)" />
                  <span class="toggle-slider"></span>
                </label>
              </div>
            </div>

            <div class="setting-item">
              <div class="setting-info">
                <span class="setting-name">背景条</span>
                <span class="setting-desc">半透明底衬（region 预设默认开启）</span>
              </div>
              <div class="inline-controls">
                <input type="color" class="setting-color" :value="activePreset?.background?.color"
                       @input="patchPart('background', 'color', $event.target.value, false)"
                       @change="patchPart('background', 'color', $event.target.value)" />
                <input type="range" class="setting-range small" min="0" max="1" step="0.05"
                       :value="activePreset?.background?.opacity"
                       @input="patchPart('background', 'opacity', Number($event.target.value), false)"
                       @change="patchPart('background', 'opacity', Number($event.target.value))" />
                <label class="toggle-switch">
                  <input type="checkbox" :checked="activePreset?.background?.enabled"
                         @change="patchPart('background', 'enabled', $event.target.checked)" />
                  <span class="toggle-slider"></span>
                </label>
              </div>
            </div>

            <div class="setting-item">
              <div class="setting-info">
                <span class="setting-name">锁定屏幕像素</span>
                <span class="setting-desc">开启后缩放地图时字号不变（关闭则跟随地图坐标）</span>
              </div>
              <label class="toggle-switch">
                <input type="checkbox" :checked="activePreset?.lockScreenSize"
                       @change="patch('lockScreenSize', $event.target.checked)" />
                <span class="toggle-slider"></span>
              </label>
            </div>
          </section>

          <section class="settings-section">
            <h3>预设管理</h3>
            <div class="data-actions">
              <Button variant="outline" size="sm" class="data-btn" data-testid="label-save-preset" @click="saveCurrentAsPreset"
                      title="把当前样式另存为一个新预设">
                <Icon name="save" :size="14"/> 保存当前样式为预设
              </Button>
              <Button variant="outline" size="sm" class="data-btn" @click="resetActivePreset" title="把选中预设恢复为内置默认样式">
                <Icon name="refresh" :size="14"/> 重置选中预设
              </Button>
              <Button variant="outline" size="sm" class="data-btn" @click="exportLabelPresets" title="导出全部预设为 JSON">
                <Icon name="export" :size="14"/> 导出预设 JSON
              </Button>
              <Button variant="outline" size="sm" class="data-btn" @click="triggerImportPresets" title="从 JSON 导入预设（仅覆盖可识别字段）">
                <Icon name="download" :size="14"/> 导入预设 JSON
              </Button>
              <Button variant="outline" size="sm" class="data-btn danger" @click="resetAllLabelPresets" title="全部预设恢复为内置默认">
                <Icon name="refresh" :size="14"/> 全部恢复默认
              </Button>
              <input
                ref="presetFileInput"
                type="file"
                accept="application/json,.json"
                class="hidden-file-input"
                @change="onPresetFileChosen"
              />
            </div>
          </section>
        </template>

        <!-- ===== P1-4 标记类型 ===== -->
        <template v-else-if="tab === 'markers'">
          <section class="settings-section">
            <h3>标记类型</h3>
            <p class="setting-desc hint-block">
              每种类型 = 图标 + 颜色 + 名称；地图上的标记默认继承类型样式，单点覆盖优先。
              改动保存到 <code>.sitian/config/marker-types.json</code>。
            </p>
            <div class="marker-type-list" data-testid="marker-type-list">
              <div
                v-for="(t, i) in markerTypeList" :key="t.type"
                class="marker-type-row"
                :class="{ active: editingType === t.type }"
                :data-testid="'marker-type-' + t.type"
                @click="editMarkerType(t.type)"
              >
                <span class="marker-type-swatch" :style="{ background: t.color }"><Icon :name="t.icon" :size="13"/></span>
                <span class="marker-type-label">{{ t.label }}</span>
                <span v-if="t.builtin" class="marker-type-tag">内置</span>
                <span v-if="t.legacy" class="marker-type-tag legacy">旧</span>
                <span class="marker-type-ops">
                  <Button variant="ghost" size="xs" class="mini-btn" title="在列表里往上挪一位" :disabled="i === 0" @click.stop="moveType(t.type, -1)">上移</Button>
                  <Button variant="ghost" size="xs" class="mini-btn" title="在列表里往下挪一位" :disabled="i === markerTypeList.length - 1" @click.stop="moveType(t.type, 1)">下移</Button>
                  <Button
                    variant="ghost" size="xs"
                    class="mini-btn danger" title="删除类型（该类型标记会转为自定义）"
                    :disabled="t.builtin" @click.stop="deleteMarkerType(t.type)"
                  >×</Button>
                </span>
              </div>
            </div>
          </section>

          <section v-if="editingTypeObj" class="settings-section">
            <h3>编辑：{{ editingTypeObj.label }}</h3>
            <div class="setting-item">
              <div class="setting-info">
                <span class="setting-name">名称</span>
                <span class="setting-desc">type 键：{{ editingTypeObj.type }}</span>
              </div>
              <input class="setting-input marker-name-input" :value="editingTypeObj.label"
                     @change="updateType({ label: $event.target.value })" />
            </div>
            <div class="setting-item">
              <div class="setting-info">
                <span class="setting-name">颜色</span>
                <span class="setting-desc">该类型标记的默认颜色</span>
              </div>
              <div class="inline-controls">
                <input type="color" class="setting-color" :value="editingTypeObj.color"
                       @input="updateType({ color: $event.target.value }, false)"
                       @change="updateType({ color: $event.target.value })" />
              </div>
            </div>
            <div class="setting-item">
              <div class="setting-info">
                <span class="setting-name">图标</span>
                <span class="setting-desc">从内置图标库中选（Icon.vue 已定义的名称）</span>
              </div>
            </div>
            <div class="icon-picker" data-testid="marker-icon-picker">
              <Button
                v-for="ic in ICON_POOL" :key="ic"
                variant="ghost" size="icon-sm"
                class="icon-pick" :class="{ active: editingTypeObj.icon === ic }"
                :data-testid="'marker-icon-' + ic"
                @click="updateType({ icon: ic })"
              ><Icon :name="ic" :size="14"/></Button>
            </div>
          </section>

          <section class="settings-section">
            <h3>类型管理</h3>
            <div class="data-actions">
              <Button variant="outline" size="sm" class="data-btn" data-testid="marker-type-add" @click="addType" title="新建一个自定义标记类型">
                <Icon name="plus" :size="14"/> 新建类型
              </Button>
              <Button variant="outline" size="sm" class="data-btn" @click="exportTypes" title="导出全部类型为 JSON">
                <Icon name="export" :size="14"/> 导出类型 JSON
              </Button>
              <Button variant="outline" size="sm" class="data-btn" @click="triggerImportTypes" title="从 JSON 导入类型">
                <Icon name="download" :size="14"/> 导入类型 JSON
              </Button>
              <Button variant="outline" size="sm" class="data-btn danger" @click="resetTypes" title="全部类型恢复为内置默认">
                <Icon name="refresh" :size="14"/> 恢复默认类型
              </Button>
              <input
                ref="typeFileInput"
                type="file"
                accept="application/json,.json"
                class="hidden-file-input"
                @change="onTypeFileChosen"
              />
            </div>
          </section>
        </template>
      </div>

      <div class="settings-footer">
        <span>设置自动保存到本地</span>
        <span class="settings-version" :title="appPlatform ? ('平台：' + appPlatform) : ''">SiTian v{{ appVersion }}</span>
      </div>
    </div>
  </div>
</template>

<script setup>
import Icon from './Icon.vue';
// UI 基座试点（2026-10-06）：设置面板“通用”段的免责声明入口复用 shadcn-vue Button
import { Button } from './ui/button';
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import { storeToRefs } from 'pinia';
import {
  labelPresets, getPreset, updatePreset, resetAllPresets, removePreset,
  saveAsPreset, exportPresets, importPresets, describePreset,
  drawStyledLabel, FONT_FAMILIES, BUILTIN_PRESETS, PRESET_KEYS,
} from '../utils/labelStyles';
import {
  markerTypes, MARKER_ICON_POOL, addMarkerType, updateMarkerType as updateMarkerTypeDef,
  removeMarkerType, moveMarkerType, resetMarkerTypes, resolveMarkerType,
  exportMarkerTypes, importMarkerTypes,
} from '../utils/markerTypes';
import { useGeodataStore } from '../store/geodata';
import { useProjectStore } from '../store/projectStore';
import { useVaultIndexStore } from '../store/vaultIndex';
// 单一写闸门状态：只读态下涉及落盘写的按钮灰禁（并给出原因，能力说明不减）
import { isReadOnly as gateReadOnly, writeModeReason as gateReason } from '../store/writeGate';
// “打开知识库”三级兜底（Obsidian → 资源管理器 → 提示去设路径）
import { openVault, revealVault } from '../utils/vault';
import { openNoteSearch } from '../utils/noteReader';
import { usePromptDialog } from '../composables/usePromptDialog';

const isOpen = ref(false);

// 免责声明入口：弹窗本体在 App.vue（与首启强制确认共用同一个实例）
function openDisclaimer() {
  window.dispatchEvent(new CustomEvent('sitian:open-disclaimer'));
}

// ===== 分页（P0-2 标签样式 / P1-4 标记类型）=====
const TABS = [
  { key: 'general', label: '通用' },
  { key: 'labels', label: '标签样式' },
  { key: 'markers', label: '标记类型' },
];
const tab = ref('general');

// ===== P0-2 标签样式 =====
const activeKey = ref('city');
const previewCanvas = ref(null);
const presetFileInput = ref(null);

/** 预设列表：内置 6 个 + 用户自建（按插入顺序） */
const presetList = computed(() =>
  Object.values(labelPresets.value).map(p => ({ key: p.key, name: p.name, builtin: !!BUILTIN_PRESETS[p.key] })));

const activePreset = computed(() => getPreset(activeKey.value));

function selectPreset(key) {
  activeKey.value = key;
  nextTick(renderPreview);
}

function patch(prop, value, persist = true) {
  updatePreset(activeKey.value, { [prop]: value }, { persist });
  renderPreview();
}

function patchPart(part, prop, value, persist = true) {
  updatePreset(activeKey.value, { [part]: { [prop]: value } }, { persist });
  renderPreview();
}

/** color input 不接受 rgba() → 取 #rrggbb，取不到就用兜底色 */
function toHex(color) {
  const s = String(color || '');
  if (/^#[0-9a-f]{6}$/i.test(s)) return s;
  return '#000000';
}

function renderPreview() {
  const c = previewCanvas.value;
  if (!c) return;
  const ctx = c.getContext('2d');
  const W = c.width;
  const H = c.height;
  // 模拟行星地图深色底
  ctx.fillStyle = '#1a2a3a';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, W - 1, H - 1);

  const style = activePreset.value;
  if (!style) return;
  const samples = [
    { text: '乐园星港', y: 40, k: 1 },
    { text: '丰竹镇', y: 84, k: 0.85 },
    { text: '小村', y: 118, k: 0.7 },
  ];
  for (const s of samples) {
    const st = { ...style, fontSize: Math.max(8, style.fontSize * s.k), lockScreenSize: false };
    drawStyledLabel(ctx, s.text, W / 2, s.y, st, { align: 'center', baseline: 'middle', screenScale: 1 });
  }
}

async function saveCurrentAsPreset() {
  const name = await askText({ title: '新预设名称', defaultValue: `${activePreset.value?.name || '自定义'} 副本` });
  if (!name) return;
  const created = saveAsPreset(name, activePreset.value);
  activeKey.value = created.key;
  nextTick(renderPreview);
  alert(`已保存预设“${created.name}”`);
}

function resetActivePreset() {
  if (!confirm('把选中预设恢复为内置默认样式？')) return;
  removePreset(activeKey.value);
  nextTick(renderPreview);
}

function resetAllLabelPresets() {
  if (!confirm('全部标签预设恢复为内置默认？')) return;
  resetAllPresets();
  activeKey.value = 'city';
  nextTick(renderPreview);
}

function exportLabelPresets() {
  const payload = exportPresets();
  const name = `sitian-label-presets-${new Date().toISOString().slice(0, 10)}.json`;
  try {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) {
    alert('导出预设失败：' + e.message);
  }
}

function triggerImportPresets() {
  presetFileInput.value?.click();
}

async function onPresetFileChosen(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  try {
    const raw = JSON.parse(await file.text());
    const keys = importPresets(raw);
    if (keys.length && !keys.includes(activeKey.value)) activeKey.value = keys[0];
    nextTick(renderPreview);
    alert(`已导入 ${keys.length} 个预设`);
  } catch (e) {
    alert('导入预设失败：' + e.message);
  }
}

// 预设全局变化（本地编辑除外，如导入/外部改动）→ 预览跟随
watch(labelPresets, () => { nextTick(renderPreview); }, { deep: true });
watch(tab, () => { if (tab.value === 'labels') nextTick(renderPreview); });

// ===== P1-4 标记类型 =====
const editingType = ref('interest');
const typeFileInput = ref(null);
const ICON_POOL = MARKER_ICON_POOL;

const markerTypeList = computed(() => markerTypes.value);
const editingTypeObj = computed(() => resolveMarkerType(editingType.value));

function editMarkerType(type) {
  editingType.value = type;
}

function updateType(patch, persist = true) {
  if (!editingType.value) return;
  if (persist) updateMarkerTypeDef(editingType.value, patch);
  else {
    // 拖动滑块/取色器过程中先内存生效（不落盘），松手再落盘
    markerTypes.value = markerTypes.value.map(t =>
      t.type === editingType.value ? { ...t, ...patch } : t);
  }
}

async function addType() {
  const label = await askText({ title: '新标记类型名称', defaultValue: '新类型' });
  if (!label) return;
  const created = addMarkerType({ label, icon: 'map-pin', color: '#95A5A6' });
  editingType.value = created.type;
}

function moveType(type, delta) {
  moveMarkerType(type, delta);
}

function deleteMarkerType(type) {
  const t = resolveMarkerType(type);
  if (t.builtin) {
    alert('内置类型不可删除（可以改名/改色/换图标）');
    return;
  }
  if (!confirm(`删除类型“${t.label}”？该类型下的标记会自动转为“自定义”类型。`)) return;
  // 先把引用该类型的标记转为 custom（避免出现悬空 type）
  const store = window.__sitianStore;
  if (store?.mapData) {
    for (const pid of Object.keys(store.mapData)) {
      for (const m of (store.mapData[pid]?.markers || [])) {
        if (m.type === type) store.updateMarker(pid, m.id, { type: 'custom' });
      }
    }
  }
  const res = removeMarkerType(type);
  if (!res.removed) { alert(res.reason || '删除失败'); return; }
  if (editingType.value === type) editingType.value = 'interest';
}

function exportTypes() {
  const payload = exportMarkerTypes();
  const name = `sitian-marker-types-${new Date().toISOString().slice(0, 10)}.json`;
  try {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) {
    alert('导出类型失败：' + e.message);
  }
}

function triggerImportTypes() { typeFileInput.value?.click(); }

async function onTypeFileChosen(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  try {
    const raw = JSON.parse(await file.text());
    const n = importMarkerTypes(raw);
    alert(`已导入，当前共 ${n} 个类型`);
  } catch (e) {
    alert('导入类型失败：' + e.message);
  }
}

function resetTypes() {
  if (!confirm('全部标记类型恢复为内置默认？自定义类型会被清除。')) return;
  resetMarkerTypes();
  editingType.value = 'interest';
}


// 窗口启动模式（批次A7）：null = 当前环境无 sitianAPI（纯浏览器 dev），隐藏该选项
const windowMode = ref(null);
// 关闭行为（批次A12）：点 × 直接退出应用
const closeQuitsApp = ref(false);

// 默认设置（对外发布打磨 P1.2）：“恢复默认设置”与“导入校验”的单一事实来源
const DEFAULT_SETTINGS = Object.freeze({
  autoSave: true,
  snapEnabled: true,
  showEditHelpers: true,
  animateCanvas: true,
  showFPS: false,
  useTextures: true,
  vaultWatcher: true,
  autoSaveDelay: 800,
  capitalStars: 'auto',
});

const settings = ref({ ...DEFAULT_SETTINGS });

// 版本号 / 平台（设置面板展示 + 导出文件元信息）
const appVersion = ref('开发版');
const appPlatform = ref('');
const settingsFileInput = ref(null);

function loadVersion() {
  appVersion.value = window.sitianAPI?.version || '开发版';
  appPlatform.value = window.sitianAPI?.platform || '';
}

// 通知订阅方重新读取设置（如画布动画/FPS 开关）
function notifySettingsChanged() {
  window.dispatchEvent(new CustomEvent('sitian:settings-changed', { detail: { ...settings.value } }));
}

function open() {
  isOpen.value = true;
  loadSettings();
  loadWindowMode();
  loadCloseQuitsApp();
  loadVersion();
  syncWatcherStatus();     // 把用户存的意图推给主进程（真相在 localStorage，主进程那个 true 只是默认值）  nextTick(renderPreview);
}

/**
 * 把“监听知识库改动”这个开关与**主进程的真实状态**对齐。
 *
 * 🔴 为什么必须有这一步（2026-10-14，审计抓到的真缺陷）：
 *   `main/index.js` 早就注册了 `get-watcher-status` / `set-watcher-status`，但
 *   `src/preload/index.js` **从来没把这两个 channel 暴露给渲染层** → 这个勾选框只是往
 *   localStorage 写了个布尔值，主进程的 `vaultWatcherEnabled`（`index.js:22`）是**硬编码
 *   `true`、从不读配置** → 用户**关掉也照跑**（假开关），重启后勾选态也不还原。
 *
 * ⚠️ 时序上有个**如实交代**：主进程的 watcher 在窗口起来时就已经按默认值（true）启动了，
 *   而渲染层要等设置面板打开才知道用户存的是 false —— 所以"用户上次关过"这件事在
 *   **打开设置面板之前**仍然会多监听一段时间（本会话内一旦打开设置面板即被纠正）。
 *   要彻底解决得让主进程在启动时读 config（属于 main 侧重构，不在本轮范围）。
 */
/**
 * 用户拨动“Vault 监听”开关：**先存意图、再真的去开/关主进程的 watcher**。
 *
 * 🔴 旧写法只有 `@change="saveSettings"`（只写 localStorage）—— 见 `syncWatcherStatus()`
 *    的注释：这是"勾选框是个假开关"的另一半。两半必须一起改，缺一半就是
 *    “界面变了、行为没变”这种最难查的静默不一致。
 */
function onVaultWatcherChange() {
  saveSettings();
  syncWatcherStatus();
}

async function syncWatcherStatus() {
  const api = window.sitianAPI;
  if (!api?.setWatcherStatus) return;      // 旧 preload（未重建）：保持原行为，不假装成功
  try {
    // 🔴 **方向不能搞反**：真相是“用户存的意图”（`settings.vaultWatcher`，由
    //    `loadSettings()` 从 localStorage 读回来）；主进程那个 `true` 只是**默认值**。
    //    反过来"以主进程为准显示"会让每次打开设置面板都把用户关掉的开关又点亮
    //    （"关了它自己又开了"）—— 那是比假开关更难解释的行为。
    //    所以这里只做一件事：**把用户意图推给主进程**。
    const r = await api.setWatcherStatus(!!settings.value.vaultWatcher);
    if (r && r.success === false) {
      console.warn('设置监听状态失败:', r.error || r);
    }
  } catch (e) {
    console.warn('设置监听状态失败:', e);
  }
}

function close() {
  isOpen.value = false;
}

function loadSettings() {
  try {
    const saved = localStorage.getItem('sitian-settings');
    if (saved) {
      Object.assign(settings.value, JSON.parse(saved));
    }
  } catch (e) {
    console.warn('Failed to load settings:', e);
  }
}

function saveSettings() {
  try {
    localStorage.setItem('sitian-settings', JSON.stringify(settings.value));
  } catch (e) {
    console.warn('Failed to save settings:', e);
  }
  // 2026-12-25：通知画布等订阅方重读设置（如“首都星标”切换要立刻生效）
  notifySettingsChanged();
}

async function loadWindowMode() {
  try {
    windowMode.value = await window.sitianAPI.getWindowMode();
  } catch (e) {
    windowMode.value = null;
  }
}

async function onWindowModeChange() {
  try {
    await window.sitianAPI.setWindowMode(windowMode.value);
  } catch (e) {
    console.warn('Failed to set window mode:', e);
  }
}

// 关闭行为（批次A12）：读取 / 切换“点 × 直接退出应用”
async function loadCloseQuitsApp() {
  try {
    closeQuitsApp.value = await window.sitianAPI.getCloseQuitsApp();
  } catch (e) {
    closeQuitsApp.value = false;
  }
}

async function onCloseQuitsAppChange() {
  try {
    await window.sitianAPI.setCloseQuitsApp(closeQuitsApp.value);
  } catch (e) {
    console.warn('Failed to set close-quits-app:', e);
  }
}

function reextractData() {
  window.dispatchEvent(new CustomEvent('sitian:reextract'));
}

// 重新提取的可用性：只读态 / 已打开项目（画布事实源=项目文件）两种情形都必须灰禁，
// 并在 title 里写清原因与去处 —— 只拦不灰禁＝点完才被拒（坏交互）。
const proj = useProjectStore();
const { askText } = usePromptDialog();
const canReextractBlocked = computed(() => gateReadOnly.value || proj.isOpen);
const reextractBlockedHint = computed(() => (gateReadOnly.value
  ? `${gateReason.value}；重新提取会重写知识库坐标缓存 —— 请先在项目面板新建或打开项目`
  : '当前画布数据来自项目文件：要把知识库内容带进项目，请用项目面板的“导入知识库内容”（补新词条、按笔记更新层级与上层，可撤销）'));

// ===== 资料索引（D1）=====
// 只读索引：扫描全库 .md（1,353 篇量级），不改笔记、不碰画布；候选必须人确认后才谈导入。
const vaultIndexStore = useVaultIndexStore();
const {
  status: vaultIndexStatus, candidates: vaultCandidates, report: vaultReport,
  error: vaultIndexError, busy: vaultIndexBusy,
} = storeToRefs(vaultIndexStore);
const showVaultCandidates = ref(false);
const showVaultMissing = ref(false);
let offIndexUpdates = null;
const vaultIndexTotal = computed(() => (vaultIndexStatus.value?.stats?.total) || 0);
const vaultHighCount = computed(() => vaultCandidates.value.filter((c) => c.confidence === 'high').length);
// 读料报告（第二刀）：地图实体 / 资料 / 待人工 的分布，以及待人工逐条原因
const vaultReportCounts = computed(() => {
  const r = vaultReport.value;
  if (!r || !r.byCategory) return null;
  const geo = (r.byCategory.geo || 0);
  const unknown = (r.byCategory.unknown || 0);
  const total = Object.values(r.byCategory).reduce((a, b) => a + b, 0);
  return {
    geo,
    lore: Math.max(0, total - geo - unknown),
    needsHuman: (r.needsHuman || []).length,
    inferred: (r.inferred || []).length,
  };
});
const vaultNeedsHuman = computed(() => (vaultReport.value && vaultReport.value.needsHuman) || []);
const vaultIndexStatusText = computed(() => {
  const st = vaultIndexStatus.value;
  if (!st || !st.exists) return '尚未建立（只读扫描全库 .md，不改笔记）';
  const kb = st.sizeBytes ? ` · ${(st.sizeBytes / 1024).toFixed(0)} KB` : '';
  const at = st.builtAt ? new Date(st.builtAt).toLocaleString('zh-CN') : '';
  return `${st.stats?.total || 0} 篇 · ${at}${kb}`;
});

async function buildVaultIndex() {
  const res = await vaultIndexStore.build({});
  if (res) showVaultCandidates.value = true;
}

async function toggleVaultCandidates() {
  showVaultCandidates.value = !showVaultCandidates.value;
  if (showVaultCandidates.value && !vaultCandidates.value.length) {
    await vaultIndexStore.loadCandidates();
  }
}

/** 看“待人工”时按需取一次读料报告（不在打开设置时白扫一遍） */
async function ensureVaultReport() {
  if (vaultReport.value) return;
  await vaultIndexStore.loadReport();
}

async function toggleVaultMissing() {
  showVaultMissing.value = !showVaultMissing.value;
  if (showVaultMissing.value) await ensureVaultReport();
}

function openNoteSearchPanel() {
  openNoteSearch();
}

// ===== 按目录补上层（2026-11-08）=====
// 表存在**用户配置**里（不是库内文件）：哪些目录的一级子目录可以当地名容器。
// 默认空 = 不猜 —— 别人的库结构千奇百怪，猜错的代价是凭空造出一个世界。
// 判断规则在 `scripts/lib/vaultClassify.js#dirParentCandidate`，这里只负责存/取与填建议。
const geoContainerDirsText = ref('');
const geoDirsBusy = ref(false);
const geoDirsSaved = ref([]);
const geoDirsStatusText = computed(() => {
  const n = geoDirsSaved.value.length;
  return n
    ? `已启用 ${n} 个目录：${geoDirsSaved.value.join('、')}（下次重新提取时生效）`
    : '当前未启用（留空可用：缺上层的条目会列进“待人工”，不会要求你填）';
});
const geoDirsSuggestionText = computed(() => {
  const sugg = (vaultReport.value && vaultReport.value.containerSuggestions) || [];
  return sugg.map((s) => s.dir).join('\n');
});

async function loadGeoDirs() {
  const api = window.sitianAPI;
  if (!api || typeof api.getGeoImportDirs !== 'function') return;   // 老版本 preload：按未启用处理
  try {
    const res = await api.getGeoImportDirs();
    if (!res || !res.success) return;
    geoDirsSaved.value = Array.isArray(res.containerDirs) ? res.containerDirs : [];
    geoContainerDirsText.value = geoDirsSaved.value.join('\n');
  } catch (e) { /* 取不到就按未启用显示，不挡面板 */ }
}

async function saveGeoDirs() {
  const api = window.sitianAPI;
  if (!api || typeof api.setGeoImportDirs !== 'function') {
    alert('当前版本不支持保存这个设置（接口未就绪）');
    return;
  }
  const lines = String(geoContainerDirsText.value || '')
    .split('\n').map((x) => x.trim()).filter(Boolean);
  geoDirsBusy.value = true;
  try {
    const res = await api.setGeoImportDirs({ containerDirs: lines });
    if (res && res.success) {
      geoDirsSaved.value = Array.isArray(res.containerDirs) ? res.containerDirs : lines;
      geoContainerDirsText.value = geoDirsSaved.value.join('\n');
    } else {
      alert(`保存失败：${(res && res.error) || '未知原因'}`);
    }
  } catch (e) {
    alert(`保存失败：${(e && e.message) || e}`);
  } finally {
    geoDirsBusy.value = false;
  }
}

/** 只填、不保存（不替用户做主；点“保存”才生效） */
async function fillGeoDirsFromSuggestion() {
  if (!vaultReport.value) await ensureVaultReport();
  if (!geoDirsSuggestionText.value) {
    alert('没有可建议的目录：先点上面的“重建索引”，或者缺口本来就分散在多个目录里');
    return;
  }
  geoContainerDirsText.value = geoDirsSuggestionText.value;
}

function clearGeoDirs() { geoContainerDirsText.value = ''; }

/** 打开 Obsidian 知识库（打不开则退化为在资源管理器里定位库目录） */
async function openVaultNow() {
  const res = await openVault();
  if (!res.ok) alert('取不到知识库路径：请先在“知识库路径”里选择你的 Obsidian 库目录');
}

/** 在资源管理器中打开知识库目录 */
async function openVaultFolder() {
  const res = await revealVault();
  if (!res.ok) alert('取不到知识库路径：请先在“知识库路径”里选择你的 Obsidian 库目录');
}

// ===== 知识库路径（2026-08-16 可配置化） =====
const vaultPath = ref('');
async function loadVaultPath() {
  try {
    const res = await window.sitianAPI.getVaultPath();
    if (typeof res === 'string') vaultPath.value = res;
  } catch (e) { /* 浏览器环境忽略 */ }
}

// ===== 新笔记目录（2026-10-24，用户拍板：能用约定目录才用、否则库根） =====
// 落点规则的**唯一实现**在主进程 `src/main/noteTarget.js`；这里只存"用户意愿"这一条字符串。
// 留空 = 自动（有 `03 设定` 就用层级子目录，否则库根）；填了就必须在知识库内（越界会被主进程拒绝）。
const noteTargetDir = ref('');
const noteTargetStatus = ref('');
async function loadNoteTarget() {
  try {
    const res = await window.sitianAPI.getSitianConfig('noteTarget');
    noteTargetDir.value = (res && res.success && res.data && typeof res.data.dir === 'string') ? res.data.dir : '';
  } catch (e) { noteTargetDir.value = ''; }
}
async function saveNoteTarget() {
  const dir = String(noteTargetDir.value || '').trim();
  try {
    const res = await window.sitianAPI.setSitianConfig('noteTarget', { dir });
    noteTargetStatus.value = res && res.success
      ? (dir ? `已保存：${dir}（须在知识库内）` : '已保存：留空 = 自动规则')
      : `保存失败：${(res && res.error) || '未知错误'}`;
  } catch (e) {
    noteTargetStatus.value = '保存失败：' + ((e && e.message) || e);
  }
}

async function chooseVaultPath() {
  try {
    const result = await window.sitianAPI.selectVaultPath();
    if (result?.success) {
      vaultPath.value = result.path;
      // 库路径已变更 → 重新提取数据（只读/项目态会被闸门拒绝，此时不能谎报“已重新提取”）
      window.dispatchEvent(new CustomEvent('sitian:reextract'));
      setTimeout(() => alert(canReextractBlocked.value
        ? '知识库路径已更新。当前未打开项目（只读）或画布来自项目文件，数据未重新提取 —— 打开/新建项目后再点“重新提取数据”。'
        : '知识库路径已更新，数据已重新提取'), 300);
    } else if (result?.error) {
      alert(result.error);
    }
  } catch (e) {
    alert('选择知识库失败：' + e.message);
  }
}

function validateData() {
  window.dispatchEvent(new CustomEvent('sitian:validate-data'));
}

function backupCache() {
  window.dispatchEvent(new CustomEvent('sitian:backup-cache'));
}

function openBatchImport() {
  window.dispatchEvent(new CustomEvent('sitian:open-batch-import'));
}

function clearCache() {
  if (confirm('确定要清除坐标缓存吗？下次启动将自动从 Obsidian 重新提取。')) {
    window.dispatchEvent(new CustomEvent('sitian:clear-cache'));
  }
}

// ===== 配置管理（对外发布打磨 P1.2）：导出 / 导入 / 恢复默认 =====
function exportSettings() {
  const payload = {
    app: 'SiTian',
    type: 'settings',
    schema: 1,
    version: appVersion.value,
    exportedAt: new Date().toISOString(),
    settings: { ...settings.value },
  };
  const ts = new Date().toISOString().slice(0, 10);
  const name = `sitian-settings-${ts}.json`;
  try {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) {
    alert('导出设置失败：' + e.message);
  }
}

function triggerImportSettings() {
  settingsFileInput.value?.click();
}

// 只接受已知字段且类型一致的值，避免导入脏数据破坏设置结构
function applyImportedSettings(incoming) {
  const applied = [];
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (!Object.prototype.hasOwnProperty.call(incoming, key)) continue;
    const val = incoming[key];
    if (typeof val !== typeof DEFAULT_SETTINGS[key]) continue;
    settings.value[key] = val;
    applied.push(key);
  }
  return applied;
}

async function onSettingsFileChosen(event) {
  const file = event.target.files?.[0];
  event.target.value = ''; // 允许重复选择同一文件
  if (!file) return;
  try {
    const raw = JSON.parse(await file.text());
    const incoming = raw && typeof raw === 'object' && raw.settings && typeof raw.settings === 'object'
      ? raw.settings
      : raw;
    if (!incoming || typeof incoming !== 'object') throw new Error('不是有效的设置文件');
    const applied = applyImportedSettings(incoming);
    if (!applied.length) throw new Error('未找到可识别的设置项');
    saveSettings();
    notifySettingsChanged();
    alert(`已导入 ${applied.length} 项设置`);
  } catch (e) {
    alert('导入设置失败：' + e.message);
  }
}

function resetSettings() {
  if (!confirm('确定要恢复默认设置吗？当前所有设置项都会被重置。')) return;
  Object.assign(settings.value, DEFAULT_SETTINGS);
  saveSettings();
  notifySettingsChanged();
}

onMounted(() => {
  loadSettings();
  loadVaultPath();
  loadNoteTarget();
  loadVersion();
  loadGeoDirs();
  nextTick(renderPreview);
  // 资料索引状态（只读）：有索引就顺手把候选数读出来，没有就显示“尚未建立”
  vaultIndexStore.refreshStatus().then(() => {
    if (vaultIndexStore.exists) vaultIndexStore.loadCandidates();
  });
  // 库内改笔记 → 主进程增量重建 → 设置面板状态跟着更新（画布不动）
  offIndexUpdates = vaultIndexStore.bindIndexUpdates();
});

onUnmounted(() => {
  if (typeof offIndexUpdates === 'function') offIndexUpdates();
  offIndexUpdates = null;
});

defineExpose({ open, close });
</script>

<style scoped>
.settings-overlay {
  position: fixed;
  inset: 0;
  background: var(--ui-overlay);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  backdrop-filter: blur(4px);
}

.settings-panel {
  width: 480px;
  max-height: 80vh;
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-xl);
  box-shadow: var(--shadow-lg);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.settings-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 18px 24px;
  border-bottom: 1px solid var(--ui-border-soft);
  background: var(--ui-secondary);
}

.settings-header h2 {
  font-size: 20px;
  font-weight: 600;
  color: var(--ui-foreground);
  margin: 0;
}

.settings-content {
  flex: 1;
  overflow-y: auto;
  padding: 16px 24px;
}

/* ===== 分页（P0-2 / P1-4）===== */
.settings-tabs {
  display: flex;
  gap: 4px;
  margin: -4px 0 14px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--ui-border-soft);
}
.settings-tab {
  padding: 5px 12px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  cursor: pointer;
}
.settings-tab:hover {
  color: var(--ui-foreground);
  background: var(--ui-secondary);
}
.settings-tab.active {
  color: var(--ui-foreground);
  background: var(--ui-accent);
  border-color: var(--ui-primary);
  font-weight: 600;
}

/* ===== P0-2 标签样式页 ===== */
.hint-block {
  margin: 0 0 10px;
  line-height: 1.55;
}
.hint-block code {
  font-family: 'SFMono-Regular', Consolas, monospace;
  font-size: 12px;
  background: var(--ui-field);
  padding: 1px 4px;
  border-radius: 3px;
}
.preset-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.preset-tab {
  padding: 5px 10px;
  background: var(--ui-secondary);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  cursor: pointer;
}
.preset-tab:hover {
  background: var(--ui-accent);
  color: var(--ui-foreground);
}
.preset-tab.active {
  border-color: var(--ui-primary);
  color: var(--ui-foreground);
  font-weight: 600;
}
.preset-user {
  margin-left: 4px;
  font-size: 12px;
  color: var(--ui-primary);
}
.label-preview {
  display: block;
  width: 100%;
  height: auto;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
}
.preview-caption {
  margin-top: 6px;
  font-variant-numeric: tabular-nums;
}
.label-select {
  width: 130px;
  text-align: left;
  cursor: pointer;
}
.setting-range {
  width: 120px;
  accent-color: var(--ui-primary);
}
.setting-range.small {
  width: 74px;
}
.setting-color {
  width: 34px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  background: var(--ui-field);
  cursor: pointer;
}
.inline-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.inline-controls .toggle-switch {
  margin-left: 0;
}

/* ===== P1-4 标记类型页 ===== */
.marker-type-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 220px;
  overflow-y: auto;
}
.marker-type-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  background: var(--ui-secondary);
  cursor: pointer;
}
.marker-type-row:hover {
  background: var(--ui-accent);
}
.marker-type-row.active {
  border-color: var(--ui-primary);
}
.marker-type-swatch {
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  color: var(--ui-primary-foreground);
  flex-shrink: 0;
}
.marker-type-label {
  flex: 1;
  font-size: 12px;
  color: var(--ui-foreground);
}
.marker-type-tag {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  border: 1px solid var(--ui-border);
  border-radius: 3px;
  padding: 0 4px;
}
.marker-type-tag.legacy {
  color: var(--ui-warning);
  border-color: color-mix(in srgb, var(--ui-warning) 33%, transparent);
}
.marker-type-ops {
  display: flex;
  gap: 2px;
}
.mini-btn {
  /* 2026-12-28：行内小按钮统一 28px 高（至少 28px 点击区）；宽度用 min-width，避免“上移 / 下移”裁字。 */
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 28px;
  height: 28px;
  padding: 0 6px;
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  background: transparent;
  border: 1px solid var(--ui-border);
  border-radius: 3px;
  color: var(--ui-muted-foreground);
  cursor: pointer;
}
.mini-btn:hover:not(:disabled) {
  color: var(--ui-foreground);
  background: var(--ui-accent);
}
.mini-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
.mini-btn.danger:hover:not(:disabled) {
  color: var(--ui-destructive);
  border-color: var(--ui-destructive);
}
.marker-name-input {
  width: 130px;
  text-align: left;
}
.icon-picker {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 6px 0 2px;
}
.icon-pick {
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--ui-secondary);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  color: var(--ui-muted-foreground);
  cursor: pointer;
}
.icon-pick:hover {
  color: var(--ui-foreground);
  background: var(--ui-accent);
}
.icon-pick.active {
  border-color: var(--ui-primary);
  color: var(--ui-primary);
}

.settings-section {
  margin-bottom: 20px;
}

.settings-section h3 {
  font-size: 12px;
  font-weight: 600;
  color: var(--ui-muted-foreground);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin: 0 0 12px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--ui-border-soft);
}

.setting-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 0;
  border-bottom: 1px solid var(--ui-border-soft);
}

.setting-item:last-child {
  border-bottom: none;
}

.setting-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
}

.setting-name {
  font-size: 12px;
  color: var(--ui-foreground);
  font-weight: 500;
}

.setting-desc {
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

/* Toggle Switch */
.toggle-switch {
  position: relative;
  display: inline-block;
  width: 36px;
  height: 20px;
  flex-shrink: 0;
  margin-left: 12px;
}

.toggle-switch input {
  opacity: 0;
  width: 0;
  height: 0;
}

.toggle-slider {
  position: absolute;
  cursor: pointer;
  inset: 0;
  background: var(--ui-accent);
  border-radius: var(--radius-lg);
  transition: 0.2s;
}

.toggle-slider::before {
  content: '';
  position: absolute;
  height: 16px;
  width: 16px;
  left: 2px;
  bottom: 2px;
  background: var(--ui-muted-foreground);
  border-radius: 50%;
  transition: 0.2s;
}

input:checked + .toggle-slider {
  background: var(--ui-success);
}

input:checked + .toggle-slider::before {
  transform: translateX(16px);
  background: var(--ui-primary-foreground);
}

.setting-input {
  width: 80px;
  box-sizing: border-box;
  min-height: 28px;
  padding: 4px 8px;
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  color: var(--ui-foreground);
  font-size: 12px;
  text-align: center;
}

.setting-input:focus {
  outline: none;
  border-color: var(--ui-primary);
}

/* 窗口模式下拉（批次A7）：选项文案较长，放宽并左对齐 */
.window-mode-select {
  width: 130px;
  text-align: left;
  cursor: pointer;
}

.shortcuts-list {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

.shortcut-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.shortcut-row kbd {
  background: var(--ui-secondary);
  border: 1px solid var(--ui-border);
  padding: 2px 5px;
  border-radius: 3px;
  font-family: 'SFMono-Regular', Consolas, monospace;
  font-size: 12px;
  color: var(--ui-foreground);
}

.data-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* 新笔记目录（2026-10-24）：与知识库路径同一行布局，输入框占满剩余宽度 */
.note-target-input {
  flex: 1;
  min-width: 0;
  padding: 5px 8px;
  font-size: 12px;
  color: var(--ui-foreground);
  background: var(--ui-field);
  border: 1px solid var(--ui-border);
  border-radius: 4px;
}
.note-target-input::placeholder {
  color: var(--ui-muted-foreground);
  opacity: 0.7;
}

/* 按目录补上层（2026-11-08）：整块竖排（**不要**套 .setting-item —— 那是横排 flex） */
.geo-dirs-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 0;
  border-bottom: 1px solid var(--ui-border-soft);
}
.geo-dirs-head {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.geo-dirs-input {
  width: 100%;
  box-sizing: border-box;
  min-height: 64px;
  resize: vertical;
  padding: 6px 8px;
  font-size: 12px;
  font-family: inherit;
  line-height: 1.6;
  color: var(--ui-foreground);
  background: var(--ui-field);
  border: 1px solid var(--ui-border);
  border-radius: 4px;
}
.geo-dirs-input::placeholder {
  color: var(--ui-muted-foreground);
  opacity: 0.7;
}
.geo-dirs-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.geo-dirs-status {
  display: block;
  line-height: 1.6;
}

/* 知识库路径（2026-08-16 可配置化） */
.vault-path-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.vault-path-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  padding: 6px 10px;
}

/* 资料索引（D1）：全库只读索引 + 实体候选 */
.index-error {
  margin-top: 6px;
  font-size: 12px;
  color: var(--ui-destructive);
  word-break: break-all;
}
.index-summary {
  display: flex;
  /* 2026-11-08：窄面板（约 480px）下原来不换行 → 每项被挤到“一个字一行”（截图里 4 个字竖着排）。
     改成可换行 + 按钮不收缩，行高也跟着稳。 */
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  margin-top: 6px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
}
.index-summary .link-btn { flex: 0 0 auto; white-space: nowrap; }
.index-summary b { color: var(--ui-foreground); }
.link-btn {
  font-size: 12px;
  padding: 0 4px;
}
.vault-candidate-list {
  max-height: 220px;
  overflow: auto;
  margin-top: 6px;
  padding: 6px 8px;
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  background: var(--ui-field);
}
.vault-candidate {
  display: flex;
  align-items: flex-start;      /* 说明可能换行，顶部对齐更整齐 */
  gap: 6px;
  padding: 3px 0;
  font-size: 12px;
  border-bottom: 1px solid var(--ui-border-soft);
}
.vault-candidate:last-child { border-bottom: none; }
.vc-layer { flex: 0 0 40px; color: var(--ui-muted-foreground); }
.vc-title {
  flex: 0 0 auto;
  max-width: 34%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ui-foreground);
}
.vc-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ui-muted-foreground);
}
/* 待人工那行的第三列是“为什么”，必须换行显示全（被 ellipsis 吃掉就等于没给理由） */
.vc-reason {
  flex: 1;
  min-width: 0;
  white-space: normal;
  overflow: visible;
  text-overflow: clip;
  line-height: 1.55;
  color: var(--ui-muted-foreground);
}
.vault-btn {
  padding: 0 12px;
  font-size: 12px;
}

.data-btn {
  justify-content: flex-start;
  text-align: left;
  padding: 0 14px;
  font-size: 12px;
}

.data-btn.danger {
  color: var(--ui-destructive);
  border-color: color-mix(in srgb, var(--ui-destructive) 27%, transparent);
}

.data-btn.danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ui-destructive) 13%, transparent);
  border-color: var(--ui-destructive);
}

.settings-footer {
  padding: 12px 24px;
  border-top: 1px solid var(--ui-border-soft);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.settings-footer span {
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.settings-version {
  font-family: 'SFMono-Regular', Consolas, monospace;
  letter-spacing: 0.02em;
}

.hidden-file-input {
  display: none;
}

.close-btn {
  flex-shrink: 0;
  font-size: 20px;
}
</style>
