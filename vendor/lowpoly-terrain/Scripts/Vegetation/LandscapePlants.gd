@tool
extends "res://Scripts/Common/MeshBatch.gd"

enum Kind { PALM = 20, CACTUS, ACACIA, CHERRY, JUNGLE, FERN, BLOSSOMS, DRY_GRASS, AGAVE }

const ROOT := Vector3(0,-0.15,0)
var _spread: float
var _far: bool

func form(kind: int, crown: float, distant: bool) -> ArrayMesh:
    _spread = clampf(crown,0.5,1.8)
    _far = distant
    match kind:
        Kind.PALM: _palm()
        Kind.CACTUS: _cactus()
        Kind.ACACIA, Kind.CHERRY, Kind.JUNGLE: _broadleaf(kind)
        Kind.FERN: _fern()
        Kind.BLOSSOMS: _blossoms()
        Kind.DRY_GRASS: _dry_grass()
        Kind.AGAVE: _agave()
        _:
            push_error("Unknown landscape plant kind: %d" % kind)
            return ArrayMesh.new()
    return st.commit()

# Shared rings close the outside of each bend. Keep the buried ring horizontal.
func _stem(path: PackedVector3Array, radii: PackedFloat32Array, tint: Color, sides: int, ribbed := false):
    var axis := (path[1]-path[0]).normalized()
    var spoke := axis.cross(Z if absf(axis.z)<0.9 else X).normalized()
    var previous := PackedVector3Array()
    for j in path.size():
        var tangent := (path[mini(j+1,path.size()-1)]-path[maxi(j-1,0)]).normalized()
        if j==0 and path[0]==ROOT: tangent = U
        spoke = spoke.slide(tangent).normalized()
        var ring := PackedVector3Array()
        for i in sides:
            var radius := radii[j]
            if ribbed and i%2: radius *= 0.86
            ring.append(path[j]+spoke.rotated(tangent,TAU*i/sides)*radius)
        if j>0:
            for i in sides:
                var shade := 0.16*(i%2) if ribbed else 0.045*((i+j)%3)
                quad(previous[i-1],ring[i-1],ring[i],previous[i],tint.darkened(shade))
                if j==path.size()-1:
                    tri(path[j],ring[i],ring[i-1],tint.lightened(0.08))
        previous = ring

func _palm():
    var h := rand(5.1,7.9)
    var lean := X.rotated(U,rand(0,TAU))*h*rand(0.16,0.31)
    var neck := U*h+lean
    var bend := U*h*0.52+lean*0.75
    var bark := Color("91603b00")
    if _far:
        _stem([ROOT,bend,neck],[0.29,0.18,0.13],bark,5)
    else:
        _stem([ROOT,U*h*0.22+lean*0.38,bend,U*h*0.8+lean*0.97,neck],
            [0.32,0.215,0.18,0.14,0.17],bark,8)
    var phase := rand(0,TAU)
    for i in 12:
        var ray := X.rotated(U,phase+i*2.4)
        var tier := i/11.0
        var length := (3.05-tier*1.45)*_spread*rand(0.88,1.12)
        var lift := 0.48+tier*0.9
        var drop := rand(1.05,1.45)-tier*2.05
        var green := Color("397532").lerp(Color("9dbd3c"),tier)
        var tip := neck+ray*length-U*drop
        var wing := ray.cross(U)*0.42*_spread
        if _far:
            _blade(neck,neck+ray*length*0.52+U*(lift-drop*0.5),tip,wing,green)
            continue
        # Each pair shares the midrib but sweeps forward to a separate pointed edge.
        var p := neck
        for j in 7:
            var t := (j+1)/7.0
            var q := neck.lerp(tip,t)+U*(4.0*t*(1.0-t)*lift)
            var width := sin(PI*(t-0.07))
            var edge := p.lerp(q,0.35)+ray*length*0.11-U*0.15*width
            var end := q+ray*length*0.045-U*0.23*width
            var side := wing*width
            quad(p,q,end+side*0.82,edge+side,green)
            quad(q,p,edge-side,end-side*0.82,green.darkened(0.12))
            p = q
    if not _far:
        for i in 3:
            var fruit := neck+X.rotated(U,phase+i*TAU/3)*0.17-U*0.17
            clump(fruit,Vector3(0.15,0.2,0.15),Color("80602b00"))

