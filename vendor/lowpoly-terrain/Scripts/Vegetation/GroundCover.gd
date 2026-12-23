extends RefCounted

# Keep the original numeric IDs: each form uses its ID as part of its seed.
enum Plant { BUSH = 4, GRASS, TALL, GOLD, WHITE, FUNGI, LITTER, REEDS, PADS }
const UP := Vector3.UP
const X := Vector3.RIGHT
var rng := RandomNumberGenerator.new()
var surface: SurfaceTool
var palette := StandardMaterial3D.new()
const WIND := preload("res://Shaders/Vegetation/MeadowWind.gdshader")
# Local height at full bend, peak displacement in metres, gust frequency.
const BEND := {
    Plant.BUSH: Vector3(1.1,0.105,1.9), Plant.GRASS: Vector3(0.37,0.105,3.1),
    Plant.TALL: Vector3(0.57,0.16,2.7), Plant.GOLD: Vector3(0.39,0.074,2.6),
    Plant.WHITE: Vector3(0.39,0.074,2.6), Plant.REEDS: Vector3(1.06,0.21,2.25)
}

func _init():
    palette.vertex_color_use_as_albedo = true
    palette.roughness = 1
    palette.cull_mode = BaseMaterial3D.CULL_DISABLED

func tri(a: Vector3,b: Vector3,c: Vector3,color: Color):
    surface.set_normal((c-a).cross(b-a).normalized())
    surface.set_color(color)
    for p in [a,b,c]: surface.add_vertex(p)

func stem(a: Vector3,b: Vector3,r: float,end_radius: float,color: Color):
    var axis := (b-a).normalized()
    var arm := axis.cross(X if absf(axis.x)<0.9 else UP).normalized()
    for i in 5:
        var u := arm.rotated(axis,i*TAU/5)
        var v := arm.rotated(axis,(i+1)*TAU/5)
        tri(a+r*u,b+end_radius*u,b+end_radius*v,color)
        tri(a+r*u,b+end_radius*v,a+r*v,color)

func crown(p: Vector3,r: float,h: float,color: Color):
    var lo := PackedVector3Array()
    var hi := PackedVector3Array()
    for i in 7:
        var ray := X.rotated(UP,-TAU*i/7)*r
        lo.append(p+ray*rng.randf_range(0.79,1.12)-UP*h*0.26)
        hi.append(p+ray.rotated(UP,0.28)*rng.randf_range(0.48,0.84)+UP*h*rng.randf_range(0.3,0.66))
    for i in 7:
        var j := (i+1)%7
        tri(lo[i],lo[j],hi[j],color)
        tri(lo[i],hi[j],hi[i],color.lightened(0.045))
        tri(hi[i],hi[j],p+UP*h,color.lightened(0.08))
        tri(lo[j],lo[i],p-UP*h*0.72,color.darkened(0.21))

func form(kind: int) -> Mesh:
    rng.seed = 3427+kind
    surface = SurfaceTool.new()
    surface.begin(Mesh.PRIMITIVE_TRIANGLES)
    if kind==Plant.BUSH:
        for i in 4: crown(X.rotated(UP,1.7*i)*0.39+UP*0.31,0.55,rng.randf_range(0.45,0.93),Color("547131"))
    else:
        var reeds := kind==Plant.REEDS
        var n := 3 if kind in [Plant.PADS,Plant.FUNGI] else 11
        for i in n:
            var ray := X.rotated(UP,i*2.4)
            var p := ray*rng.randf_range(0.04,0.34)
            if kind==Plant.PADS:
                var r := rng.randf_range(0.13,0.25)
                p.y = i*0.004
                for j in 7: tri(p,p+ray.rotated(UP,-j*0.8)*r,p+ray.rotated(UP,-(j+1)*0.8)*r,Color("679346"))
                if i==1: crown(p+UP*0.06,0.085,0.092,Color("ffcaad"))
            elif kind==Plant.FUNGI:
                stem(p-UP*0.07,p+UP*0.14,0.039,0.032,Color("dbc49a"))
                crown(p+UP*0.16,0.129,0.094,Color("bc4929"))
            elif kind==Plant.LITTER:
                tri(p+UP*0.02,p+ray*0.21,p+UP*0.04+ray.rotated(UP,0.85)*0.12,Color("c48633"))
            else:
                var h := rng.randf_range(0.2,0.44)*(2.8 if reeds else (1.53 if kind==Plant.TALL else 1.0))
                var tip := p+UP*h+ray*0.145
                var across := ray.cross(UP)*0.074
                tri(p-across-UP*0.15,p+across-UP*0.15,tip,Color("748136") if reeds else Color("889e41"))
                if reeds and i%4==0: stem(tip-UP*0.15,tip+UP*0.14,0.037,0.042,Color("74492c"))
                if kind in [Plant.GOLD,Plant.WHITE] and i%2==0:
                    crown(tip,0.094,0.067,Color("f6b12e") if kind==Plant.GOLD else Color("fff2d2"))
    surface.set_material(palette)
    return surface.commit()
