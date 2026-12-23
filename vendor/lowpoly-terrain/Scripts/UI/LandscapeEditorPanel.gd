extends CanvasLayer

const MapEditor = preload("res://Scripts/World/LandscapeMapEditor.gd")
const Ground = preload("res://Scripts/World/RandomLandscapeGround.gd")
const TOOLS := ["抬高", "降低", "平滑", "拉平"]
const PAINT_INTERVAL := 0.10

var host: Node3D
var editor: MapEditor
var enabled := false
var loading := false
var map_path := ""
var _saved_recipe := {}
var _painting := false
var _elapsed := 0.0
var _pending := Callable()
var _enable := CheckButton.new()
var _tool := OptionButton.new()
var _radius := SpinBox.new()
var _strength := SpinBox.new()
var _undo: Button
var _redo: Button
var _status := Label.new()
var _message := Label.new()
var _confirm := ConfirmationDialog.new()
var _save := FileDialog.new()
var _open := FileDialog.new()
var _cursor := MeshInstance3D.new()
var _bounds := MeshInstance3D.new()
var _pick_key: Array = []
var _picked: Variant = null
var _cursor_key: Array = []
var _ground_revision := 0
var _mouse_position := Vector2.ZERO

func _ready() -> void:
    host = get_parent()
    _mouse_position = get_viewport().get_mouse_position()
    editor = MapEditor.new(host.land)
    _saved_recipe = host.recipe.duplicate()
    layer = 2
    _build_ui()
    var material := StandardMaterial3D.new()
    material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
    material.albedo_color = Color("86e1bd")
    material.no_depth_test = true
    _cursor.material_override = material
    _cursor.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    host.add_child(_cursor)
    _bounds.material_override = material
    _bounds.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    host.add_child(_bounds)
    _cursor.hide()
    _bounds.hide()
    get_tree().auto_accept_quit = false

