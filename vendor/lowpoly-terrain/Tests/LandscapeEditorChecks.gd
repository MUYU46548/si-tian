extends SceneTree

const Ground = preload("res://Scripts/World/RandomLandscapeGround.gd")
const LandscapeMapEditor = preload("res://Scripts/World/LandscapeMapEditor.gd")
const RecipePanel = preload("res://Scripts/UI/RandomLandscapePanel.gd")
const FILE := "user://landscape-editor-check.json"
const INVALID := "user://landscape-editor-invalid.json"

class CountedGround extends Ground:
    var refreshes := 0
    var full_refreshes := 0
    var snapshots := 0
    func refresh_terrain(localized := false) -> void:
        refreshes += 1
        if not localized: full_refreshes += 1
        super.refresh_terrain(localized)
    func get_grid_heights() -> PackedFloat32Array:
        snapshots += 1
        return super.get_grid_heights()

var land := CountedGround.new()
var editor: LandscapeMapEditor
var recipe: Dictionary = RecipePanel.DEFAULTS.merged(RecipePanel.ADVANCED).merged(RecipePanel.MIX_DEFAULTS).merged({"version": 2})
var failures := 0

func _initialize() -> void:
    run.call_deferred()

func expect(condition: bool, message: String) -> void:
    if not condition:
        failures += 1
        push_error(message)
        print("FAIL: ", message)

func index(x: int, z: int) -> int:
    return (z+Ground.HALF+Ground.MARGIN)*Ground.SIDE+x+Ground.HALF+Ground.MARGIN

func flat(height := 0.0) -> void:
    var values := land.get_grid_heights()
    values.fill(height)
    land.restore_grid(values, land.water_level, land._water_rows, land._water_grid)
    editor.reset_history()

func dab(point: Vector3, tool: int, radius := 2.0, strength := 4.0, delta := 0.5) -> bool:
    editor.begin_stroke(point)
    var count := land.refreshes
    editor.paint(point, tool, radius, strength, delta)
    expect(land.refreshes-count <= 1, "One paint call must rebuild at most once")
    return editor.end_stroke()

