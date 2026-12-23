extends "res://Scripts/Camera/LandscapeFlight.gd"

const Ground = preload("res://Scripts/World/RandomLandscapeGround.gd")
const Crossing = preload("res://Scripts/Structures/LandscapeCrossing.gd")
const Flora = preload("res://Scripts/Vegetation/RandomLandscapeFlora.gd")
const PanelUI = preload("res://Scripts/UI/RandomLandscapePanel.gd")
const EditorPanel = preload("res://Scripts/UI/LandscapeEditorPanel.gd")
const LIGHTS := [
    [Vector3(-23,-124,0),"ffcf91","abc5e9","ffdca3","86beda",0.99],
    [Vector3(-46,-36,0),"ffe7ba","b2cbf2","f5f0d9","369de5",0.89],
    [Vector3(-12,-152,0),"ffac61","aa9bdb","ffb179","865a94",1.18]]
var land := Ground.new()
var flora: Flora
var recipe := {}
var env := Environment.new()
var sky := ShaderMaterial.new()
var orbit := Vector2(0.32,0.49)
var distance := 88.0
var orbit_focus := Vector3.ZERO
var _navigation_buttons := 0
var _flora_revision := 0
var _editor_flora: Flora
var _editor_crossing: Crossing
var editor_flora_pending: bool:
    get: return is_instance_valid(_editor_flora) or is_instance_valid(_editor_crossing)
var generation_ms := 0.0
var stats_since := 0
var stats_frames := 0
var map_editor: EditorPanel
@onready var panel: PanelUI = $Panel

func _ready():
    tree_exiting.connect(cancel_editor_flora)
    $World.environment = env
    env.background_mode = Environment.BG_SKY
    env.sky = Sky.new()
    sky.shader = preload("res://Shaders/Sky/ForestSky.gdshader")
    env.sky.sky_material = sky
    env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
    env.ambient_light_energy = 0.48
    env.fog_enabled = true
    env.fog_mode = Environment.FOG_MODE_DEPTH
    env.fog_depth_begin = 20
    env.fog_depth_end = 285
    env.fog_depth_curve = 1.7
    env.fog_density = 0.94
    env.fog_sky_affect = 0.0
    add_child(land)
    generate(panel.values())
    map_editor = EditorPanel.new()
    add_child(map_editor)
    panel.generate.connect(map_editor.request_generation)

func generate(next: Dictionary):
    if map_editor: map_editor.finish_stroke()
    var interrupted := editor_flora_pending
    cancel_editor_flora()
    var started := Time.get_ticks_usec()
    var rebuild := false
    for key in ["version","seed","terrain","relief","water","biome","roughness"]:
        if recipe.get(key)!=next[key]: rebuild = true
    if next.terrain==Ground.Terrain.MIXED:
        for key in PanelUI.MIX_DEFAULTS:
            if recipe.get(key)!=next[key]: rebuild = true
    if next.terrain==Ground.Terrain.WORLD:
        for key in ["ca_steps","warp","runoff","thermal"]:
            if recipe.get(key)!=next[key]: rebuild = true
    if rebuild: land.build(next)
    elif interrupted and land.mixed and next.get("crossing",0) == 1:
        land.refresh_crossing(true)
    var scatter := rebuild or interrupted
    for key in ["trees","forest_width","density","flora_seed","grass","cluster","rocks",
            "coverage","patch_size","crown","variation","shrubs"]:
        if recipe.get(key)!=next[key]: scatter = true
    if scatter:
        if flora: flora.free()
        flora = Flora.new()
        add_child(flora)
        flora.build(land,next)
    recipe = next.duplicate()
    var label: String = Ground.NAMES[land.layout]
    if land.mixed and next.crossing:
        label += " · 已建渡口" if land.crossing else " · 无合适渡口"
    panel.report(flora.sites.size(),flora.tree_target,label)
    var light: Array = LIGHTS[recipe.time]
    $Sun.rotation_degrees = light[0]
    $Sun.light_color = Color(light[1])
    $Sun.light_energy = light[5]
    env.ambient_light_color = Color(light[2])
    env.fog_light_color = Color(light[3]).lerp(Color(light[2]),0.68).darkened(0.08)
    sky.set_shader_parameter("high",Color(light[4]))
    sky.set_shader_parameter("low",Color(light[3]))
    sky.set_shader_parameter("ivory",Color(light[3]).lightened(0.3))
    land.set_sky(Color(light[4]).lerp(Color(light[3]),0.4))
    frame()
    flora.update_view(camera.position)
    if map_editor: map_editor.generated(rebuild)
    if scatter:
        generation_ms = (Time.get_ticks_usec()-started)*0.001
        reset_stats()

