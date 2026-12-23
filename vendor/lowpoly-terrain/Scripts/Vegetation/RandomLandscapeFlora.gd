extends Node3D

const Ground = preload("res://Scripts/World/RandomLandscapeGround.gd")
const Trees = preload("res://Scripts/Vegetation/TreeForms.gd")
const Plants = preload("res://Scripts/Vegetation/GroundCover.gd")
const Batch = preload("res://Scripts/Common/MeshBatch.gd")
const Plant = Plants.Plant
const Forms = preload("res://Scripts/Vegetation/LandscapePlants.gd")
const Kind = Forms.Kind
const Biome = Ground.Biome
const SPECIES := {
    Biome.MEADOW: [Trees.OAK,Trees.BROAD,Trees.OAK,Trees.BROAD,Trees.YOUNG],
    Biome.AUTUMN: [Trees.MAPLE,Trees.GOLD,Trees.BIRCH,Trees.MAPLE,Trees.GOLD],
    Biome.SNOW: [Trees.PINE,Trees.PINE,Trees.PINE,Trees.PINE,Trees.DEAD],
    Biome.WETLAND: [Trees.WILLOW,Trees.WILLOW,Trees.DEAD,Trees.BROAD,Trees.ELDER],
    Biome.TAIGA: [Trees.PINE,Trees.PINE,Trees.PINE,Trees.PINE,Trees.BIRCH],
    Biome.CHERRY: [Kind.CHERRY,Kind.CHERRY,Kind.CHERRY,Kind.CHERRY,Trees.BROAD],
    Biome.JUNGLE: [Kind.JUNGLE,Kind.JUNGLE,Trees.ELDER,Kind.PALM,Kind.JUNGLE],
    Biome.DESERT: [Kind.CACTUS,Kind.CACTUS,Kind.CACTUS,Kind.CACTUS,Trees.DEAD],
    Biome.PALMS: [Kind.PALM,Kind.PALM,Kind.PALM,Kind.PALM,Kind.JUNGLE],
    Biome.SAVANNA: [Kind.ACACIA,Kind.ACACIA,Trees.DEAD,Kind.ACACIA,Kind.ACACIA]
}
const BEND := {
    Kind.FERN: Vector3(0.74,0.1,1.7), Kind.BLOSSOMS: Vector3(0.45,0.06,2.4),
    Kind.DRY_GRASS: Vector3(0.72,0.16,2.8), Kind.AGAVE: Vector3(0.6,0.025,1.1)
}
var sites := PackedVector3Array()
var species := PackedInt32Array()
var cover_count := 0
var tree_target := 0
var stone_count := 0
var area_scale := 1.0
var spread := float(Ground.HALF)
var land: Ground

const CELL := 48.0
const DETAIL_RANGE := 95.0
const SHADOW_RANGE := 85.0
const MARGIN := 6.0
var chunks: Array[TreeChunk] = []
var last_eye := Vector3.INF
var near_count := 0
var shadow_count := 0

class TreeChunk:
    var center: Vector3
    var batches: Array[MultiMeshInstance3D] = []
    var meshes: Array = []
    var count := 0
    var detailed := true
    var shadows := true

    func update(eye: Vector3, initial: bool):
        var distance := eye.distance_to(center)
        # Different entry/exit distances avoid toggling near the same boundary.
        var show_detail := distance < DETAIL_RANGE + (0.0 if initial else (MARGIN if detailed else -MARGIN))
        var cast := distance < SHADOW_RANGE + (0.0 if initial else (MARGIN if shadows else -MARGIN))
        if show_detail==detailed and cast==shadows: return
        for i in batches.size():
            if show_detail!=detailed:
                batches[i].multimesh.mesh = meshes[i][0 if show_detail else 1]
            if cast!=shadows:
                batches[i].cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON if cast else GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
        detailed = show_detail
        shadows = cast

func update_view(eye: Vector3):
    if eye.distance_squared_to(last_eye)<1.0: return
    var initial := last_eye==Vector3.INF
    last_eye = eye
    near_count = 0
    shadow_count = 0
    for chunk in chunks:
        chunk.update(eye,initial)
        if chunk.detailed: near_count += chunk.count
        if chunk.shadows: shadow_count += chunk.count

