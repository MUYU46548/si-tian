# Changelog

## 0.1.0 — Unreleased

First public release candidate for Terrace Lab's standalone landscape generator.

### Added

- Runtime map editor (not a Godot plugin) with raise, lower, smooth and stroke-start-height flatten brushes, radius/strength controls and session-only undo/redo for up to 64 strokes in the central 128 × 128 m at 1 m spacing.
- `.lpmap` save/open and Save As with a filesystem chooser starting in `user://maps`, storing the actual full height grid, water data and recipe separately from parameter-only recipe files.
- Flat-map creation, unsaved-map discard confirmation, end-of-stroke vegetation/crossing refresh and preserved hydrology without rerunning runoff or erosion; lighting/flora-only changes retain manual edits.
- Editor keyboard shortcuts, backend and runtime integration checks, and windowed terrain/flat-map preview capture. Surface painting, manual prop placement and navigation remain outside this first editor phase.

- Twelve terrain types and 32 seed-driven layouts, including mixed terrain with sloping rivers, lakes and a coastline.
- Twelve biome options, procedural trees and ground cover, and four vegetation presets.
- Optional bridge, paths and campsites on mixed terrain where the banks allow a crossing.
- Independent seed locks, local JSON recipes and support for older recipe formats.
- Orbit and free-flight cameras, three lighting presets, animated water and foliage.
- Spatially batched trees, camera-distance detail and shadow switching, and an F3 performance overlay.
- Regression checks, screenshot capture and a repeatable landscape benchmark.

### Scope

- This release is a Godot source project, not an editor plugin or a playable world. It does not include character navigation, fluid simulation or external asset packs.
- The runtime controls are in Simplified Chinese. Both English and Chinese setup guides are included.
