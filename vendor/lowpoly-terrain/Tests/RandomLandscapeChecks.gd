extends SceneTree

const SCENE = preload("res://Scenes/RandomLandscape.tscn")
const Ground = preload("res://Scripts/World/RandomLandscapeGround.gd")
const FILE := "res://artifacts/landscape-check.json"
var scene := SCENE.instantiate()

func _initialize():
    run.call_deferred()

func change(params: Dictionary):
    scene.panel.apply(params)
    scene.generate(scene.panel.values())

func check() -> bool:
    var panel = scene.panel
    var original: Dictionary = scene.recipe.duplicate()
    var heights: PackedFloat32Array = scene.land.heights.duplicate()
    var sites: PackedVector3Array = scene.flora.sites.duplicate()
    if heights.size()!=129*129 or sites.size()!=720: return false
    if not panel.save_recipe(FILE): return false
    panel._locks.seed.button_pressed = true
    panel.reroll()
    if scene.land.heights!=heights or scene.flora.sites==sites: return false
    panel._locks.flora_seed.button_pressed = true
    var layout: int = scene.land.layout
    var fixed: Dictionary = scene.recipe.duplicate()
    panel.reroll()
    if scene.recipe!=fixed: return false
    panel._locks.seed.button_pressed = false
    panel.reroll()
    if scene.land.heights==heights or scene.recipe.flora_seed!=fixed.flora_seed: return false
    if scene.land.layout==layout:
        push_error("Reroll repeated the previous layout")
        return false
    if not panel.load_recipe(FILE) or scene.recipe!=original:
        push_error("Versioned recipe round trip failed")
        return false
    if scene.land.heights!=heights or scene.flora.sites!=sites: return false
    var legacy := original.duplicate()
    legacy.erase("version")
    legacy.erase("forest_width")
    legacy.erase("density")
    for key in panel.ADVANCED: legacy.erase(key)
    for key in panel.MIX_DEFAULTS: legacy.erase(key)
    var file := FileAccess.open(FILE,FileAccess.WRITE)
    file.store_string(JSON.stringify(legacy))
    file.close()
    if not panel.load_recipe(FILE) or scene.recipe.version!=1 or scene.land.heights==heights: return false
    if scene.recipe.forest_width!=128 or scene.recipe.density!=0: return false
    for key in panel.ADVANCED:
        if scene.recipe[key]!=panel.ADVANCED[key]: return false
    var old_heights: PackedFloat32Array = scene.land.heights.duplicate()
    panel._locks.seed.button_pressed = true
    panel.reroll()
    if scene.land.heights!=old_heights: return false
    panel._locks.seed.button_pressed = false
    panel.reroll()
    if scene.recipe.version!=2: return false
    change(original)
    var invalid := FileAccess.open(FILE,FileAccess.WRITE)
    invalid.store_string("{}")
    invalid.close()
    if panel.load_recipe(FILE) or scene.recipe!=original: return false
    print("PASS locks and recipe replay")
    if "recipes" in OS.get_cmdline_user_args(): return true
    if not check_world(): return false
    if not check_mixed(): return false
    change(original)
    if not check_advanced(): return false
    change(original)
    if not check_ridge() or not check_forest_width(): return false
    change(original)
    change({"trees":37,"grass":0,"rocks":0})
    if scene.flora.sites!=sites.slice(0,148) or scene.flora.cover_count: return false
    change({"trees":0})
    if scene.flora.get_child_count()!=0: return false
    change({"terrain":0,"biome":0,"trees":600,"water":-2,"density":0})
    if scene.flora.sites.size()!=600: return false
    var plain: PackedFloat32Array = scene.land.heights.duplicate()
    change({"biome":2,"water":1})
    if scene.land.heights!=plain or scene.land.water_level!=1: return false
    print("PASS 0, 37, 180, 600 trees and independent climate")
    if not check_combinations(): return false
    return check_layouts()

