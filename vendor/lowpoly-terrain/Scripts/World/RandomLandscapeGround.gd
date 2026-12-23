extends Node3D

const HALF := 64
const MARGIN := 28
const SIDE := 2 * (HALF + MARGIN) + 1
const WATER := preload("res://Shaders/Water/RandomLandscapeWater.gdshader")
# Keep the original four palettes and their continuous mix at recipe indices 0–4.
enum Biome { MEADOW, AUTUMN, SNOW, WETLAND, MIXED, TAIGA, CHERRY, JUNGLE, DESERT, PALMS, SAVANNA, NATURAL }
const BIOMES := ["草甸", "秋林", "雪地", "湿地", "混合生态", "针叶林", "樱花林", "热带雨林", "荒漠", "椰林海岸", "稀树草原", "自然分区"]
const ZONES := [Vector4(1,0,0,0), Vector4(0,1,0,0), Vector4(0,0,1,0), Vector4(0,0,0,1)]
const PALETTES := {
    Biome.TAIGA: [Color("284c43"), Color("79924c")],
    Biome.CHERRY: [Color("73954e"), Color("e9abb2")],
    Biome.JUNGLE: [Color("134d39"), Color("75a633")],
    Biome.DESERT: [Color("b5683d"), Color("f5d18b")],
    Biome.PALMS: [Color("67a54d"), Color("d6d875")],
    Biome.SAVANNA: [Color("986435"), Color("e5c856")]
}

# Terrain indices are persisted in recipe files. Append new types at the end.
const Mixed = preload("res://Scripts/World/MixedLandscape.gd")
const World = preload("res://Scripts/World/NaturalWorld.gd")
enum Terrain { PLAIN, HILLS, MOUNTAINS, CANYON, ISLANDS, PLATEAU, VOLCANO, KARST, FJORD, DELTA, DUNES, MIXED, WORLD }
const TERRAINS := ["平原", "丘陵", "山脉", "峡谷", "群岛", "台地", "火山", "峰林", "峡湾", "三角洲", "沙丘", "混合地貌", "自然世界"]
enum Shape {
    OPEN, LAKES, FORK, RIVER, CAPE, PEAK, RING, SPINE, MESA, ISLES, ATOLL, LEGACY,
    STEPS, TABLE, BUTTES, CALDERA, TWIN, BREACH, TOWERS, STONE_GATES, SINKHOLES,
    INLET, TWIN_INLET, SOUND, FAN, BRAIDS, ESTUARY, WAVES, CRESCENT, OASIS,
    LAKE_RUN, CONFLUENCE, MOUTH, WORLD_COAST, WORLD_BASIN, WORLD_ISLAND
}
const NAMES := [
    "开阔旱地", "多湖盆地", "分叉河谷", "曲流河湾", "沿海半岛", "独立山峰", "环形山脉", "长脊山岭", "孤台峡谷", "破碎群岛", "环礁泻湖", "经典布局",
    "阶梯高原", "孤顶方山", "断裂台群", "火口天池", "双生火山", "缺口火山岛", "孤峰石林", "夹江峰丛", "天坑洼地",
    "深水长湾", "双岬分湾", "冰蚀海峡", "扇形河口", "辫状沙洲", "潮汐河口", "风成沙脊", "新月沙丘", "绿洲沙海", "单河穿湖", "双源汇流", "河口分汊", "山海长岸", "内陆湖盆", "山地大岛"
]
const LAYOUTS := [
    [Shape.OPEN, Shape.LAKES, Shape.FORK, Shape.RIVER, Shape.CAPE],
    [Shape.LAKES, Shape.OPEN, Shape.CAPE, Shape.FORK, Shape.RING],
    [Shape.SPINE, Shape.FORK, Shape.RING, Shape.PEAK, Shape.LAKES],
    [Shape.MESA, Shape.RIVER, Shape.LAKES, Shape.FORK, Shape.RING],
    [Shape.ATOLL, Shape.CAPE, Shape.ISLES],
    [Shape.STEPS, Shape.TABLE, Shape.BUTTES],
    [Shape.CALDERA, Shape.TWIN, Shape.BREACH],
    [Shape.TOWERS, Shape.STONE_GATES, Shape.SINKHOLES],
    [Shape.INLET, Shape.TWIN_INLET, Shape.SOUND],
    [Shape.FAN, Shape.BRAIDS, Shape.ESTUARY],
    [Shape.WAVES, Shape.CRESCENT, Shape.OASIS],
    [Shape.LAKE_RUN, Shape.CONFLUENCE, Shape.MOUTH],
    [Shape.WORLD_COAST, Shape.WORLD_BASIN, Shape.WORLD_ISLAND]
]

static func layout_for(terrain: int, terrain_seed: int) -> int:
    var options: Array = LAYOUTS[terrain]
    return options[terrain_seed % options.size()]

