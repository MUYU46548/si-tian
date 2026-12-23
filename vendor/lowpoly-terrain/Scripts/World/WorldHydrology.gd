extends RefCounted

# The grid includes the stretched horizon. Distances are in metres, runoff is
# measured in contributing samples so coarse horizon cells don't spawn rivers.
var surface := PackedFloat32Array()
var downstream := PackedInt32Array()
var flow := PackedInt32Array()
var spill := PackedFloat32Array()
var _order := PackedInt32Array()
var _heap := PackedInt32Array()
var _side: int
var _neighbors: PackedInt32Array
var _sea: float

func build(grid: PackedVector3Array, side: int, sea: float, runoff: int, thermal: int) -> void:
    _side = side
    _sea = sea
    _order.clear()
    surface.clear()
    flow.clear()
    spill.clear()
    downstream.clear()
    _neighbors = PackedInt32Array([-side-1,-side,-side+1,-1,1,side-1,side,side+1])
    for step in thermal:
        _weather(grid)
    if runoff==0: return
    _flood(grid)
    _drain(grid)
    _channels(grid,roundi(480.0*pow(0.05,runoff*0.01)))

func _distance(a: Vector3, b: Vector3) -> float:
    return Vector2(a.x-b.x,a.z-b.z).length()

func _weather(grid: PackedVector3Array) -> void:
    var delta := PackedFloat32Array()
    delta.resize(grid.size())
    # Exchange once per edge above the angle of repose, using the previous pass.
    for j in _side:
        for i in _side:
            var k := j*_side+i
            for n in [k+1,k+_side]:
                if n>=grid.size() or (n==k+1 and i==_side-1): continue
                var slope := grid[k].y-grid[n].y
                var transfer := signf(slope)*maxf(0.0,absf(slope)-0.72*_distance(grid[k],grid[n]))*0.2
                delta[k] -= transfer
                delta[n] += transfer
    for k in grid.size():
        grid[k].y += delta[k]

# Binary min-heap keyed by spill height. Equal-height cells retain their flood
# parent as an acyclic route through flat lakes and saddles.
func _push(k: int) -> void:
    var i := _heap.size()
    _heap.append(k)
    while i>0:
        var parent := (i-1)>>1
        if spill[_heap[parent]]<=spill[k]: break
        _heap[i] = _heap[parent]
        i = parent
    _heap[i] = k

func _pop() -> int:
    var first := _heap[0]
    var end := _heap.size()-1
    var last := _heap[end]
    _heap.resize(end)
    if end==0: return first
    var i := 0
    while 2*i+1<end:
        var child := 2*i+1
        if child+1<end and spill[_heap[child+1]]<spill[_heap[child]]: child += 1
        if spill[last]<=spill[_heap[child]]: break
        _heap[i] = _heap[child]
        i = child
    _heap[i] = last
    return first

func _flood(grid: PackedVector3Array) -> void:
    spill.resize(grid.size())
    spill.fill(INF)
    downstream.resize(grid.size())
    downstream.fill(-1)
    # Existing sea-level basins and the outer rim are outlets.
    for k in grid.size():
        if grid[k].y<=_sea or k<_side or k>=grid.size()-_side or k%_side in [0,_side-1]:
            spill[k] = maxf(_sea,grid[k].y)
            _push(k)
    while not _heap.is_empty():
        var k := _pop()
        _order.append(k)
        for offset in _neighbors:
            var n := k+offset
            if n<0 or n>=grid.size() or spill[n]!=INF: continue
            # Both columns at the row wrap are already marked as outlets.
            spill[n] = maxf(grid[n].y,spill[k])
            downstream[n] = k
            _push(n)

func _drain(grid: PackedVector3Array) -> void:
    flow.resize(grid.size())
    flow.fill(1)
    # A strictly lower neighbor always left the heap earlier, so reverse flood
    # order also works after choosing the steepest D8 descent.
    for i in range(_order.size()-1,-1,-1):
        var k := _order[i]
        if downstream[k]<0: continue
        var best := 0.0
        for offset in _neighbors:
            var n := k+offset
            if spill[n]>=spill[k]: continue
            var grade := (spill[k]-spill[n])/_distance(grid[k],grid[n])
            if grade>best:
                best = grade
                downstream[k] = n
        flow[downstream[k]] += flow[k]

func _channels(grid: PackedVector3Array, threshold: int) -> void:
    surface.resize(grid.size())
    surface.fill(_sea)
    var incision := PackedFloat32Array()
    incision.resize(grid.size())
    for k in grid.size():
        if spill[k]>grid[k].y: surface[k] = spill[k]
        if flow[k]<threshold or grid[k].y<_sea: continue
        var n := downstream[k]
        var grade := 0.0
        if n>=0: grade = (spill[k]-spill[n])/_distance(grid[k],grid[n])
        # Stream-power approximation: discharge widens the bed and steeper
        # reaches cut deeper. Do not erode submerged lake floors.
        var discharge := minf(3.0,sqrt(float(flow[k])/threshold))
        var depth := 0.22+discharge*(0.24+0.38*minf(1.0,grade))
        var radius := 1.0+0.64*discharge
        surface[k] = spill[k]
        if grid[k].y==spill[k]: incision[k] = maxf(incision[k],depth)

        if grid[k].y<spill[k]: continue
        for dz in range(-2,3):
            for dx in range(-2,3):
                var bank := k+dz*_side+dx
                if bank<0 or bank>=grid.size() or flow[bank]>=threshold: continue
                var d := _distance(grid[k],grid[bank])
                if d>=radius or grid[bank].y<spill[bank]: continue
                var cut := depth*(1.0-d*d/(radius*radius))
                if cut<=incision[bank]: continue
                incision[bank] = cut
                surface[bank] = minf(spill[k],grid[bank].y)
    # NE-SW steps cross the mesh diagonal. Join them after widening so that
    # another bank cannot overwrite the connector with an uphill water level.
    for k in grid.size():
        var n := downstream[k]
        if n<0 or flow[k]<threshold or absi(n-k)!=_side-1: continue
        var a := k+signi(n-k)*_side
        var b := n-signi(n-k)*_side
        var mid := a if grid[a].y<grid[b].y else b
        if flow[mid]>=threshold or grid[mid].y<spill[mid]: continue
        surface[mid] = clampf(grid[mid].y,spill[n],spill[k])
        incision[mid] = maxf(incision[mid],grid[mid].y-surface[mid]+0.32)
    for k in grid.size():
        grid[k].y -= incision[k]
    # Extend water planes just under the dry bank. Otherwise interpolation to
    # sea level would pinch elevated channels into isolated dots.
    for k in grid.size():
        if surface[k]>grid[k].y: continue
        var bank := _sea
        for offset in _neighbors:
            var n := k+offset
            if n<0 or n>=grid.size() or surface[n]<=grid[n].y: continue
            if absi(n%_side-k%_side)>1: continue
            bank = maxf(bank,minf(surface[n],grid[k].y-0.38))
        surface[k] = bank