func check_combinations() -> bool:
    change({"density":0,"grass":0,"rocks":0,"seed":1743})
    for terrain in Ground.TERRAINS.size():
        for biome in Ground.BIOMES.size():
            change({"terrain":terrain,"biome":biome,"trees":120,"water":0})
            if scene.flora.sites.size()!=120:
                push_error("Requested 120, got %d trees" % scene.flora.sites.size())
                return false
            for p in scene.flora.sites:
                var ground: Vector3 = scene.land.site(p.x,p.z)
                if p.y<scene.land.local_water(p) or ground!=p:
                    push_error("Tree at %s, offset %.9f m, water %.2f" % [p,p.y-ground.y,scene.land.water_level])
                    return false
                if biome not in [Ground.Biome.MIXED,Ground.Biome.NATURAL] and scene.land.zone(p)!=biome:
                    push_error("Wrong biome at %s" % p)
                    return false
    print("PASS ", Ground.TERRAINS.size()*Ground.BIOMES.size(), " terrain/biome combinations")
    return true

func check_biomes() -> bool:
    scene.panel._reset()
    change({"terrain":Ground.Terrain.MIXED,"seed":1743,"forest_width":128,"trees":290,"grass":45})
    var original: PackedFloat32Array = scene.land.heights.duplicate()
    var sites: PackedVector3Array = scene.flora.sites.duplicate()
    var previous := {}
    for biome in range(Ground.Biome.TAIGA,Ground.BIOMES.size()):
        change({"biome":biome})
        if original!=scene.land.heights or sites!=scene.flora.sites or scene.flora.cover_count==0: return false
        var zones := {}
        for i in sites.size():
            var zone: int = scene.land.zone(sites[i])
            zones[zone] = true
            if not scene.flora.species[i] in scene.flora.SPECIES[zone]: return false
        if biome==Ground.Biome.NATURAL and zones.size()<4: return false
        var signature := hash(scene.flora.species)
        if previous.has(signature): return false
        previous[signature] = true
        print(Ground.BIOMES[biome]," zones=",zones.keys()," plants=",scene.flora.cover_count)
        if DisplayServer.get_name()!="headless":
            scene.panel.visible = false
            if biome==Ground.Biome.NATURAL:
                scene.camera.look_at_from_position(Vector3(14,78,100),Vector3(0,8,-5))
            else:
                scene.camera.look_at_from_position(Vector3(-1,17,35),Vector3(-16,6,4))
            for tick in 5: await RenderingServer.frame_post_draw
            if root.get_texture().get_image().save_png("res://artifacts/eco-%d.png" % biome)!=OK: return false
    var natural: PackedInt32Array = scene.flora.species.duplicate()
    if not scene.panel.save_recipe(FILE): return false
    change({"biome":0})
    if not scene.panel.load_recipe(FILE) or scene.flora.species!=natural: return false
    print("PASS ecology and saved natural regions")
    return true

func check_drainage() -> bool:
    const SIDE := 17
    var grid := PackedVector3Array()
    for z in SIDE:
        for x in SIDE:
            grid.append(Vector3(x,17-z+abs(x-8),z))
    var before := grid.duplicate()
    var river := Ground.Hydrology.new()
    river.build(grid,SIDE,0,100,0)
    var outlets := 0
    for k in grid.size():
        var n := river.downstream[k]
        if n<0:
            outlets += river.flow[k]
            continue
        if river.spill[k]<river.spill[n] or river.flow[k]>=river.flow[n]: return false
        if river.flow[k]>=24:
            if grid[k].y>=river.surface[k] or river.surface[k]<river.surface[n]: return false
    if outlets!=grid.size() or river.downstream[SIDE+1]!=2*SIDE+2: return false
    var mouth := 16*SIDE+8
    if river.flow[mouth]<100 or grid[mouth].y>=before[mouth].y: return false
    var weak := Ground.Hydrology.new()
    weak.build(before,SIDE,0,1,0)
    if before[mouth].y!=1.0: return false
    # Force the main valley down the diagonal not shared by the mesh triangles.
    for z in SIDE:
        for x in SIDE:
            grid[z*SIDE+x].y = 17-z+abs(x+z-16)*3
    river.build(grid,SIDE,0,100,0)
    var diagonal := 0
    for k in grid.size():
        var n := river.downstream[k]
        if n<0 or n-k!=SIDE-1 or river.flow[k]<24: continue
        diagonal += 1
        if grid[k-1].y>=river.surface[k-1] and grid[k+SIDE].y>=river.surface[k+SIDE]: return false
    if diagonal==0: return false
    # A flat basin spills over a single 4 m saddle, not the 7 m rim.
    for k in grid.size(): grid[k].y = 7.0
    for j in range(1,SIDE-1):
        for i in range(1,SIDE-1): grid[j*SIDE+i].y = 2.0
    grid[8].y = 4.0
    var lake := Ground.Hydrology.new()
    lake.build(grid,SIDE,0,1,0)
    for j in range(1,SIDE-1):
        for i in range(1,SIDE-1):
            if lake.surface[j*SIDE+i]!=4.0: return false
    if lake.flow[8]!=226: return false
    for k in grid.size(): grid[k].y = 0.0
    var peak := 8*SIDE+8
    grid[peak].y = 12.0
    Ground.Hydrology.new().build(grid,SIDE,0,0,3)
    var total := 0.0
    for p in grid: total += p.y
    if grid[peak].y>=12 or grid[peak+1].y<=0 or not is_equal_approx(total,12.0): return false
    print("PASS D8 descent, runoff conservation, spill elevation and slope transport")
    return true

