extends SceneTree

const SCENE = preload("res://Scenes/RandomLandscape.tscn")
const Flora = preload("res://Scripts/Vegetation/RandomLandscapeFlora.gd")
const Ground = preload("res://Scripts/World/RandomLandscapeGround.gd")
var failures := 0
var assertions := 0
var host

class GuardGround extends Ground:
    var forbid_reads := false
    var reads_after_cancel := 0
    func site(x: float, z: float) -> Vector3:
        if forbid_reads: reads_after_cancel += 1
        return super.site(x,z)
    func local_water(p: Vector3) -> float:
        if forbid_reads: reads_after_cancel += 1
        return super.local_water(p)
    func zone(p: Vector3) -> int:
        if forbid_reads: reads_after_cancel += 1
        return super.zone(p)

class Completion extends RefCounted:
    var done := false
    var result := true
    func start(candidate: Node, ground: Node, recipe: Dictionary):
        result = await candidate.build_editor(ground,recipe)
        done = true

func _initialize():
    run.call_deferred()

func expect(condition: bool, message: String):
    assertions += 1
    if not condition:
        failures += 1
        push_error(message)

func mesh_equal(a: Mesh, b: Mesh) -> bool:
    if a.get_surface_count()!=b.get_surface_count(): return false
    for surface in a.get_surface_count():
        if a.surface_get_primitive_type(surface)!=b.surface_get_primitive_type(surface): return false
        if a.surface_get_arrays(surface)!=b.surface_get_arrays(surface): return false
    return true

func material_equal(a: Material, b: Material) -> bool:
    if a==null or b==null: return a==b
    if a.get_class()!=b.get_class(): return false
    if a is ShaderMaterial:
        if a.shader!=b.shader: return false
        for uniform in a.shader.get_shader_uniform_list():
            if a.get_shader_parameter(uniform.name)!=b.get_shader_parameter(uniform.name): return false
    elif a is StandardMaterial3D:
        for key in ["vertex_color_use_as_albedo","roughness","cull_mode","shading_mode"]:
            if a.get(key)!=b.get(key): return false
    return true

func parity(a, b, label: String):
    expect(a.sites==b.sites,label+" sites")
    expect(a.species==b.species,label+" species")
    for key in ["cover_count","tree_target","stone_count","area_scale","spread","near_count","shadow_count"]:
        expect(a.get(key)==b.get(key),label+" "+key)
    expect(a.get_child_count()==b.get_child_count(),label+" children")
    var checked := {}
    for i in mini(a.get_child_count(),b.get_child_count()):
        var left = a.get_child(i)
        var right = b.get_child(i)
        expect(left.get_class()==right.get_class(),label+" type")
        expect(left.transform==right.transform,label+" node transform")
        var lm: Mesh
        var rm: Mesh
        if left is MultiMeshInstance3D:
            lm = left.multimesh.mesh
            rm = right.multimesh.mesh
            expect(left.multimesh.instance_count==right.multimesh.instance_count,label+" instance count")
            expect(left.multimesh.buffer==right.multimesh.buffer,label+" exact buffers")
            var equal := true
            for j in mini(left.multimesh.instance_count,right.multimesh.instance_count):
                if left.multimesh.get_instance_transform(j)!=right.multimesh.get_instance_transform(j): equal = false
            expect(equal,label+" all poses")
        else:
            lm = left.mesh
            rm = right.mesh
        if not checked.has(lm):
            expect(mesh_equal(lm,rm),label+" mesh arrays")
            for surface in lm.get_surface_count():
                expect(material_equal(lm.surface_get_material(surface),rm.surface_get_material(surface)),label+" mesh material")
            checked[lm] = true
        expect(material_equal(left.material_override,right.material_override),label+" override material")
        for key in ["cast_shadow","extra_cull_margin","visibility_range_end","visibility_range_end_margin","layers"]:
            expect(left.get(key)==right.get(key),label+" "+key)
    expect(a.chunks.size()==b.chunks.size(),label+" chunks")
    for i in mini(a.chunks.size(),b.chunks.size()):
        var left = a.chunks[i]
        var right = b.chunks[i]
        expect(left.center==right.center and left.count==right.count,label+" chunk center/count")
        for j in left.meshes.size():
            for lod in 2:
                var lm: Mesh = left.meshes[j][lod]
                if checked.has(lm): continue
                expect(mesh_equal(lm,right.meshes[j][lod]),label+" LOD mesh arrays")
                checked[lm] = true