func check_brushes() -> void:
    flat()
    var rows := land._water_rows.duplicate()
    var water := land._water_grid.duplicate()
    var mesh := land._ground.mesh
    editor.begin_stroke(Vector3.ZERO)
    editor.paint(Vector3.ZERO, 0, 2.0, 4.0, 0.25)
    expect(editor.dirty and editor.can_undo, "Active stroke exposes dirty and undo")
    editor.paint(Vector3.ZERO, 0, 2.0, 4.0, 0.25)
    expect(editor.end_stroke(), "Raise changes terrain")
    expect(is_equal_approx(land.site(0,0).y, 2.0), "Raise uses metres per second")
    expect(is_equal_approx(land.site(1,0).y, 1.0), "Brush uses radial smooth falloff")
    expect(land.site(2,0).y == 0.0, "Radius edge is unchanged")
    expect(land.heights[64*129+64] == 2.0, "Central height cache refreshes")
    expect(land._ground.mesh == mesh and land._ground.mesh == land._water.mesh, "Dabs update the same shared ground/water mesh in place")
    expect(editor.undo() and land.site(0,0).y == 0.0 and not editor.can_undo, "Multiple dabs aggregate into one sparse stroke")
    expect(editor.redo() and land.site(0,0).y == 2.0, "Redo restores aggregate stroke")
    expect(dab(Vector3.ZERO, 1) and land.site(0,0).y == 0.0, "Lower uses metres per second")
    expect(dab(Vector3.ZERO, 0, 1.0, 10000.0, 1.0) and land.site(0,0).y == 128.0, "Raise clamps at 128")
    expect(dab(Vector3.ZERO, 1, 1.0, 10000.0, 1.0) and land.site(0,0).y == -64.0, "Lower clamps at -64")
    expect(not dab(Vector3.ZERO, 1, 1.0, 1.0, 1.0), "Clamped no-op creates no stroke")
    flat()
    land.edit_grid_heights({index(0,0): 9.0})
    land.refresh_terrain()
    var source := land.get_grid_heights()
    dab(Vector3.ZERO, 2, 2.0, 2.0, 0.5)
    var blend := 1.0-exp(-1.0)
    expect(is_equal_approx(land.site(0,0).y, lerpf(9.0,1.0,blend)), "Smooth blends toward snapshot 3 x 3 mean")
    expect(is_equal_approx(land.site(1,0).y, 1.0-exp(-0.5)), "Smooth neighbours use original snapshot, not previous writes")
    expect(editor.undo() and land.get_grid_heights() == source, "Smooth is reversible")
    flat()
    land.edit_grid_heights({index(0,0): 6.0, index(4,0): 12.0})
    land.refresh_terrain()
    editor.begin_stroke(Vector3(0,99,0))
    editor.paint(Vector3(4,-99,0), 3, 1.0, 2.0, 0.5)
    expect(editor.end_stroke(), "Flatten changes moved dab")
    expect(is_equal_approx(land.site(4,0).y, lerpf(12.0,6.0,blend)), "Flatten captures terrain height once at stroke start")
    flat()
    dab(Vector3(64,0,64), 0, 5.0)
    expect(land.site(64,64).y > 0.0 and land.grid_point(index(65,64)).y == 0.0, "Brush clips to central 129 x 129 samples")
    var before := land.get_grid_heights()
    expect(not dab(Vector3(65,0,0), 0), "Outside stroke ignored")
    for params in [[-1,2.0,1.0,1.0], [4,2.0,1.0,1.0], [0,0.0,1.0,1.0], [0,2.0,-1.0,1.0], [0,2.0,1.0,NAN], [0,INF,1.0,1.0]]:
        expect(not dab(Vector3.ZERO, params[0], params[1], params[2], params[3]), "Invalid dab ignored")
    expect(land.get_grid_heights() == before, "Invalid input never changes terrain")
    expect(land._water_rows == rows and land._water_grid == water, "Brushes never rerun hydrology or alter water")
    print("PASS brush tools, snapshot smoothing, bounds and mesh refreshes")


func reference_normals() -> PackedVector3Array:
    var st := SurfaceTool.new()
    st.begin(Mesh.PRIMITIVE_TRIANGLES)
    st.set_smooth_group(-1)
    for j in Ground.SIDE:
        for i in Ground.SIDE:
            var k := j*Ground.SIDE+i
            st.set_color(Color.WHITE)
            st.add_vertex(land.grid_point(k))
            if i == 0 or j == 0: continue
            for sample in [k-Ground.SIDE-1,k-Ground.SIDE,k,k-Ground.SIDE-1,k,k-1]: st.add_index(sample)
    st.generate_normals()
    st.deindex()
    return st.commit_to_arrays()[Mesh.ARRAY_NORMAL]