func check_world() -> bool:
    if not check_drainage(): return false
    var panel = scene.panel
    panel._reset()
    change({"terrain":Ground.Terrain.WORLD,"biome":Ground.Biome.NATURAL,
        "forest_width":128,"trees":180,"grass":0,"rocks":0})
    if not panel._inputs.ca_steps.get_parent().visible: return false
    var heights: PackedFloat32Array = scene.land.heights.duplicate()
    var sites: PackedVector3Array = scene.flora.sites.duplicate()
    if sites.size()!=180 or not panel.save_recipe(FILE): return false
    for i in sites.size():
        var p := sites[i]
        if p.y<scene.land.local_water(p)+0.28 or p!=scene.land.site(p.x,p.z): return false
        for j in i:
            if Vector2(p.x-sites[j].x,p.z-sites[j].z).length()<scene.flora.TREE_GAP-0.0001:
                push_error("Natural world trees too close: %s and %s" % [p,sites[j]])
                return false
    change({"trees":90})
    if scene.flora.sites!=sites.slice(0,90): return false
    change({"trees":180,"flora_seed":51})
    if scene.land.heights!=heights or scene.flora.sites==sites: return false
    change({"ca_steps":0})
    if scene.land.heights==heights: return false
    change({"ca_steps":panel.ADVANCED.ca_steps,"warp":0})
    if scene.land.heights==heights: return false
    change({"warp":24,"ca_steps":8,"trees":0})
    for terrain_seed in range(1743,1746):
        change({"seed":terrain_seed})
        var wet := 0
        for h in scene.land.heights:
            if not is_finite(h): return false
            if h<0: wet += 1
        if wet==0 or wet==scene.land.heights.size(): return false
    change({"terrain":Ground.Terrain.PLAIN})
    if panel._inputs.ca_steps.get_parent().visible: return false
    if not panel.load_recipe(FILE) or scene.land.heights!=heights or scene.flora.sites!=sites: return false
    var water: PackedFloat32Array = scene.land._water_grid.duplicate()
    var elevated := 0
    for p in scene.land._grid:
        var level: float = scene.land.local_water(p)
        if not is_finite(level): return false
        if level>0 and level>p.y: elevated += 1
    if elevated==0: return false
    change({"water":3,"runoff":100,"thermal":8})
    for p in scene.flora.sites:
        if p.y<scene.land.local_water(p)+0.28: return false
    for p in scene.land._grid:
        if scene.land.local_water(p)<3.0 or not p.is_finite(): return false
    change({"water":0,"runoff":0,"thermal":panel.ADVANCED.thermal})
    if not scene.land._water_grid.is_empty() or scene.land.heights==heights: return false
    var weathered: PackedFloat32Array = scene.land.heights.duplicate()
    change({"thermal":0})
    var raw: PackedFloat32Array = scene.land.heights.duplicate()
    if weathered==raw: return false
    var old: Dictionary = scene.recipe.duplicate()
    old.erase("runoff")
    old.erase("thermal")
    if not panel.load_recipe(FILE) or scene.land._water_grid!=water: return false
    var file := FileAccess.open(FILE,FileAccess.WRITE)
    file.store_string(JSON.stringify(old))
    file.close()
    if not panel.load_recipe(FILE) or scene.land.heights!=raw or not scene.land._water_grid.is_empty(): return false
    print("PASS natural world masks, warp, tree spacing, drainage and legacy replay")
    return true

