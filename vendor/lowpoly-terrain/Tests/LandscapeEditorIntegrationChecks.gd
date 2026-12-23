extends SceneTree

const SCENE = preload("res://Scenes/RandomLandscape.tscn")
const LandscapeScene = preload("res://Scripts/World/RandomLandscape.gd")
const EditorPanel = preload("res://Scripts/UI/LandscapeEditorPanel.gd")
const Ground = preload("res://Scripts/World/RandomLandscapeGround.gd")

var scene: LandscapeScene = SCENE.instantiate()
var ui: EditorPanel
var failures := 0
var checks := 0
var map_path := "user://landscape-editor-integration-%d.lpmap" % OS.get_process_id()
var invalid_path := map_path + ".invalid"

func _initialize() -> void:
    run.call_deferred()

func expect(condition: bool, message: String) -> void:
    checks += 1
    if not condition:
        failures += 1
        print("FAIL ", message)
        push_error(message)

func flora_on_ground() -> bool:
    if scene.flora.sites.is_empty(): return false
    for point: Vector3 in scene.flora.sites:
        if point.distance_to(scene.land.site(point.x, point.z)) > 0.0001:
            return false
    return true

# Drive the original panel's signal connection, including its control conversion.
func panel_generate(changes: Dictionary) -> void:
    scene.panel.apply(changes)
    scene.panel._generate()

# Use the real backend dab and the UI's stroke completion/dependent refresh path.
func paint(point: Vector3, tool := 0) -> void:
    ui.editor.begin_stroke(point)
    ui._painting = true
    scene.cancel_editor_flora()
    ui.editor.paint(point, tool, 7.0, 1.0, 0.5)
    ui._ground_revision += 1
    ui.finish_stroke()

func accept_discard() -> void:
    expect(ui._confirm.visible and ui._pending.is_valid(), "Discard dialog has a pending action")
    ui._confirm.get_ok_button().pressed.emit()
    expect(not ui._confirm.visible and not ui._pending.is_valid(), "Accept consumes the pending action and closes the dialog")

func cancel_discard() -> void:
    expect(ui._confirm.visible and ui._pending.is_valid(), "Discard dialog offers cancellation")
    ui._confirm.get_cancel_button().pressed.emit()
    # AcceptDialog defers hiding on cancellation; let Godot finish that action.
    await process_frame
    expect(not ui._confirm.visible and not ui._pending.is_valid(), "Cancel clears the pending action and closes the dialog")

func check_default_scene() -> void:
    expect(ProjectSettings.get_setting("application/run/main_scene") == "res://Scenes/RandomLandscape.tscn", "Fixture is the configured default scene")
    expect(is_instance_valid(scene.map_editor) and scene.map_editor is EditorPanel, "Default scene creates the editor panel")
    ui = scene.map_editor
    expect(ui.editor.land == scene.land and ui.host == scene, "Editor backend uses the live scene ground")
    expect(scene.panel.generate.is_connected(ui.request_generation), "Original panel generates through the editor discard guard")
    expect(not ui.is_dirty() and not ui.editor.can_undo and not ui.editor.can_redo, "Default generated scene starts clean")
    expect(flora_on_ground(), "Default vegetation follows generated terrain")
    ui.set_enabled(true)
    expect(ui.enabled and ui._enable.button_pressed and ui._bounds.visible and ui._bounds.mesh != null, "Editor enable builds visible editing bounds")
    ui.set_enabled(false)
    await check_default_release()
    # Keep real vegetation regeneration cheap after checking the unchanged defaults.
    panel_generate({"trees": 20, "forest_width": 128, "density": 0, "grass": 0, "rocks": 0})
    expect(not ui._confirm.visible and scene.flora.sites.size() == 20, "Flora-only controls regenerate without a discard dialog")
    print("PASS default scene/editor lifecycle and original panel wiring")