var layout: int = Shape.LEGACY
var _origin := Vector2.ZERO
var _span := 0.0
var _stretch := 1.0
var _basins: Array[Vector3] = []
var heights := PackedFloat32Array()
var water_level := 0.0
const Crossing = preload("res://Scripts/Structures/LandscapeCrossing.gd")
var crossing: Crossing
var mixed: Mixed
var _water_rows := PackedFloat32Array()
const Hydrology = preload("res://Scripts/World/WorldHydrology.gd")
var _water_grid := PackedFloat32Array()

var _terrain := 1
var _biome := 4
var _relief := 1.0
var _noise := FastNoiseLite.new()
var _across := Vector2.RIGHT
var _north := Vector2.UP
var _phase := 0.0
var _bend := 0.0
var _lake := 0.0
var _axis := PackedFloat32Array()
var _grid := PackedVector3Array()
var _ground: MeshInstance3D
var _water: MeshInstance3D
# One unindexed surface keeps each triangle's flat normal independent. Grid-space
# colors/UVs are cached; edits upload contiguous cell runs without extra draws.
const CELL_CORNERS := [-SIDE-1,-SIDE,0,-SIDE-1,0,-1]
var _surface_colors := PackedInt32Array()
var _surface_levels := PackedFloat32Array()
var _surface_level_bits := PackedInt32Array()
var _dirty_samples := Rect2i()

func build(recipe: Dictionary) -> void:
    _terrain = clampi(recipe.get("terrain", 1), 0, TERRAINS.size()-1)
    _biome = clampi(recipe.get("biome", 4), 0, BIOMES.size()-1)
    _relief = clampi(recipe.get("relief", 100), 30, 180) * 0.01
    water_level = clampi(recipe.get("water", 0), -3, 3)
    var rng := RandomNumberGenerator.new()
    rng.seed = clampi(recipe.get("seed", 1), 1, 999999)
    _noise.seed = rng.seed
    _noise.frequency = 0.019
    _noise.fractal_octaves = 3
    _noise.fractal_gain = 0.42
    _across = Vector2.from_angle(rng.randf_range(0, TAU))
    _north = Vector2.from_angle(rng.randf_range(0, TAU))
    _phase = rng.randf_range(0, TAU)
    _bend = rng.randf_range(-17, 17)
    _lake = rng.randf_range(-36, 36)
    var classic: bool = recipe.get("version", 2)==1 and _terrain<=Terrain.ISLANDS
    layout = Shape.LEGACY if classic else layout_for(_terrain, rng.seed)
    _origin = Vector2(_bend, _lake * 0.43)
    _span = rng.randf_range(29, 44)
    _stretch = rng.randf_range(0.73, 1.28)
    _basins.clear()
    var count := rng.randi_range(2, 4)
    for i in count:
        var angle := i * TAU / count + _phase + rng.randf_range(-0.22, 0.22)
        var center := Vector2.from_angle(angle) * rng.randf_range(25, 37)
        _basins.append(Vector3(center.x, center.y, rng.randf_range(10, 19)))

    mixed = Mixed.new(recipe,layout==Shape.CONFLUENCE,layout==Shape.MOUTH) if _terrain==Terrain.MIXED else null
    var world: World
    if _terrain==Terrain.WORLD:
        world = World.new(rng.seed,layout-Shape.WORLD_COAST,recipe.ca_steps,recipe.warp)
    _water_rows.resize(SIDE)
    var roughness := float(recipe.get("roughness",0)) * 0.019
    # Keep the central 129 x 129 samples at metre spacing. Stretch only the outer rows.
    _axis.clear()
    for i in range(-HALF - MARGIN, HALF + MARGIN + 1):
        var extra := maxi(0, absi(i) - HALF)
        _axis.append(i + signi(i) * extra * extra * 0.20)
    heights.clear()
    _grid.resize(SIDE * SIDE)
    for j in SIDE:
        var z := _axis[j]
        _water_rows[j] = mixed.level(z) if mixed else 0.0
        for i in SIDE:
            var x := _axis[i]
            var detail := roughness * _noise.get_noise_2d(6.0*x, 6.0*z) if roughness>0 else 0.0
            var pos := Vector2(x,z)
            var p := Vector3(x,0,z)
            if mixed: p.y = mixed.elevation(pos,detail)
            elif world: p.y = world.elevation(pos,_relief)+detail
            else:
                p.y = _elevation(pos)
                p.y += detail
            _grid[j * SIDE + i] = p
    _water_grid.clear()
    if world and (recipe.get("runoff",0)>0 or recipe.get("thermal",0)>0):
        var drainage := Hydrology.new()
        drainage.build(_grid,SIDE,water_level,recipe.get("runoff",0),recipe.get("thermal",0))
        _water_grid = drainage.surface
    for j in range(MARGIN,SIDE-MARGIN):
        for i in range(MARGIN,SIDE-MARGIN):
            heights.append(_grid[j*SIDE+i].y)

    if crossing:
        crossing.free()
        crossing = null
    if mixed and recipe.get("crossing",0)==1:
        crossing = Crossing.new()
        if crossing.build(self): add_child(crossing)
        else:
            crossing.free()
            crossing = null
    if not is_instance_valid(_ground):
        _ground = MeshInstance3D.new()
        _ground.name = "Ground"
        var soil := StandardMaterial3D.new()
        soil.vertex_color_use_as_albedo = true
        soil.roughness = 1.0
        _ground.material_override = soil
        add_child(_ground)
        _water = MeshInstance3D.new()
        _water.name = "Water"
        var liquid := ShaderMaterial.new()
        liquid.shader = WATER
        _water.material_override = liquid
        _water.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
        add_child(_water)
    _ground.mesh = _surface()
    # UV.x stores the local surface offset above sea level on the same triangles.
    _water.mesh = _ground.mesh
    (_water.material_override as ShaderMaterial).set_shader_parameter("level", water_level)