func candidate() -> Node3D:
    var result := Flora.new()
    result.hide()
    host.add_child(result)
    return result

func check_build(label: String, recipe: Dictionary):
    var sync := candidate()
    var started := Time.get_ticks_usec()
    sync.build(host.land,recipe)
    var sync_ms := (Time.get_ticks_usec()-started)*0.001
    expect(not sync.sites.is_empty() or recipe.trees==0 or recipe.get("coverage",100)==0,label+" sync completed immediately")
    var flora := candidate()
    started = Time.get_ticks_usec()
    var built: bool = await flora.build_editor(host.land,recipe)
    var ready_ms := (Time.get_ticks_usec()-started)*0.001
    expect(built,label+" completion true")
    expect(not flora.visible,label+" visibility preserved")
    parity(sync,flora,label)
    for eye in [host.camera.position,Vector3(400,100,400),Vector3.ZERO]:
        sync.update_view(eye)
        flora.update_view(eye)
        parity(sync,flora,label+" LOD")
    print("PROFILE %s sync=%.3f ms ready=%.3f ms max_slice=%.3f ms slices=%d trees=%d cover=%d stones=%d" % [label,sync_ms,ready_ms,flora.editor_max_slice_ms,flora.editor_slices,flora.sites.size(),flora.cover_count,flora.stone_count])
    expect(flora.editor_max_slice_ms<10.0,label+" bounded slices (soft 3ms target)")
    sync.free()
    flora.free()
    await process_frame

func wait_done(completion: Completion):
    for i in 5:
        if completion.done: return
        await process_frame
    expect(completion.done,"Cancellation await resolves")

func check_cancel(stage: String, direct := false):
    var ground := GuardGround.new()
    host.add_child(ground)
    ground.build(host.recipe)
    var flora := candidate()
    var completion := Completion.new()
    completion.start(flora,ground,host.recipe)
    var reached := stage=="forest"
    for i in 500:
        if stage=="cover" and flora.cover_count>0: reached = true
        if stage=="stones" and flora.stone_count>0: reached = true
        if reached or completion.done: break
        await process_frame
    expect(reached,"Reached "+stage)
    var job = flora._editor_job
    var previous_count: int = flora.cover_count
    if direct: flora.free()
    else: flora.queue_free()
    ground.forbid_reads = true
    # Mutate the actual terrain immediately, before queue_free is flushed.
    var index := (Ground.SIDE/2)*Ground.SIDE+Ground.SIDE/2
    ground.edit_grid_heights({index: ground.grid_point(index).y+0.4})
    await wait_done(completion)
    expect(completion.done and not completion.result,"Cancellation false "+stage)
    expect(not job.alive(),"Cancelled job dead")
    if is_instance_valid(flora): expect(flora.cover_count==previous_count,"Queued candidate does no more work")
    await process_frame
    expect(not is_instance_valid(flora),"Candidate freed")
    expect(not process_frame.is_connected(job.wake),"Frame callback disconnected")
    expect(ground.reads_after_cancel==0,"No terrain sampling after cancellation/edit")
    ground.free()
    print("PASS cancellation ",stage," direct=",direct)

func check_lifecycle():
    var detached := Flora.new()
    expect(not await detached.build_editor(host.land,host.recipe),"Off-tree false")
    detached.free()
    var queued := candidate()
    queued.queue_free()
    expect(not await queued.build_editor(host.land,host.recipe),"Queued false")
    expect(queued.get_child_count()==0 and queued.sites.is_empty(),"Queued no work")
    await process_frame
    var flora := candidate()
    var completion := Completion.new()
    completion.start(flora,host.land,host.recipe)
    expect(not await flora.build_editor(host.land,host.recipe),"Concurrent build rejected")
    flora.free()
    await wait_done(completion)
    expect(not completion.result,"Original cancelled")
    var ground := Ground.new()
    host.add_child(ground)
    ground.build(host.recipe)
    flora = candidate()
    completion = Completion.new()
    completion.start(flora,ground,host.recipe)
    ground.free()
    await wait_done(completion)
    expect(not completion.result,"Ground deletion false")
    flora.free()

