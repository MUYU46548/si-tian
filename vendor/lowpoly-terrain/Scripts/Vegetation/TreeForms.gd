@tool
extends "res://Scripts/Common/MeshBatch.gd"

const Forms = preload("res://Scripts/Vegetation/TreeForms.gd")
const NAMES := ["橡树", "阔叶树", "松树", "白桦", "垂柳", "枫树", "金叶树", "枯树", "老树", "幼树"]
enum { OAK, BROAD, PINE, BIRCH, WILLOW, MAPLE, GOLD, DEAD, ELDER, YOUNG }
# Height, trunk radius, radial reach of the first limbs (metres).
const SIZE := [Vector3(9,0.44,3.15),Vector3(7,0.25,1.98),Vector3(11,0.29,2.3),
    Vector3(9,0.16,1.43),Vector3(8,0.46,2.84),Vector3(7,0.29,2.36),
    Vector3(8,0.22,1.91),Vector3(6,0.3,1.78),Vector3(10,0.7,4.25),Vector3(2.5,0.07,0.6)]
const COLORS := [Color("819843"),Color("589052"),Color("345e4b"),Color("e4ba44"),
    Color("9bb546"),Color("dc4929"),Color("ffa914"),Color.BLACK,Color("70803a"),Color("c2cb54")]
const LIMBS := [10,8,9,11,10,9,9,7,11,6]
var kind: int
var lod: int
var height: float
var radius: float
var reach: float
var density: float
var count: int
var bark: Color
var leaf: Color
var spine := PackedVector3Array()
var radii := PackedFloat32Array()

static func material(wind: bool) -> ShaderMaterial:
    var mat := ShaderMaterial.new()
    mat.shader = preload("res://Shaders/Vegetation/TreeWind.gdshader")
    mat.set_shader_parameter("wind_enabled",wind)
    return mat

static func build(species: int,seed_value: int,level := 0,options := {}) -> ArrayMesh:
    var tree := Forms.new(hash([seed_value,species]))
    tree.generate(species,level,options)
    return tree.st.commit()

func generate(species: int,level: int,options: Dictionary):
    kind = species
    lod = level
    var size: Vector3 = SIZE[kind]
    height = size.x*options.get("height",1.0)
    radius = size.y*options.get("width",1.0)
    reach = size.z*options.get("crown",1.0)
    density = options.get("density",1.0)
    count = roundi(LIMBS[kind]*options.get("branches",1.0))
    bark = Color("ede1c9") if kind==BIRCH else Color("664336").darkened(rand(0,0.24))
    if kind==DEAD: bark = Color("867169")
    bark.a = 0.0
    leaf = COLORS[kind]
    leaf.h = wrapf(leaf.h+options.get("hue",0.0)+rand(-0.014,0.014),0,1)
    _trunk()
    if kind==PINE: _fir()
    else: _branches()

# Adjacent segments share a ring so sharp bends don't split open. Bark seams
# follow the same azimuth up the stem, even as its radius narrows.
func _stem(points: PackedVector3Array,widths: PackedFloat32Array,sides: int,tint: Color):
    var axis := (points[-1]-points[0]).normalized()
    var arm := axis.cross(Z if absf(axis.z)<0.85 else X).normalized()
    var last := PackedVector3Array()
    for j in points.size():
        var normal := (points[mini(j+1,points.size()-1)]-points[maxi(j-1,0)]).normalized()
        arm = arm.slide(normal).normalized()
        var ring := PackedVector3Array()
        for i in sides:
            ring.append(points[j]+arm.rotated(normal,TAU*i/sides)*widths[j])
        if j>0:
            for i in sides:
                var shade := tint.darkened(0.05*((i*3)%5))
                quad(last[i-1],ring[i-1],ring[i],last[i],shade)
                if kind==BIRCH and sides==9 and j<6:
                    _birch_mark(last[i-1],ring[i-1],ring[i],last[i],i,j)
                if j==points.size()-1: tri(points[j],ring[i],ring[i-1],tint)
        last = ring

func _trunk():
    var crooked := 0.055
    if kind in [ELDER,DEAD,WILLOW]: crooked = 0.124
    if kind in [PINE,BIRCH]: crooked = 0.021
    var direction := X.rotated(U,rand(0,TAU))
    var top := 1.0 if kind in [PINE,DEAD] else 0.86
    for t: float in [-0.018,0.08,0.26,0.43,0.6,0.74,top]:
        var bend := direction.rotated(U,rand(-0.95,0.95))*height*crooked*maxf(0,t)*rand(0.7,1.6)
        spine.append(U*height*t+bend)
        radii.append(radius*(1.6 if t<0 else 1.05-t/top))
    _stem(spine,radii,9-lod*3,bark)
    var state := rng.state
    if lod<2:
        for i in (8 if lod==0 else 4):
            var ray := X.rotated(U,i*2.4)
            var elbow := (ray*rand(1.1,2.2)+U*0.6)*radius
            var end := (ray.rotated(U,rand(-0.42,0.42))*rand(3.6,5.2)-U*0.37)*radius
            _stem([U*radius*1.93,elbow,end],[radius*0.73,radius*0.52,radius*0.09],5-lod,bark)
    rng.state = state

func _birch_mark(a: Vector3,b: Vector3,c: Vector3,d: Vector3,i: int,j: int):
    var t := 0.12+0.75*fposmod(i*0.618+j*0.343,1.0)
    var offset := (c-a).cross(b-a).normalized()*0.003
    var left := a.lerp(b,t)+offset
    var right := d.lerp(c,t+0.01)+offset
    var p := left.lerp(right,0.37)
    var h := (b-a)*0.011
    quad(left,p+h,right,p-h,Color(0.26,0.2,0.18,0))

