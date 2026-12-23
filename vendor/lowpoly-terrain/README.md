# Terrace Lab · Low-poly landscapes for Godot

English · [简体中文](README.zh-CN.md) · [Changelog](CHANGELOG.md) · [MIT License](LICENSE)

Generate a landscape from a seed, fly from a mountain lake to the coast, then change the forest without moving the river. Terrace Lab is a standalone **Godot 4** project written in GDScript. It generates its meshes at runtime and needs no external art packs, plugins or .NET setup.

![A generated river valley with snow-covered ridges, woodland and a lake draining into the sea](docs/images/valley.jpg)

## Run it

1. Open **Godot 4.7.1** and import [project.godot](project.godot). The project uses the GL Compatibility renderer.
2. Press **F5** to launch [RandomLandscape](Scenes/RandomLandscape.tscn). The runtime UI is in Simplified Chinese. The labels below match the controls in the sidebar.
3. In **基础** (Basic), set **地形** (Terrain) to **混合地貌** (Mixed terrain), **生态** (Biome) to **自然分区** (Natural regions), and **地形种子** (Terrain seed) to `1743`. Click **生成** (Generate).
4. Open **地貌** (Regions), choose **木桥、土路与营地** under **渡口** (Crossing), and generate again. Use **只换森林** to reroll the forest while keeping the same terrain and watercourse.

This standalone project includes landscape generation, preview and a runtime map editor. It is not a Godot editor plugin or a playable game, and does not provide character navigation or live fluid simulation.

## Same terrain, different biomes

These four views use the same terrain seed and camera. Changing the biome changes the ground palette, canopy, understory and shoreline plants, not the height field.

| Taiga | Cherry grove |
|---|---|
| ![Evergreen conifers around the lake](docs/images/taiga.jpg) | ![Pink flowering trees by the same lake](docs/images/cherry.jpg) |
| **Desert** | **Palm coast** |
| ![Cacti and dry scrub](docs/images/desert.jpg) | ![Palms on sandy banks](docs/images/palms.jpg) |

- **13 terrain types, 35 layouts.** Try plains, hills, mountains, canyons, islands, plateaus, volcanoes, karst, fjords, deltas, dunes, mixed terrain or natural world. With mixed terrain, seeds `1743`, `1744` and `1745` give a lake-fed channel, a confluence and a branching river mouth respectively.
- **自然世界 (Natural world).** Pair with **自然分区** and try seeds `1743`, `1744`, `1745` for a coast, lake basin and island. Voronoi labels seed land and upland masks. A cellular automaton smooths both before domain warping, fBm and ridged noise shape the ground. Under **高级**, set **元胞迭代** (iterations) or **边界扭曲** (warp) to zero to compare. Tree sites stay at least 2.8 m apart horizontally. River crossings remain exclusive to mixed terrain.
- **Natural world drainage.** Under **高级**, **热力侵蚀** (3 passes by default) moves material down steep slopes. Priority-Flood finds lake spill levels and D8 routes runoff. Catchment size and slope control channel width and depth. Raise **径流强度** (default 50%) to include smaller streams, or set it to zero to disable elevated lakes and channels. Setting both controls to zero restores the original bed and flat water, as used when loading older natural world recipes. This runs at generation time, not as a live fluid or sediment simulation.
- **12 biome options.** Choose one of ten individual biomes, the original four-way blend, or natural regions driven by elevation, local water level, moisture and terrain type.
- **Mixed terrain.** Adjust the relative lengths of mountain, gorge, hill, plain and coastal sections along a river. The weights do not specify exact land area. The water surface follows a downhill profile with a level lake section.
- **Optional crossings.** The generator looks for suitable banks, checks the slopes of the approaches and places two camps. If no site fits, the landscape stays unchanged. Try a different valley seed or lower the relief.

![A wooden footbridge, dirt paths and two riverside camps](docs/images/crossing.jpg)

## Controls

| Input | Action |
|---|---|
| Left drag with brushes disabled / right or middle drag / wheel | Orbit / orbit / zoom |
| `N` / `R` | Reroll unlocked seeds / reset camera |
| `C` / `Esc` | Toggle free flight / return to orbit |
| Right drag / middle drag in flight | Look / pan |
| `WASD`, `Q` / `E` in flight | Move, descend / ascend |
| Wheel / `Shift` in flight | Adjust speed / hold for 3× speed |
| `H` / `F3` | Toggle sidebar / performance overlay |

## Runtime map editor

Press `B` or enable **启用地形笔刷** in the right panel. This first phase edits terrain heights in the central **128 × 128 m**, sampled every metre (129 × 129 points). Brushes leave the outer scenery unchanged.

| Input | Action |
|---|---|
| `1` / `2` / `3` / `4` | Raise / lower / smooth / flatten |
| Left mouse / right or middle drag / wheel | Paint / orbit / zoom |
| `Shift` + right or middle drag | Pan; `R` resets the camera and pan offset |
| Radius and strength fields; `[` / `]` | Set brush range and strength; decrease / increase radius |
| `Ctrl+Z` | Undo a stroke |
| `Ctrl+Y` / `Ctrl+Shift+Z` | Redo a stroke |
| `Ctrl+S` / `Ctrl+Shift+S` / `Ctrl+O` | Save map / Save As / open map |