func _cactus():
    var h := rand(4.3,6.6)
    var r := h*0.059
    var skin := Color("47845b00").darkened(rand(0,0.13))
    _stem([ROOT,U*(h-r),U*h],[r,r,r*0.51],skin,6 if _far else 14,not _far)
    var phase := rand(0,TAU)
    var arms := rng.randi_range(3,4)
    for i in arms:
        var ray := X.rotated(U,phase+i*2.4)
        var joint := U*h*(0.25+0.085*i)
        var reach := ray*rand(1.18,1.62)*_spread
        var elbow := joint+reach+U*r*1.25
        var tip := reach+U*h*rand(0.69,0.94)
        var width := r*rand(0.56,0.71)
        if _far:
            _stem([joint,elbow,tip],[width,width,width*0.84],skin,4)
        else:
            _stem([joint,joint+reach*0.66,elbow,tip-U*width,tip],
                [width,width,width,width,width*0.48],skin,10,true)
            if i%2==0:
                clump(tip,Vector3(0.14,0.16,0.14),Color("ed6550"))

func _broadleaf(kind: int):
    var phase := rand(0,TAU)
    var ray := X.rotated(U,phase)
    var h := rand(4.8,6.4)
    var fork := 0.39
    var radius := 0.28
    var reach := 2.4
    var depth := 0.55
    var bark := Color("65443200")
    var leaf := Color("91a438")
    var count := 6
    if kind==Kind.CHERRY:
        fork = 0.3
        reach = 1.72
        depth = 1.21
        bark = Color("51313500")
        leaf = Color("f793b1")
        count = 7
    elif kind==Kind.JUNGLE:
        h = rand(7.6,9.7)
        fork = 0.58
        radius = 0.51
        reach = 2.55
        depth = 1.85
        bark = Color("62473800")
        leaf = Color("38814a")
        count = 8
    reach *= _spread
    var crotch := U*h*fork+ray*rand(0.24,0.58)
    var center := U*(h-depth)-ray*0.22
    _stem([ROOT,crotch,center],[radius*1.36,radius*0.82,radius*0.32],bark,5 if _far else 8)
    _canopy(center,reach*0.93,depth,leaf.lightened(0.09))
    for i in count:
        var direction := ray.rotated(U,TAU*i/count+rand(-0.19,0.19))
        var offset := direction*reach*rand(0.8,1.12)
        var drop := rand(0.02,0.19) if kind==Kind.ACACIA else depth*rand(0.24,0.96)
        var pad := center+offset-U*drop
        var start := crotch.lerp(center,rand(0.0,0.34))
        var knee := start.lerp(pad,0.48)+direction.cross(U)*reach*rand(-0.16,0.16)
        knee.y -= 0.42 if kind==Kind.CHERRY else 0.15
        var tint := leaf.darkened(rand(0.0,0.16))
        if _far:
            tube(start,pad,radius*0.52,0.06,bark,3)
        else:
            _stem([start,knee,pad],[radius*0.53,radius*0.36,0.05],bark,5)
        _canopy(pad,reach*0.76,depth,tint)
        if _far: continue
        var twig := pad+direction.rotated(U,0.91)*reach*0.45-U*depth*0.32
        tube(knee,twig,radius*0.27,0.035,bark,4)
        _canopy(twig,reach*0.43,depth*0.68,tint.lightened(0.14))
        if kind==Kind.JUNGLE and i%2==0:
            var anchor := pad+offset*0.32
            var low := anchor-U*(2.6+0.23*i)+direction*0.28
            tube(anchor,low,0.052,0.019,Color("457339"),3)
        if kind==Kind.JUNGLE:
            var foot := ROOT+direction*1.32
            var ridge := U*0.42+direction*0.81
            var side := direction.cross(U)*0.24
            var high := ROOT.lerp(crotch,0.46)
            quad(ROOT+side,high,ridge,foot,bark)
            quad(foot,ridge,high,ROOT-side,bark.darkened(0.14))

func _canopy(p: Vector3, width: float, depth: float, tint: Color):
    if not _far:
        # Extra facets must not change the seeded positions of later branches.
        var state := rng.state
        clump(p,Vector3(width,depth,width),tint)
        rng.state = state
        return
    var top := p+U*depth
    var bottom := p-U*depth*0.76
    var a := p+X*width
    for i in 6:
        var b := p+X.rotated(U,-TAU*(i+1)/6)*width
        tri(a,b,top,tint)
        tri(b,a,bottom,tint.darkened(0.26))
        a = b