func set_sky(tint: Color) -> void:
    (_water.material_override as ShaderMaterial).set_shader_parameter("sky_tint", tint)

func local_water(p: Vector3) -> float:
    if not _water_grid.is_empty(): return _sample(p.x,p.z,true)
    return water_at(p.z)

func water_at(z: float) -> float:
    if not _water_grid.is_empty(): return _sample(0,z,true)
    if not mixed: return water_level
    var j := clampi(_axis.bsearch(z)-1,0,SIDE-2)
    var t := clampf(inverse_lerp(_axis[j],_axis[j+1],z),0,1)
    return water_level + lerpf(_water_rows[j],_water_rows[j+1],t)

func site(x: float, z: float) -> Vector3:
    return Vector3(x,_sample(x,z,false),z)

func _sample(x: float, z: float, water: bool) -> float:
    var i := clampi(_axis.bsearch(x) - 1, 0, SIDE - 2)
    var j := clampi(_axis.bsearch(z) - 1, 0, SIDE - 2)
    var u := clampf(inverse_lerp(_axis[i], _axis[i + 1], x), 0, 1)
    var v := clampf(inverse_lerp(_axis[j], _axis[j + 1], z), 0, 1)
    var k := j * SIDE + i
    # Barycentric weights on the same NW-SE diagonal as _surface(), including the rim.
    var corner := k + (1 if u > v else SIDE)
    if water:
        return _water_grid[k]*(1.0-maxf(u,v)) + _water_grid[k+SIDE+1]*minf(u,v) + _water_grid[corner]*absf(u-v)
    return _grid[k].y*(1.0-maxf(u,v)) + _grid[k+SIDE+1].y*minf(u,v) + _grid[corner].y*absf(u-v)

func zone(p: Vector3) -> int:
    if _biome==Biome.MIXED: return _weights(p).max_axis_index()
    if _biome!=Biome.NATURAL: return _biome
    var pos := Vector2(p.x,p.z)
    var climate := _noise.get_noise_2dv(pos*0.64 + Vector2(-241,74))
    var moisture := _noise.get_noise_2dv(pos*0.81 + Vector2(46,617))
    var shore := p.y-local_water(p)
    var altitude := p.y+6.0*climate
    if altitude>26: return Biome.SNOW
    if altitude>14: return Biome.TAIGA
    if shore<1.65:
        if _terrain in [Terrain.ISLANDS,Terrain.DUNES] or (mixed and p.z>mixed.cuts[3]-9):
            return Biome.PALMS
        return Biome.WETLAND
    if _terrain==Terrain.DUNES or moisture< -0.48: return Biome.DESERT
    if moisture< -0.22: return Biome.SAVANNA
    if moisture>0.24: return Biome.JUNGLE
    if climate>0.27: return Biome.AUTUMN
    if climate< -0.29: return Biome.CHERRY
    return Biome.MEADOW

# Work in a seeded local frame. Negative distances carve water; positive ones
# leave room for the selected terrain's relief without tying it to a river.
func _shore(q: Vector2, field: float, folds: float) -> float:
    var irregular := 6.0 * field + 3.0 * folds
    match layout:
        Shape.LAKES:
            var nearest := INF
            for lake in _basins:
                nearest = minf(nearest, q.distance_to(Vector2(lake.x,lake.y)) - lake.z)
            return nearest + irregular
        Shape.FORK, Shape.RIVER:
            var bend := sin(q.y * 2.1 / _span + _phase) * _span * 0.28
            var x := q.x - bend + irregular
            var width := 5.8 + 1.7 * cos(q.y * 0.09 + _phase)
            if layout == Shape.FORK:
                var offset := maxf(q.y, 0.0) * _stretch * 0.57
                return absf(absf(x) - offset) - width * (1.0 - 0.25 * smoothstep(0, 25, q.y))
            return absf(x) - width - _span * 0.36 * (1.0 - smoothstep(0, _span, absf(q.y - _lake)))
        Shape.CAPE:
            var tongue := 1.0 - smoothstep(4, _span, absf(q.y + 0.7 * irregular))
            return q.x + 1.8 * irregular + 54.0 * tongue - 14.0
        Shape.RING:
            return q.length() - _span * 0.56 + irregular
        Shape.MESA:
            return absf(q.length() - _span + irregular) - 4.0
        Shape.ISLES:
            return (field + 0.36 * folds + 0.06 - 0.53 * smoothstep(54, 96, q.length())) * 35.0
        Shape.ATOLL:
            return 12.0 - absf(q.length() - _span + irregular) + 14.0 * field + 5.0 * folds
    return 64.0

