extends RefCounted

const Ground = preload("res://Scripts/World/RandomLandscapeGround.gd")
const RecipePanel = preload("res://Scripts/UI/RandomLandscapePanel.gd")
const FORMAT := "lowpoly-landscape-map"
const VERSION := 1
const MAX_BYTES := 8 * 1024 * 1024
const HISTORY_LIMIT := 64
const MIN_HEIGHT := -64.0
const MAX_HEIGHT := 128.0
# Recipe fields are integral; forest_width additionally has a 16 m step.
const BOUNDS := {
    "version": [1, 2], "terrain": [0, Ground.Terrain.WORLD],
    "biome": [0, Ground.Biome.NATURAL], "seed": [1, 999999],
    "flora_seed": [1, 999999], "relief": [30, 180], "water": [-3, 3],
    "trees": [0, 600], "forest_width": [64, 480], "cluster": [0, 100],
    "grass": [0, 100], "rocks": [0, 150], "time": [0, 2], "density": [0, 1],
    "coverage": [0, 100], "patch_size": [8, 96], "crown": [50, 180],
    "variation": [0, 55], "shrubs": [0, 250], "roughness": [0, 100],
    "ca_steps": [0, 8], "warp": [0, 24], "runoff": [0, 100], "thermal": [0, 8],
    "mountain_share": [1, 100], "gorge_share": [1, 100], "hill_share": [1, 100],
    "plain_share": [1, 100], "coast_share": [1, 100], "region_size": [16, 72],
    "blend_width": [2, 24], "valley_seed": [1, 999999], "lake_seed": [1, 999999],
    "crossing": [0, 1],
}

var land: Ground
var dirty: bool:
    get: return _state != _saved_state or _stroke_changed()
var can_undo: bool:
    get: return _cursor > 0 or _stroke_changed()
var can_redo: bool:
    get: return _cursor < _history.size() and not _stroke_changed()
var _history: Array[Dictionary] = []
var _cursor := 0
var _serial := 0
var _state := 0
var _saved_state := 0
var _painting := false
var _flatten := 0.0
var _before: Dictionary = {}
var _changed_count := 0

func _init(ground: Ground) -> void:
    land = ground

# Points and rays use ground-local coordinates, as does Ground.site().
func begin_stroke(point: Vector3) -> void:
    end_stroke()
    if not point.is_finite() or absf(point.x) > Ground.HALF or absf(point.z) > Ground.HALF:
        return
    _flatten = land.site(point.x, point.z).y
    _painting = true

func paint(point: Vector3, tool: int, radius: float, strength: float, delta: float) -> void:
    if not _painting or tool < 0 or tool > 3 or not point.is_finite(): return
    if not is_finite(radius) or not is_finite(strength) or not is_finite(delta): return
    if radius <= 0 or strength <= 0 or delta <= 0: return
    if absf(point.x) > Ground.HALF or absf(point.z) > Ground.HALF: return
    radius = minf(radius, 256.0)
    var amount := strength * delta
    if not is_finite(amount): return
    var left := maxi(-Ground.HALF, ceili(point.x-radius))
    var right := mini(Ground.HALF, floori(point.x+radius))
    var top := maxi(-Ground.HALF, ceili(point.z-radius))
    var bottom := mini(Ground.HALF, floori(point.z+radius))
    # Only smoothing needs a snapshot: one local halo, before any writes.
    var source := PackedFloat32Array()
    var width := right-left+3
    if tool == 2:
        source.resize(width*(bottom-top+3))
        for z in range(top-1,bottom+2):
            for x in range(left-1,right+2):
                var k := (z+Ground.HALF+Ground.MARGIN)*Ground.SIDE+x+Ground.HALF+Ground.MARGIN
                source[(z-top+1)*width+x-left+1] = land.grid_point(k).y
    var changes := {}
    for z in range(top,bottom+1):
        for x in range(left,right+1):
            var distance := Vector2(x-point.x, z-point.z).length()
            if distance >= radius: continue
            var weight := 1.0-smoothstep(0.0, radius, distance)
            var k := (z+Ground.HALF+Ground.MARGIN)*Ground.SIDE+x+Ground.HALF+Ground.MARGIN
            var previous := land.grid_point(k).y
            var value := previous
            if tool == 0: value += amount*weight
            elif tool == 1: value -= amount*weight
            else:
                var target := _flatten
                if tool == 2:
                    target = 0.0
                    for dz in range(-1, 2):
                        for dx in range(-1, 2): target += source[(z-top+1+dz)*width+x-left+1+dx]
                    target /= 9.0
                value = lerpf(value, target, 1.0-exp(-amount*weight))
            value = clampf(value, MIN_HEIGHT, MAX_HEIGHT)
            # Compare at storage precision to avoid phantom edits.
            value = PackedFloat32Array([value])[0]
            if value == previous: continue
            if not _before.has(k): _before[k] = previous
            var was_changed: bool = previous != _before[k]
            var is_changed: bool = value != _before[k]
            if was_changed != is_changed: _changed_count += 1 if is_changed else -1
            changes[k] = value
    if changes.is_empty(): return
    land.edit_grid_heights(changes)
    land.refresh_terrain(true)