# A soft main-thread budget: individual mesh commits cannot be interrupted.
const EDITOR_BUDGET_US := 3000
var editor_max_slice_ms := 0.0
var editor_build_ms := 0.0
var editor_slices := 0
var _editor_job: EditorBuild

class EditorBuild extends RefCounted:
    signal resumed
    var owner_ref: WeakRef
    var ground_ref: WeakRef
    var tree: SceneTree
    var cancelled := false
    var waiting := false
    var started := Time.get_ticks_usec()
    var slice_started := started
    var max_slice_us := 0
    var slices := 0

    func _init(owner: Node, ground: Node):
        owner_ref = weakref(owner)
        ground_ref = weakref(ground)
        tree = owner.get_tree()
        owner.tree_exiting.connect(cancel)
        ground.tree_exiting.connect(cancel)

    func alive() -> bool:
        if cancelled: return false
        var owner = owner_ref.get_ref()
        var ground = ground_ref.get_ref()
        return is_instance_valid(owner) and is_instance_valid(ground) and owner.is_inside_tree() and ground.is_inside_tree() and not owner.is_queued_for_deletion() and not ground.is_queued_for_deletion()

    func due(reserve_us := 0) -> bool:
        return cancelled or Time.get_ticks_usec()-slice_started >= EDITOR_BUDGET_US-reserve_us

    func record_slice():
        max_slice_us = maxi(max_slice_us,Time.get_ticks_usec()-slice_started)
        slices += 1

    func pause() -> bool:
        record_slice()
        if not alive(): return false
        waiting = true
        tree.process_frame.connect(wake,CONNECT_ONE_SHOT)
        await resumed
        # tree_exiting wakes the await chain before the node is freed.
        # Cancellation reads only this RefCounted state after the suspension.
        if not alive(): return false
        slice_started = Time.get_ticks_usec()
        return true

    func wake():
        waiting = false
        resumed.emit()

    func cancel():
        cancelled = true
        if waiting:
            if tree.process_frame.is_connected(wake): tree.process_frame.disconnect(wake)
            wake()

    func disconnect_signals():
        for ref in [owner_ref,ground_ref]:
            var node = ref.get_ref()
            if is_instance_valid(node) and node.tree_exiting.is_connected(cancel):
                node.tree_exiting.disconnect(cancel)

func _prepare(ground: Ground, recipe: Dictionary):
    land = ground
    if recipe.get("density",0)==1:
        spread = recipe.forest_width*0.5
        area_scale = pow(spread/Ground.HALF,2)
    tree_target = scaled_count(recipe.trees)

func build(ground: Ground, recipe: Dictionary):
    _prepare(ground,recipe)
    if tree_target: forest(recipe)
    if recipe.grass: ground_cover(recipe)
    if recipe.rocks: stones(recipe)

# Use a fresh, hidden node already in the tree. Cancel it before changing ground.
# False means the candidate must be discarded, including partial geometry.
func build_editor(ground: Ground, recipe: Dictionary) -> bool:
    if not is_inside_tree() or is_queued_for_deletion() or _editor_job != null: return false
    if not is_instance_valid(ground) or not ground.is_inside_tree() or ground.is_queued_for_deletion(): return false
    var job := EditorBuild.new(self,ground)
    _editor_job = job
    var settings := recipe.duplicate(true)
    _prepare(ground,settings)
    var complete := true
    if tree_target: complete = await _forest(settings,job)
    if complete and settings.grass: complete = await _ground_cover(settings,job)
    if complete and settings.rocks: complete = await _stones(settings,job)
    if not complete or not job.alive():
        job.disconnect_signals()
        return false
    job.record_slice()
    editor_max_slice_ms = job.max_slice_us*0.001
    editor_build_ms = (Time.get_ticks_usec()-job.started)*0.001
    editor_slices = job.slices
    _editor_job = null
    job.disconnect_signals()
    return true

