extends SceneTree

const Ground = preload("res://Scripts/World/RandomLandscapeGround.gd")
const Crossing = preload("res://Scripts/Structures/LandscapeCrossing.gd")
const RecipePanel = preload("res://Scripts/UI/RandomLandscapePanel.gd")
const SCENE = preload("res://Scenes/RandomLandscape.tscn")
var failures := 0
var assertions := 0
var recipe := RecipePanel.DEFAULTS.merged(RecipePanel.ADVANCED).merged(RecipePanel.MIX_DEFAULTS).merged({"version":2,"terrain":Ground.Terrain.MIXED,"crossing":1},true)

class GuardGround extends Ground:
    var forbid_reads := false
    var forbidden_reads := 0
    func site(x: float, z: float) -> Vector3:
        if forbid_reads: forbidden_reads += 1
        return super.site(x,z)
    func water_at(z: float) -> float:
        if forbid_reads: forbidden_reads += 1
        return super.water_at(z)

class Completion extends RefCounted:
    var done := false
    var result := true
    func start(candidate: Node, ground: Node):
        result = await candidate.build_editor(ground)
        done = true

func _initialize():
    run.call_deferred()

func expect(condition: bool, message: String):
    assertions += 1
    if not condition:
        failures += 1
        print("FAIL ",message)
        push_error(message)

func wait_done(completion: Completion):
    for i in 2000:
        if completion.done: break
        await process_frame
    expect(completion.done,"Cooperative build resolves within frame bound")

func geometry_equal(a: Node, b: Node) -> bool:
    if a.get_class() != b.get_class() or a.get_child_count() != b.get_child_count(): return false
    if a is Node3D and a.transform != b.transform: return false
    if a is MeshInstance3D:
        if a.mesh.get_surface_count() != b.mesh.get_surface_count(): return false
        for i in a.mesh.get_surface_count():
            if a.mesh.surface_get_arrays(i) != b.mesh.surface_get_arrays(i): return false
    if a is CollisionShape3D:
        if a.shape.get_class() != b.shape.get_class(): return false
        if a.shape is BoxShape3D and a.shape.size != b.shape.size: return false
    for i in a.get_child_count():
        if not geometry_equal(a.get_child(i),b.get_child(i)): return false
    return true

func check_parity(land: GuardGround, label: String):
    var sync := Crossing.new()
    var sync_result: bool = sync.build(land)
    var candidate := Crossing.new()
    candidate.hide()
    root.add_child(candidate)
    var result: bool = await candidate.build_editor(land)
    expect(result == sync_result,label+" success/failure parity")
    expect(candidate.banks == sync.banks and candidate.camps == sync.camps and candidate.bends == sync.bends and candidate.best_score == sync.best_score,label+" exact route/camp/score parity")
    expect(geometry_equal(candidate,sync),label+" exact mesh, transform and collision parity")
    if result:
        for z in range(-45,46,3):
            for x in range(-50,51,3):
                expect(candidate.clearance(Vector3(x,0,z)) == sync.clearance(Vector3(x,0,z)),label+" road clearance parity")
    print("MEASURE crossing ",label," result=",result," completion=",candidate.editor_build_ms," ms max slice=",candidate.editor_max_slice_ms," ms slices=",candidate.editor_slices)
    if label == "mixed default": expect(result and candidate.editor_slices > 1,"Default mixed crossing is found cooperatively")
    sync.free()
    candidate.queue_free()
    await process_frame

func check_cancellation(land: GuardGround, mode: String):
    var candidate := Crossing.new()
    candidate.hide()
    root.add_child(candidate)
    var completion := Completion.new()
    completion.start(candidate,land)
    expect(not completion.done,"Crossing suspends before cancellation")
    if mode == "geometry":
        for i in 200:
            if candidate.get_child_count() > 0 or completion.done: break
            await process_frame
        expect(not completion.done and candidate.get_child_count() > 0,"Cancellation exercises partial structure geometry")
        root.remove_child(candidate)
    elif mode == "detached": root.remove_child(candidate)
    elif mode == "queued": candidate.queue_free()
    elif mode == "freed": candidate.free()
    elif mode == "ground": land.queue_free()
    land.forbid_reads = true
    await wait_done(completion)
    expect(not completion.result,"Cancelled crossing cannot report success: "+mode)
    if is_instance_valid(land):
        expect(land.forbidden_reads == 0,"No terrain reads after cancellation: "+mode)
        land.forbid_reads = false
    if is_instance_valid(candidate) and not candidate.is_queued_for_deletion(): candidate.queue_free()
    await process_frame
    print("PASS crossing cancellation ",mode)

func mouse(button: MouseButton, pressed: bool, mask := 0):
    var event := InputEventMouseButton.new()
    event.button_index = button
    event.pressed = pressed
    event.button_mask = mask
    event.position = Vector2(640,360)
    event.global_position = event.position
    root.push_input(event,true)