func check_mixed() -> bool:
    var panel = scene.panel
    panel._reset()
    if not panel._tabs.is_tab_disabled(2): return false
    for variant in 3:
        change({"terrain":Ground.Terrain.MIXED,"seed":1743+variant,"trees":85,"grass":0,"rocks":0})
        if panel._tabs.is_tab_disabled(2): return false
        var profile = scene.land.mixed
        var previous := INF
        for z in range(-63,65):
            var level: float = scene.land.water_at(z)
            if level>previous or level<0: return false
            for side in [-1,1]:
                var x: float = profile.center(z)+side*profile.offset(z)
                if scene.land.site(x,z).y>=level:
                    push_error("Dry channel at %s, layout %s" % [Vector2(x,z),variant])
                    return false
            previous = level
        if previous!=0 or scene.land.water_at(-63)<10: return false
        var lake: float = profile.lake_z
        if scene.land.water_at(lake-6)!=scene.land.water_at(lake+6): return false
    var heights: PackedFloat32Array = scene.land.heights.duplicate()
    var sites: PackedVector3Array = scene.flora.sites.duplicate()
    if not panel.save_recipe(FILE): return false
    panel.reroll("flora_seed")
    if heights!=scene.land.heights or sites==scene.flora.sites: return false
    for key in ["lake_seed","valley_seed"]:
        var before: Dictionary = scene.recipe.duplicate()
        panel._locks[key].button_pressed = true
        panel.reroll(key)
        if scene.recipe!=before: return false
        panel._locks[key].button_pressed = false
        panel.reroll(key)
        if scene.recipe[key]==before[key] or scene.land.heights==heights: return false
        before[key] = scene.recipe[key]
        if scene.recipe!=before: return false
        if not panel.load_recipe(FILE) or heights!=scene.land.heights or sites!=scene.flora.sites: return false
    for key in ["mountain_share","gorge_share","hill_share","plain_share","coast_share","blend_width","region_size"]:
        change({key:12 if key=="blend_width" else 55})
        if heights==scene.land.heights: return false
        change({key:panel.MIX_DEFAULTS[key]})
    change({"water":2})
    if scene.land.heights!=heights or scene.land.water_at(64)!=2: return false
    print("PASS mixed river profiles, weights, locks and recipe replay")
    return true

func check_crossings() -> bool:
    scene.panel._reset()
    for variant in 3:
        change({"terrain":Ground.Terrain.MIXED,"seed":1743+variant,"crossing":1,"trees":100,"grass":18})
        var route = scene.land.crossing
        if not route:
            push_error("No crossing for layout %d" % variant)
            return false
        if not route.has_node("Bridge") or route.find_children("Camp","MeshInstance3D",true,false).size()!=2:
            push_error("Crossing needs a bridge and two camp meshes")
            return false
        var banks: PackedVector3Array = route.banks.duplicate()
        var heights: PackedFloat32Array = scene.land.heights.duplicate()
        print("Crossing ",variant,": ",banks," camps ",route.camps)
        if banks.size()!=2 or route.camps.size()!=2: return false
        for p in banks:
            if p.y<scene.land.local_water(p)+0.55: return false
        for p in scene.flora.sites:
            if route.clearance(p)<2.5: return false
        if DisplayServer.get_name()!="headless":
            scene.panel.visible = false
            var center := banks[0].lerp(banks[1],0.5)
            scene.camera.look_at_from_position(center+Vector3(5,22,32),center)
            for tick in 5: await RenderingServer.frame_post_draw
            if root.get_texture().get_image().save_png("res://artifacts/crossing-%d.png" % variant)!=OK: return false
        if not scene.panel.save_recipe(FILE): return false
        change({"crossing":0})
        if scene.land.crossing or scene.land.heights!=heights: return false
        if not scene.panel.load_recipe(FILE) or not scene.land.crossing or scene.land.crossing.banks!=banks: return false
    scene.panel._reset()
    if scene.land.crossing: return false

    print("PASS mixed crossings, tree clearance, toggle and recipe replay")
    return true

