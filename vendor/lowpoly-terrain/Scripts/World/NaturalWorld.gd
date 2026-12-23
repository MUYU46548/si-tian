extends RefCounted

enum Layout { COAST, BASIN, ISLAND }

# Coarse cells cover the 249 m mesh radius on each axis plus warp and smoothing margins.
const STEP := 6.0
const HALF := 52
const SIDE := HALF * 2 + 1
const NEIGHBORS := [-SIDE-1, -SIDE, -SIDE+1, -1, 1, SIDE-1, SIDE, SIDE+1]
var _regions := PackedVector2Array()
var _field := FastNoiseLite.new()
var _ridge := FastNoiseLite.new()
var _warp: float

func _init(world_seed: int, layout: Layout, iterations: int, warp: float):
    _warp = warp
    _field.seed = world_seed
    _field.frequency = 0.016
    _field.fractal_type = FastNoiseLite.FRACTAL_FBM
    _field.fractal_octaves = 3
    _ridge.seed = world_seed+1
    _ridge.frequency = 0.012
    _ridge.fractal_type = FastNoiseLite.FRACTAL_RIDGED
    _ridge.fractal_octaves = 3
    var cells := FastNoiseLite.new()
    cells.seed = world_seed
    cells.noise_type = FastNoiseLite.TYPE_CELLULAR
    cells.fractal_type = FastNoiseLite.FRACTAL_NONE
    cells.cellular_distance_function = FastNoiseLite.DISTANCE_EUCLIDEAN_SQUARED
    cells.cellular_return_type = FastNoiseLite.RETURN_CELL_VALUE
    cells.frequency = 1.0/28.0
    var axis := Vector2.from_angle(world_seed*2.39996323)
    _regions.resize(SIDE*SIDE)
    for j in SIDE:
        for i in SIDE:
            var p := Vector2(i-HALF,j-HALF)*STEP
            var inland := axis.dot(p)+16.0
            if layout==Layout.BASIN: inland = p.length()-27.0
            elif layout==Layout.ISLAND: inland = 58.0-p.length()
            # Voronoi labels perturb the large-scale shoreline and seed upland patches.
            var coast := inland + 21.0*cells.get_noise_2dv(p)
            var upland := cells.get_noise_2dv(p+Vector2(381,-244)) + 0.45*_field.get_noise_2dv(p)
            _regions[j*SIDE+i] = Vector2(float(coast>0),float(upland>0.18))
    for step in iterations:
        _evolve()
    _smooth()

func _sum(index: int) -> Vector2:
    var total := Vector2.ZERO
    for offset in NEIGHBORS:
        total += _regions[index+offset]
    return total

func _evolve() -> void:
    # Both binary masks update synchronously. A 4:4 tie preserves the old cell.
    var next := _regions.duplicate()
    for j in range(1,SIDE-1):
        for i in range(1,SIDE-1):
            var k := j*SIDE+i
            var votes := _sum(k)+_regions[k]
            next[k] = Vector2(float(votes.x>=5),float(votes.y>=5))
    _regions = next

func _smooth() -> void:
    var smooth := _regions.duplicate()
    for j in range(1,SIDE-1):
        for i in range(1,SIDE-1):
            var k := j*SIDE+i
            smooth[k] = (_sum(k)+_regions[k])/9.0
    _regions = smooth

func _sample(p: Vector2) -> Vector2:
    var cell := p/STEP + Vector2(HALF,HALF)
    var start := cell.floor()
    var t := cell-start
    var k := int(start.y)*SIDE+int(start.x)
    var a := _regions[k].lerp(_regions[k+1],t.x)
    var b := _regions[k+SIDE].lerp(_regions[k+SIDE+1],t.x)
    return a.lerp(b,t.y)

func elevation(p: Vector2, relief: float) -> float:
    var offset := Vector2(_field.get_noise_2dv(p),_field.get_noise_2dv(p+Vector2(93,187)))
    var q := p+offset*_warp
    var region := _sample(q)
    var hills := _field.get_noise_2dv(q+Vector2(174,-61))
    var crest := 0.5+0.5*_ridge.get_noise_2dv(q)
    var rise := 2.4+5.0*hills+region.y*(5.0+25.0*crest*crest)
    var bank := lerpf(-5.0,3.8,region.x)
    return bank+relief*rise*smoothstep(0.52,1.0,region.x)
