extends Node3D

const Bridge = preload("res://Scripts/Structures/Footbridge.gd")
const Batch = preload("res://Scripts/Common/MeshBatch.gd")
const Camp = preload("res://Scripts/Structures/Camp.gd")
var banks := PackedVector3Array()
var camps := PackedVector3Array()
var bends := PackedFloat32Array()
var best_score := INF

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

func build(land) -> bool:
    # With no job every checkpoint is skipped, so the call returns immediately.
    # Callable dispatch preserves the synchronous bool API for Ground callers.
    return _build.call(land, null)

# Use a fresh hidden candidate in the tree. No Ground preload: Ground owns this
# structure and preloading it here would create a circular dependency.
func build_editor(land: Node3D) -> bool:
    if not is_inside_tree() or is_queued_for_deletion() or _editor_job != null: return false
    if not is_instance_valid(land) or not land.is_inside_tree() or land.is_queued_for_deletion(): return false
    var job := EditorBuild.new(self,land)
    _editor_job = job
    var built: bool = await _build(land,job)
    var alive := job.alive()
    if alive:
        job.record_slice()
        editor_max_slice_ms = job.max_slice_us*0.001
        editor_build_ms = (Time.get_ticks_usec()-job.started)*0.001
        editor_slices = job.slices
        _editor_job = null
    job.disconnect_signals()
    return built and alive

func _build(land, job: EditorBuild) -> bool:
    # Prefer the main channel. Only consider a branch if the island can host a camp.
    if not await _search(land,0,job): return false
    if banks.is_empty():
        if not await _search(land,-1,job): return false
        if not await _search(land,1,job): return false
    if banks.is_empty(): return false
    if job != null:
        if not await job.pause(): return false
    var bridge := Bridge.new(425).bridge()
    var span := banks[1]-banks[0]
    # Match both ends of the original 9.5 m deck without tilting the posts.
    bridge.transform = Transform3D(Basis(span/9.5,Vector3.UP,Vector3.BACK),
        banks[0].lerp(banks[1],0.5)-Vector3.UP*(Bridge.deck(4.75)-0.03))
    add_child(bridge)
    for i in 2:
        if job != null:
            if not await job.pause(): return false
        camp(land,camps[i],i)
    return true

func search(land, branch: int):
    return _search.call(land,branch,null)

func _search(land, branch: int, job: EditorBuild) -> bool:
    for z in range(-40,45):
        if job != null and job.due():
            if not await job.pause(): return false
        if absf(z-land.mixed.lake_z)<11: continue
        var offset: float = land.mixed.offset(z)
        if (branch==0 and offset>4) or (branch!=0 and offset<10): continue
        var center: float = land.mixed.center(z)+branch*offset
        var level: float = land.water_at(z)
        if land.site(center,z).y>level-0.25: continue
        var ends := PackedVector3Array()
        for side: int in [-1,1]:
            for step in range(3,12):
                var p: Vector3 = land.site(roundf(center)+step*side,z)
                if p.y<level+0.55: continue
                ends.append(p)
                break
        if ends.size()!=2: continue
        var a := ends[0]
        var b := ends[1]
        var length := b.x-a.x
        if length<6 or length>18 or absf(a.y-b.y)>0.8: continue

        var clear := true
        for x in range(int(a.x),int(b.x)+1):
            var t := (x-a.x)/length
            var deck := lerpf(a.y,b.y,t)+Bridge.deck((t-0.5)*9.5)-Bridge.deck(4.75)
            for dz in range(-1,2):
                var y: float = land.site(x,z+dz).y
                if y>deck+0.33 or deck<land.water_at(z+dz)+0.12: clear = false
        if not clear: continue
        var sites := PackedVector3Array()
        var curves := PackedFloat32Array()
        var score := absf(length-10.0)*0.2+absf(a.y-b.y)+absf(z-18)*0.04
        for i in 2:
            var route: Dictionary = await _approach(land,ends[i],2*i-1,4,6,job)
            if job != null and not job.alive(): return false
            # Coarse samples can straddle the only flat shelf on a winding bank.
            if route.is_empty(): route = await _approach(land,ends[i],2*i-1,1,1,job)
            if job != null and not job.alive(): return false
            if route.is_empty(): break
            score += route.cost
            sites.append(route.site)
            curves.append(route.bend)
        if sites.size()==2 and score<best_score:
            best_score = score
            banks = ends
            camps = sites
            bends = curves

    return true

func approach(land, start: Vector3, side: int, length_step: int, bend_step: int) -> Dictionary:
    return _approach.call(land,start,side,length_step,bend_step,null)

func _approach(land, start: Vector3, side: int, length_step: int, bend_step: int, job: EditorBuild) -> Dictionary:
    var best := INF
    var result := {}
    for distance in range(12,33,length_step):
        for bend in range(-12,13,bend_step):
            if job != null and job.due():
                if not await job.pause(): return {}
            var last := start
            var cost := absf(distance-24)*0.05
            for step in range(1,distance+1):
                var z := start.z+bend*smoothstep(0,1,float(step)/distance)
                var p: Vector3 = land.site(start.x+side*step,z)
                var grade := absf(p.y-last.y)
                if grade>0.84 or p.y<land.water_at(z)+0.32:
                    cost = INF
                    break
                cost += grade*grade
                last = p

            if cost>=best: continue
            var low := INF
            var high := -INF
            for dx in range(-3,4):
                for dz in range(-3,4):
                    var y: float = land.site(last.x+dx,last.z+dz).y
                    if y<land.water_at(last.z+dz)+0.22: cost = INF
                    low = minf(low,y)
                    high = maxf(high,y)

            cost += (high-low)*2.0
            if high-low>1.45 or cost>=best: continue
            best = cost
            last.y = high+0.08
            result = {"site":last,"cost":cost,"bend":bend}
    return result

# Signed clearance shared by road paint and all scatter passes.
func clearance(p: Vector3) -> float:
    if absf(p.z-banks[0].z)>19: return INF
    var i := 0 if p.x<(banks[0].x+banks[1].x)*0.5 else 1
    var t := (p.x-banks[i].x)/(camps[i].x-banks[i].x)
    var z := banks[i].z+bends[i]*smoothstep(0,1,t)
    var road := Vector2(maxf(0,t-1)*absf(camps[i].x-banks[i].x),p.z-z).length()-1.25
    var pad := maxf(absf(p.x-camps[i].x),absf(p.z-camps[i].z))-3.1
    return minf(road,pad)

func camp(land, p: Vector3, index: int):
    var deck := Batch.new(180+index)
    for j in 18:
        deck.plank(p+Vector3(0,-0.09,(j-8.5)*0.32),Vector3(5.8,0.18,0.31),Color("986440").darkened(deck.rand(0,0.23)))
    for dx in [-2.6,0,2.6]:
        for dz in [-2.6,0,2.6]:
            var foot: Vector3 = land.site(p.x+dx,p.z+dz)
            deck.beam(foot-Vector3.UP*0.2,p+Vector3(dx,0,dz),0.23,Color("603c29"))
    add_child(deck.instance("Platform"))
    var props := Camp.new()
    props.position = p
    props.rotation.y = PI*0.5 if index==0 else -PI*0.5
    add_child(props)
    props.build_camp()