func _build_ui() -> void:
    var card := PanelContainer.new()
    card.anchor_left = 1.0
    card.anchor_right = 1.0
    card.anchor_bottom = 1.0
    card.offset_left = -300
    card.offset_right = -12
    card.offset_top = 174
    card.offset_bottom = -12
    var style := StyleBoxFlat.new()
    style.bg_color = Color("12232af5")
    style.set_corner_radius_all(12)
    style.set_content_margin_all(14)
    card.add_theme_stylebox_override("panel", style)
    card.theme = Theme.new()
    card.theme.default_font_size = 14
    add_child(card)
    var scroll := ScrollContainer.new()
    scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
    card.add_child(scroll)
    var body := VBoxContainer.new()
    body.size_flags_horizontal = Control.SIZE_EXPAND_FILL
    body.add_theme_constant_override("separation", 9)
    scroll.add_child(body)
    _label(body, "地图编辑器", 20)
    _enable.text = "启用地形笔刷  ·  B"
    _enable.toggled.connect(set_enabled)
    body.add_child(_enable)
    _enable.tooltip_text = "左键绘制；右键 / 中键拖动环视；Shift + 右键 / 中键平移；滚轮缩放。导航时保留笔刷。"
    _label(body, "右键拖动环视 · Shift + 右键平移
中键同右键 · 滚轮缩放", 13)
    for title in TOOLS: _tool.add_item(title)
    body.add_child(_tool)
    _field(body, "笔刷半径（米）", _radius, 1, 32, 6, 0.5)
    _field(body, "笔刷强度", _strength, 0.5, 20, 4, 0.5)
    _strength.tooltip_text = "抬高 / 降低：中心每秒改变的米数；平滑 / 拉平：每秒混合速度。"
    var history := HBoxContainer.new()
    body.add_child(history)
    _undo = _button(history, "撤销", undo)
    _redo = _button(history, "重做", redo)
    _undo.tooltip_text = "Ctrl+Z"
    _redo.tooltip_text = "Ctrl+Y / Ctrl+Shift+Z"
    body.add_child(HSeparator.new())
    var files := HBoxContainer.new()
    body.add_child(files)
    _button(files, "保存地图", save)
    _button(files, "打开地图", open)
    _button(body, "新建平地", func():
        confirm_discard("新建平地会替换当前地图。", _new_flat)
    )
    body.add_child(_status)
    _status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
    body.add_child(_message)
    _message.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
    _label(body, "左键绘制 · 右键 / 中键环视 · 滚轮缩放\n1–4 切换工具 · [ / ] 调整半径\n拉平以落笔处高度为准\n编辑范围：中心 128 × 128 米", 13)
    _label(body, "左侧保存的是生成参数；\n此处保存地图及手动修改。\n水面保留，笔刷不会重新计算河流。", 13)
    add_child(_confirm)
    _confirm.title = "未保存的地图修改"
    _confirm.ok_button_text = "继续并放弃修改"
    _confirm.cancel_button_text = "取消"
    _confirm.confirmed.connect(func():
        var action := _pending
        _pending = Callable()
        if action.is_valid(): action.call()
    )
    _confirm.canceled.connect(func():
        _pending = Callable()
        host.panel.apply(host.recipe)
    )
    var directory := ProjectSettings.globalize_path("user://maps")
    DirAccess.make_dir_recursive_absolute(directory)
    for dialog in [_save, _open]:
        add_child(dialog)
        dialog.access = FileDialog.ACCESS_FILESYSTEM
        dialog.filters = PackedStringArray(["*.lpmap ; 景观地图"])
        dialog.current_dir = directory
    _save.title = "保存地图"
    _save.file_mode = FileDialog.FILE_MODE_SAVE_FILE
    _save.current_file = "untitled.lpmap"
    _save.file_selected.connect(save_to)
    _open.title = "打开地图"
    _open.file_mode = FileDialog.FILE_MODE_OPEN_FILE
    _open.file_selected.connect(load_from)

func _label(parent: Control, text: String, size: int) -> void:
    var label := Label.new()
    label.text = text
    label.add_theme_color_override("font_color", Color("acbfc1"))
    label.add_theme_font_size_override("font_size", size)
    parent.add_child(label)

func _field(parent: Control, title: String, spin: SpinBox, low: float,
        high: float, value: float, step: float) -> void:
    var row := HBoxContainer.new()
    parent.add_child(row)
    _label(row, title, 14)
    spin.min_value = low
    spin.max_value = high
    spin.step = step
    spin.value = value
    spin.size_flags_horizontal = Control.SIZE_EXPAND_FILL
    row.add_child(spin)

func _button(parent: Control, text: String, action: Callable) -> Button:
    var button := Button.new()
    button.text = text
    button.custom_minimum_size.y = 32
    button.size_flags_horizontal = Control.SIZE_EXPAND_FILL
    button.pressed.connect(action)
    parent.add_child(button)
    return button

func is_dirty() -> bool:
    return editor.dirty or host.recipe != _saved_recipe

func confirm_discard(text: String, action: Callable) -> void:
    finish_stroke()
    if not is_dirty():
        action.call()
        return
    _pending = action
    _confirm.dialog_text = text + "\n当前修改尚未保存，请先保存地图或确认放弃。"
    _confirm.popup_centered(Vector2i(460, 180))

func request_generation(next: Dictionary) -> void:
    var action := func(): host.generate(next)
    if terrain_changes(next):
        confirm_discard("重新生成地形会替换手动编辑的高度。", action)
    else:
        action.call()

func terrain_changes(next: Dictionary) -> bool:
    var keys := ["version", "seed", "terrain", "relief", "water", "biome", "roughness"]
    if next.terrain == Ground.Terrain.MIXED: keys.append_array(host.panel.MIX_DEFAULTS.keys())
    if next.terrain == Ground.Terrain.WORLD: keys.append_array(["ca_steps", "warp", "runoff", "thermal"])
    for key in keys:
        if host.recipe.get(key) != next[key]: return true
    return false

func generated(rebuilt: bool) -> void:
    _ground_revision += 1
    if loading: return
    if rebuilt:
        editor.reset_history()
        _saved_recipe = {}
        _message.text = "已生成新地形，可编辑后保存地图。"
    _update_bounds()

func set_enabled(value: bool) -> void:
    finish_stroke()
    enabled = value
    _enable.set_pressed_no_signal(value)
    if value:
        host.flying = false
        host.release_look()
        host.help_text()
        host.frame()
        _update_bounds()
    _bounds.visible = value and visible
    if not value: _cursor.hide()

func text_editing() -> bool:
    var focus := get_viewport().gui_get_focus_owner()
    return focus is LineEdit or focus is TextEdit

func _dialog_open() -> bool:
    return _save.visible or _open.visible or _confirm.visible

func pointer_over_ui(position: Vector2) -> bool:
    return (visible and _control_at(self, position)) or (host.panel.visible and _control_at(host.panel, position))

func _control_at(node: Node, position: Vector2) -> bool:
    if node is Control:
        if not node.is_visible_in_tree(): return false
        if node.mouse_filter != Control.MOUSE_FILTER_IGNORE and node.get_global_rect().has_point(position): return true
    for child in node.get_children():
        if _control_at(child, position): return true
    return false

func _paint(point: Vector3, delta: float) -> void:
    host.cancel_editor_flora()
    editor.paint(point, _tool.selected, _radius.value, _strength.value, delta)
    _ground_revision += 1

func handle_input(event: InputEvent) -> bool:
    if _dialog_open(): return true
    if event is InputEventKey and event.pressed and not event.echo:
        if text_editing(): return false
        if event.ctrl_pressed:
            match event.keycode:
                KEY_Z:
                    if event.shift_pressed: redo()
                    else: undo()
                KEY_Y: redo()
                KEY_S: save(event.shift_pressed)
                KEY_O: open()
                _: return false
            return true
        if event.keycode == KEY_B:
            set_enabled(not enabled)
            return true
        if enabled:
            if event.keycode >= KEY_1 and event.keycode <= KEY_4:
                finish_stroke()
                _tool.select(event.keycode-KEY_1)
                return true
            match event.keycode:
                KEY_BRACKETLEFT: _radius.value -= 0.5
                KEY_BRACKETRIGHT: _radius.value += 0.5
                KEY_ESCAPE: set_enabled(false)
                KEY_C: set_enabled(false); return false
                _: return false
            return true
    var can_paint: bool = enabled and visible and host.panel.visible and not host.flying
    if can_paint and event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_LEFT:
        if host.navigating() or event.button_mask & (MOUSE_BUTTON_MASK_RIGHT | MOUSE_BUTTON_MASK_MIDDLE):
            finish_stroke()
            return true
        if event.pressed:
            if pointer_over_ui(event.position): return false
            var point: Variant = _pick()
            if point != null:
                host.cancel_editor_flora()
                editor.begin_stroke(point)
                _painting = true
                _elapsed = 0.0
                _paint(point, 0.035)
        else: finish_stroke()
        return true
    if can_paint and event is InputEventMouseMotion and event.button_mask & MOUSE_BUTTON_MASK_LEFT:
        return true
    return false

func _process(delta: float) -> void:
    visible = host.panel.visible
    _bounds.visible = enabled and visible
    _undo.disabled = not editor.can_undo
    _redo.disabled = not editor.can_redo
    _status.text = ("● 未保存  " if is_dirty() else "已保存 / 未修改  ") + (map_path.get_file() if map_path != "" else "新地图")
    if host.editor_flora_pending: _status.text += " · 植被更新中"
    if _painting and not Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT): finish_stroke()
    var hovered := get_viewport().gui_get_hovered_control()
    if not enabled or not visible or _dialog_open() or hovered != null or host.flying or host.navigating():
        _cursor.hide()
        if _painting: finish_stroke()
        return
    var point: Variant = _pick()
    _cursor.visible = point != null
    if point == null: return
    if _painting:
        _elapsed += delta
        if _elapsed >= PAINT_INTERVAL:
            _paint(point, minf(_elapsed, 0.2))
            point = _pick()
            if point == null: return
            _elapsed = 0.0
    _update_cursor(point)