func _plateau(q: Vector2, field: float, folds: float) -> float:
    var edge := q.x * 0.65 + 11.0 * sin(q.y * 0.054 + _phase)
    if layout == Shape.TABLE:
        edge = _span - maxf(absf(q.x), absf(q.y)*0.86)
    elif layout == Shape.BUTTES:
        edge = -1000.0
        for mesa in _basins:
            var offset := (q - Vector2(mesa.x,mesa.y)).abs()
            edge = maxf(edge, 1.6*mesa.z - maxf(offset.x,offset.y) - 0.24*offset.length())
    edge += 13.0*field + 4.0*folds
    var steps := smoothstep(-14,-11,edge) + smoothstep(-2,1,edge) + smoothstep(10,13,edge)
    return 2.8 + _relief*(steps*7.6 + 2.4*field + 0.75*folds) - 6.0*smoothstep(22,42,-edge)

func _volcano(q: Vector2, field: float, folds: float) -> float:
    var radius := _span*0.46
    var r := q.length()
    if layout == Shape.TWIN:
        radius *= 0.62
        r = minf(q.distance_to(Vector2(-23,-7)),q.distance_to(Vector2(21,10))*1.15)
    r += 3.0*field + 1.7*folds
    var apron := 1.0 - smoothstep(radius, radius*4.1, r)
    var rim := 1.0 - smoothstep(0,radius*1.7,absf(r-radius))
    var height := 2.0 + _relief*(apron*(7.0+5.0*field) + rim*(23.0+4.0*folds) + field*3.0)
    if layout == Shape.BREACH:
        height -= 8.0*smoothstep(32,61,r)
        var gap := smoothstep(0,12,q.x)*(1.0-smoothstep(4,14,absf(q.y+5*field)))
        height = lerpf(height,-4.0,gap)
    var floor_y := 7.0*_relief if layout == Shape.TWIN else -4.0
    return lerpf(floor_y,height,smoothstep(radius*0.59,radius*1.04,r))

func _karst(q: Vector2, field: float, folds: float) -> float:
    var pillars := _noise.get_noise_2dv(q*2.1 + Vector2(31,97)) + 0.24*field
    var stone := smoothstep(0.04,0.53,pillars)
    if layout == Shape.SINKHOLES:
        return -4.0 + smoothstep(-0.34,0.03,pillars)*(8.0+_relief*(9.0+9.0*stone+2.0*folds))
    var ground := 2.7 + _relief*(stone*(24.0+11.0*field) + 2.0*folds + 2.0*field)
    if layout == Shape.STONE_GATES:
        var river := absf(q.x + 9*sin(q.y*0.067+_phase) + 4*field)
        return lerpf(-3.6,ground,smoothstep(5,15,river))
    return ground

func _fjord(q: Vector2, field: float, folds: float, ridge: float) -> float:
    var axis := q.x + 7.0*sin(q.y*0.069+_phase) + 6.0*field
    var channel := absf(axis) - 10.0 - 2.0*folds
    if layout == Shape.TWIN_INLET:
        channel = absf(absf(axis) - 22.0*smoothstep(-28,17,q.y)) - 7.5 - 3.0*folds
    if layout != Shape.SOUND:
        channel = maxf(channel, q.y-_span+field*5.0)
        channel = minf(channel, q.y+46.0+field*14.0)
    else:
        channel -= 10.0*(1.0-smoothstep(0,32,absf(q.y)))
    var walls := smoothstep(0,12,channel)*(16.0+17.0*ridge+7.0*folds)
    return -5.0 + 8.0*smoothstep(-6,3,channel) + _relief*walls*(1.0-0.66*smoothstep(19,58,channel))

func _delta(q: Vector2, field: float, folds: float) -> float:
    var x := q.x + 9.0*field + 4.0*folds + sin(q.y*0.09 + _phase)*5.0
    var sea := q.y + 48.0 + 15.0*field
    var split := 37.0*smoothstep(-62,23,-q.y)
    var channels := minf(absf(x),absf(absf(x)-split)) - 3.8
    if layout == Shape.BRAIDS:
        var braid := 19.0*sin(q.y*0.082 + _phase)
        channels = minf(absf(absf(x)-absf(braid)),absf(absf(x)-32.0-0.44*braid)) - 3.0
        sea += 34.0
    elif layout == Shape.ESTUARY:
        channels = absf(x) - 5.0 - split
        channels = maxf(channels, 12.0 - Vector2(x*0.95,(q.y+29)*0.57).length() + 5.0*field)
    var bank := minf(sea,channels)
    return lerpf(-3.6,2.7,smoothstep(-4,5,bank)) + _relief*(1.8*field+0.85*folds)