func check_surface(label: String) -> void:
    # Verify source color/UV caches against exact renderer equations.
    var cache_ok := true
    for j in Ground.SIDE:
        for i in Ground.SIDE:
            var k := j*Ground.SIDE+i
            var dx := land.grid_point(k+mini(1,Ground.SIDE-1-i))-land.grid_point(k-mini(1,i))
            var dz := land.grid_point(k+mini(Ground.SIDE,(Ground.SIDE-1-j)*Ground.SIDE))-land.grid_point(k-mini(Ground.SIDE,j*Ground.SIDE))
            var tint := land._tint(land.grid_point(k),Vector2(dx.y/dx.x,dz.y/dz.z).length())
            # Round each product to float32 as ArrayMesh does before byte quantization.
            var scaled_channels := PackedFloat32Array([tint.r*255.0,tint.g*255.0,tint.b*255.0,tint.a*255.0])
            var color_bytes := PackedByteArray([floori(scaled_channels[0]),floori(scaled_channels[1]),floori(scaled_channels[2]),floori(scaled_channels[3])])
            var color := color_bytes.to_int32_array()[0]
            var level := land._water_rows[j] if land._water_grid.is_empty() else land._water_grid[k]-land.water_level
            if land._surface_colors[k] != color or land._surface_levels[k] != level:
                cache_ok = false
                break
        if not cache_ok: break
    expect(cache_ok, label+": exact cached biome/slope colors and water offsets")
    var reference := reference_normals()
    var normals_ok := true
    for cell in [[1,1],[Ground.MARGIN,Ground.MARGIN],[Ground.MARGIN+64,Ground.MARGIN+64],[Ground.SIDE-2,Ground.SIDE-2],[Ground.MARGIN+16,Ground.MARGIN+32]]:
        var i: int = cell[0]
        var j: int = cell[1]
        var k := j*Ground.SIDE+i
        var a := land.grid_point(k-Ground.SIDE-1)
        var b := land.grid_point(k-Ground.SIDE)
        var c := land.grid_point(k)
        var d := land.grid_point(k-1)
        var first := ((j-1)*(Ground.SIDE-1)+i-1)*6
        if land._pack_normal((a-c).cross(a-b).normalized()) != land._pack_normal(reference[first]): normals_ok = false
        if land._pack_normal((a-d).cross(a-c).normalized()) != land._pack_normal(reference[first+3]): normals_ok = false
    expect(normals_ok, label+": exact flat normals match SurfaceTool at grid/boundary samples")
    expect(not land._dirty_samples.has_area(), label+": all pending samples flushed")
    expect(land._ground.mesh == land._water.mesh, label+": shared mesh contract")

func check_local_updates() -> void:
    flat()
    check_surface("Generated base")
    var mesh := land._ground.mesh
    var refreshes := land.full_refreshes
    var snapshots := land.snapshots
    # Two pending public edits must accumulate, and the central cache is current
    # before any mesh flush. Include would-be tile seams and the editable rim.
    land.edit_grid_heights({index(0,0): 2.0,index(-64,-64): 4.0})
    land.edit_grid_heights({index(16,32): -3.0,index(64,64): 6.0})
    expect(land.heights[0] == 4.0 and land.heights[64*129+64] == 2.0 and land.heights[129*129-1] == 6.0, "Sparse edits immediately update central cache")
    land.refresh_terrain(true)
    expect(land._ground.mesh == mesh and not land._dirty_samples.has_area(), "Localized flush retains mesh and clears pending region")
    check_surface("Accumulated sparse edits and outer slope halo")
    var data := RenderingServer.mesh_get_surface(mesh.get_rid(),0)
    land.refresh_terrain(true)
    land.edit_grid_heights({-1: 8.0,index(65,0): 9.0,index(0,0): NAN,index(16,32): -3.0})
    land.refresh_terrain(true)
    expect(RenderingServer.mesh_get_surface(mesh.get_rid(),0) == data, "Invalid/no-op/local empty flush leaves all buffers exact")
    var before := land.get_grid_heights()
    snapshots += 1
    var unchanged_sample := index(-20,-20)
    var before_position: Vector3 = land.grid_point(unchanged_sample)
    var before_color: int = land._surface_colors[unchanged_sample]
    var before_level: float = land._surface_levels[unchanged_sample]
    editor.begin_stroke(Vector3(16,0,32))
    editor.paint(Vector3(16,0,32),0,6,4,0.1)
    # Reversing one dab must make active-state queries clean without scanning.
    editor.paint(Vector3(16,0,32),1,6,4,0.1)
    editor.end_stroke()
    editor.reset_history()
    before = land.get_grid_heights()
    snapshots += 1
    editor.begin_stroke(Vector3(16,0,32))
    editor.paint(Vector3(16,0,32),2,6,4,0.1)
    expect(land.grid_point(unchanged_sample) == before_position and land._surface_colors[unchanged_sample] == before_color and land._surface_levels[unchanged_sample] == before_level, "Far-field sample/color/water caches remain untouched")
    var refresh_count := land.refreshes
    expect(editor.end_stroke() and land.refreshes == refresh_count, "Stroke completion never flushes/rebuilds terrain")
    check_surface("Local smoothing across seams")
    expect(editor.undo() and land.get_grid_heights() == before, "Local undo exactly restores samples")
    snapshots += 1
    check_surface("Local undo")
    expect(editor.redo(), "Local redo succeeds")
    check_surface("Local redo")
    expect(land.snapshots == snapshots and land.full_refreshes == refreshes, "Paint/history avoid all full-grid snapshots and full refreshes")
    expect(land._ground.mesh == mesh, "Paint/undo/redo never replace the surface")
    expect(mesh.custom_aabb.has_point(Vector3(0,-64,0)) and mesh.custom_aabb.has_point(Vector3(0,128,0)), "Dynamic bounds include every legal brush height")
    flat()
    editor.begin_stroke(Vector3.ZERO)
    editor.paint(Vector3.ZERO,0,0.5,1,1)
    expect(editor.dirty and editor._changed_count == 1, "Active dirty count tracks sparse changes")
    editor.paint(Vector3.ZERO,1,0.5,1,1)
    expect(not editor.dirty and not editor.can_undo and editor._changed_count == 0 and not editor.end_stroke(), "Exact reversal within stroke clears O(1) dirty state")
    print("PASS localized GPU buffers, original triangles/colors/normals, dirty accumulation and local history")