func cancel_editor_flora() -> void:
    _flora_revision += 1
    var candidates := [_editor_flora, _editor_crossing]
    _editor_flora = null
    _editor_crossing = null
    for candidate in candidates:
        if not is_instance_valid(candidate): continue
        # Leaving the tree cancels and wakes the cooperative build immediately.
        if candidate.get_parent(): candidate.get_parent().remove_child(candidate)
        candidate.queue_free()

func wait_editor_flora() -> void:
    while is_inside_tree() and editor_flora_pending:
        await get_tree().process_frame

func refresh_flora_editor() -> void:
    cancel_editor_flora()
    var revision := _flora_revision
    if land.mixed and recipe.get("crossing",0) == 1:
        var crossing_candidate := Crossing.new()
        crossing_candidate.hide()
        _editor_crossing = crossing_candidate
        land.add_child(crossing_candidate)
        var found: bool = await crossing_candidate.build_editor(land)
        if not is_instance_valid(self) or not is_inside_tree() or is_queued_for_deletion() or not land.is_inside_tree() or land.is_queued_for_deletion(): return
        if revision != _flora_revision: return
        var paint_region := land._crossing_paint_region()
        var previous_crossing := land.crossing
        land.crossing = crossing_candidate if found else null
        if found: crossing_candidate.show()
        else: crossing_candidate.queue_free()
        if is_instance_valid(previous_crossing):
            previous_crossing.hide()
            previous_crossing.queue_free()
        var next_region := land._crossing_paint_region()
        paint_region = paint_region.merge(next_region) if paint_region.has_area() else next_region
        if paint_region.has_area():
            land._dirty_samples = land._dirty_samples.merge(paint_region) if land._dirty_samples.has_area() else paint_region
        land.refresh_terrain(true)
        _editor_crossing = null
    var candidate := Flora.new()
    candidate.hide()
    _editor_flora = candidate
    add_child(candidate)
    var completed: bool = await candidate.build_editor(land,recipe)
    if not is_instance_valid(self) or not is_inside_tree() or is_queued_for_deletion() or not land.is_inside_tree() or land.is_queued_for_deletion(): return
    if revision != _flora_revision: return
    _editor_flora = null
    if not completed:
        if is_instance_valid(candidate): candidate.queue_free()
        return
    var previous := flora
    flora = candidate
    flora.update_view(camera.position)
    flora.show()
    if is_instance_valid(previous):
        previous.hide()
        previous.queue_free()
    _report_flora()

func refresh_flora():
    cancel_editor_flora()
    if flora: flora.free()
    flora = Flora.new()
    add_child(flora)
    flora.build(land,recipe)
    flora.update_view(camera.position)
    _report_flora()

func _report_flora() -> void:
    var label: String = Ground.NAMES[land.layout]
    if land.mixed and recipe.crossing:
        label += " · 已建渡口" if land.crossing else " · 无合适渡口"
    panel.report(flora.sites.size(),flora.tree_target,label)

func frame():
    if flying: return
    var focus := Vector3(0,maxf(land.site(0,0).y,land.water_at(0))+2.5,0)+orbit_focus
    var eye := focus+Vector3(0,sin(orbit.y),cos(orbit.y)).rotated(Vector3.UP,orbit.x)*distance
    eye.y = maxf(eye.y,maxf(land.site(eye.x,eye.z).y,land.local_water(eye))+1.5)
    camera.look_at_from_position(eye,focus)

func _process(delta: float):
    if flying and not text_editing(): super._process(delta)
    flora.update_view(camera.position)
    if not $Performance.visible: return
    stats_frames += 1
    var elapsed := Time.get_ticks_usec()-stats_since
    if elapsed<350000: return
    var ms := elapsed*0.001/stats_frames
    $Performance/Stats.text = ("%.0f FPS     %.2f ms / 帧\n绘制调用  %d    图元  %.2f M\n" +
        "树木  %d    近景  %d    投影  %d\n地被  %d    林地  %d 米\n上次重建  %.1f ms") % [
        1000.0/ms,ms,RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TOTAL_DRAW_CALLS_IN_FRAME),
        RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TOTAL_PRIMITIVES_IN_FRAME)/1000000.0,
        flora.sites.size(),flora.near_count,flora.shadow_count,flora.cover_count,recipe.forest_width,generation_ms]
    reset_stats()