func _dunes(q: Vector2, field: float, folds: float) -> float:
    var drift := q.x + 7.0*field + 2.6*folds
    var wave := drift + 4.0*sin(q.y*0.055 + _phase)
    var envelope := 1.0
    if layout == Shape.CRESCENT:
        wave += 10.0*cos(q.y*0.17 + _phase)
        envelope = 0.18 + 0.82*smoothstep(-0.6,0.9,cos(q.y*0.17 + _phase))
    var crest := pow(0.5+0.5*cos(wave*10.0/_span),1.8)
    var h := 2.8 + _relief*(crest*envelope*(6.5+3.0*field) + 2.3*field)
    if layout == Shape.OASIS:
        h = lerpf(-3.8,h,smoothstep(10,31,Vector2(q.x,q.y*0.73).length()+6*field))
    return h

func _elevation(p: Vector2) -> float:
    var field := _noise.get_noise_2dv(p + Vector2(183, -91))
    var folds := _noise.get_noise_2dv(p * 2.3)
    var r := p.length()
    if layout == Shape.LEGACY: return _legacy_elevation(p, field, folds, r)
    var q := Vector2(_across.dot(p), _across.cross(p)) - _origin
    q.y *= _stretch
    var d := _shore(q, field, folds)
    var h := lerpf(-4.4, 4.2, smoothstep(-8, 9, d)) + 0.46 * folds
    var ridge := 1.0 - absf(_noise.get_noise_2dv(p * 0.69 + Vector2(77, 351)))
    var rise := 3.1 * field + folds
    match _terrain:
        1:
            rise = 4.0 + 11.0 * field + 2.3 * folds
        2:
            rise += 2.0 + 23.0 * ridge * ridge * smoothstep(4, 42, d)
            if layout == Shape.PEAK:
                var radius := (q + Vector2(field,folds) * 7.0).length()
                rise = 1.5 + 4.0 * field + (1.0 - smoothstep(0, _span * 1.38, radius)) * (31.0 + 12.0 * ridge)
            elif layout == Shape.SPINE:
                var axis := q.x + 11.0 * sin(q.y * 0.05 + _phase) + 9.0 * folds
                rise = 2.0 + 6.0 * field + (1.0 - smoothstep(0, _span, absf(axis))) * (14.0 + 23.0 * ridge)
        3:
            var wall := d + 5.0 * field + 2.0 * folds
            rise += 9.0 * smoothstep(5, 10, wall) + 11.0 * smoothstep(14, 19, wall)
        4:
            rise = 1.0 + 14.0 * maxf(0, field) + 3.0 * folds
        Terrain.PLATEAU: h = _plateau(q, field, folds)
        Terrain.VOLCANO: h = _volcano(q, field, folds)
        Terrain.KARST: h = _karst(q, field, folds)
        Terrain.FJORD: h = _fjord(q, field, folds, ridge)
        Terrain.DELTA: h = _delta(q, field, folds)
        Terrain.DUNES: h = _dunes(q, field, folds)
    if layout == Shape.RING:
        var crest := absf(q.length() - _span + field * 9.0)
        rise = 1.7 + field * 5.0 + (1.0 - smoothstep(0, 22, crest)) * (14.0 + 19.0 * ridge) * (0.55 if _terrain==1 else 1.0)
    if _terrain<=Terrain.ISLANDS:
        h += _relief * rise * smoothstep(0, 14, d)
    # Leave an open horizon on the seaward side instead of enclosing every map.
    var horizon := 4.0 + (32.0 * ridge * ridge + 18.0 * field) * smoothstep(-0.8, 0.5, _north.dot(p.normalized()))
    if _terrain==Terrain.ISLANDS or layout==Shape.BREACH: horizon = -5.0
    elif _terrain==Terrain.DELTA: horizon = lerpf(-4.0, 3.0+field, smoothstep(-45,30,q.y))
    elif _terrain==Terrain.FJORD: horizon = lerpf(-5.0, horizon, smoothstep(-100,-38,q.y))
    elif _terrain==Terrain.DUNES: horizon = 4.0 + 3.0*field + 2.0*folds
    elif layout==Shape.CAPE: horizon = lerpf(-5.0, horizon, smoothstep(-15, 15, q.x))
    elif _terrain==0: horizon *= 0.32
    h = lerpf(h, horizon, smoothstep(94, 196, r + 13.0 * field))
    return h if h < 38.0 else 50.0 - 12.0 * exp((38.0 - h) / 12.0)