func _stroke_changed() -> bool:
    return _changed_count > 0

func end_stroke() -> bool:
    _painting = false
    var before := {}
    var after := {}
    for k: int in _before:
        var value := land.grid_point(k).y
        if value != _before[k]:
            before[k] = _before[k]
            after[k] = value
    _before.clear()
    _changed_count = 0
    if before.is_empty(): return false
    _history.resize(_cursor)
    _serial += 1
    _history.append({"before": before, "after": after, "from": _state, "to": _serial})
    _state = _serial
    if _history.size() > HISTORY_LIMIT: _history.pop_front()
    _cursor = _history.size()
    return true

func undo() -> bool:
    end_stroke()
    if _cursor == 0: return false
    _cursor -= 1
    var entry := _history[_cursor]
    land.edit_grid_heights(entry.before)
    land.refresh_terrain(true)
    _state = entry.from
    return true

func redo() -> bool:
    end_stroke()
    if _cursor == _history.size(): return false
    var entry := _history[_cursor]
    land.edit_grid_heights(entry.after)
    land.refresh_terrain(true)
    _state = entry.to
    _cursor += 1
    return true

# Call after generation. An in-progress edit becomes the clean base.
func reset_history() -> void:
    _painting = false
    _before.clear()
    _changed_count = 0
    _history.clear()
    _cursor = 0
    _serial += 1
    _state = _serial
    _saved_state = _state

func _recipe(value: Variant) -> Dictionary:
    if not value is Dictionary or value.is_empty(): return {}
    var result: Dictionary = RecipePanel.DEFAULTS.merged(RecipePanel.ADVANCED).merged(RecipePanel.MIX_DEFAULTS)
    result["version"] = 2
    for key in value:
        if not BOUNDS.has(key): return {}
        result[key] = value[key]
    for key in result:
        var n: Variant = result[key]
        var bounds: Array = BOUNDS[key]
        if not _number(n) or floorf(n) != n or n < bounds[0] or n > bounds[1]: return {}
        result[key] = int(n)
    if (result.forest_width-64) % 16 != 0: return {}
    if result.version == 1 and result.terrain > Ground.Terrain.ISLANDS: return {}
    return result

func _number(value: Variant) -> bool:
    return (value is int or value is float) and is_finite(float(value))

func _numbers(value: Variant, length: int, low: float, high: float) -> bool:
    if not value is Array and not value is PackedFloat32Array: return false
    if value.size() != length: return false
    for n in value:
        if not _number(n) or n < low or n > high: return false
    return true

func _validated(data: Variant) -> Dictionary:
    if not data is Dictionary or data.size() != 8: return {}
    if data.get("format") != FORMAT or not _number(data.get("version")) or data.version != VERSION: return {}
    if not _number(data.get("side")) or data.side != Ground.SIDE: return {}
    var recipe := _recipe(data.get("recipe"))
    if recipe.is_empty(): return {}
    if not _number(data.get("water_level")) or absf(data.water_level) > 3: return {}
    # Rim samples remain untouched by brushes and have wider storage bounds.
    if not _numbers(data.get("heights"), Ground.SIDE*Ground.SIDE, -4096.0, 4096.0): return {}
    if not _numbers(data.get("water_rows"), Ground.SIDE, -4096.0, 4096.0): return {}
    var water: Variant = data.get("water_grid")
    if not water is Array and not water is PackedFloat32Array: return {}
    if not _numbers(water, 0 if water.is_empty() else Ground.SIDE*Ground.SIDE, -4096.0, 4096.0): return {}
    for j in range(Ground.MARGIN, Ground.SIDE-Ground.MARGIN):
        for i in range(Ground.MARGIN, Ground.SIDE-Ground.MARGIN):
            var n: float = data.heights[j*Ground.SIDE+i]
            if n < MIN_HEIGHT or n > MAX_HEIGHT: return {}
    return {"format": FORMAT, "version": VERSION, "side": Ground.SIDE,
        "recipe": recipe, "heights": PackedFloat32Array(data.heights),
        "water_level": float(data.water_level), "water_rows": PackedFloat32Array(data.water_rows),
        "water_grid": PackedFloat32Array(water)}