func check_paint_history() -> void:
    var original := scene.land.get_grid_heights()
    var old_sites: PackedVector3Array = scene.flora.sites.duplicate()
    var point := old_sites[0]
    var flora_id: int = scene.flora.get_instance_id()
    var rows: PackedFloat32Array = scene.land._water_rows.duplicate()
    var water: PackedFloat32Array = scene.land._water_grid.duplicate()
    paint(point)
    await scene.wait_editor_flora()
    var edited := scene.land.get_grid_heights()
    expect(edited != original and ui.editor.can_undo and ui.is_dirty(), "Paint and UI finish commit a dirty stroke")
    expect(not ui._painting and not ui.editor.end_stroke(), "UI finish closes the stroke exactly once")
    expect(scene.flora.get_instance_id() != flora_id and scene.flora.sites != old_sites, "Stroke finish rebuilds vegetation against edited terrain")
    expect(flora_on_ground(), "Rebuilt vegetation follows actual edited heights")
    expect(scene.land._water_rows == rows and scene.land._water_grid == water, "UI painting preserves water data")
    ui._process(0.0)
    expect(not ui._undo.disabled and ui._redo.disabled, "History buttons reflect a committed stroke")
    flora_id = scene.flora.get_instance_id()
    ui.undo()
    await scene.wait_editor_flora()
    expect(scene.land.get_grid_heights() == original and ui.editor.can_redo, "UI undo restores exact grid heights")
    expect(scene.flora.get_instance_id() != flora_id and scene.flora.sites == old_sites and flora_on_ground(), "UI undo rebuilds original deterministic vegetation")
    ui._process(0.0)
    expect(ui._undo.disabled and not ui._redo.disabled, "History buttons reflect undo")
    flora_id = scene.flora.get_instance_id()
    ui.redo()
    await scene.wait_editor_flora()
    expect(scene.land.get_grid_heights() == edited and not ui.editor.can_redo, "UI redo restores exact edited heights")
    expect(scene.flora.get_instance_id() != flora_id and flora_on_ground(), "UI redo refreshes vegetation")
    print("PASS painting, finish, dependent vegetation and UI undo/redo")

func check_save_load() -> void:
    ui.save_to(map_path)
    expect(FileAccess.file_exists(map_path) and ui.map_path == map_path and not ui.is_dirty(), "UI save_to writes a temporary lpmap and marks map clean")
    var bytes := FileAccess.get_file_as_bytes(map_path)
    var saved := scene.land.get_grid_heights()
    var recipe: Dictionary = scene.recipe.duplicate(true)
    var rows: PackedFloat32Array = scene.land._water_rows.duplicate()
    var water: PackedFloat32Array = scene.land._water_grid.duplicate()
    var saved_sites: PackedVector3Array = scene.flora.sites.duplicate()
    var saved_history: Array = ui.editor._history.duplicate(true)
    scene.panel._generate()
    expect(scene.land.get_grid_heights() == saved and not ui.is_dirty(), "Same-recipe generation preserves saved actual manual terrain")
    expect(ui.editor._history == saved_history and not ui._confirm.visible, "Same-recipe generation preserves history without prompting")
    ui.undo()
    await scene.wait_editor_flora()
    expect(ui.is_dirty(), "UI undo after save is dirty")
    ui.redo()
    await scene.wait_editor_flora()
    expect(not ui.is_dirty(), "UI redo back to saved map is clean")
    paint(scene.flora.sites[0], 1)
    await scene.wait_editor_flora()
    var modified := scene.land.get_grid_heights()
    expect(modified != saved and scene.recipe == recipe, "Second edit changes actual heights without changing recipe")
    ui.load_from(map_path)
    expect(scene.land.get_grid_heights() == modified, "Opening a dirty map waits for confirmation")
    await cancel_discard()
    expect(scene.land.get_grid_heights() == modified and ui.is_dirty(), "Cancel load preserves manual edits")
    expect(scene.panel.values() == scene.recipe, "Cancel load keeps original controls synchronized")
    ui.load_from(map_path)
    accept_discard()
    expect(scene.recipe == recipe and scene.panel.values() == recipe, "Same-recipe load restores recipe and panel values")
    expect(scene.land.get_grid_heights() == saved, "Same-recipe load restores saved actual heights rather than regenerating them")
    expect(scene.land._water_rows == rows and scene.land._water_grid == water, "UI load preserves actual water fields")
    expect(scene.flora.sites == saved_sites and flora_on_ground(), "UI load refreshes vegetation after applying actual heights")
    expect(not ui.is_dirty() and not ui.editor.can_undo and not ui.editor.can_redo and not ui.loading, "Load finishes clean and clears old history")
    expect(FileAccess.get_file_as_bytes(map_path) == bytes, "Load never changes saved map bytes")
    print("PASS UI lpmap save, load cancel/accept and same-recipe edited-height restoration")