# Unversioned recipes saved before structural layouts used these exact equations.
func _legacy_elevation(p: Vector2, field: float, folds: float, r: float) -> float:
    var h: float
    if _terrain == 4:
        var coast := field + 0.36 * folds + 0.055 - 0.43 * smoothstep(54, 99, r)
        h = -4.0 + 8.0 * smoothstep(-0.22, 0.19, coast)
        h += _relief * (22.0 * maxf(0, coast - 0.17) + folds)
    else:
        var t := _across.cross(p)
        var center := _bend + 11.0 * sin(t * 0.052 + _phase) + 4.2 * sin(t * 0.109 - _phase)
        var pool := 1.0 - smoothstep(1, 32, absf(t - _lake))
        var width := 6.4 + 2.1 * cos(t * 0.083 + _phase) + 12.0 * pool
        if _terrain == 3:
            width = 4.5 + 2.6 * pool
        var d := absf(_across.dot(p) - center + field * 6.0) - width - 3.5 * folds
        # A stable floodplain leaves dry planting ground even at low relief.
        h = 4.1 * (2.0 * smoothstep(-9, 9, d) - 1.0) + 0.48 * folds
        var rise := 0.0
        match _terrain:
            0:
                rise = 3.3 * field + 0.95 * folds
            1:
                rise = 3.8 + 12.0 * field + 2.8 * folds
            2:
                var crest := 1.0 - absf(_noise.get_noise_2dv(p * 0.76 + Vector2(77, 351)))
                rise = 2.4 + 4.5 * field + 2.0 * folds
                rise += smoothstep(10, 47, d) * crest * crest * (21.0 + 19.0 * field)
            3:
                var wall := d + 5.0 * field + 2.0 * folds
                rise = 8.0 * smoothstep(6, 11, wall) + 11.0 * smoothstep(14, 19, wall)
                rise += 5.0 * field + 1.4 * folds
        h += _relief * rise * smoothstep(0, 22, d)

    var far_land := smoothstep(91, 205, r + 21.0 * field)
    var ridge := 1.0 - absf(_noise.get_noise_2dv(p * 0.55))
    var horizon := 5.0 + 28.0 * ridge * ridge + 19.0 * field + 6.0 * folds
    if _terrain == 4:
        horizon -= 24.0
    h = lerpf(h, horizon, far_land)
    return h if h < 38.0 else 50.0 - 12.0 * exp((38.0 - h) / 12.0)

func _weights(p: Vector3) -> Vector4:
    var pos := Vector2(p.x, p.z)
    var climate := _noise.get_noise_2dv(pos * 0.68 + Vector2(-241, 74))
    var moisture := _noise.get_noise_2dv(pos * 0.87 + Vector2(46, 617))
    var wet := 1.0 - smoothstep(0.55, 3.0, p.y - local_water(p) - 3.8 * moisture)
    var snow := smoothstep(14, 20, p.y * 0.86 + _north.dot(pos) * 0.25 + 10.0 * climate)
    var autumn := smoothstep(-0.12, 0.13, climate - 0.004 * _north.cross(pos))
    var dry := (1.0 - wet) * (1.0 - snow)
    return Vector4(dry * (1.0 - autumn), dry * autumn, snow * (1.0 - wet), wet)

func _tint(p: Vector3, slope: float) -> Color:
    var pos := Vector2(p.x, p.z)
    var patch := _noise.get_noise_2dv(pos * 2.8) + 0.38 * _noise.get_noise_2dv(pos * 8.0)
    var light := clampf(0.5 + 0.85 * patch, 0, 1)
    var region := zone(p) if _biome==Biome.NATURAL else _biome
    var w := Vector4.ZERO
    if region==Biome.MIXED: w = _weights(p)
    elif region<Biome.MIXED: w = ZONES[region]
    var color := Color("4a822c").lerp(Color("b4c952"), light) * w.x
    color += Color("a4572c").lerp(Color("efbb55"), light) * w.y
    color += Color("afc9e3").lerp(Color("fffdf3"), light) * w.z
    color += Color("387354").lerp(Color("a6b64e"), light) * w.w
    if PALETTES.has(region):
        var palette: Array = PALETTES[region]
        color = palette[0].lerp(palette[1],light)
    var stone := Color("55566c").lerp(Color("aa9a88"), light)
    if region==Biome.DESERT: stone = Color("a55e40").lerp(Color("dbac75"),light)
    if _terrain == Terrain.DUNES:
        var sand := Color("cf8852").lerp(Color("f9d995"), light)
        color = color.lerp(sand, (1.0-w.z)*smoothstep(0.3,3.0,p.y-water_level)*0.92)
        stone = sand.darkened(0.14)
    elif _terrain == Terrain.VOLCANO:
        stone = Color("433945").lerp(Color("846158"), light)
        color = color.lerp(stone, smoothstep(6,24,p.y)*(1.0-w.z))
    elif _terrain in [Terrain.CANYON, Terrain.PLATEAU]:
        var seam := sin(p.y * 1.9 + patch * 1.7)
        stone = Color("985344").lerp(Color("e7ac70"), 0.64 * light + 0.18 * (1.0 + seam))
    color = color.lerp(stone, smoothstep(0.55, 1.15, slope + patch * 0.16))
    var bank := Color("dfbd80").lerp(Color("857954"), w.w).lerp(Color("b2c8d4"), w.z)
    var depth := local_water(p) - p.y
    if region==Biome.PALMS:
        bank = Color("ffe3a6")
        color = color.lerp(bank,1.0-smoothstep(0.65,3.1,-depth+patch))
    color = color.lerp(bank, 1.0 - smoothstep(0.02, 0.95, -depth + patch * 0.32))
    color = color.lerp(Color("426e69"), smoothstep(0.0, 2.5, depth))
    if crossing and depth<0:
        var path := 1.0-smoothstep(-0.45,0.55,crossing.clearance(p)+patch*0.24)
        color = color.lerp(Color("dfad70"),path)
    return color.lerp(Color("a0bad0"), 0.82 * smoothstep(82, 244, pos.length()))

