extends CanvasLayer

signal generate(recipe: Dictionary)

const Ground = preload("res://Scripts/World/RandomLandscapeGround.gd")
const SAVE_PATH := "user://random_landscape_recipe.json"
const DEFAULTS := {
	"terrain": 1, "biome": 4, "seed": 1743, "flora_seed": 47,
	"relief": 100, "water": 0, "trees": 180, "forest_width": 256, "cluster": 45,
	"grass": 60, "rocks": 40, "time": 1, "density": 1,
}
const ADVANCED := {
	"coverage": 100, "patch_size": 24, "crown": 100,
	"variation": 25, "shrubs": 100, "roughness": 0,
	"ca_steps": 3, "warp": 12, "runoff": 50, "thermal": 3,
}
const MIXED := Ground.Terrain.MIXED
const MIX_DEFAULTS := {
	"mountain_share": 25, "gorge_share": 20, "hill_share": 20, "plain_share": 20, "coast_share": 15,
	"region_size": 36, "blend_width": 10, "valley_seed": 341, "lake_seed": 859, "crossing": 0,
}
const PRESETS := {
	"疏林": {"trees": 85, "cluster": 25, "grass": 70, "coverage": 85, "patch_size": 32, "crown": 95, "variation": 18, "shrubs": 60},
	"密林": {"trees": 395, "cluster": 55, "grass": 65, "coverage": 100, "patch_size": 40, "crown": 125, "variation": 22, "shrubs": 130},
	"原始森林": {"trees": 490, "cluster": 78, "grass": 85, "coverage": 95, "patch_size": 64, "crown": 145, "variation": 45, "shrubs": 200},
	"高山草甸": {"terrain": 2, "biome": 0, "trees": 65, "cluster": 65, "grass": 95, "coverage": 38, "patch_size": 48, "crown": 90, "variation": 30, "shrubs": 55, "roughness": 35},
}
const MINT := Color("86e1bd")
const MUTED := Color("acbfc1")

var _inputs: Dictionary[String, Control] = {}
var _locks: Dictionary[String, CheckBox] = {}
var _tabs := TabBar.new()
var _fields: VBoxContainer
var _count := Label.new()
var _status := Label.new()
var _layout: Label
var _version := 2
var _rng := RandomNumberGenerator.new()