func check_advanced() -> bool:
    var panel = scene.panel
    change({"terrain":0,"biome":0,"seed":1740,"forest_width":128,"trees":180,"grass":35})
    var heights: PackedFloat32Array = scene.land.heights.duplicate()
    var sites: PackedVector3Array = scene.flora.sites.duplicate()
    var batch: MultiMesh = scene.flora.get_child(0).multimesh
    var size := batch.mesh.get_aabb().size
    change({"crown":160,"variation":0,"shrubs":0})
    if scene.flora.sites!=sites:
        push_error("Tree positions changed with appearance settings")
        return false
    batch = scene.flora.get_child(0).multimesh
    if batch.mesh.get_aabb().size.x<=size.x:
        push_error("Crown size did not increase: %s -> %s" % [size,batch.mesh.get_aabb().size])
        return false
    change({"coverage":0})
    if not scene.flora.sites.is_empty(): return false
    change({"coverage":55,"patch_size":8})
    var small: PackedVector3Array = scene.flora.sites.duplicate()
    change({"patch_size":80})
    if small==scene.flora.sites or scene.land.heights!=heights: return false
    change({"roughness":80})
    if scene.land.heights==heights: return false
    var rough: PackedFloat32Array = scene.land.heights.duplicate()
    var outputs := {}
    for i in panel.PRESETS.size():
        panel.apply_preset(i)
        if scene.recipe.seed!=1740 or scene.recipe.forest_width!=128: return false
        if i<3 and scene.land.heights!=rough: return false
        outputs[scene.flora.sites.size()] = true
    if outputs.size()!=4 or scene.recipe.terrain!=2: return false
    var saved: Dictionary = scene.recipe.duplicate()
    if not panel.save_recipe(FILE): return false
    panel._reset()
    if not panel.load_recipe(FILE) or scene.recipe!=saved: return false
    print("PASS advanced distribution, shape, roughness and four presets")
    return true

func check_forest_width() -> bool:
    change({"terrain":0,"seed":1740,"trees":180,"water":0,"density":0})
    var heights: PackedFloat32Array = scene.land.heights.duplicate()
    var cover: int = scene.flora.cover_count
    var replay := PackedVector3Array()
    for width in [64,128,256,480,256]:
        change({"forest_width":width})
        if scene.land.heights!=heights or scene.flora.cover_count!=cover: return false
        if scene.flora.sites.size()!=180: return false
        var outer := 0
        for p in scene.flora.sites:
            var edge := maxf(absf(p.x),absf(p.z))
            if edge>width*0.5 or scene.land.site(p.x,p.z)!=p or p.y<0.28: return false
            if edge>64: outer += 1
        if width>=256 and outer==0: return false
        if width==256:
            if not replay.is_empty() and replay!=scene.flora.sites: return false
            replay = scene.flora.sites.duplicate()
        print("Forest width ",width," m: ",outer," / 180 outside core")
    return true

func check_layouts() -> bool:
    var distinct := {}
    for terrain in Ground.TERRAINS.size():
        var coverage := []
        var first: PackedFloat32Array
        var layouts := {}
        for terrain_seed in range(1740,1745):
            change({"terrain":terrain,"seed":terrain_seed,"trees":0,"grass":0,"rocks":0})
            if terrain_seed==1740: first = scene.land.heights.duplicate()
            elif scene.land.heights==first: return false
            var lowest := INF
            var highest := -INF
            var wet := 0
            for y in scene.land.heights:
                if not is_finite(y): return false
                lowest = minf(lowest,y)
                highest = maxf(highest,y)
                if y<0: wet += 1
            if highest-lowest<1.0: return false
            coverage.append(wet)
            layouts[scene.land.layout] = true
            distinct[scene.land.layout] = true
        print("terrain ",terrain," wet samples ",coverage)
        if layouts.size()!=Ground.LAYOUTS[terrain].size(): return false
        if terrain<=Ground.Terrain.ISLANDS and coverage.max()-coverage.min()<500: return false
        change({"seed":1740})
        if scene.land.heights!=first: return false
        if terrain==0 and coverage[0]!=0: return false
    print("PASS structural layouts: ",distinct.size())
    return distinct.size()==Ground.NAMES.size()-1

const RIDGE := {"terrain":2,"seed":714515,"biome":1,"time":2,"flora_seed":864605,
    "forest_width":384,"trees":180,"cluster":82,"grass":60,"rocks":40,"water":0,"relief":100}