func _surface() -> ArrayMesh:
    var st := SurfaceTool.new()
    st.begin(Mesh.PRIMITIVE_TRIANGLES)
    st.set_smooth_group(-1)
    _surface_colors.resize(SIDE*SIDE)
    _surface_levels.resize(SIDE*SIDE)
    _dirty_samples = Rect2i()
    for j in SIDE:
        for i in SIDE:
            var k := j * SIDE + i
            var dx := _grid[k + mini(1, SIDE - 1 - i)] - _grid[k - mini(1, i)]
            var dz := _grid[k + mini(SIDE, (SIDE - 1 - j) * SIDE)] - _grid[k - mini(SIDE, j * SIDE)]
            var slope := Vector2(dx.y / dx.x, dz.y / dz.z).length()
            var level := _water_rows[j] if _water_grid.is_empty() else _water_grid[k]-water_level
            var color := _tint(_grid[k], slope)
            _surface_colors[k] = _pack_color(color)
            _surface_levels[k] = level
            st.set_uv(Vector2(level,0))
            st.set_color(color)
            st.add_vertex(_grid[k])
            if i == 0 or j == 0:
                continue
            st.add_index(k - SIDE - 1)
            st.add_index(k - SIDE)
            st.add_index(k)
            st.add_index(k - SIDE - 1)
            st.add_index(k)
            st.add_index(k - 1)
    _surface_level_bits = _surface_levels.to_byte_array().to_int32_array()
    st.generate_normals()
    st.deindex()
    var arrays := st.commit_to_arrays()
    # Neither material uses tangents. Godot supplies a default tangent; normals
    # remain octahedrally encoded in the uncompressed normal/tangent stream.
    arrays[Mesh.ARRAY_TANGENT] = null
    var mesh := ArrayMesh.new()
    mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays, [], {}, Mesh.ARRAY_FLAG_USE_DYNAMIC_UPDATE)
    # GPU region writes do not recalculate bounds. Cover every legal edit while
    # retaining the generated/restored rim, and the displaced water surface.
    var bounds := mesh.get_aabb().expand(Vector3(0,-64,0)).expand(Vector3(0,128,0))
    for level in _surface_levels:
        bounds = bounds.expand(Vector3(0,level+water_level,0))
    mesh.custom_aabb = bounds
    return mesh

func _pack_color(color: Color) -> int:
    # SurfaceTool stores float32 channels and truncates their scaled RGBA bytes.
    var scaled := color * 255.0
    var r := clampi(floori(scaled.r),0,255)
    var g := clampi(floori(scaled.g),0,255)
    var b := clampi(floori(scaled.b),0,255)
    var a := clampi(floori(scaled.a),0,255)
    return r | (g << 8) | (b << 16) | (a << 24)

func _pack_normal(normal: Vector3) -> int:
    var oct := normal.octahedron_encode()
    return clampi(int(oct.x*65535.0),0,65535) | (clampi(int(oct.y*65535.0),0,65535)<<16)

