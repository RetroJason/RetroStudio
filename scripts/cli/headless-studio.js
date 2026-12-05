'use strict';
/**
 * Headless RetroStudio: loads the studio's own browser scripts into this Node
 * process (as <script> tags would, via vm.runInThisContext) and drives the
 * same export the IDE's "Export RWP" button runs:
 *
 *   RwpService.exportProject()
 *     -> RwaService.buildRuntimePackage({ buildBeforeExport: true })
 *       -> BuildSystem.buildProject()  (TextureBuilder, FramesetBuilder,
 *                                       SpriteBuilder, FontBuilder, ...)
 *
 * Nothing here re-implements build logic. Node stands in for the browser with:
 *   - FileIOService's 'nodejs' storage backend rooted at the project's parent
 *     directory, so storage path "<Project>/Sources/..." is the file on disk
 *     and build outputs land in "<projectDir>/build/" (the IDE's Build Output).
 *   - A HeadlessProjectExplorer: the real ProjectExplorer class with its DOM
 *     methods stubbed, populated from the files under <projectDir>/Sources.
 *   - A gameEmulator stub (the build only asks it to invalidate caches).
 *   - The image/canvas/fetch shims in ./node-shims.js.
 */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { installBrowserShims } = require('./node-shims');

const STUDIO_ROOT = path.resolve(__dirname, '..', '..');

// Subset of index.html, in index.html order, that the build/export path needs.
const STUDIO_BUILD_SCRIPTS = [
  'scripts/core/service-container.js',
  'scripts/core/project-paths.js',
  'scripts/vendor/jszip.min.js',
  'scripts/graphics/palette.js',
  'scripts/graphics/image.js',
  'scripts/graphics/d2-canvas.js',
  'scripts/graphics/d2-file.js',
  'scripts/graphics/d2-sprite.js',
  'scripts/tilemap/gid.js',
  'scripts/tilemap/tilemap-compiler.js',
  'scripts/file-io-service.js',
  'scripts/services/file-manager.js',
  'scripts/services/rwp-service.js',
  'scripts/services/rwa-service.js',
  'scripts/audio/sfx-binary.js',
  // Loaded on demand by core/application.js in the IDE.
  'scripts/font/font-atlas-generator.js',
  'scripts/build-system.js',
  'scripts/builders/texture-builder.js',
  'scripts/builders/frameset-builder.js',
  'scripts/builders/sprite-builder.js',
  'scripts/builders/font-builder.js',
  'scripts/builders/tilemap-builder.js',
  'scripts/builders/music-builder.js',
  'scripts/project-explorer.js',
];

const loadedScripts = new Set();
let studio = null;

/**
 * Evaluate studio scripts in this realm, like browser <script> tags: top-level
 * classes/consts share one global scope and `window` is globalThis.
 */
function loadStudioScripts(relPaths, options = {}) {
  installBrowserShims(STUDIO_ROOT);
  for (const relPath of relPaths) {
    if (loadedScripts.has(relPath)) continue;
    const fullPath = path.join(STUDIO_ROOT, relPath);
    const source = fs.readFileSync(fullPath, 'utf8');
    if (typeof options.beforeScript === 'function') options.beforeScript(relPath);
    vm.runInThisContext(source, { filename: fullPath });
    loadedScripts.add(relPath);
  }
}

function withQuietConsole(verbose, fn) {
  if (verbose) return fn();
  const saved = { log: console.log, info: console.info, debug: console.debug, warn: console.warn };
  console.log = console.info = console.debug = () => {};
  // Studio scripts warn liberally about optional IDE services; keep real errors.
  console.warn = () => {};
  const restore = () => Object.assign(console, saved);
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      return result.finally(restore);
    }
    restore();
    return result;
  } catch (error) {
    restore();
    throw error;
  }
}

function defineHeadlessProjectExplorer() {
  const ProjectExplorer = globalThis.ProjectExplorer;
  return class HeadlessProjectExplorer extends ProjectExplorer {
    initialize() {}
    renderTree() {}
    expandBuildFolder() {}
    emitFileListRefreshEvent() {}
    // The IDE backfills template defaults (default palette/icon) into newly
    // opened projects. A build must not write into the source tree, so the
    // headless explorer builds exactly what is on disk.
    async applyTemplateDefaults() {}
  };
}

function loadHeadlessStudio(options = {}) {
  if (studio) return studio;
  withQuietConsole(options.verbose, () => {
    loadStudioScripts(STUDIO_BUILD_SCRIPTS, {
      beforeScript(relPath) {
        // Builders self-register when loaded if the BuildSystem service exists,
        // mirroring core/application.js's registerService('buildSystem', ...).
        if (relPath === 'scripts/builders/texture-builder.js') {
          globalThis.serviceContainer.registerService('buildSystem', globalThis.BuildSystem);
          globalThis.buildSystem = globalThis.serviceContainer.get('buildSystem');
        }
      },
    });
    globalThis.FileManager.initialize(globalThis.fileIOService);
  });
  const HeadlessProjectExplorer = defineHeadlessProjectExplorer();
  studio = { HeadlessProjectExplorer };
  return studio;
}