func scaled_count(count: int) -> int:
    return maxi(1,roundi(count*area_scale)) if count>0 else 0

func batch(mesh: Mesh, poses: Array, material: Material) -> MultiMeshInstance3D:
    return await _batch(mesh,poses,material,null)

func _batch(mesh: Mesh, poses: Array, material: Material, job: EditorBuild) -> MultiMeshInstance3D:
    if job != null and job.due():
        if not await job.pause(): return null
    var mm := MultiMesh.new()
    mm.transform_format = MultiMesh.TRANSFORM_3D
    mm.mesh = mesh
    mm.instance_count = poses.size()
    for i in poses.size():
        if job != null and job.due():
            if not await job.pause(): return null
        mm.set_instance_transform(i,poses[i])
    var node := MultiMeshInstance3D.new()
    node.multimesh = mm
    node.material_override = material
    node.extra_cull_margin = 0.4
    add_child(node)
    return node

# Greedy Poisson-disk thinning in score order. A larger target keeps the same prefix.
const TREE_GAP := 2.8

func _spaced_sites(candidates: Array[Vector4], job: EditorBuild = null) -> Array[Vector4]:
    var buckets := {}
    var accepted: Array[Vector4] = []
    for point in candidates:
        if job != null and job.due():
            if not await job.pause(): return []
        var pos := Vector2(point.x,point.z)
        var cell := Vector2i((pos/TREE_GAP).floor())
        if _too_close(pos,cell,buckets): continue
        if not buckets.has(cell): buckets[cell] = []
        buckets[cell].append(pos)
        accepted.append(point)
        if accepted.size()==tree_target: break
    return accepted

# Mirror Godot SortArray's partition and insertion order, including equal scores.
# Native sort_custom calls back into GDScript for every comparison in one slice.
func _sort_sites(points: Array[Vector4], job: EditorBuild) -> bool:
    if job == null:
        points.sort_custom(func(a: Vector4,b: Vector4): return a.w>b.w)
        return true
    if points.size()<2: return true
    var depth := 0
    var length := points.size()
    while length>1:
        depth += 1
        length >>= 1
    var pending: Array[Vector3i] = [Vector3i(0,points.size(),depth*2)]
    while not pending.is_empty():
        var range_info := pending.pop_back() as Vector3i
        var first := range_info.x
        var last := range_info.y
        var remaining := range_info.z
        if last-first<=16: continue
        if remaining==0:
            if not await _heap_sort_sites(points,first,last,job): return false
            continue
        var a := first
        var b := first+(last-first)/2
        var c := last-1
        var pivot: int
        if points[a].w>points[b].w:
            pivot = b if points[b].w>points[c].w else (c if points[a].w>points[c].w else a)
        else:
            pivot = a if points[a].w>points[c].w else (c if points[b].w>points[c].w else b)
        var pivot_location := pivot
        var left := first
        var right := last
        while true:
            while left!=pivot and points[left].w>points[pivot_location].w:
                if job.due():
                    if not await job.pause(): return false
                left += 1
            right -= 1
            while right!=pivot and points[pivot_location].w>points[right].w:
                if job.due():
                    if not await job.pause(): return false
                right -= 1
            if left>=right: break
            if pivot_location==left: pivot_location = right
            elif pivot_location==right: pivot_location = left
            var value := points[left]
            points[left] = points[right]
            points[right] = value
            left += 1
            if job.due():
                if not await job.pause(): return false
        # Native introsort visits the right partition before the left one.
        pending.append(Vector3i(first,left,remaining-1))
        pending.append(Vector3i(left,last,remaining-1))
    for i in range(1,points.size()):
        if job.due():
            if not await job.pause(): return false
        var value := points[i]
        var hole := i
        while hole>0 and value.w>points[hole-1].w:
            points[hole] = points[hole-1]
            hole -= 1
            if job.due():
                if not await job.pause(): return false
        points[hole] = value
    return true

