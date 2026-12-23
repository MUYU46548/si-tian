extends "res://Scripts/Common/MeshBatch.gd"

const BARK := Color("623b2b")
const OAK := Color("915035")
const IRON := Color("3b3031")

static func deck(x: float) -> float:
    return 1.24-0.021*x*x

func bridge() -> MeshInstance3D:
    var paper := preload("res://Scripts/Common/MeshBatch.gd").new(0)
    for i in range(-16,17):
        var x := i*0.29
        var tint := Color("bb7642").darkened(rand(0.0,0.28))
        var axes := Basis(Z,atan(-0.042*x))
        plank(Vector3(x,deck(x)-0.055,rand(-0.035,0.035)),Vector3(0.278,0.12,rand(2.35,2.52)),tint,axes)
        for side in [-0.8,0.8]:
            plank(Vector3(x,deck(x)+0.01,side),Vector3(0.038,0.016,0.038),IRON,axes)
    for side: float in [-1.0,1.0]:
        var last := Vector3.ZERO
        for i in range(-3,4):
            var x := 1.49*i
            var p := Vector3(x,deck(x),side)
            var tall := absi(i)==3 and x*side<0.0
            var h := 2.26 if tall else 1.02
            var foot := -0.39 if absi(i) in [1,2] else p.y-0.38
            beam(Vector3(x,foot,side),p+U*h,0.18,BARK)
            plank(p+U*h,Vector3(0.24,0.075,0.24),OAK)
            for k in 2:
                plank(p+U*(0.7+0.055*k),Vector3(0.205,0.037,0.205),Color("c89458"))
            if i> -3:
                beam(last-U*0.2,p-U*0.2,0.24,BARK)
                beam(last+U*0.86,p+U*0.86,0.125,OAK)
                beam(last+U*0.36,p+U*0.36,0.068,BARK)
            if absi(i)==1:
                for dx: float in [-0.86,0.86]:
                    beam(p-U*0.98,p+X*dx-U*0.21,0.13,OAK)
            if tall:
                var top := p+U*2.08
                beam(top-X*0.62,top+X*0.62,0.105,BARK)
                var center := top+X*side*0.43-U*0.44
                tube(center,center+U*0.43,0.02,0.02,IRON)
                paper.tube(center-U*0.21,center+U*0.21,0.168,0.168,Color("ffcb63"),8)
                for cap: float in [-1.0,1.0]:
                    tube(center+U*cap*0.19,center+U*cap*0.26,0.215,0.154,IRON,8)
                for j in 4:
                    var rail := center+X.rotated(U,PI*0.5*j)*0.167
                    beam(rail-U*0.19,rail+U*0.19,0.021,BARK)
            last = p
    var span := instance("Bridge")
    span.add_child(paper.instance("Lanterns",false))
    return span