func check_invalid_load() -> void:
    paint(scene.flora.sites[0])
    await scene.wait_editor_flora()
    var before := scene.land.get_grid_heights()
    var recipe: Dictionary = scene.recipe.duplicate(true)
    var panel_values: Dictionary = scene.panel.values()
    var history: Array = ui.editor._history.duplicate(true)
    var flora_id: int = scene.flora.get_instance_id()
    var path := ui.map_path
    var dirty := ui.is_dirty()
    for text in ["{broken json", "{}", FileAccess.get_file_as_string(map_path).replace('"version":1,', '"version":99,')]:
        var file := FileAccess.open(invalid_path, FileAccess.WRITE)
        file.store_string(text)
        file.close()
        ui.load_from(invalid_path)
        expect(scene.land.get_grid_heights() == before and scene.recipe == recipe, "Invalid load preserves full terrain and recipe")
        expect(scene.flora.get_instance_id() == flora_id and scene.panel.values() == panel_values, "Invalid load preserves vegetation and original panel")
        expect(ui.editor._history == history and ui.is_dirty() == dirty and ui.map_path == path, "Invalid load preserves history, dirty state and map path")
        expect(not ui._confirm.visible and not ui.loading and not ui._pending.is_valid(), "Invalid load cannot schedule map application")
    print("PASS malformed/unsupported lpmap rejection without scene mutation")

func check_original_panel() -> void:
    var edited := scene.land.get_grid_heights()
    var history: Array = ui.editor._history.duplicate(true)
    var flora_id: int = scene.flora.get_instance_id()
    var light: int = (scene.recipe.time+1) % scene.LIGHTS.size()
    panel_generate({"time": light})
    expect(scene.recipe.time == light and scene.get_node("Sun").light_color == Color(scene.LIGHTS[light][1]), "Original light control updates scene lighting")
    expect(scene.land.get_grid_heights() == edited and scene.flora.get_instance_id() == flora_id, "Light-only changes preserve manual edits and vegetation")
    expect(not ui._confirm.visible and ui.editor._history == history, "Light-only change neither prompts nor resets edit history")
    panel_generate({"flora_seed": scene.recipe.flora_seed+1})
    expect(scene.flora.get_instance_id() != flora_id and flora_on_ground(), "Flora-only controls rebuild vegetation on manual terrain")
    expect(scene.land.get_grid_heights() == edited and ui.editor._history == history and not ui._confirm.visible, "Flora-only changes preserve manual edits/history without a prompt")
    print("PASS original light/flora-only controls preserve manual terrain edits")

func check_generation_discard() -> void:
    var before := scene.land.get_grid_heights()
    var recipe: Dictionary = scene.recipe.duplicate(true)
    var history: Array = ui.editor._history.duplicate(true)
    var next_seed: int = recipe.seed+1
    panel_generate({"seed": next_seed})
    expect(scene.recipe == recipe and scene.land.get_grid_heights() == before, "Terrain generation waits for discard confirmation")
    await cancel_discard()
    expect(scene.recipe == recipe and scene.land.get_grid_heights() == before and ui.editor._history == history, "Cancel generation preserves current map/history")
    expect(scene.panel.values() == recipe, "Cancel generation restores original controls to the live recipe")
    panel_generate({"time": (recipe.time+1) % scene.LIGHTS.size()})
    expect(not ui._confirm.visible and scene.land.get_grid_heights() == before, "Light change after cancel cannot resubmit the rejected terrain seed")
    panel_generate({"seed": next_seed})
    accept_discard()
    expect(scene.recipe.seed == next_seed and scene.land.get_grid_heights() != before, "Accept generation applies requested terrain")
    expect(not ui.editor.can_undo and not ui.editor.can_redo and not ui.editor.dirty, "Accepted generation resets backend history")
    expect(ui.is_dirty() and flora_on_ground(), "Newly generated map is unsaved and vegetation follows it")
    print("PASS original panel generation discard cancellation and acceptance")