func reset_stats():
    stats_since = Time.get_ticks_usec()
    stats_frames = 0

func help_text():
    $Help.visible = flying and panel.visible
    $Help.text = "飞行 %.1f 米/秒   ·   右键转向   中键平移   滚轮调速\nWASD 移动   Q/E 降升   Shift 加速   C/Esc 返回" % fly_speed

func text_editing() -> bool:
    var focus := get_viewport().gui_get_focus_owner()
    return focus is LineEdit or focus is TextEdit

func navigating() -> bool:
    return _navigation_buttons != 0

# Run before GUI dispatch: a focused OptionButton must not swallow navigation
# outside the panel. Presses over controls still belong to the GUI.
func _input(event: InputEvent) -> void:
    if not map_editor: return
    if event is InputEventMouse: map_editor._mouse_position = event.position
    if flying or map_editor._dialog_open(): return
    if event is InputEventMouseButton:
        var bit := 0
        if event.button_index == MOUSE_BUTTON_RIGHT: bit = MOUSE_BUTTON_MASK_RIGHT
        elif event.button_index == MOUSE_BUTTON_MIDDLE: bit = MOUSE_BUTTON_MASK_MIDDLE
        if bit:
            if event.pressed:
                if map_editor.pointer_over_ui(event.position): return
                _navigation_buttons |= bit
                map_editor.finish_stroke()
                map_editor._cursor.hide()
            else:
                if not (_navigation_buttons & bit): return
                _navigation_buttons &= ~bit
            get_viewport().set_input_as_handled()
        elif event.button_index == MOUSE_BUTTON_LEFT:
            if navigating():
                map_editor.finish_stroke()
                get_viewport().set_input_as_handled()
            elif not map_editor.pointer_over_ui(event.position) and map_editor.handle_input(event):
                get_viewport().set_input_as_handled()
        elif event.pressed and event.button_index in [MOUSE_BUTTON_WHEEL_UP,MOUSE_BUTTON_WHEEL_DOWN]:
            if map_editor.pointer_over_ui(event.position): return
            map_editor.finish_stroke()
            map_editor._cursor.hide()
            distance = clampf(distance*(0.9 if event.button_index==MOUSE_BUTTON_WHEEL_UP else 1.1),9,210)
            frame()
            get_viewport().set_input_as_handled()
    elif event is InputEventMouseMotion and not map_editor.enabled and not navigating() and event.button_mask & MOUSE_BUTTON_MASK_LEFT:
        if map_editor.pointer_over_ui(event.position): return
        orbit.x -= event.relative.x*0.006
        orbit.y = clampf(orbit.y+event.relative.y*0.005,0.06,1.49)
        frame()
        get_viewport().set_input_as_handled()
    elif event is InputEventMouseMotion and navigating():
        if event.shift_pressed:
            var scale := 2.0*distance*tan(deg_to_rad(camera.fov)*0.5)/maxf(1.0,get_viewport().get_visible_rect().size.y)
            orbit_focus += (-camera.global_basis.x*event.relative.x+camera.global_basis.y*event.relative.y)*scale
        else:
            orbit.x -= event.relative.x*0.006
            orbit.y = clampf(orbit.y+event.relative.y*0.005,0.06,1.49)
        frame()
        get_viewport().set_input_as_handled()

func _unhandled_input(event: InputEvent):
    if map_editor and map_editor.handle_input(event):
        get_viewport().set_input_as_handled()
        return
    if event is InputEventKey and event.pressed and not event.echo:
        if text_editing(): return
        match event.keycode:
            KEY_F3:
                $Performance.visible = not $Performance.visible
                reset_stats()
                return
            KEY_N: panel.reroll()
            KEY_H: panel.visible = not panel.visible
            KEY_C: flying = not flying
            KEY_ESCAPE: flying = false
            KEY_R:
                flying = false
                orbit = Vector2(0.32,0.49)
                distance = 88.0
                orbit_focus = Vector3.ZERO
            _: return
        if not flying: release_look()
        help_text()
        frame()
    elif flying and not text_editing(): fly_input(event)

func _notification(what: int):
    super._notification(what)
    if what == NOTIFICATION_WM_WINDOW_FOCUS_OUT:
        _navigation_buttons = 0