func _heap_adjust_sites(points: Array[Vector4], first: int, hole: int, length: int, value: Vector4):
    var top := hole
    var child := 2*hole+2
    while child<length:
        if points[first+child].w>points[first+child-1].w: child -= 1
        points[first+hole] = points[first+child]
        hole = child
        child = 2*(child+1)
    if child==length:
        points[first+hole] = points[first+child-1]
        hole = child-1
    var parent := (hole-1)/2
    while hole>top and points[first+parent].w>value.w:
        points[first+hole] = points[first+parent]
        hole = parent
        parent = (hole-1)/2
    points[first+hole] = value

func _heap_sort_sites(points: Array[Vector4], first: int, last: int, job: EditorBuild) -> bool:
    var length := last-first
    var parent := (length-2)/2
    while parent>=0:
        if job.due():
            if not await job.pause(): return false
        _heap_adjust_sites(points,first,parent,length,points[first+parent])
        parent -= 1
    while length>1:
        if job.due():
            if not await job.pause(): return false
        length -= 1
        var value := points[first+length]
        points[first+length] = points[first]
        _heap_adjust_sites(points,first,0,length,value)
    return true

func _too_close(pos: Vector2, cell: Vector2i, buckets: Dictionary) -> bool:
    for j in range(-1,2):
        for i in range(-1,2):
            var key := cell+Vector2i(i,j)
            if not buckets.has(key): continue
            for other: Vector2 in buckets[key]:
                if pos.distance_squared_to(other)<TREE_GAP*TREE_GAP: return true
    return false

func forest(recipe: Dictionary):
    _forest(recipe,null)