func check_new_flat() -> void:
    ui.confirm_discard("Integration new flat", ui._new_flat)
    accept_discard()
    var values := scene.land.get_grid_heights()
    var all_flat := values.size() == Ground.SIDE*Ground.SIDE
    for height in values:
        if height != 2.0: all_flat = false
    expect(all_flat, "New flat sets every full-grid sample, including stretched rim, to 2 metres")
    expect(scene.recipe.terrain == Ground.Terrain.PLAIN and scene.recipe.water == -3 and scene.recipe.crossing == 0, "New flat uses dry plain recipe with crossings disabled")
    expect(scene.land.water_level == -3.0 and scene.land._water_grid.is_empty(), "New flat clears drainage water grid")
    for level in scene.land._water_rows: expect(level == 0.0, "New flat clears row-water offsets")
    expect(ui.is_dirty() and ui.map_path.is_empty() and not ui.editor.can_undo and not ui.editor.can_redo, "New flat is unsaved with empty path/history")
    expect(scene.land._ground.mesh == scene.land._water.mesh and flora_on_ground(), "New flat refreshes meshes and vegetation")
    print("PASS new flat full-grid heights, water, dirty state and vegetation")


func capture_preview(path: String) -> void:
    ui.set_enabled(true)
    scene.frame()
    root.warp_mouse(Vector2(640, 360))
    for i in 4: await process_frame
    # OS cursor warps can be offset by desktop scaling; inject a viewport-local
    # motion after the warp so capture exercises a deterministic centered pick.
    var motion := InputEventMouseMotion.new()
    motion.position = Vector2(640,360)
    motion.global_position = motion.position
    root.push_input(motion, true)
    ui._process(0.0)
    var point: Variant = ui._pick()
    expect(point is Vector3 and ui._cursor.visible, "Windowed preview picks terrain under the centered brush")
    if point is Vector3:
        var projected := scene.camera.unproject_position(scene.land.to_global(point))
        var mouse := root.get_mouse_position()
        expect(mouse.distance_to(Vector2(640,360)) <= 2.0, "Preview brush is at the window center")
        expect(projected.distance_to(mouse) < 1.0, "Brush ring is centered at the actual viewport mouse ray")
    await RenderingServer.frame_post_draw
    var image := root.get_texture().get_image()
    expect(image.get_size() == Vector2i(1280,720), "Preview renders at 1280 x 720")
    expect(image.save_png(path) == OK, "Preview PNG is saved")
    print("PREVIEW ", path)

func check_input_visibility() -> void:
    ui.set_enabled(true)
    scene.panel.visible = false
    ui._process(0.0)
    var click := InputEventMouseButton.new()
    click.button_index = MOUSE_BUTTON_LEFT
    click.pressed = true
    var before := scene.land.get_grid_heights()
    expect(not ui.handle_input(click), "Hidden editor does not consume terrain painting clicks")
    expect(scene.land.get_grid_heights() == before, "Hidden editor cannot modify terrain")
    ui.finish_stroke()
    scene.panel.visible = true
    ui._process(0.0)
    scene.flying = true
    expect(not ui.handle_input(click), "Flying mode cannot consume terrain painting clicks")
    expect(scene.land.get_grid_heights() == before, "Flying mode cannot modify terrain")
    scene.flying = false
    ui.set_enabled(false)
    paint(scene.flora.sites[0])
    await scene.wait_editor_flora()
    var edited := scene.land.get_grid_heights()
    var key := InputEventKey.new()
    key.keycode = KEY_Z
    key.ctrl_pressed = true
    key.pressed = true
    var focus := root.gui_get_focus_owner()
    if focus: focus.release_focus()
    expect(ui.handle_input(key) and scene.land.get_grid_heights() == before, "Ctrl+Z routes through UI undo")
    key.shift_pressed = true
    expect(ui.handle_input(key) and scene.land.get_grid_heights() == edited, "Ctrl+Shift+Z routes through UI redo")