func check_scene():
    var host = SCENE.instantiate()
    root.add_child(host)
    host.set_process(false)
    var ui = host.map_editor
    ui.set_process(false)
    host.generate(recipe)
    ui.set_enabled(true)
    await process_frame
    var old_crossing = host.land.crossing
    var old_flora = host.flora
    var mesh = host.land._ground.mesh
    mouse(MOUSE_BUTTON_LEFT,true,MOUSE_BUTTON_MASK_LEFT)
    expect(ui._painting,"Mixed physical left press paints")
    var started := Time.get_ticks_usec()
    mouse(MOUSE_BUTTON_LEFT,false)
    var release_ms := (Time.get_ticks_usec()-started)*0.001
    expect(host.editor_flora_pending and host._editor_crossing != null,"Release starts crossing search before flora")
    expect(host.land.crossing == old_crossing and old_crossing.visible and host.flora == old_flora,"Old crossing/flora stay visible during search")
    var stale: WeakRef = weakref(host._editor_crossing)
    mouse(MOUSE_BUTTON_LEFT,true,MOUSE_BUTTON_MASK_LEFT)
    expect(host._editor_crossing == null and host._editor_flora == null and ui._painting,"Next physical paint cancels crossing before dab")
    mouse(MOUSE_BUTTON_LEFT,false)
    var newest = host._editor_crossing
    await host.wait_editor_flora()
    expect(stale.get_ref() == null and host.land.crossing == newest,"Only newest crossing candidate swaps")
    expect(host.flora != old_flora and host.land._ground.mesh == mesh,"Crossing then flora swap retains terrain mesh")
    var colors = host.land._surface_colors.duplicate()
    var data = RenderingServer.mesh_get_surface(mesh.get_rid(),0)
    var banks = host.land.crossing.banks.duplicate()
    print("MEASURE mixed crossing physical radius6 UI release %.3f ms; crossing max slice %.3f ms (%s)" % [release_ms,newest.editor_max_slice_ms,DisplayServer.get_name()])
    host.land.refresh_crossing(true)
    expect(host.land._surface_colors == colors and RenderingServer.mesh_get_surface(mesh.get_rid(),0) == data,"Cooperative repaint exactly matches synchronous GPU buffers")
    expect(host.land.crossing.banks == banks,"Scene selection matches synchronous rebuild")
    ui.undo()
    expect(host._editor_crossing != null,"Undo uses cooperative crossing")
    ui.redo()
    newest = host._editor_crossing
    await host.wait_editor_flora()
    expect(host.land.crossing == newest,"Redo replaces undo candidate")
    mouse(MOUSE_BUTTON_LEFT,true,MOUSE_BUTTON_MASK_LEFT)
    mouse(MOUSE_BUTTON_LEFT,false)
    host.generate(host.recipe.duplicate())
    expect(not host.editor_flora_pending,"Same-recipe generation cancels crossing and rebuilds synchronously")
    var path := "user://crossing-editor-%d.lpmap" % OS.get_process_id()
    mouse(MOUSE_BUTTON_LEFT,true,MOUSE_BUTTON_MASK_LEFT)
    mouse(MOUSE_BUTTON_LEFT,false)
    ui.save_to(path)
    ui.load_from(path)
    expect(not host.editor_flora_pending and not ui.is_dirty(),"Pending crossing save/load is synchronous and clean")
    DirAccess.remove_absolute(ProjectSettings.globalize_path(path))
    mouse(MOUSE_BUTTON_LEFT,true,MOUSE_BUTTON_MASK_LEFT)
    mouse(MOUSE_BUTTON_LEFT,false)
    ui._new_flat()
    expect(not host.editor_flora_pending and host.land.crossing == null,"Flat cancels crossing before replacing ground")
    host.generate(recipe)
    mouse(MOUSE_BUTTON_LEFT,true,MOUSE_BUTTON_MASK_LEFT)
    mouse(MOUSE_BUTTON_LEFT,false)
    expect(host._editor_crossing != null,"Scene teardown includes pending crossing")
    host.queue_free()
    await process_frame
    await process_frame

func run():
    root.size = Vector2i(1280,720)
    var land := GuardGround.new()
    root.add_child(land)
    land.build(recipe)
    await check_parity(land,"mixed default")
    for mode in ["detached","queued","freed","geometry"]: await check_cancellation(land,mode)
    var values := land.get_grid_heights()
    values.fill(20)
    land.restore_grid(values,land.water_level,land._water_rows,land._water_grid)
    await check_parity(land,"no suitable banks")
    land.build(recipe.merged({"valley_seed":342,"lake_seed":860},true))
    await check_parity(land,"alternate channel")
    await check_cancellation(land,"ground")
    await check_scene()
    print("LandscapeCrossingEditorChecks: %s (%d assertions)" % ["PASS" if failures == 0 else "%d failures" % failures,assertions])
    quit(0 if failures == 0 else 1)