func _forest(recipe: Dictionary, job: EditorBuild) -> bool:
    var rng := RandomNumberGenerator.new()
    rng.seed = recipe.flora_seed
    var clumps := FastNoiseLite.new()
    clumps.seed = rng.seed
    clumps.frequency = 0.043 * 24.0 / recipe.get("patch_size",24)
    clumps.fractal_octaves = 2
    # Rank a bounded pool rather than retrying when islands have little dry land.
    var candidates: Array[Vector4] = []
    var coverage: int = recipe.get("coverage",100)
    var suitability := PackedFloat32Array()
    var width: int = recipe.get("forest_width",Ground.HALF*2)
    # Keep the original 40 x 40 grid at 128 m, including its seeded draw order.
    var half_cells := roundi(width/6.4)
    var spacing := width/(2.0*half_cells)
    var world: bool = recipe.terrain==Ground.Terrain.WORLD
    var inset := 0.0 if world else 0.22
    for j in range(-half_cells,half_cells):
        for i in range(-half_cells,half_cells):
            if job != null and job.due():
                if not await job.pause(): return false
            # Sample at the exact coordinates that will be stored in the instance transform.
            var cell := Vector2(i+rng.randf_range(inset,1.0-inset),j+rng.randf_range(inset,1.0-inset))*spacing
            var x := cell.x
            var z := cell.y
            var value := clumps.get_noise_2d(x,z)
            var score: float = rng.randf()+value*recipe.cluster*0.024
            var p := land.site(x,z)
            if p.y<land.local_water(p)+0.28: continue
            if land.crossing and land.crossing.clearance(p)<2.5: continue
            var dx := land.site(x+0.5,z).y-land.site(x-0.5,z).y
            var dz := land.site(x,z+0.5).y-land.site(x,z-0.5).y
            if Vector2(dx,dz).length_squared()>0.76: continue
            candidates.append(Vector4(x,p.y,z,score))
            if coverage<100: suitability.append(value)
    # Use a percentile of the dry, walkable samples, not a fixed noise threshold.
    if coverage<100 and not candidates.is_empty():
        var allowed := roundi(candidates.size()*coverage/100.0)
        if allowed==0: return true
        suitability.sort()
        var threshold := suitability[suitability.size()-allowed]
        var filtered: Array[Vector4] = []
        for point in candidates:
            if job != null and job.due():
                if not await job.pause(): return false
            if clumps.get_noise_2d(point.x,point.z)>=threshold: filtered.append(point)
        candidates = filtered
    if not await _sort_sites(candidates,job): return false
    if recipe.get("density",0)==1:
        # Each plantable patch gets its best site before dense stands fill in.
        # Keep the ordering independent of the requested count for stable additions.
        var occupied := {}
        var first: Array[Vector4] = []
        var rest: Array[Vector4] = []
        for point in candidates:
            if job != null and job.due():
                if not await job.pause(): return false
            var patch := Vector2i(floori(point.x/16),floori(point.z/16))
            if occupied.has(patch): rest.append(point)
            else:
                occupied[patch] = true
                first.append(point)
        first.append_array(rest)
        candidates = first
    if world:
        candidates = await _spaced_sites(candidates,job)
        if job != null and not job.alive(): return false
    var groups := {}
    var variation := float(recipe.get("variation",25))*0.01
    for i in mini(tree_target,candidates.size()):
        if job != null and job.due():
            if not await job.pause(): return false
        var point := candidates[i]
        var p := Vector3(point.x,point.y,point.z)
        var zone := land.zone(p)
        var pool: Array = SPECIES[zone]
        var kind: int = pool[rng.randi_range(0,pool.size()-1)]
        var yaw := rng.randf()*TAU
        var size := rng.randf_range(0.63,1.13)
        var height := 0.88+(size-0.88)*variation/0.25
        var basis := Basis(Vector3.UP,yaw).scaled(Vector3(size,height,size))
        var cell := Vector2i(floori(p.x/CELL),floori(p.z/CELL))
        # Bare and snow-covered pines can coexist in natural regions.
        var key := Vector3i(kind,i%2,int(kind==Trees.PINE and zone==Biome.SNOW))
        if not groups.has(cell): groups[cell] = {}
        if not groups[cell].has(key): groups[cell][key] = []
        groups[cell][key].append(Transform3D(basis,p-Vector3.UP*0.12))
        sites.append(p)
        species.append(kind)
    var wind := Trees.material(true)
    var frost := ShaderMaterial.new()
    frost.shader = preload("res://Shaders/Vegetation/SnowFoliage.gdshader")
    frost.set_shader_parameter("snowline",float(land.water_level)-1.0)
    var crown := float(recipe.get("crown",100))*0.01
    var cache := {}
    for cell: Vector2i in groups:
        var chunk := TreeChunk.new()
        chunks.append(chunk)
        for key: Vector3i in groups[cell]:
            var form := Vector2i(key.x,key.y)
            if not cache.has(form):
                var pair := []
                for lod in [1,2]:
                    if job != null and job.due(2500 if lod==1 else 1000):
                        if not await job.pause(): return false
                    if key.x>=Kind.PALM:
                        pair.append(Forms.new(recipe.flora_seed+key.y).form(key.x,crown,lod==2))
                    else:
                        pair.append(Trees.build(key.x,recipe.flora_seed+key.y,lod,{"crown":crown}))
                cache[form] = pair
            var poses: Array = groups[cell][key]
            var trees := await _batch(cache[form][0],poses,frost if key.z else wind,job)
            if trees == null: return false
            chunk.batches.append(trees)
            chunk.meshes.append(cache[form])
            chunk.count += poses.size()
            for pose: Transform3D in poses: chunk.center += pose.origin
        chunk.center = chunk.center/chunk.count + Vector3.UP*4.0
    return true

func ground_cover(recipe: Dictionary):
    _ground_cover(recipe,null)