func save_map(path: String, recipe: Dictionary) -> bool:
    end_stroke()
    var data := _validated({"format": FORMAT, "version": VERSION, "side": Ground.SIDE,
        "recipe": recipe, "heights": land.get_grid_heights(), "water_level": land.water_level,
        "water_rows": land._water_rows, "water_grid": land._water_grid})
    if data.is_empty(): return false
    for key in ["heights", "water_rows", "water_grid"]: data[key] = Array(data[key])
    var text := JSON.stringify(data, "", true, true)
    if text.to_utf8_buffer().size() > MAX_BYTES: return false
    var destination := ProjectSettings.globalize_path(path)
    var temporary := destination+".tmp-"+str(OS.get_process_id())+"-"+str(Time.get_ticks_usec())
    var file := FileAccess.open(temporary, FileAccess.WRITE)
    if not file: return false
    var stored := file.store_string(text)
    file.flush()
    var error := file.get_error()
    file.close()
    if not stored or error != OK:
        DirAccess.remove_absolute(temporary)
        return false
    # Same-directory rename; never delete the previous map as a fallback.
    if DirAccess.rename_absolute(temporary, destination) != OK:
        DirAccess.remove_absolute(temporary)
        return false
    _saved_state = _state
    return true

func read_map(path: String) -> Dictionary:
    var file := FileAccess.open(path, FileAccess.READ)
    if not file or file.get_length() > MAX_BYTES: return {}
    var text := file.get_as_text()
    var error := file.get_error()
    file.close()
    if error != OK: return {}
    var json := JSON.new()
    if json.parse(text) != OK: return {}
    return _validated(json.data)

# Parent builds land from data.recipe first. Revalidate to protect direct callers.
func apply_map(data: Dictionary) -> void:
    var valid := _validated(data)
    if valid.is_empty(): return
    land.restore_grid(valid.heights, valid.water_level, valid.water_rows, valid.water_grid)
    reset_history()

# Clip to the central square and traverse metre cells in ray order (grid DDA).
# Exact triangle tests match the NW-SE diagonal used by Ground._surface().
func raycast(origin: Vector3, direction: Vector3) -> Variant:
    if not origin.is_finite() or not direction.is_finite() or direction.length_squared() == 0: return null
    var ray := direction.normalized()
    var enter := 0.0
    var leave := INF
    for axis in [0, 2]:
        if ray[axis] == 0:
            if absf(origin[axis]) > Ground.HALF: return null
        else:
            var a: float = (-Ground.HALF-origin[axis])/ray[axis]
            var b: float = (Ground.HALF-origin[axis])/ray[axis]
            enter = maxf(enter, minf(a, b))
            leave = minf(leave, maxf(a, b))
    if enter > leave: return null
    var start := origin+ray*enter
    var x := clampi(floori(start.x), -Ground.HALF, Ground.HALF-1)
    var z := clampi(floori(start.z), -Ground.HALF, Ground.HALF-1)
    var sx := int(signf(ray.x))
    var sz := int(signf(ray.z))
    var tx := INF if sx == 0 else (x+(1 if sx > 0 else 0)-origin.x)/ray.x
    var tz := INF if sz == 0 else (z+(1 if sz > 0 else 0)-origin.z)/ray.z
    var dx := INF if sx == 0 else absf(1.0/ray.x)
    var dz := INF if sz == 0 else absf(1.0/ray.z)
    for step in 2*Ground.HALF*2+4:
        var k := (z+Ground.HALF+Ground.MARGIN)*Ground.SIDE+x+Ground.HALF+Ground.MARGIN
        var a := land.grid_point(k)
        var b := land.grid_point(k+1)
        var c := land.grid_point(k+Ground.SIDE+1)
        var d := land.grid_point(k+Ground.SIDE)
        var best: Variant = null
        var distance := INF
        for triangle in [[a,b,c], [a,c,d]]:
            var hit: Variant = Geometry3D.ray_intersects_triangle(origin, ray, triangle[0], triangle[1], triangle[2])
            if hit != null:
                var t: float = (hit-origin).dot(ray)
                if t >= enter-0.0001 and t <= leave+0.0001 and t < distance:
                    best = hit
                    distance = t
        if best != null: return best
        var next := minf(tx, tz)
        if next > leave or is_inf(next): return null
        if tx <= next:
            x += sx
            tx += dx
        if tz <= next:
            z += sz
            tz += dz
        if x < -Ground.HALF or x >= Ground.HALF or z < -Ground.HALF or z >= Ground.HALF: return null
    return null