func check_history() -> void:
    flat()
    expect(not editor.dirty and not editor.undo() and not editor.redo(), "Reset marks generated ground clean")
    dab(Vector3.ZERO, 0)
    expect(editor.undo() and not editor.dirty, "Undo to generated base is clean")
    expect(editor.redo() and editor.dirty, "Redo away from clean base is dirty")
    editor.undo()
    dab(Vector3.ZERO, 1)
    expect(not editor.can_redo and not editor.redo(), "New stroke discards redo branch")
    editor.reset_history()
    expect(not editor.dirty and not editor.can_undo, "Reset accepts current map as clean")
    # Exercise the public stroke path past the bound, including actual mesh refreshes.
    for i in 65:
        expect(dab(Vector3.ZERO, 0, 0.5, 1.0, 0.5), "History fixture creates a real stroke")
    expect(editor._history.size() == 64, "History retains at most 64 sparse strokes")
    expect(editor._history[0].before.size() == 1 and editor._history[0].after.size() == 1, "History stores sparse before/after values")
    for i in 64: expect(editor.undo(), "Retained stroke can be undone")
    expect(not editor.undo() and not editor.can_undo and land.site(0,0).y == -1.5, "Oldest evicted stroke is no longer undoable")
    expect(editor.dirty, "Evicted clean base cannot become clean through undo")
    editor.reset_history()
    print("PASS sparse stroke history, branching and clean base")

func brute_ray(origin: Vector3, direction: Vector3) -> Variant:
    var best: Variant = null
    var distance := INF
    for z in range(-Ground.HALF, Ground.HALF):
        for x in range(-Ground.HALF, Ground.HALF):
            var k := index(x,z)
            var a := land.grid_point(k)
            var b := land.grid_point(k+1)
            var c := land.grid_point(k+Ground.SIDE+1)
            var d := land.grid_point(k+Ground.SIDE)
            for triangle in [[a,b,c], [a,c,d]]:
                var hit: Variant = Geometry3D.ray_intersects_triangle(origin, direction.normalized(), triangle[0], triangle[1], triangle[2])
                if hit != null and origin.distance_squared_to(hit) < distance:
                    distance = origin.distance_squared_to(hit)
                    best = hit
    return best

