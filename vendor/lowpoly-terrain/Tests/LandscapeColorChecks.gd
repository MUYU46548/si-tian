extends SceneTree

const Ground = preload("res://Scripts/World/RandomLandscapeGround.gd")
const Editor = preload("res://Scripts/World/LandscapeMapEditor.gd")
const RecipePanel = preload("res://Scripts/UI/RandomLandscapePanel.gd")
const MAP_FILE := "user://landscape-color-check.lpmap"
const IMAGE_TOLERANCE := 2

var failures := 0
var kept_meshes := []

func _initialize() -> void:
    run.call_deferred()

func expect(ok: bool, message: String) -> void:
    if ok: return
    failures += 1
    push_error(message)
    print("FAIL: ",message)

func wait_render() -> void:
    if DisplayServer.get_name() == "headless":
        await process_frame
    else:
        await RenderingServer.frame_post_draw

func raw(mesh) -> Dictionary:
    return RenderingServer.mesh_get_surface(mesh.get_rid(),0)

func byte_diff(a: PackedByteArray,b: PackedByteArray) -> int:
    var count := 0
    for i in mini(a.size(),b.size()):
        if a[i] != b[i]: count += 1
    return count

func max_color_delta(a: PackedByteArray,b: PackedByteArray,count: int) -> int:
    var maximum := 0
    for v in count:
        for channel in 4:
            maximum = maxi(maximum,absi(a[v*12+channel]-b[v*12+channel]))
    return maximum

func probe_bytes(color: Color) -> PackedByteArray:
    var st := SurfaceTool.new()
    st.begin(Mesh.PRIMITIVE_TRIANGLES)
    st.set_color(color)
    st.add_vertex(Vector3.ZERO)
    st.add_vertex(Vector3.RIGHT)
    st.add_vertex(Vector3.BACK)
    var arrays: Array = st.commit_to_arrays()
    var mesh := ArrayMesh.new()
    mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES,arrays)
    kept_meshes.append(mesh)
    var instance := MeshInstance3D.new()
    instance.mesh = mesh
    root.add_child(instance)
    await wait_render()
    var result: PackedByteArray = raw(mesh).attribute_data.slice(0,4)
    instance.free()
    return result

func fresh_surface(ground) -> ArrayMesh:
    var st := SurfaceTool.new()
    st.begin(Mesh.PRIMITIVE_TRIANGLES)
    st.set_smooth_group(-1)
    for j in Ground.SIDE:
        for i in Ground.SIDE:
            var k := j*Ground.SIDE+i
            var dx = ground.grid_point(k+mini(1,Ground.SIDE-1-i))-ground.grid_point(k-mini(1,i))
            var dz = ground.grid_point(k+mini(Ground.SIDE,(Ground.SIDE-1-j)*Ground.SIDE))-ground.grid_point(k-mini(Ground.SIDE,j*Ground.SIDE))
            var p: Vector3 = ground.grid_point(k)
            var slope = Vector2(dx.y/dx.x,dz.y/dz.z).length()
            var level = ground._water_rows[j] if ground._water_grid.is_empty() else ground._water_grid[k]-ground.water_level
            st.set_color(ground._tint(p,slope))
            st.set_uv(Vector2(level,0))
            st.add_vertex(p)
            if i == 0 or j == 0: continue
            for q in [k-Ground.SIDE-1,k-Ground.SIDE,k,k-Ground.SIDE-1,k,k-1]: st.add_index(q)
    st.generate_normals()
    st.deindex()
    var arrays: Array = st.commit_to_arrays()
    arrays[Mesh.ARRAY_TANGENT] = null
    var mesh := ArrayMesh.new()
    mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES,arrays,[],{},Mesh.ARRAY_FLAG_USE_DYNAMIC_UPDATE)
    kept_meshes.append(mesh)
    return mesh