func _refresh_local_surface() -> void:
    if not _dirty_samples.has_area(): return
    # Slope tint uses cardinal neighbours. Triangles incident to those samples
    # must also be uploaded, including triangles just outside the brush square.
    var samples := _dirty_samples.grow(1).intersection(Rect2i(0,0,SIDE,SIDE))
    for j in range(samples.position.y, samples.end.y):
        for i in range(samples.position.x, samples.end.x):
            var k := j*SIDE+i
            var dx := _grid[k+mini(1,SIDE-1-i)]-_grid[k-mini(1,i)]
            var dz := _grid[k+mini(SIDE,(SIDE-1-j)*SIDE)]-_grid[k-mini(SIDE,j*SIDE)]
            _surface_colors[k] = _pack_color(_tint(_grid[k], Vector2(dx.y/dx.x,dz.y/dz.z).length()))
    # Cells use bottom-right sample coordinates; include positive-edge incident cells.
    var cells := Rect2i(samples.position, samples.size+Vector2i.ONE).intersection(Rect2i(1,1,SIDE-1,SIDE-1))
    var vertices := PackedVector3Array()
    var normals := PackedInt32Array()
    var attributes := PackedInt32Array()
    var row_vertices := cells.size.x*6
    vertices.resize(row_vertices)
    normals.resize(vertices.size()*2)
    attributes.resize(vertices.size()*3)
    var normal_offset := (SIDE-1)*(SIDE-1)*6*12
    var mesh := _ground.mesh as ArrayMesh
    for j in range(cells.position.y, cells.end.y):
        var v := 0
        for i in range(cells.position.x, cells.end.x):
            var k := j*SIDE+i
            var a := _grid[k-SIDE-1]
            var b := _grid[k-SIDE]
            var c := _grid[k]
            var d := _grid[k-1]
            var n1 := _pack_normal((a-c).cross(a-b).normalized())
            var n2 := _pack_normal((a-d).cross(a-c).normalized())
            for corner: int in CELL_CORNERS:
                var sample := k+corner
                vertices[v] = _grid[sample]
                normals[v*2] = n1 if v%6 < 3 else n2
                normals[v*2+1] = 0
                attributes[v*3] = _surface_colors[sample]
                attributes[v*3+1] = _surface_level_bits[sample]
                v += 1
        var first := ((j-1)*(SIDE-1)+cells.position.x-1)*6
        mesh.surface_update_vertex_region(0, first*12, vertices.to_byte_array())
        mesh.surface_update_vertex_region(0, normal_offset+first*8, normals.to_byte_array())
        mesh.surface_update_attribute_region(0, first*12, attributes.to_byte_array())
    _dirty_samples = Rect2i()

# Editor indices use the full SIDE x SIDE grid in ground-local coordinates.
func grid_point(index: int) -> Vector3:
    return _grid[index]

func get_grid_heights() -> PackedFloat32Array:
    var result := PackedFloat32Array()
    result.resize(_grid.size())
    for k in _grid.size(): result[k] = _grid[k].y
    return result

# Apply any number of sparse batches, then refresh_terrain(true) once to flush.
# The default refresh_terrain() remains a full rebuild for restore/global changes.
func edit_grid_heights(changes: Dictionary) -> void:
    for k: int in changes:
        if k < 0 or k >= SIDE*SIDE: continue
        var i := k % SIDE
        var j := int(k / SIDE)
        if i < MARGIN or i >= SIDE-MARGIN or j < MARGIN or j >= SIDE-MARGIN:
            continue
        var height: float = changes[k]
        if not is_finite(height): continue
        height = PackedFloat32Array([clampf(height,-64.0,128.0)])[0]
        if _grid[k].y == height: continue
        _grid[k].y = height
        heights[(j-MARGIN)*(2*HALF+1)+i-MARGIN] = height
        var sample := Rect2i(i,j,1,1)
        _dirty_samples = _dirty_samples.merge(sample) if _dirty_samples.has_area() else sample

# The editor validates all values before full-grid restoration, including the rim.
func restore_grid(values: PackedFloat32Array, level: float,
        rows: PackedFloat32Array, water: PackedFloat32Array) -> void:
    for k in _grid.size(): _grid[k].y = values[k]
    water_level = level
    _water_rows = rows.duplicate()
    _water_grid = water.duplicate()
    refresh_terrain()

func refresh_terrain(localized := false) -> void:
    if localized:
        _refresh_local_surface()
        return
    heights.clear()
    for j in range(MARGIN, SIDE-MARGIN):
        for i in range(MARGIN, SIDE-MARGIN):
            heights.append(_grid[j*SIDE+i].y)
    _ground.mesh = _surface()
    _water.mesh = _ground.mesh
    (_water.material_override as ShaderMaterial).set_shader_parameter("level", water_level)

# Parent may rebuild dependent structures once at stroke end/load/undo.
func refresh_crossing(enabled: bool) -> void:
    var paint_region := _crossing_paint_region()
    if crossing:
        crossing.free()
        crossing = null
    if enabled and mixed:
        crossing = Crossing.new()
        if crossing.build(self): add_child(crossing)
        else:
            crossing.free()
            crossing = null
    paint_region = paint_region.merge(_crossing_paint_region()) if paint_region.has_area() else _crossing_paint_region()
    if paint_region.has_area():
        _dirty_samples = _dirty_samples.merge(paint_region) if _dirty_samples.has_area() else paint_region
    refresh_terrain(true)

func _crossing_paint_region() -> Rect2i:
    if not crossing: return Rect2i()
    # clearance() clips all paint to bank.z +/-19. Roads stop at the camps;
    # six metres includes the pad, soft edge and the tint noise perturbation.
    var left := minf(crossing.banks[0].x,crossing.camps[0].x)-6.0
    var right := maxf(crossing.banks[1].x,crossing.camps[1].x)+6.0
    var start := Vector2i(maxi(0,_axis.bsearch(left)-1),maxi(0,_axis.bsearch(crossing.banks[0].z-20.0)-1))
    var end := Vector2i(mini(SIDE,_axis.bsearch(right)+1),mini(SIDE,_axis.bsearch(crossing.banks[0].z+20.0)+1))
    return Rect2i(start,end-start)