func check_raycast() -> void:
    flat()
    # A saddle distinguishes triangle interpolation from bilinear sampling.
    land.edit_grid_heights({index(0,0): 2.0, index(1,0): 8.0, index(0,1): -3.0, index(1,1): 4.0})
    land.refresh_terrain()
    for point in [Vector3(0.8,0,0.2), Vector3(0.2,0,0.8), Vector3(-64,0,64), Vector3(64,0,-64)]:
        var hit: Variant = editor.raycast(point+Vector3.UP*200, Vector3.DOWN*7)
        expect(hit is Vector3 and hit.distance_to(land.site(point.x,point.z)) < 0.0001, "Vertical ray matches exact terrain triangles, including boundary")
    for pair in [[Vector3(-90,20,0.3),Vector3(1,-0.25,0)], [Vector3(90,20,0.3),Vector3(-1,-0.25,0)], [Vector3(40,30,40),Vector3(-1,-0.5,-1)], [Vector3(0.3,-20,0.8),Vector3.UP], [Vector3(2,3,2),Vector3(1,0,-1)]]:
        var actual: Variant = editor.raycast(pair[0],pair[1])
        var expected: Variant = brute_ray(pair[0],pair[1])
        expect((actual == null and expected == null) or (actual is Vector3 and expected is Vector3 and actual.distance_to(expected) < 0.001), "Grid DDA matches exhaustive triangle intersection")
    expect(editor.raycast(Vector3(65,200,0),Vector3.DOWN) == null, "Ray outside editing region misses")
    expect(editor.raycast(Vector3(0,200,0),Vector3.UP) == null, "Ray pointing away misses")
    expect(editor.raycast(Vector3.ZERO,Vector3.ZERO) == null and editor.raycast(Vector3(INF,0,0),Vector3.DOWN) == null, "Invalid rays miss")
    print("PASS exact terrain raycast against exhaustive triangle reference")

func write_invalid(value: Dictionary) -> void:
    var serializable := value.duplicate(true)
    for key in ["heights", "water_rows", "water_grid"]:
        if serializable.get(key) is PackedFloat32Array:
            serializable[key] = Array(serializable[key])
        # JSON cannot represent nonfinite values; null exercises numeric validation
        # while direct apply_map checks above cover the original nonfinite values.
        if serializable.get(key) is Array:
            for i in serializable[key].size():
                var n: Variant = serializable[key][i]
                if n is float and not is_finite(n): serializable[key][i] = null
    var file := FileAccess.open(INVALID, FileAccess.WRITE)
    file.store_string(JSON.stringify(serializable, "", true, true))
    file.close()

func check_crossing_updates() -> void:
    land.build(RecipePanel.DEFAULTS.merged(RecipePanel.ADVANCED).merged(RecipePanel.MIX_DEFAULTS).merged({"version": 2,"terrain": Ground.Terrain.MIXED,"seed": 1743,"crossing": 1},true))
    editor.reset_history()

