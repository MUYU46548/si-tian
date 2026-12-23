extends RefCounted

# Z runs downstream. Keep the lake's water shelf independent of its shoreline seed.
var cuts := PackedFloat32Array()
var scale_m: float
var blend: float
var relief: float
var lake_z: float
var lake_x: float
var lake_radius: Vector2
var phase: float
var bend: float
var channel_width: float
var fork_upstream: bool
var split_mouth: bool
var noise := FastNoiseLite.new()

func _init(recipe: Dictionary, fork: bool, delta: bool):
    var weights := [recipe.mountain_share,recipe.gorge_share,recipe.hill_share,recipe.plain_share,recipe.coast_share]
    var total := 0.0
    for weight in weights: total += weight
    var edge := -64.0
    for i in 4:
        edge += 128.0*weights[i]/total
        cuts.append(edge)
    scale_m = recipe.region_size
    blend = recipe.blend_width*0.5
    relief = recipe.relief*0.01
    noise.seed = recipe.seed
    noise.frequency = 1.0/scale_m
    noise.fractal_octaves = 3
    fork_upstream = fork
    split_mouth = delta
    var rng := RandomNumberGenerator.new()
    rng.seed = recipe.valley_seed
    phase = rng.randf_range(0,TAU)
    bend = rng.randf_range(-12,12)
    channel_width = rng.randf_range(2.6,4.1)
    rng.seed = recipe.lake_seed
    lake_z = clampf((cuts[1]+cuts[2])*0.5,-26,20)
    lake_x = center(lake_z)+rng.randf_range(-7,7)
    lake_radius = Vector2(rng.randf_range(11,23),rng.randf_range(6,10))

func center(z: float) -> float:
    return bend + 11.0*sin(z*0.059+phase) + 3.5*sin(z*0.137-phase)

func offset(z: float) -> float:
    if fork_upstream: return 23.0*smoothstep(12,53,lake_z-z)
    if split_mouth: return 19.0*smoothstep(9,38,z-lake_z)
    return 0.0

func level(z: float) -> float:
    var upper := 1.0-smoothstep(-65,lake_z-12,z)
    var lower := 1.0-smoothstep(lake_z+12,maxf(cuts[3]-5,lake_z+19),z)
    return relief*(13.0*upper + 3.5*lower)

func elevation(p: Vector2, detail: float) -> float:
    var field := noise.get_noise_2dv(p)
    var folds := noise.get_noise_2dv(p*2.1+Vector2(39,-91))
    var z := p.y
    var region := z + 14.0*field + 4.0*folds
    var d := absf(absf(p.x-center(z))-offset(z)) - channel_width - 0.95*folds
    var basin := (Vector2(p.x-lake_x,z-lake_z)/lake_radius).length()
    d = minf(d,(basin-1.0)*lake_radius.y + 1.6*folds)
    # A source pool closes the channel above the headwaters.
    d = maxf(d,-65.0-z)
    var mountains := 10.0 + 24.0*pow(1.0-absf(field),2.0) + 7.0*folds
    var canyon := 2.0 + (16.0+7.0*field)*smoothstep(4,9,d+3.0*folds)
    var hills := 6.0 + 9.5*field + 3.0*folds
    var plain := 1.2 + field*1.7 + folds*0.65
    var rise := lerpf(mountains,canyon,smoothstep(cuts[0]-blend,cuts[0]+blend,region))
    rise = lerpf(rise,hills,smoothstep(cuts[1]-blend,cuts[1]+blend,region))
    rise = lerpf(rise,plain,smoothstep(cuts[2]-blend,cuts[2]+blend,region))
    var bank := 1.9*smoothstep(0,5,d)+maxf(0.0,rise*relief+detail)*smoothstep(1,15,d)
    var bed := -3.8*(1.0-smoothstep(-3.5,0,d))
    var height := level(z)+bank+bed
    var coast := region - cuts[3]
    var sea := -5.0 + 1.2*folds
    return lerpf(height,sea,smoothstep(-blend-2,blend+2,coast))