func _pick() -> Variant:
    var mouse := _mouse_position
    var key := [mouse, host.camera.global_transform, host.camera.get_camera_projection(),
        get_viewport().get_visible_rect(), host.land.global_transform, _ground_revision]
    if key == _pick_key: return _picked
    _pick_key = key
    var origin: Vector3 = host.land.to_local(host.camera.project_ray_origin(mouse))
    var direction: Vector3 = host.land.global_basis.inverse()*host.camera.project_ray_normal(mouse)
    _picked = editor.raycast(origin, direction)
    return _picked

func _line(points: PackedVector3Array) -> ImmediateMesh:
    var mesh := ImmediateMesh.new()
    mesh.surface_begin(Mesh.PRIMITIVE_LINE_STRIP)
    for p in points: mesh.surface_add_vertex(host.land.to_global(p))
    mesh.surface_end()
    return mesh

func _update_cursor(point: Vector3) -> void:
    var key := [point, _radius.value, host.land.global_transform, _ground_revision]
    if key == _cursor_key: return
    _cursor_key = key
    var points := PackedVector3Array()
    for i in 97:
        var offset := Vector2.from_angle(i*TAU/96.0)*_radius.value
        var p: Vector3 = host.land.site(clampf(point.x+offset.x, -Ground.HALF, Ground.HALF),
            clampf(point.z+offset.y, -Ground.HALF, Ground.HALF))
        points.append(p+Vector3.UP*0.12)
    _cursor.mesh = _line(points)

