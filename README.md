# RetroStudio

A retro-style game development IDE with integrated audio synthesis, visual editors, and real-time preview capabilities.

## Features

- **Sound FX Editor**: Create and edit sound effects with real-time waveform preview
- **Lua Script Editor**: Write and execute game logic  
- **MOD File Support**: Load and play MOD, XM, S3M, IT, MPTM tracker files
- **Project Explorer**: Organize and manage project assets
- **Build System**: Convert source files to final game assets with builder pattern
- **Audio Engine**: Real-time audio synthesis, mixing, and playback
- **Real-time Mixing**: Glitch-free audio mixing using Web Audio API
- **Component System**: Reusable UI components like WaveformDisplay and PlayPauseButton

## Getting Started

1. Open `index.html` in a web browser or serve via HTTP server:
   ```bash
   python -m http.server 8000
   ```
2. Open http://localhost:8000
3. Create a new project using the "Create" dropdown
4. Add sound effects, scripts, and other assets
5. Use the Build button to generate final project files

## Headless Build (CLI)

`scripts/cli/build-project.js` runs the studio's own build and export pipeline
(`RwpService.exportProject` → `RwaService.buildRuntimePackage` → `BuildSystem.buildProject`
and the registered builders) under Node 22+, with no browser:

```bash
node scripts/cli/build-project.js <projectDir> [--out <dir>] [--keep-build] [--verbose]
# e.g.
node scripts/cli/build-project.js ../../../lua/watchfaces/World1Time/World1Time --out ../../../lua/watchfaces/World1Time
```

- `<projectDir>` is a project folder in the IDE layout (`<Project>/Sources/...`); its
  folder name is the project name.
- Writes `<out>/<Project>.rwp` and `<out>/runtime/<Project>.rwa` (the runtime package
  embedded in the `.rwp`). `--out` defaults to `<projectDir>/dist`.
- Intermediate build outputs go to `<projectDir>/build/` (the IDE's "Build Output"),
  removed afterwards unless `--keep-build` is given.

How it works (`scripts/cli/headless-studio.js`, reusable from other Node scripts and
tests via `buildProject()` / `loadStudioScripts()`): the browser scripts are evaluated in
`index.html` order, storage uses `FileIOService`'s `nodejs` backend rooted at the project's
parent folder, and the real `ProjectExplorer` class is populated from the files on disk.
Unlike the IDE it does not backfill template defaults (e.g. `Palettes/retrowatch_256.act`)
into the project, so commit those if the IDE added them. Node stand-ins for browser APIs
live in `scripts/cli/node-shims.js`: a PNG-only `Image` + minimal 2D canvas
(`drawImage`/`getImageData`/`putImageData`, browser-style premultiplied readback; other
canvas calls throw, so TrueType `.font` builds are not supported headlessly) and `fetch`
of studio-relative files such as `version.json`.

## Architecture

- **Preview vs Build**: Real-time preview for development, separate build process for final output
- **Builder Pattern**: Extensible build system (BaseBuilder, SfxBuilder, CopyBuilder)
- **Component System**: Reusable UI components extracted for modularity
- **Modern Audio**: Uses AudioWorklet and Web Workers for performance

## Dependencies

- **libopenmpt**: For MOD file decoding and playback
- **Web Audio API**: For audio processing and output
- **AudioWorklet**: For low-latency audio mixing

## Browser Compatibility

- Requires a modern browser with Web Audio API and AudioWorklet support
- Chrome 66+, Firefox 76+, Safari 14.1+
