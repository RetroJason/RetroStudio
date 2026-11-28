// build-system.js
// Top-level build system for processing resources into build output

class BuildSystem {
  constructor() {
    this.builders = new Map();
    this.isBuilding = false;
    this.currentBuildPromise = null;
  this.builderById = new Map();
    
    // Register default builders
    this.registerDefaultBuilders();
  }
  
  registerDefaultBuilders() {
    // Default copy builder for files without specific builders
    this.registerBuilder('*', new CopyBuilder());
    
    // SFX builder for .sfx files
    this.registerBuilder('.sfx', new SfxBuilder());

  // Palette builder for palette-like text formats
  this.registerBuilder('.pal', new PalBuilder());
  this.registerBuilder('.act', new PalBuilder());
  this.registerBuilder('.aco', new PalBuilder());

  // NOTE: TextureBuilder is registered via scripts/builders/texture-builder.js
  // (loaded after build-system.js so BaseBuilder is available)

  // Also index by IDs for explicit selection
  this.builderById.set('copy', new CopyBuilder());
  this.builderById.set('sfx', new SfxBuilder());
  this.builderById.set('pal', new PalBuilder());
  }
  
  registerBuilder(extension, builder) {
    console.log(`[BuildSystem] Registered builder for ${extension}`);
    this.builders.set(extension, builder);
  }
  
  getBuilderForFile(filename) {
    const extension = this.getFileExtension(filename);
    return this.builders.get(extension) || this.builders.get('*');
  }
  
  getFileExtension(filename) {
    const lastDot = filename.lastIndexOf('.');
    return lastDot !== -1 ? filename.substring(lastDot).toLowerCase() : '';
  }

  // Map extension to default builderId
  getBuilderIdForExtension(extension) {
    switch ((extension || '').toLowerCase()) {
      case '.sfx': return 'sfx';
      case '.pal':
      case '.act':
      case '.aco':
        return 'pal';
      case '.texture':
        return 'texture';
      case '.font':
        return 'font';
      case '.sprite':
        return 'sprite';
      case '.frameset':
        return 'frameset';
      case '.tilemap':
      case '.tmj':
        return 'tilemap';
      // Without this case an unknown extension resolves to 'copy', which is a
      // registered builder, so the extension lookup never runs and the song
      // JSON is copied into the archive verbatim. The firmware cannot read it.
      case '.p8mus': return 'music';
      default: return 'copy';
    }
  }

  async saveOpenTextureEditors(tabManager) {
    if (!tabManager) {
      return;
    }

    const textureEditors = [];
    const collectTextureEditor = (viewer) => {
      if (viewer && viewer.constructor?.name === 'TextureEditor' && typeof viewer.save === 'function') {
        textureEditors.push(viewer);
      }
    };

    collectTextureEditor(tabManager.previewViewer);

    if (tabManager.dedicatedTabs instanceof Map) {
      for (const tabInfo of tabManager.dedicatedTabs.values()) {
        collectTextureEditor(tabInfo?.viewer);
      }
    }

    if (textureEditors.length === 0) {
      return;
    }

    console.log(`[BuildSystem] Saving ${textureEditors.length} open texture editor(s) before build...`);
    for (const editor of textureEditors) {
      await editor.save();
    }
  }

  getAvailableTabManagers() {
    const managers = [];
    const addManager = (manager) => {
      if (manager && !managers.includes(manager)) {
        managers.push(manager);
      }
    };

    addManager(window.gameEditor?.tabManager);
    addManager(window.gameEmulator?.tabManager);
    addManager(window.tabManager);

    try {
      if (window.serviceContainer?.has?.('tabManager')) {
        addManager(window.serviceContainer.get('tabManager'));
      }
    } catch (error) {
      throw new Error(`Unable to resolve tab manager before build: ${error.message}`);
    }

    return managers;
  }

  formatByteSize(bytes) {
    if (!Number.isFinite(bytes)) {
      throw new Error(`Invalid byte size for build summary: ${bytes}`);
    }

    if (bytes < 1024) {
      return `${bytes} B`;
    }

    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    }

    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  getResultOutputPaths(buildResults) {
    const paths = [];
    const addPath = (path) => {
      if (typeof path === 'string' && path && !paths.includes(path)) {
        paths.push(path);
      }
    };

    for (const result of buildResults) {
      if (!result || result.success !== true || result.skipped) {
        continue;
      }

      addPath(result.outputPath);

      if (Array.isArray(result.outputs)) {
        for (const outputPath of result.outputs) {
          addPath(outputPath);
        }
      }

      if (Array.isArray(result.additionalOutputPaths)) {
        for (const outputPath of result.additionalOutputPaths) {
          addPath(outputPath);
        }
      }
    }

    return paths;
  }

  formatBuildFailures(buildResults) {
    const failures = (Array.isArray(buildResults) ? buildResults : [])
      .filter(result => result && result.success !== true && !result.skipped)
      .map(result => {
        const inputPath = result.inputPath || 'unknown file';
        const message = result.error || 'Unknown build error';
        return `${inputPath}: ${message}`;
      });

    return failures.join('; ');
  }

  getRecordByteLength(record) {
    const content = record?.content !== undefined ? record.content : record?.fileContent;

    if (content instanceof ArrayBuffer) {
      return content.byteLength;
    }

    if (content instanceof Uint8Array) {
      return content.byteLength;
    }

    if (ArrayBuffer.isView(content)) {
      return content.byteLength;
    }

    if (typeof content === 'string') {
      if (record?.binaryData) {
        return atob(content).length;
      }

      return new TextEncoder().encode(content).byteLength;
    }

    throw new Error(`Unsupported build output record content for ${record?.path || 'unknown path'}`);
  }

  async summarizeBuildOutputs(outputPaths) {
    const fileManager = window.serviceContainer?.get('fileManager');
    if (!fileManager || typeof fileManager.loadFile !== 'function') {
      throw new Error('FileManager unavailable while summarizing build outputs');
    }

    const outputs = [];
    let totalBytes = 0;

    for (const outputPath of outputPaths) {
      const record = await fileManager.loadFile(outputPath);
      if (!record) {
        throw new Error(`Build output missing while summarizing: ${outputPath}`);
      }

      const bytes = this.getRecordByteLength(record);
      totalBytes += bytes;
      outputs.push({
        path: outputPath,
        bytes,
        size: this.formatByteSize(bytes)
      });
    }

    outputs.sort((left, right) => left.path.localeCompare(right.path));

    return {
      files: outputs,
      totalBytes,
      totalSize: this.formatByteSize(totalBytes)
    };
  }
  