func _update_bounds() -> void:
    if not enabled: return
    var points := PackedVector3Array()
    for edge in 4:
        for i in 65:
            var t := -float(Ground.HALF)+i*2.0
            var p := Vector2(t, -Ground.HALF)
            match edge:
                1: p = Vector2(Ground.HALF, t)
                2: p = Vector2(-t, Ground.HALF)
                3: p = Vector2(-Ground.HALF, -t)
            points.append(host.land.site(p.x, p.y)+Vector3.UP*0.1)
    _bounds.mesh = _line(points)

func finish_stroke() -> void:
    _painting = false
    _elapsed = 0.0
    if editor and editor.end_stroke(): refresh_dependents()

func refresh_dependents(editor_refresh := true) -> void:
    _ground_revision += 1
    if editor_refresh: host.refresh_flora_editor()
    else:
        if host.land.mixed and host.recipe.get("crossing", 0) == 1:
            host.land.refresh_crossing(true)
        host.refresh_flora()
    _update_bounds()

func undo() -> void:
    finish_stroke()
    if not editor.can_undo: return
    host.cancel_editor_flora()
    if editor.undo():
        refresh_dependents()
        _message.text = "已撤销一笔地形修改。"

func redo() -> void:
    finish_stroke()
    if not editor.can_redo: return
    host.cancel_editor_flora()
    if editor.redo():
        refresh_dependents()
        _message.text = "已重做一笔地形修改。"

func save(choose_path := false) -> void:
    finish_stroke()
    if map_path != "" and not choose_path:
        save_to(map_path)
    else:
        _save.popup_centered_ratio(0.75)

func save_to(path: String) -> void:
    finish_stroke()
    if not editor.save_map(path, host.recipe):
        _message.text = "保存失败，请检查文件权限和剩余空间。"
        return
    map_path = path
    _saved_recipe = host.recipe.duplicate()
    _message.text = "已保存地图和实际地形高度。"

func open() -> void:
    finish_stroke()
    _open.popup_centered_ratio(0.75)

func load_from(path: String) -> void:
    var data := editor.read_map(path)
    if data.is_empty():
        _message.text = "无法打开：文件损坏、版本不支持或不是地图存档。"
        return
    confirm_discard("打开地图会替换当前地图。", _apply_map.bind(data, path))

func _apply_map(data: Dictionary, path: String) -> void:
    host.cancel_editor_flora()
    loading = true
    host.panel.apply(data.recipe)
    host.generate(data.recipe)
    editor.apply_map(data)
    loading = false
    map_path = path
    _saved_recipe = host.recipe.duplicate()
    refresh_dependents(false)
    host.frame()
    _message.text = "已载入地图，可继续编辑。"

func _new_flat() -> void:
    host.cancel_editor_flora()
    var next: Dictionary = host.panel.values()
    next.merge({"version": 2, "terrain": Ground.Terrain.PLAIN, "water": -3,
        "crossing": 0}, true)
    loading = true
    host.panel.apply(next)
    host.generate(next)
    var flat := PackedFloat32Array()
    flat.resize(Ground.SIDE*Ground.SIDE)
    flat.fill(2.0)
    var rows := PackedFloat32Array()
    rows.resize(Ground.SIDE)
    host.land.restore_grid(flat, -3.0, rows, PackedFloat32Array())
    editor.reset_history()
    loading = false
    map_path = ""
    _saved_recipe = {}
    refresh_dependents(false)
    host.frame()
    _message.text = "已创建平地，地图尚未保存。"

func _notification(what: int) -> void:
    if not is_instance_valid(host) or not editor: return
    if what == NOTIFICATION_WM_WINDOW_FOCUS_OUT:
        finish_stroke()
    elif what == NOTIFICATION_WM_CLOSE_REQUEST:
        confirm_discard("退出会丢失尚未保存的地图修改。", func(): get_tree().quit())