func ridge_coverage() -> int:
    var cells := {}
    for p in scene.flora.sites:
        cells[Vector2i(floori(p.x/32),floori(p.z/32))] = true
    print("Ridge: ",scene.flora.sites.size()," trees, ",cells.size(),"/144 occupied cells, ",scene.flora.cover_count," ground plants")
    return cells.size()

func check_ridge() -> bool:
    change(RIDGE)
    change({"density":0})
    var old := ridge_coverage()
    if scene.flora.sites.size()!=180 or scene.flora.stone_count!=40: return false
    var heights: PackedFloat32Array = scene.land.heights.duplicate()
    change({"density":1})
    if ridge_coverage()<135 or old>=135: return false
    if scene.land.heights!=heights or scene.flora.sites.size()!=1620: return false
    if scene.flora.stone_count!=360 or scene.flora.cover_count<80000: return false
    for p in scene.flora.sites:
        if scene.land.site(p.x,p.z)!=p or p.y<scene.land.water_level+0.28: return false
    change({"trees":0,"grass":0,"rocks":0})
    return scene.flora.get_child_count()==0

func capture() -> bool:
    change(RIDGE)
    scene.panel.visible = false
    for mode in [0,1]:
        change({"density":mode})
        ridge_coverage()
        scene.camera.look_at_from_position(Vector3(104,108,96),Vector3(20,12,0))
        for tick in 5: await RenderingServer.frame_post_draw
        if root.get_texture().get_image().save_png("res://artifacts/ridge-cover-%d.png" % mode)!=OK: return false
    scene.panel.visible = true
    change(scene.panel.DEFAULTS)
    for i in 5:
        if i>0: change({"terrain":[1,0,2,3,4][i],"biome":[4,2,0,1,3][i]})
        for tick in 5: await RenderingServer.frame_post_draw
        if root.get_texture().get_image().save_png("res://artifacts/landscape-%d.png" % i)!=OK: return false
    scene.panel.visible = false
    for terrain_seed in range(1740,1745):
        change({"terrain":1,"biome":0,"seed":terrain_seed})
        scene.camera.look_at_from_position(Vector3(0,142,56),Vector3(0,4,0))
        for tick in 4: await RenderingServer.frame_post_draw
        if root.get_texture().get_image().save_png("res://artifacts/layout-%d.png" % terrain_seed)!=OK: return false
    for width in [128,256,480]:
        change({"terrain":0,"seed":1740,"forest_width":width,"trees":480,"cluster":28,"density":0})
        scene.camera.look_at_from_position(Vector3(0,158,108),Vector3(0,3,0))
        for tick in 4: await RenderingServer.frame_post_draw
        if root.get_texture().get_image().save_png("res://artifacts/forest-width-%d.png" % width)!=OK: return false
    # The headless dummy renderer returns identity for MultiMesh transforms.
    change({"variation":0})
    var batch: MultiMesh = scene.flora.get_child(0).multimesh
    for i in batch.instance_count:
        var scale_y := batch.get_instance_transform(i).basis.y.length()
        if not is_equal_approx(scale_y,0.88):
            push_error("Unexpected tree Y scale: %f" % scale_y)
            return false
    print("PASS rendered tree height scale: ", batch.instance_count, " instances")
    scene.panel.visible = true
    scene.panel._reset()
    var tabs: TabBar = scene.panel.find_children("*","TabBar",true,false)[0]
    tabs.current_tab = 1
    for i in scene.panel.PRESETS.size():
        scene.panel.apply_preset(i)
        for tick in 5: await RenderingServer.frame_post_draw
        if root.get_texture().get_image().save_png("res://artifacts/forest-preset-%d.png" % i)!=OK: return false
    scene.panel._reset()
    scene.panel.visible = false
    for terrain in range(Ground.Terrain.PLATEAU, Ground.TERRAINS.size()):
        for variant in 3:
            change({"terrain":terrain,"seed":1743+variant,"biome":0,"trees":35,"grass":15})
            scene.camera.look_at_from_position(Vector3(20,87,98),Vector3(0,5,0))
            for tick in 3: await RenderingServer.frame_post_draw
            if root.get_texture().get_image().save_png("res://artifacts/terrain-%d-%d.png" % [terrain,variant])!=OK: return false
    scene.panel._reset()
    for variant in 3:
        change({"terrain":Ground.Terrain.MIXED,"seed":1743+variant})
        scene.panel._tabs.current_tab = 2
        scene.panel.visible = variant==0
        scene.camera.look_at_from_position(Vector3(14,82,105),Vector3(0,8,-5))
        for tick in 4: await RenderingServer.frame_post_draw
        if root.get_texture().get_image().save_png("res://artifacts/mixed-%d.png" % variant)!=OK: return false
    return true

