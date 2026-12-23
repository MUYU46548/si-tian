extends SceneTree

const Ground = preload("res://Scripts/World/RandomLandscapeGround.gd")
const Editor = preload("res://Scripts/World/LandscapeMapEditor.gd")
const Recipe = preload("res://Scripts/UI/RandomLandscapePanel.gd")
const SAMPLES := 16

class ProfiledGround extends Ground:
    var snapshot_us := 0
    var refresh_us := 0
    func get_grid_heights() -> PackedFloat32Array:
        var start := Time.get_ticks_usec()
        var result := super.get_grid_heights()
        snapshot_us += Time.get_ticks_usec()-start
        return result
    func refresh_terrain(localized := false) -> void:
        var start := Time.get_ticks_usec()
        super.refresh_terrain(localized)
        refresh_us += Time.get_ticks_usec()-start

func _initialize() -> void:
    run.call_deferred()

func report(label: String, values: Array[float]) -> void:
    values.sort()
    print("%s median=%.3f ms p95=%.3f ms" % [label, values[values.size()/2], values[ceili(values.size()*0.95)-1]])

func run() -> void:
    var land := ProfiledGround.new()
    root.add_child(land)
    land.build(Recipe.DEFAULTS.merged(Recipe.ADVANCED).merged(Recipe.MIX_DEFAULTS).merged({"version": 2}))
    var editor := Editor.new(land)
    print("Brush benchmark: ", DisplayServer.get_name(), " / ", RenderingServer.get_current_rendering_method())
    var arrays := land._ground.mesh.surface_get_arrays(0)
    print("Mesh vertices=", arrays[Mesh.ARRAY_VERTEX].size(), " surfaces=",land._ground.mesh.get_surface_count())
    var camera := Camera3D.new()
    land.add_child(camera)
    camera.position = Vector3(0,100,120)
    camera.look_at(Vector3.ZERO)
    camera.current = true
    var sun := DirectionalLight3D.new()
    sun.rotation_degrees = Vector3(-55,-30,0)
    land.add_child(sun)
    await process_frame
    for radius in [6.0, 32.0]:
        var paint: Array[float] = []
        var finish: Array[float] = []
        var undo: Array[float] = []
        var redo: Array[float] = []
        land.snapshot_us = 0
        land.refresh_us = 0
        for i in range(-2, SAMPLES):
            var point := Vector3(0.25+float(i%3),0,0.25+float(i%4))
            editor.begin_stroke(point)
            var start := Time.get_ticks_usec()
            editor.paint(point, 0, radius, 4.0, 0.1)
            var painted := Time.get_ticks_usec()
            # Match per-frame UI polling of all three state properties.
            var dirty := editor.dirty
            var can_undo := editor.can_undo
            var can_redo := editor.can_redo
            if not dirty or not can_undo or can_redo: push_error("Expected edited stroke")
            editor.end_stroke()
            var ended := Time.get_ticks_usec()
            editor.undo()
            var undone := Time.get_ticks_usec()
            editor.redo()
            var redone := Time.get_ticks_usec()
            if i >= 0:
                paint.append((painted-start)*0.001)
                finish.append((ended-painted)*0.001)
                undo.append((undone-ended)*0.001)
                redo.append((redone-undone)*0.001)
            if DisplayServer.get_name() == "headless": await process_frame
            else: await RenderingServer.frame_post_draw
        print("Ground/water surfaces=",land._ground.mesh.get_surface_count()," shared=",land._ground.mesh == land._water.mesh," frame draws=",RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TOTAL_DRAW_CALLS_IN_FRAME))
        report("radius %.0f paint" % radius, paint)
        report("radius %.0f state/end" % radius, finish)
        report("radius %.0f undo" % radius, undo)
        report("radius %.0f redo" % radius, redo)
        print("radius %.0f instrumented total snapshot=%.3f ms refresh=%.3f ms (%d dabs + history)" % [radius, land.snapshot_us*0.001, land.refresh_us*0.001, SAMPLES+2])
    land.free()
    quit()
