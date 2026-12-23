@tool
extends RefCounted

# Bake the small, individually tinted pieces into one flat-shaded surface.
var st := SurfaceTool.new()
var rng := RandomNumberGenerator.new()
const U := Vector3.UP
const X := Vector3.RIGHT
const Z := Vector3.BACK

func _init(world_seed: int):
    rng.seed = world_seed
    st.begin(Mesh.PRIMITIVE_TRIANGLES)

func rand(a: float,b: float) -> float:
    return rng.randf_range(a,b)

func tri(a: Vector3,b: Vector3,c: Vector3,tint: Color):
    st.set_color(tint)
    st.set_normal((c-a).cross(b-a).normalized())
    st.add_vertex(a)
    st.add_vertex(b)
    st.add_vertex(c)

func quad(a: Vector3,b: Vector3,c: Vector3,d: Vector3,tint: Color):
    tri(a,b,c,tint)
    tri(a,c,d,tint)

func plank(p: Vector3,size: Vector3,tint: Color,axes := Basis.IDENTITY):
    var a := axes.x*size.x*0.5
    var b := axes.y*size.y*0.5
    var c := axes.z*size.z*0.5
    for signum in [-1.0,1.0]:
        var x: Vector3 = a*signum
        var z: Vector3 = c*signum
        quad(p-x-b+z,p-x+b+z,p+x+b+z,p+x-b+z,tint)
        quad(p+x-b+z,p+x+b+z,p+x+b-z,p+x-b-z,tint.darkened(0.08))
        var y: Vector3 = b*signum
        quad(p-a+y-z,p+a+y-z,p+a+y+z,p-a+y+z,tint.lightened(0.04))

func beam(a: Vector3,b: Vector3,width: float,tint: Color):
    var axis := (b-a).normalized()
    var side := axis.cross(Z if absf(axis.z)<0.9 else X).normalized()
    plank(a.lerp(b,0.5),Vector3(width,a.distance_to(b),width),tint,Basis(side,axis,side.cross(axis)))

func tube(a: Vector3,b: Vector3,r: float,end_r: float,tint: Color,n := 6):
    var axis := (b-a).normalized()
    var arm := axis.cross(Z if absf(axis.z)<0.9 else X).normalized()
    for i in n:
        var v := arm.rotated(axis,TAU*i/n)
        var w := arm.rotated(axis,TAU*(i+1)/n)
        quad(a+r*v,b+end_r*v,b+end_r*w,a+r*w,tint.darkened(0.04*(i%3)))
        tri(b,b+end_r*w,b+end_r*v,tint.lightened(0.09))

func clump(p: Vector3,size: Vector3,tint: Color):
    var lo := PackedVector3Array()
    var hi := PackedVector3Array()
    for i in 8:
        var ray := X.rotated(U,-TAU*i/8)
        lo.append(p+size*(ray*rand(0.77,1.12)-U*rand(0.06,0.42)))
        hi.append(p+size*(ray.rotated(U,-0.32)*rand(0.56,0.92)+U*rand(0.24,0.72)))
    for i in 8:
        var j := (i+1)%8
        quad(lo[i],lo[j],hi[j],hi[i],tint.darkened(rand(0.01,0.16)))
        tri(hi[i],hi[j],p+U*size.y,tint.lightened(rand(0.01,0.12)))
        tri(lo[j],lo[i],p-U*size.y*0.74,tint.darkened(0.33))

func instance(label: String,lit := true) -> MeshInstance3D:
    var part := MeshInstance3D.new()
    part.name = label
    part.mesh = st.commit()
    var mat := StandardMaterial3D.new()
    mat.vertex_color_use_as_albedo = true
    mat.roughness = 0.95
    mat.cull_mode = BaseMaterial3D.CULL_DISABLED
    if not lit: mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
    part.material_override = mat
    part.layers = 2
    return part