func check_lod() -> bool:
    change({"terrain":0,"seed":1740,"biome":7,"forest_width":384,"grass":0,"rocks":0})
    var flora = scene.flora
    var sites: PackedVector3Array = flora.sites.duplicate()
    var outer = flora.chunks[0]
    var total := 0
    for chunk in flora.chunks:
        if chunk.center.length()>outer.center.length(): outer = chunk
        for part in chunk.batches: total += part.multimesh.instance_count
    if total!=sites.size() or flora.chunks.size()<2: return false
    var tree: MultiMeshInstance3D = outer.batches[0]
    var pose := tree.multimesh.get_instance_transform(0)
    var here: Vector3 = outer.center
    flora.update_view(here)
    if not outer.detailed or not outer.shadows or flora.near_count==0: return false
    if tree.cast_shadow!=GeometryInstance3D.SHADOW_CASTING_SETTING_ON: return false
    var close_mesh := tree.multimesh.mesh
    flora.update_view(here+Vector3.UP*(flora.DETAIL_RANGE+2))
    if tree.multimesh.mesh!=close_mesh or outer.shadows: return false
    flora.update_view(here+Vector3.UP*140)
    if tree.multimesh.mesh==close_mesh or tree.cast_shadow!=GeometryInstance3D.SHADOW_CASTING_SETTING_OFF: return false
    flora.update_view(here+Vector3.UP*(flora.DETAIL_RANGE-2))
    if outer.detailed: return false
    flora.update_view(here)
    if tree.multimesh.mesh!=close_mesh or tree.multimesh.get_instance_transform(0)!=pose: return false
    if flora.sites!=sites or not outer.shadows: return false
    var toggle := InputEventKey.new()
    toggle.pressed = true
    toggle.keycode = KEY_F3
    scene._unhandled_input(toggle)
    var overlay: Control = scene.get_node("Performance")
    if not overlay.visible: return false
    if DisplayServer.get_name()!="headless":
        # The overlay samples wall time, not the simulation delta of the build frame.
        var deadline := Time.get_ticks_msec()+2000
        while not overlay.get_node("Stats").text.contains("FPS"):
            if Time.get_ticks_msec()>deadline:
                push_error("F3 did not refresh: %s" % overlay.get_node("Stats").text)
                return false
            await RenderingServer.frame_post_draw
        if root.get_texture().get_image().save_png("res://artifacts/landscape-stats.png")!=OK: return false
    scene._unhandled_input(toggle)
    if overlay.visible: return false
    change({"trees":0})
    if not scene.flora.chunks.is_empty() or scene.flora.near_count!=0: return false
    print("PASS tree chunks, camera LOD, shadow hysteresis and F3")
    return true

func run():
    DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path("res://artifacts"))
    root.add_child(scene)
    await process_frame
    # Generator checks intentionally bypass editor discard prompts.
    scene.panel.generate.disconnect(scene.map_editor.request_generation)
    scene.panel.generate.connect(scene.generate)
    var ok := false
    var args := OS.get_cmdline_user_args()
    if "lod" in args: ok = await check_lod()
    elif "biomes" in args: ok = await check_biomes()
    elif "combinations" in args: ok = check_combinations()
    elif "layouts" in args: ok = check_layouts()
    elif "world" in args: ok = check_world()
    elif "recipes" in args: ok = check()
    elif "crossings" in args: ok = await check_crossings()
    elif DisplayServer.get_name()=="headless": ok = check() and await check_crossings()
    else: ok = await capture()
    if not ok: push_error("Landscape check failed: %s" % scene.recipe)
    else: print("PASS RandomLandscape ",DisplayServer.get_name())
    scene.queue_free()
    await process_frame
    quit(0 if ok else 1)