  async buildProject() {
    if (this.currentBuildPromise) {
      console.log('[BuildSystem] Awaiting in-progress build...');
      return await this.currentBuildPromise;
    }

    this.currentBuildPromise = (async () => {
      if (this.isBuilding) {
        console.log('[BuildSystem] Build already in progress without tracked promise');
        return { success: false, error: 'Build already in progress' };
      }

      try {
        this.isBuilding = true;
  const startTime = Date.now();
      console.log('[BuildSystem] Starting project build...');
      
      const tabManagers = this.getAvailableTabManagers();
      if (tabManagers.length > 0) {
        console.log('[BuildSystem] Saving open files before build...');
        for (const tabManager of tabManagers) {
          if (typeof tabManager.saveAllOpenTabs === 'function') {
            await tabManager.saveAllOpenTabs();
          }
          await this.saveOpenTextureEditors(tabManager);
        }
      }
      
      // Clear the build folder before starting.
      // Prefer service container resolution so this works even when window.gameEditor is not the active host.
      const projectExplorerForBuild = window.serviceContainer?.get('projectExplorer') || window.gameEditor?.projectExplorer;
      if (projectExplorerForBuild && typeof projectExplorerForBuild.clearBuildFolder === 'function') {
        await projectExplorerForBuild.clearBuildFolder();
      }
      
      // Reset the palette registry so texture builds can register palettes
      if (typeof TextureBuilder !== 'undefined' && TextureBuilder.resetPaletteRegistry) {
        TextureBuilder.resetPaletteRegistry();
      }

      // Get all resource file paths from project explorer (storage-first approach)
      const resourceFilePaths = this.getAllResourceFilePaths().sort((left, right) => {
        const priority = (filePath) => {
          const extension = this.getFileExtension(filePath);
          if (extension === '.texture') return 10;
          if (extension === '.font') return 40;
          if (extension === '.frameset') return 50;
          if (extension === '.sprite' || extension === '.tilemap' || extension === '.tmj') return 60;
          return 30;
        };
        return priority(left) - priority(right) || left.localeCompare(right);
      });
      console.log(`[BuildSystem] Found ${resourceFilePaths.length} resource files to process`);

      // Build a set of image base names that have a companion .texture file,
      // so we can skip copying the raw source images for those.
      const textureBaseNames = new Set();
      const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.bmp', '.gif', '.webp']);
      // Also collect .font base names so we skip companion .fnt, .d2, .png
      const fontBaseNames = new Set();
      for (const fp of resourceFilePaths) {
        if (fp.toLowerCase().endsWith('.texture')) {
          // Strip .texture to get the base name (e.g. "proj/Sources/Images/player")
          textureBaseNames.add(fp.substring(0, fp.length - '.texture'.length).toLowerCase());
        } else if (fp.toLowerCase().endsWith('.font')) {
          fontBaseNames.add(fp.substring(0, fp.length - '.font'.length).toLowerCase());
        }
      }
      
      const buildResults = [];
      const explicitOutputPaths = [];
      let successCount = 0;
      let errorCount = 0;
      
      // Process each file path by loading from storage
      for (const filePath of resourceFilePaths) {
        try {
          // Skip source images and .d2 files that have a companion .texture file
          // (the TextureBuilder will produce the .d2 output from the .texture file)
          const ext = this.getFileExtension(filePath);

          // Skip raw source font files from Fonts folder (.font is the editable source,
          // and FontBuilder emits the runtime artifacts: .d2 + .fnt).
          const sourceFontExts = new Set(['.ttf', '.otf', '.woff', '.woff2']);
          if (sourceFontExts.has(ext) && this.isSourceFontsFolderPath(filePath)) {
            console.log(`[BuildSystem] Skipping ${filePath} (source font file in Fonts folder)`);
            buildResults.push({ success: true, inputPath: filePath, skipped: true });
            successCount++;
            continue;
          }

          if (imageExtensions.has(ext) || ext === '.d2') {
            const baseName = filePath.substring(0, filePath.length - ext.length).toLowerCase();
            if (textureBaseNames.has(baseName)) {
              console.log(`[BuildSystem] Skipping ${filePath} (has companion .texture)`);
              buildResults.push({ success: true, inputPath: filePath, skipped: true });
              successCount++;
              continue;
            }
          }

          // Skip .fnt, .d2, .png, .ttf companions of .font files
          // (the FontBuilder produces .d2 + .fnt outputs from the .font file)
          const fontCompanionExts = new Set(['.fnt', '.d2', '.png', '.ttf', '.otf', '.woff', '.woff2']);
          if (fontCompanionExts.has(ext)) {
            const baseName = filePath.substring(0, filePath.length - ext.length).toLowerCase();
            if (fontBaseNames.has(baseName)) {
              console.log(`[BuildSystem] Skipping ${filePath} (has companion .font)`);
              buildResults.push({ success: true, inputPath: filePath, skipped: true });
              successCount++;
              continue;
            }
          }
          const result = await this.buildFileFromPath(filePath);
          buildResults.push(result);
          
          if (result.success) {
            successCount++;
            console.log(`[BuildSystem] ✓ Built: ${filePath} → ${result.outputPath}`);
            
            // Add the built file to project explorer
            const projectExplorer = window.serviceContainer?.get('projectExplorer');
            if (projectExplorer && result.outputPath) {
              console.log(`[BuildSystem] Adding built file to explorer: ${result.outputPath}`);
              await this.addBuiltFileToExplorer(result.outputPath, filePath);
            } else {
              console.log(`[BuildSystem] Skipping addBuiltFileToExplorer - projectExplorer: ${!!projectExplorer}, outputPath: ${!!result.outputPath}`);
            }
            // Handle additional output paths (e.g. FontBuilder produces both .d2 and .fnt)
            if (projectExplorer && result.additionalOutputPaths) {
              for (const extraPath of result.additionalOutputPaths) {
                console.log(`[BuildSystem] Adding additional built file to explorer: ${extraPath}`);
                await this.addBuiltFileToExplorer(extraPath, filePath);
              }
            }
          } else {
            errorCount++;
            console.error(`[BuildSystem] ✗ Failed: ${filePath} - ${result.error}`);
          }
        } catch (error) {
          errorCount++;
          console.error(`[BuildSystem] ✗ Error building ${filePath}:`, error);
          buildResults.push({
            success: false,
            inputPath: filePath,
            error: error.message
          });
        }
      }
      
      const totalTime = Date.now() - startTime;
      console.log(`[BuildSystem] Build completed: ${successCount} success, ${errorCount} errors`);

      // ── Generate palette map (PMAP) from the palette registry ─────
      // TextureBuilder.getPaletteIndex() was called during each texture build,
      // so the registry now contains every palette referenced by a .d2 file.
      try {
        if (typeof TextureBuilder !== 'undefined' && TextureBuilder.buildPaletteMap) {
          const pmap = TextureBuilder.buildPaletteMap();
          if (pmap.entries.length > 0) {
            const pmapPath = (window.ProjectPaths && typeof window.ProjectPaths.getBuildStoragePrefix === 'function')
              ? window.ProjectPaths.getBuildStoragePrefix() + 'palette_map.pmap'
              : 'build/palette_map.pmap';

            const pmapData = new Uint8Array(pmap.buffer);
            explicitOutputPaths.push(pmapPath);
            const fileManager = window.serviceContainer?.get('fileManager');
            if (fileManager) {
              await fileManager.saveFile(pmapPath, pmapData, { binaryData: true });
            } else if (window.fileIOService) {
              await window.fileIOService.saveFile(pmapPath, pmapData, { binaryData: true });
            }
            console.log(`[BuildSystem] Saved palette map: ${pmapPath} (${pmap.entries.length} palettes, ${pmapData.length} bytes)`);

            // Add to project explorer
            const projectExplorer = window.serviceContainer?.get('projectExplorer');
            if (projectExplorer) {
              await this.addBuiltFileToExplorer(pmapPath, 'palette_map.pmap');
            }
          } else {
            console.log('[BuildSystem] No palettes registered — skipping palette map');
          }
        }
      } catch (pmapError) {
        console.error('[BuildSystem] Palette map generation failed (non-fatal):', pmapError);
      }

      const outputPaths = this.getResultOutputPaths(buildResults);
      for (const outputPath of explicitOutputPaths) {
        if (!outputPaths.includes(outputPath)) {
          outputPaths.push(outputPath);
        }
      }

      const outputSummary = await this.summarizeBuildOutputs(outputPaths);
      console.log(`[BuildSystem] Build output: ${outputSummary.files.length} files, ${outputSummary.totalSize}`);
      for (const output of outputSummary.files) {
        console.log(`[BuildSystem]   ${output.path} (${output.size})`);
      }
      
      // Invalidate ALL cached resources after any build operation
      const gameEmulator = window.serviceContainer?.get('gameEmulator') || window.gameEmulator;
      if (gameEmulator && typeof gameEmulator.invalidateAllResourceCache === 'function') {
        console.log(`[BuildSystem] Invalidating all resource cache after build completion`);
        gameEmulator.invalidateAllResourceCache();
      } else {
        console.warn('[BuildSystem] GameEmulator not available for cache invalidation');
      }
      
      // Note: Build files are added to the project explorer as they are built
      // No need to refresh from localStorage here
      
      const buildError = this.formatBuildFailures(buildResults);
        return {
          success: errorCount === 0,
          error: buildError || undefined,
          results: buildResults,
          summary: {
            total: resourceFilePaths.length,
            success: successCount,
            errors: errorCount,
            time: totalTime,
            outputFiles: outputSummary.files,
            outputBytes: outputSummary.totalBytes,
            outputSize: outputSummary.totalSize
          }
        };
      
      } catch (error) {
        console.error('[BuildSystem] Build failed:', error);
        return {
          success: false,
          error: error.message
        };
      } finally {
        this.isBuilding = false;
        this.currentBuildPromise = null;
      }
    })();

    return await this.currentBuildPromise;
  }
  