# Dispatch through the viewport, including focused GUI controls.
func mouse_button(button: MouseButton, pressed: bool, mask := 0, position := Vector2(640,360)) -> void:
    var event := InputEventMouseButton.new()
    event.button_index = button
    event.pressed = pressed
    event.button_mask = mask
    event.position = position
    event.global_position = position
    root.push_input(event, true)

func mouse_motion(mask := 0, shift := false, position := Vector2(640,360)) -> void:
    var event := InputEventMouseMotion.new()
    event.position = position
    event.global_position = position
    event.relative = Vector2(21,13)
    event.button_mask = mask
    event.shift_pressed = shift
    root.push_input(event, true)

func key_input(code: Key) -> void:
    var event := InputEventKey.new()
    event.keycode = code
    event.physical_keycode = code
    event.pressed = true
    root.push_input(event)

func check_default_release() -> void:
    ui.set_enabled(true)
    await process_frame
    mouse_motion()
    expect(not ui.pointer_over_ui(Vector2(640,360)), "Default center is outside GUI")
    var old_flora := scene.flora
    mouse_button(MOUSE_BUTTON_LEFT, true, MOUSE_BUTTON_MASK_LEFT)
    expect(ui._painting, "Physical default left press starts a stroke")
    var started := Time.get_ticks_usec()
    mouse_button(MOUSE_BUTTON_LEFT, false)
    var release_ms := (Time.get_ticks_usec()-started)*0.001
    expect(scene.editor_flora_pending and scene.flora == old_flora and old_flora.visible, "Default release keeps old flora visible while hidden candidate builds")
    ui._process(0)
    expect("植被更新中" in ui._status.text, "Pending flora status is visible")
    await scene.wait_editor_flora()
    print("MEASURE default radius6 UI release %.3f ms; completion %.1f ms; max slice %.3f ms (%s)" % [release_ms, (Time.get_ticks_usec()-started)*0.001, scene.flora.editor_max_slice_ms, DisplayServer.get_name()])
    expect(scene.flora != old_flora and flora_on_ground(), "Default release swaps in flora matching edited ground")
    ui.undo()
    await scene.wait_editor_flora()
    ui.editor.reset_history()
    ui.set_enabled(false)

func check_async_replacement() -> void:
    panel_generate({"trees": 180, "grass": 20, "rocks": 10})
    ui.set_enabled(true)
    var old := scene.flora
    paint(scene.land.site(0,0))
    var stale: WeakRef = weakref(scene._editor_flora)
    expect(scene.editor_flora_pending and scene.flora == old, "Stroke queues hidden candidate and retains visible flora")
    ui.editor.begin_stroke(scene.land.site(1,0))
    ui._painting = true
    ui._paint(scene.land.site(1,0), 0.035)
    expect(not scene.editor_flora_pending, "Next paint cancels pending flora before modifying ground")
    ui.finish_stroke()
    var latest := scene._editor_flora
    ui.redo()
    expect(scene._editor_flora == latest, "No-op redo preserves pending refresh")
    expect(scene.editor_flora_pending and latest != stale.get_ref(), "Rapid stroke creates fresh candidate")
    ui.save_to(map_path)
    expect(not ui.is_dirty() and scene.editor_flora_pending, "Save during pending refresh does not block it")
    ui.undo()
    ui.redo()
    latest = scene._editor_flora
    await scene.wait_editor_flora()
    expect(scene.flora == latest and flora_on_ground(), "Rapid undo/redo swaps only newest revision")
    expect(stale.get_ref() == null, "Cancelled candidate is freed")
    paint(scene.land.site(2,0))
    ui.save_to(map_path)
    ui.load_from(map_path)
    expect(not scene.editor_flora_pending and not ui.is_dirty() and flora_on_ground(), "Save/load pending refresh synchronously restores saved ground flora")
    var loaded := scene.flora
    await process_frame
    await process_frame
    expect(scene.flora == loaded, "Stale refresh cannot replace flora after load")
    paint(scene.land.site(3,0))
    scene.generate(scene.recipe.duplicate())
    expect(not scene.editor_flora_pending and flora_on_ground(), "Same-recipe generation cancels and catches up flora")
    paint(scene.land.site(4,0))
    ui._new_flat()
    expect(not scene.editor_flora_pending and flora_on_ground(), "New flat cancels pending candidate before replacing ground")
    paint(scene.land.site(0,0))
    expect(scene.editor_flora_pending, "Teardown exercises pending candidate")
    print("PASS rapid stroke/undo/redo cancellation, pending save/load/generate/flat and newest-only swap")