func check_sort():
    var flora := candidate()
    var rng := RandomNumberGenerator.new()
    rng.seed = 8315
    for mode in ["equal","ties","ascending","descending","random"]:
        var points: Array[Vector4] = []
        for i in 2048:
            var score := 1.0
            if mode=="ties": score = rng.randi_range(0,7)
            elif mode=="ascending": score = i
            elif mode=="descending": score = -i
            elif mode=="random": score = rng.randf()
            points.append(Vector4(i,0,0,score))
        var expected: Array[Vector4] = points.duplicate()
        expected.sort_custom(func(a: Vector4,b: Vector4): return a.w>b.w)
        var job := Flora.EditorBuild.new(flora,host.land)
        expect(await flora._sort_sites(points,job),"Cooperative sort completed")
        expect(points==expected,"Native sort exact order: "+mode)
        job.disconnect_signals()
    # Exercise introsort's bounded-depth heap fallback independently.
    var heap_points: Array[Vector4] = []
    for i in 4096: heap_points.append(Vector4(i,0,0,i))
    for i in 4096:
        var j := rng.randi_range(0,4095)
        var value := heap_points[i]
        heap_points[i] = heap_points[j]
        heap_points[j] = value
    var expected: Array[Vector4] = heap_points.duplicate()
    expected.sort_custom(func(a: Vector4,b: Vector4): return a.w>b.w)
    var job := Flora.EditorBuild.new(flora,host.land)
    expect(await flora._heap_sort_sites(heap_points,0,heap_points.size(),job),"Heap fallback completed")
    expect(heap_points==expected,"Heap fallback order")
    job.disconnect_signals()
    flora.free()

func run():
    print("ENGINE ",Engine.get_version_info().string," display=",DisplayServer.get_name()," renderer=",RenderingServer.get_current_rendering_method()," gpu=",RenderingServer.get_video_adapter_name())
    host = SCENE.instantiate()
    root.add_child(host)
    host.set_process(false)
    host.map_editor.set_process(false)
    expect(ProjectSettings.get_setting("application/run/main_scene")=="res://Scenes/RandomLandscape.tscn","Actual main scene")
    for i in 4: await process_frame
    await check_build("default",host.recipe)
    var point: Vector3 = host.land.site(11.24361,-7.883505)
    host.map_editor.editor.begin_stroke(point)
    host.map_editor.editor.paint(point,0,6.0,4.0,0.1)
    host.map_editor.editor.end_stroke()
    await check_build("radius6 edited",host.recipe)
    host.map_editor.editor.undo()
    await check_cancel("forest")
    await check_cancel("cover")
    await check_cancel("stones")
    await check_cancel("cover",true)
    await check_lifecycle()
    await check_sort()
    var recipe: Dictionary = host.recipe.duplicate(true)
    recipe.terrain = Ground.Terrain.MIXED
    recipe.crossing = 1
    host.land.build(recipe)
    expect(is_instance_valid(host.land.crossing),"Mixed crossing exists")
    await check_build("mixed crossing",recipe)
    recipe.terrain = Ground.Terrain.WORLD
    recipe.forest_width = 128
    recipe.coverage = 65
    recipe.grass = 10
    host.land.build(recipe)
    await check_build("world coverage65",recipe)
    recipe.density = 0
    recipe.coverage = 0
    recipe.grass = 1
    await check_build("fixed coverage0",recipe)
    recipe.trees = 0
    recipe.grass = 0
    recipe.rocks = 0
    await check_build("empty",recipe)
    host.free()
    await process_frame
    await process_frame
    print("LandscapeFloraEditorChecks: %s (%d assertions)" % ["PASS" if failures==0 else "%d failures" % failures,assertions])
    quit(0 if failures==0 else 1)