  async addBuiltFileToExplorer(outputPath, originalFilePath) {
    try {
      console.log(`[BuildSystem] addBuiltFileToExplorer called: ${outputPath} (from ${originalFilePath})`);
      console.log(`[BuildSystem] Adding built file to explorer: ${outputPath}`);
      
      // Load the built file from storage using FileManager
      const fileManager = window.serviceContainer?.get('fileManager');
      if (!fileManager) {
        console.error(`[BuildSystem] FileManager not available`);
        return;
      }
      
  const builtFileObj = await fileManager.loadFile(outputPath);
      if (!builtFileObj) {
        console.error(`[BuildSystem] Could not load built file from storage: ${outputPath}`);
        return;
      }
      
      // Extract the relative path from the build path using dynamic build prefix
      const buildPrefix = (window.ProjectPaths && typeof window.ProjectPaths.getBuildStoragePrefix === 'function')
        ? window.ProjectPaths.getBuildStoragePrefix()
        : 'build/';
      const relativePath = outputPath.startsWith(buildPrefix)
        ? outputPath.substring(buildPrefix.length)
        : outputPath.replace(/^build\//, '');
  // Strip Sources/ prefix if accidentally present
  const sourcesUi = (window.ProjectPaths && typeof window.ProjectPaths.getSourcesRootUi === 'function') ? window.ProjectPaths.getSourcesRootUi() : 'Resources';
  const rel = relativePath.startsWith(sourcesUi + '/') ? relativePath.substring(sourcesUi.length + 1) : relativePath;
      
      // Add to project explorer's build folder
      const projectExplorer = window.serviceContainer?.get('projectExplorer');
      if (!projectExplorer) {
        console.error(`[BuildSystem] ProjectExplorer not available`);
        return;
      }
      
      const uiContent = (builtFileObj.content !== undefined)
        ? builtFileObj.content
        : (builtFileObj.fileContent !== undefined ? builtFileObj.fileContent : builtFileObj.data);
      projectExplorer.addBuildFileToStructure(rel, {
        content: uiContent,
        name: builtFileObj.filename || builtFileObj.name || (rel.split('/').pop()),
        path: outputPath
      });  console.log(`[BuildSystem] Successfully added built file to explorer: ${rel}`);
    } catch (error) {
      console.error(`[BuildSystem] Failed to add built file to explorer:`, error);
    }
  }

  async buildFile(file) {
    // Extract filename from path for extension detection
    const filename = file.name || (file.path ? file.path.split('/').pop() : null);
    if (!filename) {
      return {
        success: false,
        inputPath: file.path || 'unknown',
        error: 'Cannot determine filename from file object'
      };
    }
    
    const builder = this.getBuilderForFile(filename);
    if (!builder) {
      return {
        success: false,
        inputPath: file.path,
        error: 'No builder found for file type'
      };
    }
    
    return await builder.build(file);
  }
  
  getAllResourceFilePaths() {
    console.log('[BuildSystem] === NEW VERSION - getAllResourceFilePaths() called ===');
    const filePaths = [];
    
    // Get project explorer from service container instead of window.gameEditor
    const projectExplorer = window.serviceContainer?.get('projectExplorer');
    console.log('[BuildSystem] ProjectExplorer from service container:', !!projectExplorer);
    
    if (projectExplorer) {
      console.log('[BuildSystem] Explorer structure:', projectExplorer.projectData?.structure);
      const project = projectExplorer.getFocusedProjectName?.();
      console.log('[BuildSystem] Focused project:', project);
      
      // Check what ProjectPaths.getSourcesRootUi() actually returns - but don't fail if missing
      let sourcesRoot = 'Sources'; // default to Sources since that's what the project uses
      console.log('[BuildSystem] ProjectPaths available:', !!window.ProjectPaths);
      console.log('[BuildSystem] getSourcesRootUi function:', typeof window.ProjectPaths?.getSourcesRootUi);
      
      if (window.ProjectPaths && typeof window.ProjectPaths.getSourcesRootUi === 'function') {
        try {
          sourcesRoot = window.ProjectPaths.getSourcesRootUi();
          console.log('[BuildSystem] ProjectPaths.getSourcesRootUi() returned:', sourcesRoot);
        } catch (error) {
          console.error('[BuildSystem] Error calling ProjectPaths.getSourcesRootUi():', error);
        }
      } else {
        console.log('[BuildSystem] ProjectPaths.getSourcesRootUi() not available, using default:', sourcesRoot);
      }
      
      const srcNode = project ? projectExplorer.projectData.structure[project]?.children?.[sourcesRoot]
                              : projectExplorer.projectData.structure[sourcesRoot];
      console.log('[BuildSystem] Looking for node at:', project ? `${project}.children.${sourcesRoot}` : sourcesRoot);
      console.log('[BuildSystem] Found source node:', srcNode);
      
      if (srcNode) {
        const base = `${project ? project + '/' : ''}${sourcesRoot}/`;
        console.log('[BuildSystem] Base path for extraction:', base);
        filePaths.push(...this.extractFilePathsFromNode(srcNode, base));
      } else {
        console.error('[BuildSystem] Source node not found in project structure');
        console.error('[BuildSystem] Available structure keys:', Object.keys(projectExplorer.projectData?.structure || {}));
        if (project && projectExplorer.projectData.structure[project]) {
          console.error('[BuildSystem] Available project children:', Object.keys(projectExplorer.projectData.structure[project].children || {}));
        }
      }
    } else {
      console.error('[BuildSystem] ProjectExplorer not available from service container');
      console.error('[BuildSystem] Available services:', Object.keys(window.serviceContainer?.services || {}));
    }
    
    const filteredFilePaths = filePaths.filter((p) => !this.isPackageManagedResourcePath(p));
    const skipped = filePaths.length - filteredFilePaths.length;
    if (skipped > 0) {
      console.log(`[BuildSystem] Skipping ${skipped} package-managed file(s) from build`);
    }

    console.log(`[BuildSystem] Extracted ${filteredFilePaths.length} file paths:`, filteredFilePaths);
    return filteredFilePaths;
  }

  isPackageManagedResourcePath(filePath) {
    if (!filePath || typeof filePath !== 'string') return false;
    const pp = (window.ProjectPaths && typeof window.ProjectPaths.parseProjectPath === 'function')
      ? window.ProjectPaths.parseProjectPath(filePath)
      : { rest: filePath };
    const rest = String(pp.rest || filePath).replace(/\\/g, '/');
    const sourcesRoot = (window.ProjectPaths && typeof window.ProjectPaths.getSourcesRootUi === 'function')
      ? window.ProjectPaths.getSourcesRootUi()
      : 'Sources';
    
    // Exclude Package folder (managed separately) and config.json (project metadata)
    return rest === `${sourcesRoot}/Package` 
      || rest.startsWith(`${sourcesRoot}/Package/`)
      || rest === `${sourcesRoot}/config.json`;
  }

  isSourceFontsFolderPath(filePath) {
    if (!filePath || typeof filePath !== 'string') return false;
    const pp = (window.ProjectPaths && typeof window.ProjectPaths.parseProjectPath === 'function')
      ? window.ProjectPaths.parseProjectPath(filePath)
      : { rest: filePath };
    const rest = String(pp.rest || filePath).replace(/\\/g, '/');
    const sourcesRoot = (window.ProjectPaths && typeof window.ProjectPaths.getSourcesRootUi === 'function')
      ? window.ProjectPaths.getSourcesRootUi()
      : 'Sources';
    return rest.startsWith(`${sourcesRoot}/Fonts/`);
  }

  extractFilePathsFromNode(node, basePath = '') {
    const filePaths = [];
    
    if (!node) {
      return filePaths;
    }

    if (node.type === 'file') {
      // For files, just return the path - we'll load content from storage
      filePaths.push(basePath.replace(/\/$/, '')); // Remove trailing slash if present
    } else if (node.type === 'folder' && node.children) {
      // Recursively process folder children
      for (const [childName, childNode] of Object.entries(node.children)) {
        const childPath = basePath + childName;
        if (childNode.type === 'file') {
          filePaths.push(childPath);
        } else if (childNode.type === 'folder') {
          filePaths.push(...this.extractFilePathsFromNode(childNode, childPath + '/'));
        }
      }
    }
    
    return filePaths;
  }

  async buildFileFromPath(filePath) {
    console.log(`[BuildSystem] Building file from path: ${filePath}`);
    
    // Load current content from storage using FileManager
    const fileManager = window.serviceContainer?.get('fileManager');
    if (!fileManager) {
      throw new Error('FileManager not available for build');
    }

    // Normalize UI path (project-prefixed) to storage path for loading from IndexedDB
    const storagePath = (window.ProjectPaths && typeof window.ProjectPaths.normalizeStoragePath === 'function')
      ? window.ProjectPaths.normalizeStoragePath(filePath)
      : filePath;
    const fileObj = await fileManager.loadFile(storagePath);
    if (!fileObj) {
      throw new Error(`Failed to load file from storage: ${filePath}`);
    }
    
    console.log(`[BuildSystem] Loaded file content for build: ${filePath} (${fileObj.size} bytes)`);
    
    // Convert to legacy file structure for builders
    const legacyFile = {
      name: fileObj.filename || fileObj.name,
      path: filePath,
      content: fileObj.content !== undefined ? fileObj.content : (fileObj.fileContent !== undefined ? fileObj.fileContent : fileObj.data),
      size: fileObj.size,
      lastModified: fileObj.lastModified || Date.now()
    };

    // Determine builder by explicit assignment or by extension
    const explicitId = fileObj.builderId;
  const ext = this.getFileExtension(filePath);
    const builderId = explicitId || this.getBuilderIdForExtension(ext);
    let builder = this.builderById.get(builderId) || this.getBuilderForFile(legacyFile.name);

    // .font files must be handled by FontBuilder; do not fall back to CopyBuilder.
    if (ext === '.font' && (!builder || builder.constructor?.name === 'CopyBuilder')) {
      if (typeof FontBuilder !== 'undefined') {
        const fb = new FontBuilder();
        this.registerBuilder('.font', fb);
        this.builderById.set('font', fb);
        builder = fb;
        console.log('[BuildSystem] Lazily registered FontBuilder during build');
      }
    }

    if (ext === '.font' && (!builder || builder.constructor?.name === 'CopyBuilder')) {
      throw new Error('FontBuilder is not available; refusing to copy .font into build output');
    }

    console.log(`[BuildSystem] Builder resolution: ext=${ext}, builderId=${builderId}, found=${builder?.constructor?.name || 'none'}`);
    if (!builder) {
      throw new Error(`No builder available for ${filePath}`);
    }

    return await builder.build(legacyFile);
  }
  
  extractFilesFromProjectExplorer(projectFiles) {
    // Legacy method - deprecated
    console.warn('[BuildSystem] extractFilesFromProjectExplorer() is deprecated');
    // This method is not used since ProjectExplorer doesn't have a .files property
    // Instead, we use getAllResourceFilePaths() which traverses the projectData.structure
    return this.getAllResourceFilePaths();
  }

  extractFilesFromNode(node, basePath = '') {
    const files = [];
    
    if (!node) {
      return files;
    }

    if (node.type === 'file' && node.file) {
      // Extract filename from basePath if it was passed with filename
      let fileName = node.file.name;
      let filePath = basePath;
      
      // If basePath ends with a filename (no trailing slash), extract it
      if (basePath && !basePath.endsWith('/')) {
        const lastSlash = basePath.lastIndexOf('/');
        if (lastSlash >= 0) {
          fileName = basePath.substring(lastSlash + 1);
          filePath = basePath.substring(0, lastSlash + 1);
        } else {
          fileName = basePath;
          filePath = '';
        }
      }
      
      files.push({
        name: fileName,
        path: filePath + fileName,
        file: node.file,
        folder: filePath
      });
    } else if (node.type === 'folder' && node.children) {
      // Recursively process all children in the folder
      for (const [childName, childNode] of Object.entries(node.children)) {
        if (childNode.type === 'file') {
          // For files, pass the full path including filename
          files.push(...this.extractFilesFromNode(childNode, basePath + childName));
        } else {
          // For folders, add the folder name to the path
          files.push(...this.extractFilesFromNode(childNode, basePath + childName + '/'));
        }
      }
    }
    
    return files;
  }
  
  downloadBuildFile(filePath, data, mimeType) {
    try {
      // Create a blob from the data
      const blob = new Blob([data], { type: mimeType });
      
      // Create download link
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filePath.split('/').pop(); // Get just the filename
      
      // Trigger download
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      
      // Clean up
      URL.revokeObjectURL(url);
      
      console.log(`[BuildSystem] Downloaded: ${filePath}`);
    } catch (error) {
      console.error(`[BuildSystem] Failed to download ${filePath}:`, error);
    }
  }
}

// Base builder class
class BaseBuilder {
  async build(file) {
    throw new Error('build() method must be implemented by subclass');
  }
  