func check_full_rebuild(ground,label: String) -> void:
    ground.refresh_terrain()
    var reference := fresh_surface(ground)
    var reference_instance := MeshInstance3D.new()
    reference_instance.mesh = reference
    root.add_child(reference_instance)
    await wait_render()
    var actual := raw(ground._ground.mesh)
    var expected := raw(reference)
    reference_instance.free()
    var actual_attr: PackedByteArray = actual.attribute_data
    var expected_attr: PackedByteArray = expected.attribute_data
    var color_bytes := 0
    var uv_custom_bytes := 0
    for v in actual.vertex_count:
        for b in 4:
            if actual_attr[v*12+b] != expected_attr[v*12+b]: color_bytes += 1
        for b in range(4,12):
            if actual_attr[v*12+b] != expected_attr[v*12+b]: uv_custom_bytes += 1
    var maximum_color_delta := max_color_delta(actual_attr,expected_attr,actual.vertex_count)
    print(label," full color_bytes=",color_bytes," max_color_delta=",maximum_color_delta," uv_custom_bytes=",uv_custom_bytes," attr_bytes=",byte_diff(actual_attr,expected_attr))
    if color_bytes > 0:
        for v in actual.vertex_count:
            var mismatch := false
            for b in 4:
                if actual_attr[v*12+b] != expected_attr[v*12+b]: mismatch = true
            if mismatch:
                print(" first full color mismatch vertex=",v," actual=",actual_attr.slice(v*12,v*12+4)," expected=",expected_attr.slice(v*12,v*12+4))
                break
    expect(color_bytes == 0,label+": renderer color bytes match independent SurfaceTool exactly")
    expect(uv_custom_bytes == 0,label+": renderer UV/custom bytes match independent SurfaceTool exactly")

func check_local_attributes(ground,label: String) -> void:
    var reference := fresh_surface(ground)
    var reference_instance := MeshInstance3D.new()
    reference_instance.mesh = reference
    root.add_child(reference_instance)
    await wait_render()
    if DisplayServer.get_name() != "headless": await wait_render()
    var actual := raw(ground._ground.mesh)
    var expected := raw(reference)
    reference_instance.free()
    var attrs: PackedByteArray = actual.attribute_data
    var expected_attrs: PackedByteArray = expected.attribute_data
    var positions: PackedByteArray = actual.vertex_data
    var expected_positions: PackedByteArray = expected.vertex_data
    var color_bytes := 0
    var uv_custom_bytes := 0
    for v in actual.vertex_count:
        for b in 4:
            if attrs[v*12+b] != expected_attrs[v*12+b]: color_bytes += 1
        for b in range(4,12):
            if attrs[v*12+b] != expected_attrs[v*12+b]: uv_custom_bytes += 1
    var count: int = actual.vertex_count
    var position_bytes := byte_diff(positions.slice(0,count*12),expected_positions.slice(0,count*12))
    var normal_bytes := 0
    var tangent_bytes := 0
    var normal_lsb_delta := 0
    var first_normal := -1
    for v in count:
        var offset := count*12+v*8
        for b in 4:
            if positions[offset+b] != expected_positions[offset+b]:
                normal_bytes += 1
                if first_normal < 0: first_normal = offset+b
            if positions[offset+4+b] != expected_positions[offset+4+b]: tangent_bytes += 1
        for component in 2:
            normal_lsb_delta = maxi(normal_lsb_delta,absi(positions.decode_u16(offset+component*2)-expected_positions.decode_u16(offset+component*2)))
    print(label," local color_bytes=",color_bytes," uv_custom_bytes=",uv_custom_bytes," attr_bytes=",byte_diff(attrs,expected_attrs)," position_bytes=",position_bytes," normal_bytes=",normal_bytes," tangent_bytes=",tangent_bytes," normal_max_u16_delta=",normal_lsb_delta," first_normal_offset=",first_normal)
    var first_attribute := -1
    var positive_halo_only := true
    var side := Ground.SIDE-1
    var center := Ground.MARGIN+Ground.HALF
    for v in count:
        if attrs.slice(v*12,v*12+4) == expected_attrs.slice(v*12,v*12+4): continue
        if first_attribute < 0: first_attribute = v*12
        var cell := int(v/6)
        var corners := [-Ground.SIDE-1,-Ground.SIDE,0,-Ground.SIDE-1,0,-1]
        var k: int = (int(cell/side)+1)*Ground.SIDE+cell%side+1+corners[v%6]
        if k%Ground.SIDE != center+12 and int(k/Ground.SIDE) != center+12: positive_halo_only = false
    if first_attribute >= 0:
        print(label," first_attribute_offset=",first_attribute," actual=",attrs.slice(first_attribute,first_attribute+4)," reference=",expected_attrs.slice(first_attribute,first_attribute+4)," positive_radius12_halo_only=",positive_halo_only)
    if DisplayServer.get_name() == "headless":
        print(label+": headless dummy renderer does not apply GPU region uploads; LOCAL GPU equality is checked windowed")
    else:
        expect(color_bytes == 0,label+": LOCAL renderer color bytes match independent SurfaceTool exactly")
        expect(uv_custom_bytes == 0,label+": LOCAL renderer UV/custom bytes match independent SurfaceTool exactly")
        expect(position_bytes == 0,label+": LOCAL renderer position bytes match independent SurfaceTool exactly")