func _ready() -> void:
	var panel := PanelContainer.new()
	add_child(panel)
	panel.anchor_bottom = 1.0
	panel.offset_left = 12
	panel.offset_right = 324
	panel.offset_top = 12
	panel.offset_bottom = -12
	panel.theme = Theme.new()
	panel.theme.default_font_size = 14
	var card := _box(Color("12232af5"), 14)
	card.set_content_margin_all(15)
	panel.add_theme_stylebox_override("panel", card)

	var body := VBoxContainer.new()
	body.add_theme_constant_override("separation", 10)
	panel.add_child(body)
	var header := HBoxContainer.new()
	body.add_child(header)
	var title := _label(header, "随机景观", MINT, 20)
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	header.add_child(_count)
	_count.text = "树木  — / %d 株" % DEFAULTS.trees
	_count.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	body.add_child(HSeparator.new())

	var presets := MenuButton.new()
	presets.text = "应用预设   ▾"
	presets.flat = false
	for title_name in PRESETS: presets.get_popup().add_item(title_name)
	presets.get_popup().index_pressed.connect(apply_preset)
	body.add_child(presets)
	_tabs.tab_alignment = TabBar.ALIGNMENT_CENTER
	body.add_child(_tabs)
	var scroll := ScrollContainer.new()
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.follow_focus = true
	body.add_child(scroll)
	var basic := _page(scroll, "基础")
	_choice("terrain", "地形", Ground.TERRAINS)
	(_inputs["terrain"] as OptionButton).item_selected.connect(_sync_mix_tab)
	_label(_fields, "选择「混合地貌」可启用「地貌」页。", MUTED, 13)
	_layout = _label(_fields, "", MINT)
	_choice("biome", "生态", Ground.BIOMES)
	_inputs["biome"].tooltip_text = "自然分区按海拔、湿度和水岸分布植被；混合生态沿用原来的四区混色。"
	_choice("time", "光照", ["清晨", "正午", "黄昏"])
	_fields.add_child(HSeparator.new())
	_seed("seed", "地形种子")
	_slider("relief", "起伏", 30, 180, "%")
	_slider("water", "水位", -3, 3, " 米")
	_fields.add_child(HSeparator.new())
	_seed("flora_seed", "植被种子")
	_choice("density", "散布方式", ["固定总数（旧版）", "按面积 · 每 128 米见方"])
	_slider("trees", "树木", 0, 600)
	_slider("forest_width", "林地边长", 64, 480, " 米", 16)
	_inputs["forest_width"].tooltip_text = "按面积时树、草和岩石随范围扩展；固定总数时只扩展树木范围。"
	_slider("cluster", "聚集度", 0, 100, "%")
	_slider("grass", "草量", 0, 100, "%")
	_slider("rocks", "岩石", 0, 150)

	var advanced := _page(scroll, "高级", 12)
	_label(_fields, "森林分布", MINT)
	_slider("coverage", "覆盖率", 0, 100, "%")
	_slider("patch_size", "林斑大小", 8, 96, " 米")
	_label(_fields, "覆盖率限制可种植区域，不是树冠面积。", MUTED, 13)
	_fields.add_child(HSeparator.new())
	_slider("crown", "树冠尺度", 50, 180, "%")
	_slider("variation", "树高变化", 0, 55, "%")
	_slider("shrubs", "灌木密度", 0, 250, "%")
	_inputs["shrubs"].tooltip_text = "调整草量中灌木的占比，100% 为原始密度"
	_slider("roughness", "地表粗糙", 0, 100, "%")
	_slider("ca_steps", "元胞迭代", 0, 8, " 次")
	_slider("warp", "边界扭曲", 0, 24, " 米")
	_slider("runoff", "径流强度", 0, 100, "%")
	_slider("thermal", "热力侵蚀", 0, 8, " 次")
	_inputs["runoff"].tooltip_text = "径流越强，越小的汇水区也能形成河道。0 关闭河流侵蚀和高地湖泊。"
	_inputs["thermal"].tooltip_text = "陡坡上的土石向低处移动。两项均为 0 时恢复原始地形。"
	_inputs["ca_steps"].tooltip_text = "迭代次数越多，零散的陆地和山地越容易合并或消失。"
	_label(_fields, "修改后点击「生成」，可保留当前种子。", MUTED, 13)

	var mixed := _page(scroll, "地貌")
	_choice("crossing", "渡口", ["自然地貌", "木桥、土路与营地"])
	_label(_fields, "相对权重", MINT)
	_label(_fields, "权重自动归一，不代表实际面积。", MUTED, 13)
	_slider("mountain_share", "山脉", 1, 100)
	_slider("gorge_share", "峡谷", 1, 100)
	_slider("hill_share", "丘陵", 1, 100)
	_slider("plain_share", "平原", 1, 100)
	_slider("coast_share", "海岸", 1, 100)
	_fields.add_child(HSeparator.new())
	_slider("region_size", "区域大小", 16, 72, " 米")
	_slider("blend_width", "过渡宽度", 2, 24, " 米")
	_fields.add_child(HSeparator.new())
	_seed("valley_seed", "山谷种子")
	_seed("lake_seed", "湖泊种子")
	_label(_fields, "森林沿用「基础」页的植被种子和锁定。", MUTED, 13)
	var rolls := HBoxContainer.new()
	_fields.add_child(rolls)
	var captions := {"valley_seed": "只换山谷", "lake_seed": "只换湖泊", "flora_seed": "只换森林"}
	for key in captions:
		var button := _button(rolls, captions[key], reroll.bind(key))
		_locks[key].toggled.connect(button.set_disabled)
	_tabs.tab_changed.connect(func(index: int):
		basic.visible = index == 0
		advanced.visible = index == 1
		mixed.visible = index == 2
		scroll.scroll_vertical = 0
	)

	var actions := HBoxContainer.new()
	body.add_child(actions)
	_button(actions, "生成", _generate, true)
	_button(actions, "重新随机", reroll)
	var files := HBoxContainer.new()
	body.add_child(files)
	_button(files, "默认", _reset)
	_button(files, "保存", func():
		_status.text = "已保存当前参数" if save_recipe(SAVE_PATH) else "保存失败，请检查存储空间"
	)
	_button(files, "载入", func():
		_status.text = "已载入配方并生成" if load_recipe(SAVE_PATH) else "未找到存档或配方无效"
	)
	body.add_child(_status)
	_status.add_theme_color_override("font_color", MUTED)
	_status.text = "保存当前参数，载入时自动生成"
	_label(body, "H 隐藏   C 飞行   N 随机   R 复位   F3 性能", MINT, 13)
	apply(DEFAULTS.merged(ADVANCED).merged(MIX_DEFAULTS))