  ensureBuildDirectory(outputPath) {
    // Extract directory from output path
    const lastSlash = outputPath.lastIndexOf('/');
    if (lastSlash !== -1) {
      return outputPath.substring(0, lastSlash);
    }
    return '';
  }
}

// Default copy builder - just copies files to build directory
class CopyBuilder extends BaseBuilder {
  async build(file) {
    try {
      // Map source path to build output via ProjectPaths
      const outputPath = (window.ProjectPaths && typeof window.ProjectPaths.toBuildOutputPath === 'function')
        ? window.ProjectPaths.toBuildOutputPath(file.path)
        : file.path.replace(/^Resources\//, 'build/');
      
      // Read file content - check persistent storage first for saved edits
      let content;
  const fileExtension = (file.path.split('.').pop() || '').toLowerCase();
  const textExtensions = ['pal', 'lua', 'txt', 'json', 'xml', 'csv', 'md', 'p8mus', 'p8'];
  const isTextFile = textExtensions.includes(fileExtension);
      
      // First try to load from persistent storage (for saved edits)
      let contentFromStorage = null;
      if (window.fileIOService) {
        try {
          const normPath = (window.ProjectPaths && typeof window.ProjectPaths.normalizeStoragePath === 'function')
            ? window.ProjectPaths.normalizeStoragePath(file.path)
            : file.path;
          const storedFile = await window.fileIOService.loadFile(normPath);
          if (storedFile && storedFile.content) {
            contentFromStorage = storedFile.content;
            console.log(`[CopyBuilder] Found saved content for ${file.path} (${contentFromStorage.length} chars)`);
          }
        } catch (error) {
          console.log(`[CopyBuilder] No saved content found for ${file.path}: ${error.message}`);
        }
      }
      
      if (contentFromStorage) {
        content = contentFromStorage;
        // Normalize text files that may have been stored as binary ArrayBuffer
        if (isTextFile && (content instanceof ArrayBuffer || ArrayBuffer.isView(content))) {
          try {
            const bytes = content instanceof ArrayBuffer ? new Uint8Array(content) : new Uint8Array(content.buffer, content.byteOffset, content.byteLength);
            content = new TextDecoder('utf-8').decode(bytes);
            console.log(`[CopyBuilder] Decoded text content from ArrayBuffer for ${file.path}`);
          } catch (e) {
            console.warn('[CopyBuilder] Failed to decode ArrayBuffer as text, leaving as-is:', e);
          }
        }
        console.log(`[CopyBuilder] Using saved content for ${file.path}`);
      } else {
        // Fallback to reading from file object
        if (isTextFile) {
          if (typeof file.content === 'string') {
            content = file.content;
            console.log(`[CopyBuilder] Using provided text content for ${file.path}`);
          } else if (file.file && typeof file.file.text === 'function') {
            content = await file.file.text();
            console.log(`[CopyBuilder] Reading ${file.path} as text from file object (${content.length} chars)`);
          } else {
            content = '';
          }
        } else {
          if (file.content instanceof ArrayBuffer || ArrayBuffer.isView(file.content)) {
            content = file.content instanceof ArrayBuffer ? file.content : file.content.buffer;
            console.log(`[CopyBuilder] Using provided binary content for ${file.path}`);
          } else if (file.file && typeof file.file.arrayBuffer === 'function') {
            content = await file.file.arrayBuffer();
            console.log(`[CopyBuilder] Reading ${file.path} as binary from file object (${content.byteLength} bytes)`);
          } else {
            content = new ArrayBuffer(0);
          }
        }
      }
      
      // Save to build directory using FileManager
      const fileManager = window.serviceContainer?.get('fileManager');
  if (fileManager) {
        // Ensure text files are saved as plain text (not base64)
        const saveContent = content;
        await fileManager.saveFile(outputPath, saveContent, {
          binaryData: !isTextFile
        });
      } else if (window.fileIOService) {
        // Fallback to direct fileIOService if FileManager not available
        const saveContent = content;
        await window.fileIOService.saveFile(outputPath, saveContent, {
          binaryData: !isTextFile
        });
      }
      
      // Build files are saved to localStorage under build/ prefix
      // No automatic download - files go to virtual build directory
      
      return {
        success: true,
        inputPath: file.path,
        outputPath: outputPath,
        builder: 'copy'
      };
    } catch (error) {
      return {
        success: false,
        inputPath: file.path,
        error: error.message,
        builder: 'copy'
      };
    }
  }
  
  getMimeType(filename) {
    const ext = filename.toLowerCase().split('.').pop();
    const mimeTypes = {
      'wav': 'audio/wav',
      'mp3': 'audio/mpeg', 
      'lua': 'text/plain',
      'js': 'application/javascript',
      'json': 'application/json',
      'txt': 'text/plain'
    };
    return mimeTypes[ext] || 'application/octet-stream';
  }
}

// SFX builder - converts .sfx files to .sfxb sound effect definitions
//
// This used to render each effect to a 44.1kHz 16-bit WAV, which costs 88-220KB
// for a definition of a few dozen bytes; a PICO-8 cart with a full 64-slot bank
// paid megabytes of package size for sound it could synthesize. It now emits the
// definition and lets the player render it, which is roughly a 40x saving on a
// cart's audio.
//
// The watch still needs PCM: librw's sfx engine decodes RIFF/WAVE only and has
// no synthesizer, so WAV output stays available behind `emitWav` until the
// firmware can render these directly.
class SfxBuilder extends BaseBuilder {
  /**
   * Whether to also emit the legacy rendered WAV alongside the definition.
   * The watch firmware cannot synthesize yet, so a device-targeted build turns
   * this on.
   */
  get emitWav() {
    return !!(window.RetroStudioBuildOptions && window.RetroStudioBuildOptions.sfxEmitWav);
  }