# Two facets on either side of a raised midrib.
func _blade(base: Vector3, ridge: Vector3, tip: Vector3, wing: Vector3, tint: Color):
    var edge := ridge-U*wing.length()*0.36
    tri(base,ridge,edge+wing,tint)
    tri(ridge,tip,edge+wing,tint.lightened(0.08))
    tri(ridge,base,edge-wing,tint.darkened(0.14))
    tri(tip,ridge,edge-wing,tint)

func _shoot(base: Vector3, elbow: Vector3, tip: Vector3, side: Vector3, tint: Color):
    quad(base-side,elbow-side*0.6,elbow+side*0.6,base+side,tint)
    tri(elbow-side*0.6,tip,elbow+side*0.6,tint.lightened(0.13))

func _fern():
    var phase := rand(0,TAU)
    var count := 4 if _far else 5
    var pairs := 2 if _far else 3
    for i in count:
        var ray := X.rotated(U,phase+TAU*i/count)
        var side := ray.cross(U)
        var elbow := ray*0.26+U*rand(0.28,0.51)
        var tip := elbow+ray*rand(0.26,0.4)-U*0.12
        var green := Color("68a544").darkened(rand(0,0.22))
        _shoot(Vector3.ZERO,elbow,tip,side*0.024,green)
        for j in pairs:
            var t := j/float(pairs)
            var a := elbow.lerp(tip,t)
            var b := elbow.lerp(tip,t+0.9/pairs)
            var edge := b+ray*0.045+U*0.03
            var wing := side*(0.145-0.09*t)
            tri(a,b,edge+wing,green)
            tri(b,a,edge-wing,green.lightened(0.12))

func _blossoms():
    var phase := rand(0,TAU)
    var count := 3 if _far else 4
    for i in count:
        var ray := X.rotated(U,phase+TAU*i/count)
        var side := ray.cross(U)
        var base := ray*0.048
        var bud := ray*rand(0.11,0.2)+U*rand(0.31,0.55)
        var stem := Color("528642")
        quad(base-side*0.012,bud-side*0.008,bud+side*0.008,base+side*0.012,stem)
        tri(base,base.lerp(bud,0.45),ray*0.25+U*0.18,stem)
        tri(base,side*0.19+U*0.22,base.lerp(bud,0.41),stem.lightened(0.19))
        var pink := Color("ed578e").lightened(rand(0,0.35))
        for j in 5:
            var petal := ray.rotated(U,-TAU*j/5)
            var rim := bud+petal*0.077+U*0.034
            var half := petal.cross(U)*0.046
            tri(bud,rim-half,rim+half,pink.lightened(0.06*(j%2)))
        var heart := bud+U*0.015
        tri(heart-X*0.026-Z*0.014,heart+X*0.026-Z*0.014,heart+Z*0.028,Color("ffcf51"))

func _dry_grass():
    var phase := rand(0,TAU)
    for i in (8 if _far else 14):
        var ray := X.rotated(U,phase+i*2.4)
        var side := ray.cross(U)
        var straw := Color("b7803d").lerp(Color("f2d687"),rand(0,1))
        var base := ray*rand(0.01,0.09)
        var h := rand(0.59,0.79) if i<4 else rand(0.24,0.53)
        var elbow := base+ray*0.06+U*h*0.61
        var tip := base+ray*rand(0.13,0.32)+U*h
        _shoot(base,elbow,tip,side*rand(0.014,0.03),straw)
        if i<4 and not _far:
            var grain := (tip-elbow).normalized()*0.072
            quad(tip-grain,tip-side*0.025,tip+grain,tip+side*0.025,Color("e6b960"))

func _agave():
    var phase := rand(0,TAU)
    var count := 7 if _far else 12
    for i in count:
        var ray := X.rotated(U,phase+i*2.4)
        var tier := i/float(count-1)
        var reach := ray*(0.59-0.49*tier)*rand(0.86,1.1)
        var rise := U*(0.23+0.62*tier)
        var ridge := reach*0.46+rise*0.35+U*0.065
        var blue := Color("28736a").lerp(Color("a9ce79"),tier)
        _blade(Vector3.ZERO,ridge,reach+rise,ray.cross(U)*(0.105-0.046*tier),blue)