func _page(scroll: ScrollContainer, title: String, gap := 9) -> VBoxContainer:
	_tabs.add_tab(title)
	_fields = VBoxContainer.new()
	_fields.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_fields.add_theme_constant_override("separation", gap)
	_fields.visible = _tabs.tab_count == 1
	scroll.add_child(_fields)
	return _fields


func _sync_mix_tab(terrain: int) -> void:
	if terrain != MIXED and _tabs.current_tab == 2:
		_tabs.current_tab = 0
	_tabs.set_tab_disabled(2, terrain != MIXED)
	for key in ["ca_steps", "warp", "runoff", "thermal"]:
		_inputs[key].get_parent().visible = terrain == Ground.Terrain.WORLD


func apply_preset(index: int) -> void:
	var preset: String = PRESETS.keys()[index]
	apply(PRESETS[preset].merged({"density": 1}))
	_generate()
	_status.text = "已应用：" + preset + "  ·  保留种子与林地边长"


func values() -> Dictionary:
	var recipe := {"version": _version}
	for key in _inputs:
		var field := _inputs[key]
		if field is SpinBox and field.get_line_edit().has_focus():
			field.apply()
		recipe[key] = field.selected if field is OptionButton else int((field as Range).value)
	if recipe.terrain > Ground.Terrain.ISLANDS:
		recipe.version = 2
	return recipe


func apply(recipe: Dictionary) -> void:
	_version = int(recipe.get("version", _version))
	if editing():
		get_viewport().gui_get_focus_owner().release_focus()
	for key in _inputs:
		if not recipe.has(key):
			continue
		var field := _inputs[key]
		if field is OptionButton:
			field.select(int(recipe[key]))
		else:
			(field as Range).value = int(recipe[key])
	_sync_mix_tab((_inputs["terrain"] as OptionButton).selected)


func report(count: int, target: int, layout_name: String) -> void:
	_layout.text = "当前布局   ·   " + layout_name
	_count.text = "树木  %d / %d 株" % [count, target]


func editing() -> bool:
	var focus := get_viewport().gui_get_focus_owner()
	return focus is LineEdit and is_ancestor_of(focus)


func reroll(only: String = "") -> void:
	var terrain := (_inputs["terrain"] as OptionButton).selected
	var changed := false
	for key in _locks:
		if _locks[key].button_pressed or (only != "" and key != only):
			continue
		if terrain != MIXED and key in MIX_DEFAULTS:
			continue
		var seed_box := _inputs[key] as SpinBox
		var previous := int(seed_box.value)
		var next := (previous - 1 + _rng.randi_range(1, 999998)) % 999999 + 1
		if key == "seed":
			var current := Ground.layout_for(terrain, previous)
			while Ground.layout_for(terrain, next) == current:
				next = next % 999999 + 1
			_version = 2
		seed_box.value = next
		changed = true
	if changed or only == "":
		_generate()


func save_recipe(path: String) -> bool:
	var file := FileAccess.open(path, FileAccess.WRITE)
	if not file:
		return false
	if not file.store_string(JSON.stringify(values())):
		return false
	file.flush()
	return file.get_error() == OK