  async build(file) {
    try {
      // Parse SFX file to get parameters using FileManager
      const fileManager = window.serviceContainer?.get('fileManager');
      if (!fileManager) {
        throw new Error('FileManager not available');
      }
      
      // Prefer content already provided by BuildSystem
      let fileContent = null;
      if (file && (typeof file.content === 'string' || file.content instanceof ArrayBuffer || ArrayBuffer.isView(file.content))) {
        fileContent = { content: file.content };
      } else {
        const normPath = (window.ProjectPaths && typeof window.ProjectPaths.normalizeStoragePath === 'function')
          ? window.ProjectPaths.normalizeStoragePath(file.path)
          : file.path;
        fileContent = await fileManager.loadFile(normPath);
      }
      console.log(`[SfxBuilder] Raw file content:`, fileContent);
      
      let text;
      if (typeof fileContent === 'object' && fileContent !== null) {
        text = fileContent.content || fileContent.fileContent || fileContent.data;
      } else {
        text = fileContent;
      }
      
      if (!text || typeof text !== 'string') {
        throw new Error(`Invalid file content for ${file.path}: ${typeof text}`);
      }
      
      const parsedSpec = this.parseParameters(text);
      console.log(`[SfxBuilder] Parsed SFX spec:`, parsedSpec);

      if (!window.SfxBinary) {
        throw new Error('SfxBinary module not loaded');
      }

      const encoded = parsedSpec.mode === 'pico'
        ? { format: 'pico', bytes: window.SfxBinary.encodePicoSlot(parsedSpec.pico) }
        : { format: 'native', bytes: window.SfxBinary.encodeNative(parsedSpec.parameters) };

      console.log(`[SfxBuilder] Encoded ${encoded.format} definition: ${encoded.bytes.byteLength} bytes`);

      const outputPath = this.resolveOutputPath(file.path, '.sfxb');
      console.log(`[SfxBuilder] Input path: ${file.path}`);
      console.log(`[SfxBuilder] Output path: ${outputPath}`);

      const saved = await fileManager.saveFile(outputPath, encoded.bytes.buffer, {
        type: '.sfxb',
        binaryData: true
      });
      if (!saved) {
        throw new Error('Failed to save sound effect definition to persistent storage');
      }
      console.log(`[SfxBuilder] Saved definition to: ${outputPath}`);

      if (this.emitWav) {
        await this.buildWavOutput(file, parsedSpec, fileManager);
      }

      return {
        success: true,
        inputPath: file.path,
        outputPath: outputPath,
        builder: 'sfx'
      };
    } catch (error) {
      return {
        success: false,
        inputPath: file.path,
        error: error.message,
        builder: 'sfx'
      };
    }
  }