Navigation keeps the brush enabled, finishes the current stroke, and pauses painting until navigation ends. Right/middle buttons take precedence over left-button painting.

Flatten captures the ground height at the start of each stroke and keeps that target as the brush moves. Raise/lower strength is metres per second at the brush center; smooth/flatten strength controls blending speed. History retains up to **64 strokes for the current session only** and is not saved in map files. Loading or creating a map resets history.

The map editor saves `.lpmap` files containing the **actual full height grid, including the outer scenery, water level and water-surface data, and generation recipe**. This differs from the left sidebar's parameter-only `random_landscape_recipe.json`, which regenerates terrain on load and cannot retain manual height edits. The map file chooser starts in `user://maps` and lets you browse other filesystem paths. Choose an `.lpmap` destination on first save or Save As.

Vegetation and enabled crossings regenerate against the edited ground when a stroke finishes and after undo/redo. Brushes preserve existing hydrology and water data; they do **not** rerun runoff or erosion. Unsaved changes require discard confirmation before terrain regeneration, opening a map, creating a flat map or quitting. Lighting-only and flora-only generation changes preserve manual terrain edits.

This phase provides height editing and map persistence. Surface painting, manual prop placement and character navigation are not implemented; other planned editor features remain on the roadmap.

## Reproduce a landscape

**锁定** locks a seed, not the resulting coordinates. Trees and crossings are still checked against the new ground when terrain changes. In mixed terrain, **只换山谷**, **只换湖泊** and **只换森林** reroll the valley, lake or forest separately.

**应用预设** applies one of four vegetation presets immediately. **高级** (Advanced) controls the fraction of eligible tree sites, patch size, crown scale, height variation, shrub density and local roughness. Click **生成** after manual adjustments.

By default, tree and rock counts are per 128 × 128 m. With a forest width of 384 m, a tree setting of 180 targets 1,620 trees. Water and steep slopes can limit placement. The header shows actual and target counts. The fixed-count option preserves the original distribution mode.

**保存** (Save) writes the current settings to `user://random_landscape_recipe.json`, replacing the previous recipe. **载入** (Load) regenerates it. This parameter recipe does not store manual terrain edits; use the map editor for those. Camera position and seed locks are not saved. Older unversioned recipes retain their classic layout rules.

## Source and checks

- [World](Scripts/World/) — scene controller, terrain, climate and water profiles
- [Vegetation](Scripts/Vegetation/) and [Structures](Scripts/Structures/) — plant geometry, spatial batches, bridge and camps
- [Camera](Scripts/Camera/), [UI](Scripts/UI/), [Common](Scripts/Common/) and [Shaders](Shaders/) — flight controls, parameter and map editor panels, recipes, mesh helpers and materials
- [Tests](Tests/) — regression checks and a repeatable benchmark

Run from the project root with `godot` on your PATH. Generator checks write their own JSON file and screenshots under `artifacts/`. Editor checks create and clean up separate temporary maps under `user://`; they do not overwrite your saved recipe or maps.

```sh
godot --headless --path . --script res://Tests/RandomLandscapeChecks.gd
godot --headless --path . --script res://Tests/LandscapeEditorChecks.gd
godot --headless --path . --script res://Tests/LandscapeEditorIntegrationChecks.gd
godot --windowed --resolution 1280x720 --path . --script res://Tests/LandscapeEditorIntegrationChecks.gd -- preview
godot --windowed --resolution 1280x720 --path . --script res://Tests/RandomLandscapeChecks.gd -- biomes
godot --windowed --resolution 1280x720 --path . --script res://Tests/RandomLandscapeChecks.gd -- lod
godot --windowed --resolution 1920x1080 --disable-vsync --path . --script res://Tests/LandscapeBenchmark.gd
```

`LandscapeEditorChecks.gd` covers brushes, history, raycasts and actual map persistence. Integration checks cover the runtime UI, vegetation refresh, discard confirmation and same-recipe map loading. Windowed integration with `-- preview` captures `artifacts/editor-preview.png` and `artifacts/editor-flat-preview.png`.

Other focused checks: `-- layouts`, `-- combinations` and `-- crossings`. The benchmark samples 150 frames after a 35-frame warm-up per camera path. Frame intervals are not GPU-only timings. The F3 overlay reports tree counts by detail and shadow settings, not the number of visible trees.

See the [roadmap (Chinese)](ROADMAP.md) for current scope and possible next steps.

## License

The project code and accompanying documentation are available under the [MIT License](LICENSE). The screenshots were rendered from this project without external art packs. Godot and third-party asset packs are not bundled or licensed by this repository. If you distribute a binary containing the engine, follow [Godot's license requirements](https://godotengine.org/license/).
