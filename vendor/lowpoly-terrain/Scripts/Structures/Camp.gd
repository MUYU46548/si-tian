extends Node3D

const Batch = preload("res://Scripts/Common/MeshBatch.gd")
const U := Vector3.UP
const X := Vector3.RIGHT
const BARK := Color("633b2b")
const OAK := Color("ab6839")
const CUT := Color("e5ac65")
const CORD := Color("ffe3a4")
const IRON := Color("42383a")
const STONE := Color("a59988")
const CANVAS := Color("edaa2d")
const RUST := Color("ba482b")
const TEAL := Color("30746b")

var _body := StaticBody3D.new()

func build_camp() -> void:
    add_child(_body)
    var m := Batch.new(713)
    _tent(m,Vector3(-0.45,0,-0.92))
    _hearth(m,Vector3(1.28,0,1.64))
    add_child(m.instance("Camp"))

func _box(base: Vector3,size: Vector3,yaw := 0.0) -> void:
    var hit := CollisionShape3D.new()
    var box := BoxShape3D.new()
    box.size = size
    hit.shape = box
    hit.position = base+U*size.y*0.5
    hit.rotation.y = yaw
    _body.add_child(hit)

func _tent(m: Batch,p: Vector3) -> void:
    var axes := Basis(U,0.26)
    var side := axes.x
    var front := axes.z*1.43
    var peak := p+U*2.12
    m.beam(peak-front*1.13,peak+front*1.13,0.09,BARK)
    m.tri(p-front-side*1.32,p-front+side*1.32,peak-front,CANVAS.darkened(0.22))
    m.plank(p+front*0.43+U*0.02,Vector3(1.4,0.04,2.35),RUST,axes)
    for i in 3:
        m.beam(p+front*(1.04+i*0.08)-side*0.69+U*0.043,p+front*(1.04+i*0.08)+side*0.69+U*0.043,0.024,CORD)
    m.tube(p-side*0.63+U*0.2,p+side*0.63+U*0.2,0.18,0.18,TEAL,9)
    for s: int in [-1,1]:
        var foot := p+side*s*1.32
        var end := front*s
        m.quad(peak-end,foot-end,foot+end,peak+end,CANVAS)
        m.beam(foot-front,foot+front,0.095,RUST)
        m.beam(foot-front,peak-front,0.065,OAK)
        m.beam(foot+front,peak+front,0.08,CORD)
        # Turned-back door flaps leave the bedroll visible.
        var tie := foot.lerp(peak,0.27)+front+axes.z*0.1
        m.tri(peak+front,foot+front,tie,CANVAS)
        m.tri(peak+front,tie,p+front+side*s*0.74,Color("ffca59"))
        m.tri(foot+front,tie,p+front+side*s*0.74,OAK)
        m.beam(peak+front,tie,0.05,CORD)
        for t: int in [-1,1]:
            var peg := foot+side*s*0.48+front*t*0.8
            m.beam(peg,peg+U*0.22,0.07,BARK)
            m.beam(peg+U*0.16,foot.lerp(peak,0.46)+front*t*0.84,0.021,CORD)
    _box(p,Vector3(2.26,1.65,2.78),0.26)

func _hearth(m: Batch,p: Vector3) -> void:
    m.tube(p,p+U*0.04,0.56,0.54,IRON,12)
    for i in 12:
        var ray := X.rotated(U,i*TAU/12)
        m.clump(p+ray*0.59+U*0.08,Vector3(0.2,m.rand(0.14,0.23),0.2),STONE.darkened(m.rand(0,0.32)))
    for i in 3:
        var arm := X.rotated(U,i*PI/3)*0.44
        var c := p+U*(0.12+i*0.08)
        m.tube(c-arm,c+arm,0.09,0.08,BARK)
        m.tube(c+arm,c+arm*1.02,0.065,0.065,CUT)
        var coal := p+arm*0.34+U*0.24
        m.tube(coal,coal+U*(0.52-i*0.1)-X*0.08,0.15,0.01,Color("ff7623"))
        m.clump(coal+U*0.06,Vector3(0.13,0.23,0.13),Color("ffcf41"))
    _box(p,Vector3(1.17,0.32,1.17))