func check_files() -> void:
    # Real natural-world drainage plus custom rim/row values detects recipe-only saves.
    recipe = recipe.merged({"terrain": Ground.Terrain.WORLD, "water": 1, "runoff": 50, "thermal": 1}, true)
    land.build(recipe)
    editor.reset_history()
    expect(not land._water_grid.is_empty(), "World fixture contains actual water grid")
    var values := land.get_grid_heights()
    values[0] = 77.25
    var rows := land._water_rows.duplicate()
    rows[0] = 1.75
    land.restore_grid(values, land.water_level, rows, land._water_grid)
    var original_water := land._water_grid.duplicate()
    dab(Vector3.ZERO, 0)
    expect(land._water_grid == original_water and land._water_rows == rows, "Brush preserves actual drainage and row-water data")
    check_surface("Natural biome and drainage-grid edit")
    var saved := land.get_grid_heights()
    var water := land._water_grid.duplicate()
    expect(editor.save_map(FILE,recipe) and not editor.dirty, "Save actual modified map marks state clean")
    var original_file := FileAccess.get_file_as_bytes(FILE)
    expect(editor.undo() and editor.dirty, "Undo after save is dirty")
    expect(editor.redo() and not editor.dirty, "Redo to saved state is clean")
    expect(editor.save_map(FILE,recipe), "Saving over an existing map succeeds")
    var data := editor.read_map(FILE)
    expect(not data.is_empty() and data.heights == saved and data.water_grid == water and data.water_rows == rows, "Saved full-grid and water fields round trip exactly")
    expect(editor.undo() and editor.dirty, "Leaving saved state is dirty")
    dab(Vector3.ZERO, 1)
    expect(editor.dirty and not editor.can_redo, "A new branch cannot reuse the saved-state identity")
    var before := land.get_grid_heights()
    var history := editor._history.duplicate(true)
    data = editor.read_map(FILE)
    expect(land.get_grid_heights() == before and editor.dirty and editor._history == history, "read_map validates without mutation")
    land.build(data.recipe)
    editor.apply_map(data)
    expect(land.get_grid_heights() == saved and land._water_grid == water and land._water_rows == rows and land.water_level == 1.0, "Apply restores actual full map after recipe build")
    expect(not editor.dirty and not editor.can_undo and land._water.mesh == land._ground.mesh, "Apply resets history and refreshes both meshes")
    var malformed: Array[Dictionary] = []
    for changes in [{"version": 99}, {"side": 129}, {"format": "unknown"}, {"heights": []}, {"water_rows": []}, {"water_grid": [1.0]}, {"water_level": true}, {"water_level": 4.0}, {"recipe": {"terrain": 999}}, {"recipe": {"seed": 1.5}}, {"recipe": {"forest_width": 65}}, {"recipe": {"version": 9}}, {"recipe": {"unknown": 1}}]:
        malformed.append(data.merged(changes, true))
    var nan_data := data.duplicate(true)
    nan_data.heights[0] = NAN
    malformed.append(nan_data)
    var bad_height := data.duplicate(true)
    bad_height.heights[index(0,0)] = 129.0
    malformed.append(bad_height)
    for invalid in malformed:
        # Direct-call validation also catches nonfinite packed values before JSON.
        editor.apply_map(invalid)
        write_invalid(invalid)
        expect(editor.read_map(INVALID).is_empty(), "Invalid map rejected")
        expect(land.get_grid_heights() == saved and not editor.dirty, "Rejected maps never mutate ground/history")
    var file := FileAccess.open(INVALID,FileAccess.WRITE)
    file.store_string("{broken json")
    file.close()
    expect(editor.read_map(INVALID).is_empty(), "Malformed JSON rejected")
    file = FileAccess.open(INVALID,FileAccess.WRITE)
    file.seek(LandscapeMapEditor.MAX_BYTES)
    file.store_8(32)
    file.close()
    expect(editor.read_map(INVALID).is_empty(), "Files larger than 8 MiB rejected")
    expect(editor.read_map(INVALID+".missing").is_empty(), "Missing file rejected")
    dab(Vector3.ZERO, 0)
    expect(not editor.save_map(FILE, {"seed": NAN}) and editor.dirty, "Failed save retains dirty state")
    expect(FileAccess.get_file_as_bytes(FILE) == original_file, "Failed save preserves existing map bytes")
    expect(not editor.save_map("user://missing-editor-check-dir/map.json",recipe), "Write failure reported")
    # Non-world maps use row water and must preserve an empty water grid.
    recipe = recipe.merged({"terrain": Ground.Terrain.MIXED, "crossing": 0}, true)
    land.build(recipe)
    editor.reset_history()
    expect(land._water_grid.is_empty() and editor.save_map(FILE,recipe), "Row-water map saves")
    dab(Vector3(64,0,-64),0,6)
    check_surface("Mixed terrain row-water rim edit")
    var mixed_data := editor.read_map(FILE)
    expect(not mixed_data.is_empty() and mixed_data.water_grid.is_empty() and mixed_data.water_rows == land._water_rows, "Actual mixed-terrain water rows round trip")
    print("PASS full map persistence, water preservation, invalid files and saved-state dirty tracking")

func run() -> void:
    root.add_child(land)
    land.build(recipe)
    editor = LandscapeMapEditor.new(land)
    check_brushes()
    check_local_updates()
    check_history()
    check_raycast()

    check_files()
    for path in [FILE, INVALID]: DirAccess.remove_absolute(ProjectSettings.globalize_path(path))
    land.free()
    print("LandscapeEditorChecks: ", "PASS" if failures == 0 else "%d failures" % failures)
    quit(0 if failures == 0 else 1)