func paint(editor,tool: int) -> bool:
    editor.begin_stroke(Vector3.ZERO)
    editor.paint(Vector3.ZERO,tool,12.0,1.0,0.5)
    return editor.end_stroke()

func capture(ground,path: String,unshaded := false) -> Image:
    ground._water.hide()
    var original_material = ground._ground.material_override
    if unshaded:
        var color_material: StandardMaterial3D = original_material.duplicate()
        color_material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
        ground._ground.material_override = color_material
    var camera := Camera3D.new()
    camera.position = Vector3(0,50,65)
    root.add_child(camera)
    camera.look_at(Vector3(0,4,0))
    camera.current = true
    var environment := WorldEnvironment.new()
    environment.environment = Environment.new()
    environment.environment.background_mode = Environment.BG_COLOR
    environment.environment.background_color = Color("0d1822")
    environment.environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
    environment.environment.ambient_light_color = Color("9bb5c4")
    environment.environment.ambient_light_energy = 0.75
    root.add_child(environment)
    var light := DirectionalLight3D.new()
    light.rotation_degrees = Vector3(-48,-28,0)
    light.light_color = Color("fff3dc")
    light.light_energy = 1.0
    light.shadow_enabled = true
    root.add_child(light)
    await wait_render()
    await wait_render()
    var image: Image = get_root().get_texture().get_image()
    expect(image.save_png(ProjectSettings.globalize_path(path)) == OK,"Save screenshot "+path)
    ground._ground.material_override = original_material
    camera.queue_free()
    light.queue_free()
    environment.queue_free()
    return image

func compare_images(a: Image,b: Image,label := "Lit",strict := true) -> void:
    var width := mini(a.get_width(),b.get_width())
    var height := mini(a.get_height(),b.get_height())
    var mismatches := 0
    var maximum := 0
    for y in height:
        for x in width:
            var ca := a.get_pixel(x,y)
            var cb := b.get_pixel(x,y)
            var delta := maxi(maxi(absi(ca.r8-cb.r8),absi(ca.g8-cb.g8)),absi(ca.b8-cb.b8))
            maximum = maxi(maximum,delta)
            if delta > IMAGE_TOLERANCE: mismatches += 1
    print(label," image mismatches >",IMAGE_TOLERANCE,"=",mismatches," max_channel_delta=",maximum)
    expect(a.get_size() == b.get_size(),"Comparison images have equal dimensions")
    if strict: expect(mismatches == 0,label+": fixed camera local/full-refresh images match within tolerance")