function listSourceFiles(dir, rel = '') {
  const out = [];
  const entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const entryRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listSourceFiles(dir, entryRel));
    else if (entry.isFile()) out.push(entryRel);
  }
  return out;
}

/**
 * Build a RetroStudio project folder (<projectDir>/Sources/...) into
 * <outDir>/<Project>.rwp and <outDir>/runtime/<Project>.rwa, exactly as the
 * IDE's Export RWP does. The .rwa is the runtime package embedded in the .rwp.
 */
async function buildProject(projectDir, options = {}) {
  const resolvedProjectDir = path.resolve(projectDir);
  const projectName = path.basename(resolvedProjectDir);
  const sourcesRootName = 'Sources';
  const sourcesDir = path.join(resolvedProjectDir, sourcesRootName);
  if (!fs.existsSync(sourcesDir) || !fs.statSync(sourcesDir).isDirectory()) {
    throw new Error(`Not a RetroStudio project (missing ${sourcesRootName}/): ${resolvedProjectDir}`);
  }
  const outDir = path.resolve(options.outDir || path.join(resolvedProjectDir, 'dist'));
  const { HeadlessProjectExplorer } = loadHeadlessStudio(options);

  const result = await withQuietConsole(options.verbose, async () => {
    const container = globalThis.serviceContainer;
    if (globalThis.ProjectPaths.getSourcesRootUi() !== sourcesRootName) {
      throw new Error(`Unexpected studio sources root: ${globalThis.ProjectPaths.getSourcesRootUi()}`);
    }

    globalThis.fileIOService.nodeRootDir = path.dirname(resolvedProjectDir);

    const explorer = new HeadlessProjectExplorer();
    container.registerSingleton('projectExplorer', explorer);
    globalThis.projectExplorer = explorer;
    if (!container.has('gameEmulator')) {
      const gameEmulator = { projectExplorer: explorer, invalidateAllResourceCache() {} };
      container.registerSingleton('gameEmulator', gameEmulator);
    }
    container.get('gameEmulator').projectExplorer = explorer;

    explorer.addProject(projectName);
    explorer.setFocusedProjectName(projectName);
    for (const relPath of listSourceFiles(sourcesDir)) {
      const uiPath = `${projectName}/${sourcesRootName}/${relPath}`;
      const folderPath = uiPath.substring(0, uiPath.lastIndexOf('/'));
      const name = uiPath.substring(folderPath.length + 1);
      // Metadata object (not a File): registers the tree node, persists nothing.
      await explorer.addFileToProject({ name, path: uiPath }, folderPath, true, true, { skipCompanionCreation: true });
    }

    const rwpService = new globalThis.RwpService(container);
    const exported = await rwpService.exportProject(projectName, { returnBlob: true, skipDownload: true });
    const buildResult = exported.buildResult;
    if (!buildResult || buildResult.success !== true) {
      throw new Error(`Build failed: ${buildResult?.error || 'unknown error'}`);
    }

    const rwpBytes = Buffer.from(await exported.blob.arrayBuffer());
    const rwpZip = await globalThis.JSZip.loadAsync(rwpBytes);
    const manifest = JSON.parse(await rwpZip.file('rwp.json').async('string'));
    const runtimeEntry = rwpZip.file(manifest.runtimePackage.path);
    if (!runtimeEntry) throw new Error(`Exported .rwp is missing ${manifest.runtimePackage.path}`);
    const rwaBytes = Buffer.from(await runtimeEntry.async('uint8array'));

    return { buildResult, rwpBytes, rwaBytes, manifest, rwpFileName: exported.fileName };
  });

  const rwpPath = path.join(outDir, result.rwpFileName);
  const rwaPath = path.join(outDir, ...result.manifest.runtimePackage.path.split('/'));
  fs.mkdirSync(path.dirname(rwaPath), { recursive: true });
  fs.writeFileSync(rwaPath, result.rwaBytes);
  fs.writeFileSync(rwpPath, result.rwpBytes);

  if (!options.keepBuild) {
    fs.rmSync(path.join(resolvedProjectDir, 'build'), { recursive: true, force: true });
  }

  return {
    projectName,
    rwaPath,
    rwpPath,
    rwaBytes: result.rwaBytes,
    rwpBytes: result.rwpBytes,
    manifest: result.manifest,
    summary: result.buildResult.summary,
  };
}

module.exports = {
  STUDIO_ROOT,
  STUDIO_BUILD_SCRIPTS,
  loadStudioScripts,
  loadHeadlessStudio,
  buildProject,
};