func check_navigation() -> void:
    ui.set_enabled(true)
    mouse_motion()
    ui._tool.grab_focus()
    var original := scene.land.get_grid_heights()
    var history := ui.editor._history.duplicate(true)
    var dirty := ui.is_dirty()
    for button in [MOUSE_BUTTON_RIGHT, MOUSE_BUTTON_MIDDLE]:
        var mask := MOUSE_BUTTON_MASK_RIGHT if button == MOUSE_BUTTON_RIGHT else MOUSE_BUTTON_MASK_MIDDLE
        var orbit := scene.orbit
        mouse_button(button, true, mask)
        expect(scene.navigating(), "Navigation begins despite focused OptionButton")
        mouse_motion(mask)
        expect(scene.orbit != orbit, "Right/middle physical drag orbits with brush enabled")
        mouse_button(MOUSE_BUTTON_LEFT, true, mask | MOUSE_BUTTON_MASK_LEFT)
        ui._process(0.3)
        expect(not ui._painting and not ui._cursor.visible, "Navigation chord pauses painting and cursor")
        mouse_button(MOUSE_BUTTON_LEFT, false, mask)
        mouse_button(button, false)
        orbit = scene.orbit
        var focus := scene.orbit_focus
        var eye := scene.camera.position
        mouse_button(button, true, mask)
        mouse_motion(mask, true)
        mouse_button(button, false)
        expect(scene.orbit == orbit and scene.orbit_focus != focus and scene.camera.position != eye, "Shift right/middle drag pans using root focus offset")
        focus = scene.orbit_focus
        mouse_button(button, true, mask)
        mouse_motion(mask)
        mouse_button(button, false)
        expect(scene.orbit_focus == focus, "Pan focus persists through subsequent orbit")
    var distance := scene.distance
    mouse_button(MOUSE_BUTTON_WHEEL_UP, true)
    expect(scene.distance < distance, "World wheel zooms despite focused OptionButton")
    mouse_button(MOUSE_BUTTON_WHEEL_DOWN, true)
    expect(is_equal_approx(scene.distance, distance*0.99), "World wheel down zooms out")
    expect(ui.enabled and ui._enable.button_pressed, "Navigation keeps brush enabled")
    expect(scene.land.get_grid_heights() == original and ui.editor._history == history and ui.is_dirty() == dirty, "Navigation alone preserves terrain/history/dirty state")
    var gui := ui._tool.get_global_rect().get_center()
    var orbit := scene.orbit
    distance = scene.distance
    for button in [MOUSE_BUTTON_RIGHT, MOUSE_BUTTON_MIDDLE]:
        mouse_button(button, true, 0, gui)
        mouse_motion(0, false, gui)
        mouse_button(button, false, 0, gui)
    mouse_button(MOUSE_BUTTON_WHEEL_UP, true, 0, gui)
    expect(scene.orbit == orbit and scene.distance == distance and not scene.navigating(), "GUI right/middle/wheel cannot move camera")
    ui._tool.release_focus()
    key_input(KEY_R)
    expect(scene.orbit_focus == Vector3.ZERO and scene.distance == 88 and scene.orbit == Vector2(0.32,0.49), "R resets pan and orbit")
    var field := ui._radius.get_line_edit()
    field.grab_focus()
    key_input(KEY_B)
    key_input(KEY_R)
    key_input(KEY_N)
    key_input(KEY_C)
    expect(ui.enabled and not scene.flying and scene.land.get_grid_heights() == original, "Text focus suppresses editor/global hotkeys")
    scene.flying = true
    var eye := scene.camera.position
    var movement := InputEventKey.new()
    movement.keycode = KEY_W
    movement.physical_keycode = KEY_W
    movement.pressed = true
    Input.parse_input_event(movement)
    Input.flush_buffered_events()
    expect(Input.is_key_pressed(KEY_W), "Fly suppression check has a physically held movement key")
    scene._process(0.25)
    expect(scene.camera.position == eye, "Text focus suppresses polled fly movement")
    movement = movement.duplicate()
    movement.pressed = false
    Input.parse_input_event(movement)
    Input.flush_buffered_events()
    scene.flying = false
    field.release_focus()
    mouse_motion()
    ui._process(0)
    var point: Variant = ui._pick()
    expect(point is Vector3, "World center picks ground")
    if point is Vector3:
        ui._update_cursor(point)
        var mesh := ui._cursor.mesh
        var cache := ui._pick_key.duplicate()
        for i in 5: ui._process(0)
        expect(ui._cursor.mesh == mesh and ui._pick_key == cache, "Stationary cursor reuses pick and mesh")
        ui._radius.value += 0.5
        ui._process(0)
        expect(ui._cursor.mesh != mesh, "Radius change invalidates cursor mesh")
    mouse_button(MOUSE_BUTTON_LEFT, true, MOUSE_BUTTON_MASK_LEFT | MOUSE_BUTTON_MASK_RIGHT)
    mouse_button(MOUSE_BUTTON_LEFT, false)
    expect(scene.land.get_grid_heights() == original and ui.editor._history == history, "Left+right rejects painting even before navigation press")
    mouse_button(MOUSE_BUTTON_LEFT, true, MOUSE_BUTTON_MASK_LEFT)
    expect(ui._painting, "World left press paints with brush enabled")
    mouse_button(MOUSE_BUTTON_RIGHT, true, MOUSE_BUTTON_MASK_LEFT | MOUSE_BUTTON_MASK_RIGHT)
    var edited := scene.land.get_grid_heights()
    var count := ui.editor._history.size()
    expect(not ui._painting and count == history.size()+1, "Navigation start commits current stroke once")
    mouse_motion(MOUSE_BUTTON_MASK_LEFT | MOUSE_BUTTON_MASK_RIGHT)
    ui._process(0.3)
    mouse_button(MOUSE_BUTTON_RIGHT, false, MOUSE_BUTTON_MASK_LEFT)
    mouse_motion(MOUSE_BUTTON_MASK_LEFT)
    ui._process(0.3)
    mouse_button(MOUSE_BUTTON_LEFT, false)
    expect(scene.land.get_grid_heights() == edited and ui.editor._history.size() == count, "Held left cannot resume painting after navigation until next press")
    await scene.wait_editor_flora()
    ui.set_enabled(false)
    orbit = scene.orbit
    mouse_motion(MOUSE_BUTTON_MASK_LEFT)
    expect(scene.orbit != orbit, "Legacy left drag orbits with brush disabled")
    key_input(KEY_R)
    print("PASS viewport navigation, chords, GUI focus and stationary cursor cache")

func run() -> void:
    root.size = Vector2i(1280,720)
    root.add_child(scene)
    await process_frame
    # Freeze automatic processing; viewport checks inject real, local input events.
    scene.set_process(false)
    ui = scene.map_editor
    ui.set_process(false)
    await check_default_scene()
    await check_paint_history()
    await check_save_load()
    await check_invalid_load()
    check_original_panel()
    await check_generation_discard()
    if "preview" in OS.get_cmdline_user_args() and DisplayServer.get_name() != "headless":
        await capture_preview("res://artifacts/editor-preview.png")
    check_new_flat()
    await check_navigation()
    if "preview" in OS.get_cmdline_user_args() and DisplayServer.get_name() != "headless":
        await capture_preview("res://artifacts/editor-flat-preview.png")
    await check_input_visibility()
    await check_async_replacement()
    for path in [map_path, invalid_path]:
        if FileAccess.file_exists(path): DirAccess.remove_absolute(ProjectSettings.globalize_path(path))
    scene.queue_free()
    await process_frame
    await process_frame
    print("LandscapeEditorIntegrationChecks: %s (%d assertions)" % ["PASS" if failures == 0 else "%d failures" % failures, checks])
    quit(0 if failures == 0 else 1)