func run() -> void:
    var probe := Color(0.25,0.5,0.75,1.0)
    var renderer_bytes := await probe_bytes(probe)
    var ground := Ground.new()
    root.add_child(ground)
    var recipe: Dictionary = RecipePanel.DEFAULTS.merged(RecipePanel.ADVANCED).merged(RecipePanel.MIX_DEFAULTS).merged({"version":2})
    ground.build(recipe)
    expect(PackedInt32Array([ground._pack_color(probe)]).to_byte_array() == renderer_bytes,"_pack_color matches independent SurfaceTool RGBA bytes")
    expect(PackedInt32Array([probe.to_rgba32()]).to_byte_array() != renderer_bytes,"Old to_rgba32 packing fails color regression")
    expect(PackedInt32Array([probe.to_abgr32()]).to_byte_array() != renderer_bytes,"Unquantized to_abgr32 fails SurfaceTool quantization regression")
    if OS.get_cmdline_user_args().has("packing-only"):
        print("PACKING renderer=",renderer_bytes," actual=",PackedInt32Array([ground._pack_color(probe)]).to_byte_array()," failures=",failures)
        ground.free()
        quit(0 if failures == 0 else 1)
        return
    var editor := Editor.new(ground)
    print("renderer=",RenderingServer.get_current_rendering_method()," display=",DisplayServer.get_name())
    await check_full_rebuild(ground,"Initial")
    var no_op_mesh := ground._ground.mesh as ArrayMesh
    var no_op_before := raw(no_op_mesh)
    var no_op_index := (Ground.MARGIN+Ground.HALF)*Ground.SIDE+Ground.MARGIN+Ground.HALF
    var no_op_height: float = ground.grid_point(no_op_index).y
    ground.edit_grid_heights({no_op_index:no_op_height+1.0})
    ground.edit_grid_heights({no_op_index:no_op_height})
    ground.refresh_terrain(true)
    await wait_render()
    var no_op_after := raw(no_op_mesh)
    var no_op_attribute_bytes := byte_diff(no_op_before.attribute_data,no_op_after.attribute_data)
    var no_op_vertex_bytes := byte_diff(no_op_before.vertex_data,no_op_after.vertex_data)
    var no_op_position_size: int = no_op_before.vertex_count*12
    var no_op_positions: PackedByteArray = no_op_before.vertex_data
    var no_op_updated_positions: PackedByteArray = no_op_after.vertex_data
    print("No-op local recolor attribute_bytes=",no_op_attribute_bytes," position_bytes=",byte_diff(no_op_positions.slice(0,no_op_position_size),no_op_updated_positions.slice(0,no_op_position_size))," normal_tangent_bytes=",byte_diff(no_op_positions.slice(no_op_position_size),no_op_updated_positions.slice(no_op_position_size))," vertex_bytes=",no_op_vertex_bytes)
    expect(no_op_attribute_bytes == 0,"No-op local recolor exactly preserves every renderer attribute byte")
    # Radius12 changes slopes at +X/+Z halo samples; all their incident cells must be uploaded.
    for operation in [[0,"raise"],[1,"lower"],[2,"smooth"],[3,"flatten"]]:
        expect(paint(editor,operation[0]),"Radius12 "+operation[1]+" edit")
        await check_local_attributes(ground,"After "+operation[1])
        var edited_image: Image = null
        var unshaded_image: Image = null
        if DisplayServer.get_name() != "headless":
            edited_image = await capture(ground,"res://artifacts/editor-color-"+operation[1]+".png")
            unshaded_image = await capture(ground,"res://artifacts/editor-color-"+operation[1]+"-unshaded.png",true)
        await check_full_rebuild(ground,"After "+operation[1]+" full refresh")
        if edited_image != null:
            var rebuilt_image := await capture(ground,"res://artifacts/editor-color-"+operation[1]+"-reference.png")
            compare_images(edited_image,rebuilt_image,operation[1]+" lit")
            var unshaded_reference := await capture(ground,"res://artifacts/editor-color-"+operation[1]+"-unshaded-reference.png",true)
            compare_images(unshaded_image,unshaded_reference,operation[1]+" unshaded",true)
    expect(editor.undo(),"undo")
    await check_local_attributes(ground,"After undo")
    await check_full_rebuild(ground,"After undo full refresh")
    expect(editor.redo(),"redo")
    await check_local_attributes(ground,"After redo")
    await check_full_rebuild(ground,"After redo full refresh")
    expect(paint(editor,0),"Final visual comparison starts from a localized edit")
    await check_local_attributes(ground,"Final localized radius12")
    var local_image: Image = null
    var full_image: Image = null
    if DisplayServer.get_name() != "headless":
        local_image = await capture(ground,"res://artifacts/editor-color-fixed.png")
        ground.refresh_terrain()
        full_image = await capture(ground,"res://artifacts/editor-color-reference.png")
        compare_images(local_image,full_image)
    var saved_heights := ground.get_grid_heights()
    expect(editor.save_map(MAP_FILE,recipe),"map save")
    var saved := editor.read_map(MAP_FILE)
    expect(not saved.is_empty(),"map reload")
    ground.build(saved.recipe)
    editor.apply_map(saved)
    expect(ground.get_grid_heights() == saved_heights,"Map reload exactly preserves actual edited grid")
    await check_full_rebuild(ground,"After map reload")
    DirAccess.remove_absolute(ProjectSettings.globalize_path(MAP_FILE))
    ground.free()
    print("LandscapeColorChecks: ","PASS" if failures == 0 else "%d failures"%failures)
    quit(0 if failures == 0 else 1)
