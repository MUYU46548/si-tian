extends SceneTree

const SCENE = preload("res://Scenes/RandomLandscape.tscn")
const SAMPLES := 150
const CASES := {
    "default": {},
    "ridge": {"terrain":2,"seed":714515,"biome":1,"time":2,"flora_seed":864605,"forest_width":384,"cluster":82},
    "jungle": {"terrain":0,"biome":7,"seed":1740,"forest_width":480,"trees":600,"grass":100,"rocks":150,"shrubs":200}
}
var scene := SCENE.instantiate()

func _initialize():
    run.call_deferred()

func sample(label: String, low: bool):
    var times := PackedFloat64Array()
    var draws := 0
    var primitives := 0
    var total := 0.0
    var start := Time.get_ticks_usec()
    for i in range(-35,SAMPLES):
        var t := float(i)/SAMPLES
        var focus := Vector3(0,maxf(scene.land.site(0,0).y,scene.land.water_at(0))+2.5,0)
        var pos := focus+Vector3(0,40,78).rotated(Vector3.UP,t*1.7-0.45)
        if low:
            pos = scene.land.site(t*40-20,26)
            pos.y = maxf(pos.y,scene.land.local_water(pos))+3.0
            focus = pos+Vector3(0,-1.5,-18)
        scene.camera.look_at_from_position(pos,focus)
        await RenderingServer.frame_post_draw
        var end := Time.get_ticks_usec()
        if i>=0:
            times.append((end-start)*0.001)
            total += (end-start)*0.001
            draws += RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TOTAL_DRAW_CALLS_IN_FRAME)
            primitives += RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TOTAL_PRIMITIVES_IN_FRAME)
        start = end
    times.sort()
    print("%s %s: FPS %.1f median %.2f ms P95 %.2f ms calls %d primitives %d" % [label,
        "low" if low else "orbit",1000*SAMPLES/total,times[SAMPLES/2],times[ceili(0.95*SAMPLES)-1],
        draws/SAMPLES,primitives/SAMPLES])

func run():
    if DisplayServer.get_name()=="headless":
        push_error("Use windowed rendering for LandscapeBenchmark")
        quit(1)
        return
    root.add_child(scene)
    var defaults: Dictionary = scene.recipe.duplicate()
    print("Viewport ",root.size," vsync ",DisplayServer.window_get_vsync_mode())
    for label in CASES:
        var recipe := defaults.merged(CASES[label],true)
        scene.panel.apply(recipe)
        scene.generate(recipe.merged({"seed":recipe.seed+3},true))
        for tick in 5: await RenderingServer.frame_post_draw
        var start := Time.get_ticks_usec()
        scene.generate(recipe)
        print(label," generate ms=",(Time.get_ticks_usec()-start)*0.001," trees=",scene.flora.sites.size()," cover=",scene.flora.cover_count)
        await sample(label,false)
        await sample(label,true)
    print("PASS LandscapeBenchmark")
    quit()