func _branches():
    var phase := rand(0,TAU)
    for i in count:
        var t := float(i)/count
        var along := 2.0+t*3.34
        var j := int(along)
        var a := spine[j].lerp(spine[j+1],along-j)
        var ray := X.rotated(U,phase+i*2.4+rand(-0.25,0.25))
        var spread := reach*(1.0-0.55*t*t)*rand(0.77,1.12)
        var center := a+ray*spread*0.49+U*height*rand(0.065,0.18)*(1.0-t*0.6)
        var tip := a+ray.rotated(U,rand(-0.32,0.32))*spread
        tip.y = height*(0.54+t*0.35+rand(-0.055,0.047))
        var fork := center+ray.rotated(U,1.0)*spread*0.52+U*(tip.y-center.y)*0.68
        var r := radius*(0.49-t*0.29)
        var state := rng.state
        if lod<2 or kind==DEAD:
            _stem([a,center,tip],[r,r*0.61,r*0.1],6-lod*2 if lod<2 else 3,bark)
        if lod==0 or (kind==DEAD and lod==1):
            _stem([center,fork],[r*0.53,r*0.09],4,bark)
            var twig := tip.lerp(center,0.44)
            _stem([twig,twig+ray.rotated(U,-1.1)*spread*0.27+U*height*0.092],[r*0.26,r*0.04],3,bark)
        if kind!=DEAD:
            var size := Vector3(reach*0.54,height*0.14,reach*0.49)*sqrt(density)
            if kind in [OAK,ELDER,WILLOW]: size.y *= 0.84
            _crown(tip,size,ray)
            if lod<2: _crown(fork,size*0.79,-ray)
            if kind==WILLOW: _curtain(tip,ray,size)
        # Detail and foliage draw counts must never change subsequent limbs.
        rng.state = state
    if kind!=DEAD:
        _crown(spine[-1],Vector3(reach*0.65,height*0.15,reach*0.65)*sqrt(density),X)

func _crown(p: Vector3,size: Vector3,ray: Vector3):
    var color := leaf.darkened(clampf(0.42-p.y/height*0.48+rand(-0.06,0.08),0,0.36))
    color.h = wrapf(color.h+rand(-0.025,0.025),0,1)
    if lod==2:
        var scale := size*1.26
        for i in 5:
            var a := p+X.rotated(U,TAU*i/5)*scale
            var b := p+X.rotated(U,TAU*(i+1)/5)*scale
            tri(a,p+U*scale.y,b,color)
            tri(b,p-U*scale.y,a,color.darkened(0.18))
        return
    clump(p,size,color)
    if lod==1: return
    for i in 6:
        var axis := ray.rotated(U,i*2.4)
        var offset := axis*rand(0.52,0.87)+U*rand(-0.42,0.55)
        var base := p+offset*size
        var tint := color.lightened(rand(0,0.1)).darkened(maxf(0,-offset.y*0.34))
        clump(base,size*rand(0.39,0.64),tint)
        # Folded sprays soften the silhouette without alpha cards or textures.
        for j in roundi(11*density):
            var v := axis.rotated(U,rand(-1.32,1.32))
            var start := base+(v*rand(0.18,0.52)+U*rand(-0.4,0.38))*size
            var length := rand(0.095,0.22)*size.y
            var end := start+(v+U*rand(-1.2,0.75))*length
            var side := v.cross(U)*length*0.45
            var mid := start.lerp(end,0.44)+U*length*0.24
            quad(start,mid-side,end,mid+side,tint.lightened(rand(0.01,0.17)))

func _curtain(p: Vector3,ray: Vector3,size: Vector3):
    for i in [22,9,4][lod]:
        var v := ray.rotated(U,rand(-1.45,1.45))
        var a := p+v*size*rand(0.32,0.8)
        var b := a+v*0.38-U*height*0.18
        var c := b-U*height*rand(0.08,0.25)-v*0.14
        var width := v.cross(U)*size.x*rand(0.03,0.095)*(1+lod)
        var tint := leaf.darkened(rand(0.05,0.41))
        quad(a-width,a+width,b+width,b-width,tint)
        tri(b-width,b+width,c,tint.lightened(0.085))
        if lod==0:
            for j in 8:
                var tip := b.lerp(c,j*0.12)
                tri(tip-width,tip+width,tip+width*(2 if j%2 else -2)-U*0.31,tint)

func _fir():
    for i in count:
        var t := float(i)/count
        var apex := U*height*(0.45+0.55*i/float(count-1))
        var spread := reach*(1.0-0.83*t)*sqrt(density)
        var color := leaf.lightened(t*0.11)
        var n: int = [15,10,6][lod]
        var rim := PackedVector3Array()
        for j in n:
            var ray := X.rotated(U,TAU*j/n+2.4*i)
            rim.append(apex+ray*spread*rand(0.74,1.11)-U*height*rand(0.15,0.23))
        for j in n:
            tri(rim[j-1],apex,rim[j],color)
            tri(rim[j],apex-U*height*0.17,rim[j-1],color.darkened(0.35))
            if lod==0:
                var end := rim[j]
                var shoulder := apex.lerp(end,0.57)
                var side := end.cross(U).normalized()*spread*0.2
                var ridge := shoulder+U*0.31
                var tip := end*Vector3(1.13,1.0,1.13)-U*0.17
                quad(shoulder-side,ridge,shoulder+side,tip,color.lightened(rand(0.02,0.13)))