  resolveOutputPath(inputPath, extension) {
    const outUiPath = inputPath.replace(/\.sfx$/i, extension);
    return (window.ProjectPaths && typeof window.ProjectPaths.toBuildOutputPath === 'function')
      ? window.ProjectPaths.toBuildOutputPath(outUiPath)
      : outUiPath.replace(/^Resources\//, 'build/');
  }

  /** The legacy rendered WAV, for targets that cannot synthesize. */
  async buildWavOutput(file, parsedSpec, fileManager) {
    const wavData = parsedSpec.mode === 'pico'
      ? await this.generatePicoSfxWav(parsedSpec.pico)
      : await this.generateJsfxrWav(parsedSpec.parameters);
    if (!wavData) {
      throw new Error('Failed to generate WAV');
    }

    const outputPath = this.resolveOutputPath(file.path, '.wav');
    const saved = await fileManager.saveFile(outputPath, wavData, {
      type: '.wav',
      binaryData: true
    });
    if (!saved) {
      throw new Error('Failed to save WAV to persistent storage');
    }
    console.log(`[SfxBuilder] Saved WAV file to: ${outputPath}`);
  }
  
  parseParameters(jsonContent) {
    try {
      const parsed = JSON.parse(jsonContent);

      if (parsed && parsed.type === 'pico_sfx') {
        const pico = parsed.pico || parsed;
        const steps = Array.isArray(pico.steps) ? pico.steps : [];
        return {
          mode: 'pico',
          pico: {
            speed: Math.max(1, Number(pico.speed) || 8),
            loopStart: Math.max(0, Number(pico.loopStart) || 0),
            loopEnd: Math.max(0, Number(pico.loopEnd) || 31),
            loop: !!pico.loop,
            steps: steps.map((step, index) => ({
              index,
              pitch: Number(step.pitch) || 0,
              waveform: Number(step.waveform ?? step.wave ?? 0) || 0,
              // Bit 3 of the instrument nibble means "use SFX 0-7 as a custom
              // instrument". Dropping it retunes every such note to a built-in
              // waveform, which the WAV renderer did because it could not play
              // one anyway; the definition has to carry it.
              custom: !!step.custom,
              volume: Math.max(0, Math.min(7, Number(step.volume) || 0)),
              effect: Math.max(0, Math.min(7, Number(step.effect ?? step.fx ?? 0) || 0))
            }))
          }
        };
      }
      
      // Extract SFXR parameters from the file
      if (parsed.parameters) {
        console.log('[SfxBuilder] Found SFXR parameters in file');
        return {
          mode: 'jsfxr',
          parameters: parsed.parameters
        };
      } else {
        console.log('[SfxBuilder] No SFXR parameters found, using defaults');
        // Return default SFXR parameters
        return {
          mode: 'jsfxr',
          parameters: {
            wave_type: 0,
            p_base_freq: 0.3,
            p_freq_limit: 0,
            p_freq_ramp: 0,
            p_freq_dramp: 0,
            p_env_attack: 0,
            p_env_sustain: 0.3,
            p_env_punch: 0,
            p_env_decay: 0.4,
            p_vib_strength: 0,
            p_vib_speed: 0,
            p_arp_mod: 0,
            p_arp_speed: 0,
            p_duty: 0,
            p_duty_ramp: 0,
            p_repeat_speed: 0,
            p_pha_offset: 0,
            p_pha_ramp: 0,
            p_lpf_freq: 1,
            p_lpf_ramp: 0,
            p_lpf_resonance: 0,
            p_hpf_freq: 0,
            p_hpf_ramp: 0
          }
        };
      }
    } catch (error) {
      console.error('[SfxBuilder] Failed to parse JSON:', error);
      throw new Error('Invalid SFX file format');
    }
  }

  picoPitchToHz(pitch) {
    const p = Number(pitch) || 0;
    // PICO-8 pitch 0 is C-0 = 65.41 Hz, which is MIDI note 36.
    const midi = 36 + p;
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  picoWaveSample(phase, waveform, noise) {
    const p = phase - Math.floor(phase);
    switch (waveform & 0x07) {
      case 0: return 1 - (4 * Math.abs(p - 0.5));
      case 1: return (p < 0.85) ? ((p / 0.85) * 2 - 1) : (((1 - p) / 0.15) * 2 - 1);
      case 2: return (2 * p) - 1;
      case 3: return p < 0.5 ? 1 : -1;
      case 4: return p < 0.25 ? 1 : -1;
      case 5: return (0.6 * Math.sin(2 * Math.PI * p)) + (0.4 * Math.sin(4 * Math.PI * p));
      case 6: return this.picoNoiseSample(phase, noise);
      case 7: return (0.7 * Math.sin(2 * Math.PI * p)) + (0.3 * Math.sin(6 * Math.PI * p));
      default: return (2 * p) - 1;
    }
  }

  /**
   * PICO-8's noise is not white noise: it is white noise through a one-pole
   * lowpass whose cutoff follows the note, so low notes rumble and high notes
   * hiss. A plain Math.random() per sample ignores pitch entirely and renders
   * every noise SFX as the same flat hiss.
   *
   * Constants come from zepto8's reverse-engineered synth: the filter
   * coefficient is the phase advance scaled by 22050 / freq(key 63).
   *
   * The coefficient must NOT be renormalised by the sample rate. For a one
   * pole filter y = (y + s*x) / (1 + s), the cutoff in Hz is s * rate / 2pi.
   * The phase advance is freq / rate, so s = (freq / rate) * K already gives a
   * cutoff of freq * K / 2pi - the same audible filter at any render rate.
   * Multiplying s by rate / 22050 cancels the division and makes the cutoff
   * proportional to the render rate instead, so at 44100 the noise came out an
   * octave too bright and far too loud: a low thump turned into white noise.
   *
   * The 1.5 gain is zepto8's and is relative to its own waveforms. It must
   * match pico-audio.js, which renders these same slots inside music patterns.
   * Lifting it to compensate for zepto8's +/-0.25 waveforms double counts,
   * because picoWaveSample already emits the tonal waveforms at +/-1 - the
   * ratio of noise to tone is what has to be preserved, and that ratio is 1.5.
   */
  picoNoiseSample(phase, noise) {
    const state = noise || { lastPhase: phase, lastSample: 0, key: 0 };
    const scale = Math.max(0, phase - state.lastPhase) * 8.858923;
    const sample = (state.lastSample + (scale * ((Math.random() * 2) - 1))) / (1 + scale);
    state.lastSample = sample;
    const factor = 1 - (Math.max(0, Math.min(63, state.key)) / 63);
    return sample * 1.5 * (1 + (factor * factor));
  }

  renderPicoSamples(pico, sampleRate = 44100, tickRate = 120) {
    const steps = Array.isArray(pico?.steps) ? pico.steps : [];
    if (steps.length === 0) return new Float32Array(0);

    const speed = Math.max(1, Number(pico.speed) || 8);
    const stepSeconds = speed / tickRate;
    const stepSamples = Math.max(1, Math.floor(stepSeconds * sampleRate));
    // The S/E markers bound playback: only that span is rendered.
    const clampIdx = (value, min, max) => Math.max(min, Math.min(max, Math.round(Number(value) || 0)));
    const start = clampIdx(pico.loopStart ?? 0, 0, steps.length - 1);
    const end = clampIdx(pico.loopEnd ?? steps.length - 1, start, steps.length - 1);
    const totalSamples = stepSamples * ((end - start) + 1);
    const out = new Float32Array(totalSamples);
    let phase = 0;
    const noise = { lastPhase: 0, lastSample: 0, key: 0 };

    for (let si = start; si <= end; si += 1) {
      const step = steps[si] || {};
      const next = steps[Math.min(end, si + 1)] || step;
      const baseHz = this.picoPitchToHz(step.pitch);
      const nextHz = this.picoPitchToHz(next.pitch);
      const volume = Math.max(0, Math.min(7, Number(step.volume) || 0)) / 7;
      const fx = Number(step.effect) || 0;
      const waveform = Number(step.waveform) || 0;
      noise.key = Number(step.pitch) || 0;

      for (let i = 0; i < stepSamples; i += 1) {
        const t = i / stepSamples;
        let hz = baseHz;

        if (fx === 1) {
          hz = baseHz + ((nextHz - baseHz) * t);
        } else if (fx === 2) {
          hz = baseHz * (1 + (0.03 * Math.sin(2 * Math.PI * 6 * t)));
        } else if (fx === 3) {
          hz = baseHz * Math.max(0.1, 1 - (0.9 * t));
        } else if (fx === 6 || fx === 7) {
          const arp = [0, 4, 7, 12];
          const rate = fx === 6 ? 16 : 8;
          const idx = Math.floor(t * rate) % arp.length;
          hz = baseHz * Math.pow(2, arp[idx] / 12);
        }

        phase += hz / sampleRate;
        let amp = volume;
        if (fx === 4) amp *= t;
        if (fx === 5) amp *= (1 - t);

        // PICO-8 uses volume/7 directly as the channel amplitude; there is no
        // extra attenuation on top. Scaling further here made quiet SFX
        // (e.g. noise at volume 1) render around -33 dBFS and inaudible.
        // buildWavFromFloat32 clamps to +/-1, matching PICO-8's own clipping.
        out[((si - start) * stepSamples) + i] = this.picoWaveSample(phase, waveform, noise) * amp;
        noise.lastPhase = phase;
      }
    }

    return out;
  }

  buildWavFromFloat32(floatSamples, sampleRate = 44100, loop = false) {
    const numChannels = 1;
    const bytesPerSample = 2;
    const blockAlign = numChannels * bytesPerSample;
    const byteRate = sampleRate * blockAlign;
    const dataSize = floatSamples.length * bytesPerSample;
    // A looping sample carries a standard 'smpl' chunk (36 byte header + one
    // 24 byte loop record) so the loop survives as part of the audio file and
    // does not need a parallel metadata channel.
    const smplSize = loop ? 60 : 0;
    const smplTotal = loop ? 8 + smplSize : 0;
    const fileSize = 36 + smplTotal + dataSize;
    const wavBuffer = new ArrayBuffer(44 + smplTotal + dataSize);
    const view = new DataView(wavBuffer);

    this.writeString(view, 0, 'RIFF');
    view.setUint32(4, fileSize, true);
    this.writeString(view, 8, 'WAVE');
    this.writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true);

    let offset = 36;
    if (loop) {
      this.writeString(view, offset, 'smpl');
      view.setUint32(offset + 4, smplSize, true);
      view.setUint32(offset + 8, 0, true);                                  // manufacturer
      view.setUint32(offset + 12, 0, true);                                 // product
      view.setUint32(offset + 16, Math.round(1e9 / sampleRate), true);      // sample period (ns)
      view.setUint32(offset + 20, 60, true);                                // MIDI unity note
      view.setUint32(offset + 24, 0, true);                                 // pitch fraction
      view.setUint32(offset + 28, 0, true);                                 // SMPTE format
      view.setUint32(offset + 32, 0, true);                                 // SMPTE offset
      view.setUint32(offset + 36, 1, true);                                 // loop count
      view.setUint32(offset + 40, 0, true);                                 // sampler data bytes
      view.setUint32(offset + 44, 0, true);                                 // cue point id
      view.setUint32(offset + 48, 0, true);                                 // type: forward
      view.setUint32(offset + 52, 0, true);                                 // loop start frame
      view.setUint32(offset + 56, Math.max(0, floatSamples.length - 1), true); // loop end frame
      view.setUint32(offset + 60, 0, true);                                 // fraction
      view.setUint32(offset + 64, 0, true);                                 // play count: infinite
      offset += 8 + smplSize;
    }

    this.writeString(view, offset, 'data');
    view.setUint32(offset + 4, dataSize, true);

    const pcm = new Int16Array(wavBuffer, offset + 8);
    for (let i = 0; i < floatSamples.length; i += 1) {
      const sample = Math.max(-1, Math.min(1, floatSamples[i] || 0));
      pcm[i] = Math.max(-32768, Math.min(32767, sample * 32767));
    }

    return wavBuffer;
  }

  async generatePicoSfxWav(picoSpec) {
    const sampleRate = 44100;
    const floatSamples = this.renderPicoSamples(picoSpec, sampleRate, 120);
    return this.buildWavFromFloat32(floatSamples, sampleRate, !!picoSpec?.loop);
  }
  
  async generateJsfxrWav(parameters) {
    // Ensure jsfxr is available
    if (typeof window.jsfxr === 'undefined' || typeof window.jsfxr.Params === 'undefined' || typeof window.jsfxr.SoundEffect === 'undefined') {
      throw new Error('jsfxr library not loaded correctly');
    }
    
    try {
      // Create jsfxr parameters object
      const params = new window.jsfxr.Params();
      
      // Map our parameters to jsfxr format
      Object.keys(parameters).forEach(key => {
        if (params.hasOwnProperty(key)) {
          params[key] = parameters[key];
        }
      });
      
      // Generate audio using jsfxr - use SoundEffect directly for normalized data
      const soundEffect = new window.jsfxr.SoundEffect(params);
      const rawBuffer = soundEffect.getRawBuffer();
      const audioBuffer = rawBuffer.normalized; // Use normalized float array
      
      // Convert Float32Array to WAV format manually
      const sampleRate = soundEffect.sampleRate || 44100;
      const numChannels = 1;
      const bytesPerSample = 2;
      const blockAlign = numChannels * bytesPerSample;
      const byteRate = sampleRate * blockAlign;
      const dataSize = audioBuffer.length * bytesPerSample;
      const fileSize = 36 + dataSize;
      
      // Create WAV header
      const wavBuffer = new ArrayBuffer(44 + dataSize);
      const view = new DataView(wavBuffer);
      
      // RIFF header
      this.writeString(view, 0, 'RIFF');
      view.setUint32(4, fileSize, true);
      this.writeString(view, 8, 'WAVE');
      
      // fmt chunk
      this.writeString(view, 12, 'fmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, numChannels, true);
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, byteRate, true);
      view.setUint16(32, blockAlign, true);
      view.setUint16(34, 16, true);
      
      // data chunk
      this.writeString(view, 36, 'data');
      view.setUint32(40, dataSize, true);
      
      // Convert float32 samples to int16
      const samples = new Int16Array(wavBuffer, 44);
      for (let i = 0; i < audioBuffer.length; i++) {
        samples[i] = Math.max(-32768, Math.min(32767, audioBuffer[i] * 32767));
      }
      
      return wavBuffer;
      
    } catch (error) {
      console.error('[SfxBuilder] Error generating WAV:', error);
      throw error;
    }
  }
  
  writeString(view, offset, string) {
    for (let i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  }
  
  async synthesizeAudio(parameters) {
    console.log('[SfxBuilder] Synthesizing audio with parameters:', parameters);
    
    // Create audio context
    const audioContext = new (window.AudioContext || window.webkitAudioContext)();
    const sampleRate = audioContext.sampleRate;
    const duration = parameters.duration;
    const numSamples = Math.floor(sampleRate * duration);
    
    // Create audio buffer
    const audioBuffer = audioContext.createBuffer(1, numSamples, sampleRate);
    const channelData = audioBuffer.getChannelData(0);
    
    // Generate waveform
    const frequency = parameters.frequency;
    const type = parameters.type;
    
    console.log(`[SfxBuilder] Generating ${type} wave at ${frequency}Hz for ${duration}s (${numSamples} samples)`);
    
    for (let i = 0; i < numSamples; i++) {
      const t = i / sampleRate;
      let sample = 0;
      
      switch (type) {
        case 'sine':
          sample = Math.sin(2 * Math.PI * frequency * t);
          break;
        case 'square':
          sample = Math.sin(2 * Math.PI * frequency * t) > 0 ? 1 : -1;
          break;
        case 'sawtooth':
          sample = 2 * (frequency * t - Math.floor(frequency * t + 0.5));
          break;
        case 'noise':
          sample = Math.random() * 2 - 1;
          break;
        default:
          sample = Math.sin(2 * Math.PI * frequency * t);
      }
      
      // Apply simple envelope (fade in/out)
      const fadeTime = 0.01; // 10ms fade
      const fadeIn = Math.min(1, t / fadeTime);
      const fadeOut = Math.min(1, (duration - t) / fadeTime);
      sample *= fadeIn * fadeOut * 0.3; // 30% volume
      
      channelData[i] = sample;
    }
    
    console.log(`[SfxBuilder] Generated audio buffer: ${numSamples} samples at ${sampleRate}Hz`);
    return audioBuffer;
  }
  
  audioBufferToWav(audioBuffer) {
    // Convert AudioBuffer to WAV format
    const length = audioBuffer.length;
    const sampleRate = audioBuffer.sampleRate;
    const channelData = audioBuffer.getChannelData(0);
    
    // WAV header
    const arrayBuffer = new ArrayBuffer(44 + length * 2);
    const view = new DataView(arrayBuffer);
    
    // RIFF chunk descriptor
    this.writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + length * 2, true);
    this.writeString(view, 8, 'WAVE');
    
    // FMT sub-chunk
    this.writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    
    // Data sub-chunk
    this.writeString(view, 36, 'data');
    view.setUint32(40, length * 2, true);
    
    // Convert samples to 16-bit PCM
    let offset = 44;
    for (let i = 0; i < length; i++) {
      const sample = Math.max(-1, Math.min(1, channelData[i]));
      view.setInt16(offset, sample * 0x7FFF, true);
      offset += 2;
    }
    
    return arrayBuffer;
  }
  
  writeString(view, offset, string) {
    for (let i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  }
}

// Palette builder - exports text palettes to build folder (e.g., .pal)
class PalBuilder extends BaseBuilder {
  async build(file) {
    try {
      const outputPath = (window.ProjectPaths && typeof window.ProjectPaths.toBuildOutputPath === 'function')
        ? window.ProjectPaths.toBuildOutputPath(file.path)
        : file.path.replace(/^Resources\//, 'build/');

      // Check if this is an ACT file - if so, handle as binary data
      const isActFile = file.path.toLowerCase().endsWith('.act');
      
      if (isActFile) {
        // ACT files are binary - copy as-is without text conversion
        let content = file.content;
        
        // If content is not already binary, try to load from storage
        if (typeof content === 'string') {
          const fm = window.serviceContainer?.get('fileManager');
          const normPath = (window.ProjectPaths && typeof window.ProjectPaths.normalizeStoragePath === 'function')
            ? window.ProjectPaths.normalizeStoragePath(file.path)
            : file.path;
          const loaded = fm ? await fm.loadFile(normPath) : null;
          content = loaded && (loaded.content !== undefined ? loaded.content : loaded.fileContent);
        }
        
        const fileManager = window.serviceContainer?.get('fileManager');
        if (fileManager) {
          await fileManager.saveFile(outputPath, content, { binaryData: true });
        } else if (window.fileIOService) {
          await window.fileIOService.saveFile(outputPath, content, { binaryData: true });
        }
        
        console.log(`[PalBuilder] Copied ACT file: ${file.path} → ${outputPath}`);
      } else {
        // Handle .pal and .aco files as text
        let content;
        if (typeof file.content === 'string') {
          content = file.content;
        } else if (file.content instanceof ArrayBuffer || ArrayBuffer.isView(file.content)) {
          try {
            const bytes = file.content instanceof ArrayBuffer ? new Uint8Array(file.content) : new Uint8Array(file.content.buffer, file.content.byteOffset, file.content.byteLength);
            content = new TextDecoder('utf-8').decode(bytes);
          } catch (e) {
            console.warn('[PalBuilder] Failed to decode ArrayBuffer content, attempting storage load');
          }
        }
        if (typeof content !== 'string') {
          if (file.file && typeof file.file.text === 'function') {
            content = await file.file.text();
          } else {
            // Fallback: try to load latest from storage
            const fm = window.serviceContainer?.get('fileManager');
            const normPath = (window.ProjectPaths && typeof window.ProjectPaths.normalizeStoragePath === 'function')
              ? window.ProjectPaths.normalizeStoragePath(file.path)
              : file.path;
            const loaded = fm ? await fm.loadFile(normPath) : null;
            const stored = loaded && (loaded.content !== undefined ? loaded.content : loaded.fileContent);
            if (typeof stored === 'string') {
              content = stored;
            } else if (stored instanceof ArrayBuffer || ArrayBuffer.isView(stored)) {
              try {
                const bytes = stored instanceof ArrayBuffer ? new Uint8Array(stored) : new Uint8Array(stored.buffer, stored.byteOffset, stored.byteLength);
                content = new TextDecoder('utf-8').decode(bytes);
              } catch (e) {
                console.warn('[PalBuilder] Failed to decode stored ArrayBuffer');
              }
            }
          }
        }
        if (typeof content !== 'string') content = '';

        const fileManager = window.serviceContainer?.get('fileManager');
        if (fileManager) {
          await fileManager.saveFile(outputPath, content, { binaryData: false });
        } else if (window.fileIOService) {
          await window.fileIOService.saveFile(outputPath, content, { binaryData: false });
        }
      }

      return {
        success: true,
        inputPath: file.path,
        outputPath,
        builder: 'pal'
      };
    } catch (error) {
      return {
        success: false,
        inputPath: file.path,
        error: error.message,
        builder: 'pal'
      };
    }
  }
}

// Export for global use
window.BuildSystem = BuildSystem;
window.BaseBuilder = BaseBuilder;
window.CopyBuilder = CopyBuilder;
window.SfxBuilder = SfxBuilder;
window.PalBuilder = PalBuilder;