func _ground_cover(recipe: Dictionary, job: EditorBuild) -> bool:
    var rng := RandomNumberGenerator.new()
    rng.seed = recipe.flora_seed+1031
    var groups := {}
    var shrub_chance := 0.045*float(recipe.get("shrubs",100))/100.0
    for i in scaled_count(recipe.grass*165):
        if job != null and job.due():
            if not await job.pause(): return false
        var p := land.site(rng.randf_range(-spread,spread),rng.randf_range(-spread,spread))
        if land.crossing and land.crossing.clearance(p)<0.65: continue
        var water := land.local_water(p)
        var h := p.y-water
        if h< -0.42: continue
        var zone := land.zone(p)
        if zone==Biome.SNOW: continue
        var kind: int = Plant.GRASS
        var roll := rng.randf()
        if h<0.12:
            if zone not in [Biome.WETLAND,Biome.JUNGLE]: continue
            kind = Plant.PADS
            p.y = water+0.03
        elif zone==Biome.WETLAND and (h<1.1 or roll<0.24): kind = Plant.REEDS
        elif zone==Biome.DESERT:
            if roll>0.18: continue
            kind = Kind.AGAVE if roll<shrub_chance else Kind.DRY_GRASS
        elif zone==Biome.PALMS and h<1.2: continue
        elif roll<shrub_chance: kind = Plant.BUSH
        elif zone==Biome.SAVANNA: kind = Kind.DRY_GRASS
        elif zone==Biome.CHERRY and roll<0.52: kind = Kind.BLOSSOMS
        elif zone==Biome.TAIGA: kind = Plant.FUNGI if roll<0.08 else (Kind.FERN if roll<0.36 else Plant.GRASS)
        elif zone==Biome.JUNGLE: kind = Plant.REEDS if h<0.9 else (Kind.FERN if roll<0.67 else Plant.TALL)
        elif zone==Biome.PALMS: kind = Kind.FERN if roll<0.47 else Plant.TALL
        elif zone==Biome.AUTUMN and roll<0.56: kind = Plant.LITTER
        elif roll<0.15: kind = Plant.WHITE if i%2 else Plant.GOLD
        elif roll<0.34: kind = Plant.TALL
        var tile := Vector3i(floori(p.x/64),floori(p.z/64),kind)
        if not groups.has(tile): groups[tile] = []
        var axes := Basis(Vector3.UP,rng.randf()*TAU).scaled(Vector3.ONE*rng.randf_range(0.72,1.66))
        groups[tile].append(Transform3D(axes,p))
        cover_count += 1
    var forms := Plants.new()
    var meshes := {}
    var materials := {}
    for tile: Vector3i in groups:
        var kind := tile.z
        if not meshes.has(kind):
            if job != null and job.due(1000):
                if not await job.pause(): return false
            if BEND.has(kind):
                meshes[kind] = Forms.new(3427+kind).form(kind,1.0,false)
            else:
                meshes[kind] = forms.form(kind)
            if Plants.BEND.has(kind) or BEND.has(kind):
                var mat := ShaderMaterial.new()
                mat.shader = Plants.WIND
                mat.set_shader_parameter("bend",BEND[kind] if BEND.has(kind) else Plants.BEND[kind])
                materials[kind] = mat
        var part := await _batch(meshes[kind],groups[tile],materials.get(kind),job)
        if part == null: return false
        if spread>Ground.HALF and kind not in [Plant.BUSH,Plant.REEDS]:
            part.visibility_range_end = 140
            part.visibility_range_end_margin = 12
        part.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    return true

func stones(recipe: Dictionary):
    _stones(recipe,null)

func _stones(recipe: Dictionary, job: EditorBuild) -> bool:
    var rocks := Batch.new(recipe.seed+873)
    var target := scaled_count(recipe.rocks)
    for i in maxi(1200,target*8):
        if job != null and job.due():
            if not await job.pause(): return false
        var p := land.site(rocks.rand(-spread,spread),rocks.rand(-spread,spread))
        if p.y<land.local_water(p)-0.18: continue
        if land.crossing and land.crossing.clearance(p)<3.0: continue
        var size := Vector3(rocks.rand(0.85,1.5),rocks.rand(0.55,1.8),1)*rocks.rand(0.35,1.81)
        var zone := land.zone(p)
        var tint := Color("a8baca") if zone==Biome.SNOW else Color("97897d")
        if zone in [Biome.DESERT,Biome.SAVANNA]: tint = Color("b47144")
        if zone in [Biome.JUNGLE,Biome.TAIGA]: tint = Color("657056")
        rocks.clump(p,size,tint.darkened(rocks.rand(0,0.28)))
        stone_count += 1
        if stone_count==target: break
    if stone_count:
        if job != null and job.due(2000):
            if not await job.pause(): return false
        add_child(rocks.instance("Stones"))
    return true