func load_recipe(path: String) -> bool:
	var file := FileAccess.open(path, FileAccess.READ)
	if not file or file.get_length() > 4096:
		return false
	var json := JSON.new()
	if json.parse(file.get_as_text()) != OK:
		return false
	var data: Variant = json.data
	if not data is Dictionary:
		return false
	if not data.has("version"): data["version"] = 1
	if not data.has("forest_width"): data["forest_width"] = Ground.HALF * 2
	if not data.has("density"): data["density"] = 0
	# Natural worlds saved before drainage used the unmodified bed and a flat sea.
	if (data.get("terrain") is int or data.get("terrain") is float) and data.terrain == Ground.Terrain.WORLD:
		data.merge({"runoff": 0, "thermal": 0}, false)
	data.merge(ADVANCED, false)
	data.merge(MIX_DEFAULTS, false)
	if data.size() != _inputs.size() + 1 or not (data.version is int or data.version is float):
		return false
	if data.version != 1 and data.version != 2:
		return false
	# JSON 数字可能是浮点数，校验完整配方后再写入控件，避免静默取整或截断。
	for key in _inputs:
		var n: Variant = data.get(key)
		if not (n is int or n is float) or not is_finite(n) or floorf(n) != n:
			return false
		var field := _inputs[key]
		if field is OptionButton:
			if n < 0 or n >= field.item_count:
				return false
		else:
			var bounds := field as Range
			if n < bounds.min_value or n > bounds.max_value:
				return false
			if bounds.step > 1 and fmod(n - bounds.min_value, bounds.step) != 0:
				return false
	apply(data)
	_generate()
	return true


func _generate() -> void:
	generate.emit(values())


func _reset() -> void:
	_version = 2
	for key in _locks:
		_locks[key].button_pressed = false
	apply(DEFAULTS.merged(ADVANCED).merged(MIX_DEFAULTS))
	_generate()
	_status.text = "已恢复默认参数"


func _row(caption: String, color := Color.WHITE) -> HBoxContainer:
	var row := HBoxContainer.new()
	row.custom_minimum_size.y = 26
	row.add_theme_constant_override("separation", 8)
	_fields.add_child(row)
	_label(row, caption, color).custom_minimum_size.x = 60
	return row


func _choice(key: String, caption: String, options: Array) -> void:
	var choice := OptionButton.new()
	for option in options:
		choice.add_item(option)
	choice.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_row(caption).add_child(choice)
	_inputs[key] = choice


func _spin(row: HBoxContainer, key: String, low: int, high: int) -> SpinBox:
	var spin := SpinBox.new()
	spin.max_value = high
	spin.min_value = low
	spin.step = 1
	spin.alignment = HORIZONTAL_ALIGNMENT_CENTER
	spin.select_all_on_focus = true
	row.add_child(spin)
	_inputs[key] = spin
	return spin


func _seed(key: String, caption: String) -> void:
	var row := _row(caption, MINT)
	_spin(row, key, 1, 999999).size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var lock := CheckBox.new()
	lock.text = "锁定"
	lock.tooltip_text = "重新随机时保留此种子"
	row.add_child(lock)
	_locks[key] = lock


func _slider(key: String, caption: String, low: int, high: int, unit := "", step := 1) -> void:
	var row := _row(caption)
	var slider := HSlider.new()
	slider.min_value = low
	slider.max_value = high
	slider.step = step
	slider.scrollable = false
	slider.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(slider)
	if key == "trees":
		slider.share(_spin(row, key, low, high))
		return
	_inputs[key] = slider
	var readout := _label(row, str(int(slider.value)) + unit, MUTED)
	readout.custom_minimum_size.x = 48
	readout.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	slider.value_changed.connect(func(n: float): readout.text = str(int(n)) + unit)


func _label(parent: Control, text: String, color: Color, size := 14) -> Label:
	var label := Label.new()
	label.text = text
	label.add_theme_color_override("font_color", color)
	label.add_theme_font_size_override("font_size", size)
	parent.add_child(label)
	return label


func _button(row: HBoxContainer, caption: String, action: Callable, primary := false) -> Button:
	var button := Button.new()
	button.text = caption
	button.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	button.custom_minimum_size.y = 38 if primary else 32
	var color := Color("23775f") if primary else Color("2b414b")
	button.add_theme_stylebox_override("normal", _box(color, 7))
	button.add_theme_stylebox_override("hover", _box(color.lightened(0.12), 7))
	button.add_theme_stylebox_override("pressed", _box(color.darkened(0.18), 7))
	button.pressed.connect(action)
	row.add_child(button)
	return button


func _box(color: Color, radius: int) -> StyleBoxFlat:
	var box := StyleBoxFlat.new()
	box.bg_color = color
	box.set_corner_radius_all(radius)
	return box
