// tilemap-editor.js
// First-class tilemap editor — extends EditorBase, renders entirely in the DOM (no iframes).
//
// File format: .tilemap (Studio JSON payload)
//   { schema: 'retrostudio-map-v1', app: 'RetroStudio', mapData: { map, layers, tilesets } }
//
// TMX import: scripts/tilemap-importer.js (lazy-loaded on demand).

/* ═══════════════════════════════════════════════════════════════════
   Data model
   ═══════════════════════════════════════════════════════════════════ */

class TilemapData {
  constructor(options = {}) {
    this.map = {
      width:       options.map?.width       || 1024,
      height:      options.map?.height      || 768,
      tileWidth:   options.map?.tileWidth   || 16,
      tileHeight:  options.map?.tileHeight  || 16,
      orientation: options.map?.orientation || 'orthogonal',
    };
    this.layers = Array.isArray(options.layers) ? options.layers : [];
    this.tilesets = options.tilesets || [];
    this.buildProfile = options.buildProfile || 'firmware-static';
    this.terrain = {
      visible: options.terrain?.visible !== false,
      scale: {
        metersPerCell: Number(options.terrain?.scale?.metersPerCell) || 8,
        elevationMeters: Number(options.terrain?.scale?.elevationMeters) || 2400,
        seaLevelMeters: Number(options.terrain?.scale?.seaLevelMeters) || 0,
        characterHeightMeters: Number(options.terrain?.scale?.characterHeightMeters) || 1.8288,
      },
      width: Number(options.terrain?.width || this.map.width),
      height: Number(options.terrain?.height || this.map.height),
      data: Array.from(options.terrain?.data || []),
      locks: Array.from(options.terrain?.locks || [], Boolean),
      recipe: options.terrain?.recipe ? { ...options.terrain.recipe } : null,
      recipes: Array.isArray(options.terrain?.recipes)
        ? options.terrain.recipes.map(recipe => ({ ...recipe, scope: recipe.scope ? { ...recipe.scope } : null }))
        : (options.terrain?.recipe ? [{ ...options.terrain.recipe }] : []),
      selection: options.terrain?.selection
        ? { ...options.terrain.selection }
        : null,
      palette: Array.isArray(options.terrain?.palette)
        ? options.terrain.palette.map(item => ({ ...item }))
        : null,
    };
    this.terrain.lod = options.terrain?.lod ? { ...options.terrain.lod } : null;
    this.terrain.fields = options.terrain?.fields ? {
      width: Number(options.terrain.fields.width || 0),
      height: Number(options.terrain.fields.height || 0),
      elevation: Array.from(options.terrain.fields.elevation || []),
      moisture: Array.from(options.terrain.fields.moisture || []),
      temperature: Array.from(options.terrain.fields.temperature || []),
      flow: Array.from(options.terrain.fields.flow || []),
      ridge: Array.from(options.terrain.fields.ridge || options.terrain.fields.elevation || []),
      pass: Array.from(options.terrain.fields.pass || []),
      discharge: Array.from(options.terrain.fields.discharge || []),
      receiver: Array.from(options.terrain.fields.receiver || []),
      channel: Array.from(options.terrain.fields.channel || []),
      outlets: Array.from(options.terrain.fields.outlets || []),
      riverDistance: Array.from(options.terrain.fields.riverDistance || []),
    } : null;
    this.terrain.sites = Array.isArray(options.terrain?.sites)
      ? options.terrain.sites.map(site => ({ ...site }))
      : [];
    this.terrain.water = {
      visible: options.terrain?.water?.visible !== false,
      paths: Array.isArray(options.terrain?.water?.paths)
        ? options.terrain.water.paths.map(path => ({ ...path, points: Array.from(path.points || []) }))
        : [],
      sources: Array.isArray(options.terrain?.water?.sources)
        ? options.terrain.water.sources.map(source => ({ ...source }))
        : [],
      lakes: Array.isArray(options.terrain?.water?.lakes)
        ? options.terrain.water.lakes.map(lake => ({ ...lake }))
        : [],
    };
  }
  static defaultLayer(map) {
    return {
      name:    'Ground',
      width:   map.width,
      height:  map.height,
      visible: true,
      opacity: 1,
      data:    new Array(map.width * map.height).fill(0),
    };
  }

  toJSON() {
    return {
      schema:  'retrostudio-map-v1',
      app:     'RetroStudio',
      mapData: {
        map:      { ...this.map },
        layers:   this.layers.map(l => ({ ...l, data: Array.from(l.data || []) })),
        tilesets: this.tilesets.map(ts => ({ ...ts })),
        buildProfile: this.buildProfile,
        terrain:  {
          ...this.terrain,
          data: Array.from(this.terrain.data || []),
          locks: Array.from(this.terrain.locks || []),
          recipe: this.terrain.recipe ? { ...this.terrain.recipe } : null,
          recipes: this.terrain.recipes.map(recipe => ({
            ...recipe,
            scope: recipe.scope ? { ...recipe.scope } : null,
          })),
          lod: this.terrain.lod ? { ...this.terrain.lod } : null,
          fields: this.terrain.fields ? {
            ...this.terrain.fields,
            elevation: Array.from(this.terrain.fields.elevation || []),
            moisture: Array.from(this.terrain.fields.moisture || []),
            temperature: Array.from(this.terrain.fields.temperature || []),
            flow: Array.from(this.terrain.fields.flow || []),
            ridge: Array.from(this.terrain.fields.ridge || []),
            pass: Array.from(this.terrain.fields.pass || []),
            discharge: Array.from(this.terrain.fields.discharge || []),
            receiver: Array.from(this.terrain.fields.receiver || []),
            channel: Array.from(this.terrain.fields.channel || []),
            outlets: Array.from(this.terrain.fields.outlets || []),
            riverDistance: Array.from(this.terrain.fields.riverDistance || []),
          } : null,
          sites: this.terrain.sites.map(site => ({ ...site })),
          water: {
            ...this.terrain.water,
            paths: this.terrain.water.paths.map(path => ({ ...path, points: Array.from(path.points || []) })),
            sources: this.terrain.water.sources.map(source => ({ ...source })),
            lakes: this.terrain.water.lakes.map(lake => ({ ...lake })),
          },
          palette: this.terrain.palette ? this.terrain.palette.map(item => ({ ...item })) : null,
        },
      },
    };
  }

  static fromJSON(json) {
    const source = json?.mapData ?? json;
    const isTiledJson = source && !source.map
      && Number.isFinite(Number(source.width))
      && Array.isArray(source.layers)
      && Array.isArray(source.tilesets);
    const md = isTiledJson ? {
      map: {
        width: source.width,
        height: source.height,
        tileWidth: source.tilewidth,
        tileHeight: source.tileheight,
        orientation: source.orientation || 'orthogonal',
      },
      layers: source.layers
        .filter(layer => layer?.type !== 'objectgroup' && Array.isArray(layer.data))
        .map(layer => ({
          name: layer.name || 'Layer',
          width: Number(layer.width || source.width),
          height: Number(layer.height || source.height),
          visible: layer.visible !== false,
          opacity: Number.isFinite(Number(layer.opacity)) ? Number(layer.opacity) : 1,
          data: Array.from(layer.data),
        })),
      tilesets: source.tilesets.map(tileset => ({
        ...tileset,
        firstGid: Number(tileset.firstGid || tileset.firstgid || 1),
        tileWidth: Number(tileset.tileWidth || tileset.tilewidth || source.tilewidth),
        tileHeight: Number(tileset.tileHeight || tileset.tileheight || source.tileheight),
        tileCount: Number(tileset.tileCount || tileset.tilecount || 0),
        image: tileset.image
          ? (typeof tileset.image === 'string' ? { source: tileset.image } : tileset.image)
          : (typeof tileset.source === 'string' && /\.(png|jpe?g|gif|bmp|webp|texture)$/i.test(tileset.source)
              ? { source: tileset.source }
              : null),
      })),
    } : source;
    return new TilemapData({
      map:      md?.map,
      layers:   md?.layers?.map(l => ({ ...l, data: Array.from(l.data || []) })) || [],
      tilesets: md?.tilesets || [],
      buildProfile: md?.buildProfile,
      terrain: md?.terrain,
    });
  }
}

/* ═══════════════════════════════════════════════════════════════════
   Editor
   ═══════════════════════════════════════════════════════════════════ */

class TilemapEditor extends EditorBase {
  constructor(fileObject = null, readOnly = false) {
    // NOTE: super() invokes ViewerBase → createElement() → createBody() BEFORE
    // this constructor body runs. createBody() seeds all data/UI state (mapData,
    // _loadedTilesets, tool state, canvas + panel refs). Therefore this body must
    // NOT re-initialize or null-out anything createBody() already set, or it will
    // wipe the freshly-built UI. Only set state createBody() does not manage.
    super(fileObject, readOnly);

    // Mouse state (not managed by createBody)
    this._painting      = false;
    this._lastPaintCell = null;

    // WebGL renderer state
    this._glRenderer    = null;
    this._glReady       = false;

    // Parse file content into mapData and refresh the UI built by createBody().
    this._initContent();
  }

  /* ─── Content init ───────────────────────────────────────────────── */

  _initContent() {
    let raw = this.file?.content ?? this.file?.fileContent;

    if (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) {
      raw = new TextDecoder().decode(raw instanceof ArrayBuffer ? raw : raw.buffer);
    }

    if (typeof raw === 'string' && raw.trim().length) {
      if (raw.trimStart().startsWith('<')) {
        // TMX source — createBody() has already run, so import it here and refresh.
        this._importTmx(raw).then(() => { if (this._canvas) this._fullRefresh(); });
        return;
      } else {
        try {
          this.mapData = TilemapData.fromJSON(JSON.parse(raw));
        } catch (e) {
          console.warn('[TilemapEditor] Could not parse file content:', e);
        }
      }
    }

    if (!this.mapData) {
      this.mapData       = new TilemapData();
      this.isNewResource = true;
    }
    this._syncPersistentEditorState();

    // If createBody already ran (super called it), refresh the UI now.
    if (this._canvas) this._reloadSavedTilesets();
  }

  /* ─── Content serialization (required by EditorBase) ──────────────── */

  getContent() {
    // EditorBase calls this when saving
    if (!this.mapData) return '';
    return JSON.stringify(this.mapData.toJSON(), null, 2);
  }

  setContent(content) {
    // EditorBase calls this when loading
    try {
      if (typeof content === 'string' && content.trim().length) {
        if (content.trimStart().startsWith('<')) {
          // TMX format
          this._pendingTmxSource = content;
        } else {
          // JSON format
          this.mapData = TilemapData.fromJSON(JSON.parse(content));
        }
      }
    } catch (e) {
      console.warn('[TilemapEditor] Could not parse content:', e);
    }
    this._syncPersistentEditorState();
    if (this._canvas) this._reloadSavedTilesets();
  }

  _syncPersistentEditorState() {
    this.selection = this.mapData?.terrain?.selection
      ? { ...this.mapData.terrain.selection }
      : null;
    this._terrainPreview = null;
    this._commandHistory?.reset();
    this._syncPreviewToolbar();
  }

  /* ─── createBody ─────────────────────────────────────────────────── */

  createBody(bodyContainer) {
    // super() triggers createBody() before the constructor body runs, so all
    // instance properties used below must be seeded here if not yet set.
    if (!this.mapData)         { this.mapData = new TilemapData(); this.isNewResource = true; }
    if (!this._loadedTilesets) { this._loadedTilesets = new Map(); }
    if (this.currentLayer  === undefined) this.currentLayer  = 0;
    if (this.selectedGid   === undefined) this.selectedGid   = 1;
    if (this.activeTool    === undefined) this.activeTool    = 'paint';
    if (this.zoom          === undefined) this.zoom          = 1;
    if (this.showGrid      === undefined) this.showGrid      = true;
    if (!this._commandHistory) {
      if (typeof window.TilemapCommandHistory === 'undefined') {
        throw new Error('Tilemap command history is unavailable');
      }
      this._commandHistory = new window.TilemapCommandHistory.CommandHistory({
        serialize: state => JSON.stringify(state.toJSON()),
        deserialize: snapshot => TilemapData.fromJSON(JSON.parse(snapshot)),
      });
    }
    this.undoStack = this._commandHistory.undoStack;
    this.redoStack = this._commandHistory.redoStack;
    if (this._progressBarEl === undefined) this._progressBarEl = null;
    if (this.selectedTerrain === undefined) this.selectedTerrain = 'grassland';
    if (this.terrainBrushSize === undefined) this.terrainBrushSize = 1;
    if (this.showTerrain === undefined) this.showTerrain = this.mapData.terrain?.visible !== false;
    if (this.selection === undefined) this.selection = this.mapData.terrain?.selection
      ? { ...this.mapData.terrain.selection }
      : null;
    if (this._terrainPreview === undefined) this._terrainPreview = null;
    if (this.waterPathWeight === undefined) this.waterPathWeight = 0.7;
    if (this.waterPathWidth === undefined) this.waterPathWidth = 1;
    if (this._terrainView === undefined) this._terrainView = 'biomes';
    if (!this._viewport) this._viewport = { x: 0, y: 0 };

    bodyContainer.classList.add('tilemap-editor-container');

    // ── Toolbar ──────────────────────────────────────────────────────
    const toolbar = document.createElement('div');
    toolbar.className = 'tilemap-toolbar';
    toolbar.innerHTML = `
      <button class="te-btn" data-action="new-map"   title="New map">🗺 New</button>
      <button class="te-btn" data-action="map-props" title="Map size &amp; settings">⚙ Props</button>
      <button class="te-btn" data-action="generate-terrain" title="Open the docked World inspector">🌍 World</button>
      <button class="te-btn" data-action="heightmap-view" title="Toggle elevation heightmap">◩ Heightmap</button>
      <button class="te-btn" data-action="scale-probe" title="Open 3D scale probe">🧭 Scale Probe 3D</button>
      <button class="te-btn" data-action="apply-generation" title="Apply terrain preview" hidden>✓ Apply Preview</button>
      <button class="te-btn" data-action="cancel-generation" title="Discard terrain preview" hidden>× Cancel</button>
      <span class="te-sep"></span>
      <button class="te-btn te-tool" data-tool="select" title="Rectangular selection [S]">▣ Select</button>
      <button class="te-btn te-tool" data-tool="paint" title="Paint  [P]" data-active>🖊 Paint</button>
      <button class="te-btn te-tool" data-tool="erase" title="Erase  [E]">◻ Erase</button>
      <button class="te-btn te-tool" data-tool="fill"  title="Fill   [F]">🪣 Fill</button>
      <button class="te-btn te-tool" data-tool="terrain-paint" title="Paint a terrain region">🏞 Terrain</button>
      <button class="te-btn te-tool" data-tool="terrain-fill" title="Fill a terrain region">🧩 Region Fill</button>
      <button class="te-btn te-tool" data-tool="terrain-erase" title="Erase terrain intent">⨯ Clear Region</button>
      <button class="te-btn te-tool" data-tool="water-path" title="Paint a weighted river guide path">〰 River Path</button>
      <button class="te-btn te-tool" data-tool="water-source" title="Place a river source on or near a path">💧 Source</button>
      <button class="te-btn te-tool" data-tool="water-lake" title="Hold to grow and erode a lake">◉ Lake</button>
      <button class="te-btn" data-action="lock-selection" title="Protect selected terrain cells">🔒 Lock Selection</button>
      <button class="te-btn" data-action="unlock-selection" title="Unprotect selected terrain cells">🔓 Unlock</button>
      <span class="te-sep"></span>
      <button class="te-btn" data-action="undo" title="Undo [Ctrl+Z]">↩ Undo</button>
      <button class="te-btn" data-action="redo" title="Redo [Ctrl+Y]">↪ Redo</button>
      <span class="te-sep"></span>
      <label class="te-check"><input type="checkbox" id="teShowGrid" checked> Grid</label>
      <label class="te-check"><input type="checkbox" id="teShowTerrain" checked> Regions</label>
      <button class="te-btn" data-action="zoom-in"  title="Zoom in [Ctrl+Wheel]">+</button>
      <button class="te-btn" data-action="zoom-out" title="Zoom out [Ctrl+Wheel]">−</button>
      <button class="te-btn" data-action="fit-view" title="Fit to view">⤢</button>
    `;
    bodyContainer.appendChild(toolbar);

    // ── Main: left panel | canvas wrap ───────────────────────────────
    const main = document.createElement('div');
    main.className = 'tilemap-main';

    // LEFT
    const left = document.createElement('div');
    left.className = 'tilemap-left-panel';

    this._layerTabsEl = document.createElement('div');
    this._layerTabsEl.className = 'tilemap-layer-tabs';

    this._tilesetPanelEl = document.createElement('div');
    this._tilesetPanelEl.className = 'tilemap-tileset-panel';

    this._terrainPanelEl = document.createElement('div');
    this._terrainPanelEl.className = 'tilemap-terrain-panel';

    const addTilesetBtn = document.createElement('button');
    addTilesetBtn.className = 'te-btn te-add-tileset-btn';
    addTilesetBtn.textContent = '+ Tileset from Project';
    addTilesetBtn.title = 'Load a tileset image from the project';
    addTilesetBtn.addEventListener('click', () => this._promptAddTileset());

    const importLayersBtn = document.createElement('button');
    importLayersBtn.className = 'te-btn te-add-tileset-btn';
    importLayersBtn.textContent = '📥 Import Layers';
    importLayersBtn.title = 'Import layers from TMX or PNG';
    importLayersBtn.addEventListener('click', () => this._promptImportLevels());

    this._tilePaletteEl = document.createElement('div');
    this._tilePaletteEl.className = 'tilemap-tile-palette';

    this._tilesetPanelEl.appendChild(addTilesetBtn);
    this._tilesetPanelEl.appendChild(importLayersBtn);
    this._tilesetPanelEl.appendChild(this._tilePaletteEl);

    left.appendChild(this._layerTabsEl);
    left.appendChild(this._terrainPanelEl);
    left.appendChild(this._tilesetPanelEl);

    // CANVAS
    const canvasWrap = document.createElement('div');
    canvasWrap.className = 'tilemap-canvas-wrap';

    this._canvasStage = document.createElement('div');
    this._canvasStage.className = 'tilemap-canvas-stage';
    this._canvas = document.createElement('canvas');
    this._canvas.className = 'tilemap-canvas';
    this._ctx = this._canvas.getContext('2d');
    this._canvasStage.appendChild(this._canvas);
    canvasWrap.appendChild(this._canvasStage);

    // STATUS
    this._statusEl = document.createElement('div');
    this._statusEl.className = 'tilemap-status';

    main.appendChild(left);
    main.appendChild(canvasWrap);
    bodyContainer.appendChild(main);
    bodyContainer.appendChild(this._statusEl);

    this._hasUI = true;

    this._bindToolbar(toolbar);
    this._bindCanvas(this._canvas, canvasWrap);
    this._bindKeyboard();

    if (this._pendingTmxSource) {
      this._importTmx(this._pendingTmxSource).then(() => this._fullRefresh());
    } else {
      this._fullRefresh();
    }
  }

  /* ─── Toolbar ────────────────────────────────────────────────────── */

  _bindToolbar(toolbar) {
    toolbar.addEventListener('click', (e) => {
      const tool = e.target.closest('[data-tool]');
      if (tool) { this._selectTool(tool.dataset.tool); return; }
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      switch (btn.dataset.action) {
        case 'new-map':   this._promptNewMap();    break;
        case 'map-props': this._showMapProps();    break;
        case 'generate-terrain': this._showTerrainGenerator(); break;
        case 'heightmap-view':
          this._terrainView = this._terrainView === 'heightmap' ? 'biomes' : 'heightmap';
          this._renderMap();
          this._setStatus(this._terrainView === 'heightmap' ? 'Terrain view: heightmap' : 'Terrain view: biomes');
          break;
        case 'scale-probe': this._showScaleProbe(); break;
        case 'apply-generation': this._applyTerrainPreview(); break;
        case 'cancel-generation': this._cancelTerrainPreview(); break;
        case 'lock-selection': this._setSelectionLocked(true); break;
        case 'unlock-selection': this._setSelectionLocked(false); break;
        case 'undo':      this._undo();            break;
        case 'redo':      this._redo();            break;
        case 'zoom-in':   this._adjustZoom(1.25);  break;
        case 'zoom-out':  this._adjustZoom(0.8);   break;
        case 'fit-view':  this._fitView();         break;
      }
    });
    const gridToggle = toolbar.querySelector('#teShowGrid');
    if (gridToggle) {
      gridToggle.addEventListener('change', (e) => {
        this.showGrid = e.target.checked;
        this._renderMap();
      });
    }
    const terrainToggle = toolbar.querySelector('#teShowTerrain');
    if (terrainToggle) {
      terrainToggle.checked = this.showTerrain;
      terrainToggle.addEventListener('change', (event) => {
        this.showTerrain = event.target.checked;
        this.mapData.terrain.visible = this.showTerrain;
        this._renderMap();
      });
    }
  }

  _selectTool(tool) {
    this.activeTool = tool;
    const container = this._canvas?.closest('.tilemap-editor-container');
    container?.querySelectorAll('.te-tool').forEach(b => {
      b.toggleAttribute('data-active', b.dataset.tool === tool);
    });
    this._setStatus(`Tool: ${tool}`);
  }

  /* ─── Canvas interaction ─────────────────────────────────────────── */

  _bindCanvas(canvas, wrap) {
    canvas.addEventListener('mousedown', (e) => {
      // Right-click picks up tile from map (samples GID)
      if (e.button === 2) {
        e.preventDefault();
        const cell = this._cellFromEvent(e);
        if (!cell) return;
        const layer = this.mapData.layers[this.currentLayer];
        if (!layer) return;
        if (this.activeTool.startsWith('terrain-')) {
          const terrain = this.mapData.terrain.data[cell.y * this.mapData.terrain.width + cell.x];
          if (terrain) {
            this.selectedTerrain = terrain;
            this._rebuildTerrainPalette();
            this._setStatus(`Picked terrain: ${this._terrainName(terrain)}`);
          }
          return;
        }
        const idx = cell.y * (layer.width || this.mapData.map.width) + cell.x;
        const gid = layer.data[idx];
        if (gid > 0) {
          this.selectedGid = gid;
          this._rebuildTilePalette();
          this._setStatus(`Picked tile: GID ${gid}`);
        }
        return;
      }

      // Left-click paints
      if (e.button !== 0) return;
      const startCell = this._cellFromEvent(e);
      if (this.activeTool === 'select') {
        if (!startCell) return;
        this._selecting = true;
        this._selectionStart = startCell;
        this.selection = { x: startCell.x, y: startCell.y, width: 1, height: 1 };
        this._persistSelection();
        this._renderMap();
        return;
      }
      if (this._terrainPreview) {
        this._setStatus('Apply or cancel the terrain preview before editing');
        return;
      }
      this._painting = true;
      if (this.activeTool === 'water-path') {
        this._waterPath = {
          points: [],
          weight: this.waterPathWeight,
          width: this.waterPathWidth,
        };
        this._painting = true;
        this._applyWaterTool(startCell);
        return;
      }
      if (this.activeTool === 'water-source') {
        this._placeWaterSource(startCell);
        return;
      }
      if (this.activeTool === 'water-lake') {
        this._startLakeGrow(startCell);
        return;
      }
      this._commandHistory.begin(this.activeTool.startsWith('terrain-') ? 'Terrain edit' : 'Tile edit');
      this._applyTool(e);
    });
    canvas.addEventListener('mousemove', (e) => {
      if (this._selecting) {
        const endCell = this._cellFromEvent(e);
        if (!endCell || !this._selectionStart) return;
        const x1 = Math.min(this._selectionStart.x, endCell.x);
        const y1 = Math.min(this._selectionStart.y, endCell.y);
        const x2 = Math.max(this._selectionStart.x, endCell.x);
        const y2 = Math.max(this._selectionStart.y, endCell.y);
        this.selection = { x: x1, y: y1, width: x2 - x1 + 1, height: y2 - y1 + 1 };
        this._renderMap();
        return;
      }
      if (!this._painting) return;
      if (this.activeTool === 'water-path') {
        const cell = this._cellFromEvent(e);
        if (cell) this._applyWaterTool(cell);
        return;
      }
      this._applyTool(e);
    });
    const endPointer = () => {
      if (this._selecting) {
        this._selecting = false;
        this._selectionStart = null;
        this._persistSelection();
      }
      if (this._painting) {
        if (this.activeTool === 'water-path' && this._waterPath?.points.length) {
          const nextWater = {
            ...this.mapData.terrain.water,
            paths: [
              ...this.mapData.terrain.water.paths,
              { ...this._waterPath, id: `river-${Date.now()}` },
            ],
          };
          this._commandHistory.begin('Paint river guide');
          this._setHistoryValue('terrain.water', nextWater);
          this._commandHistory.commit();
          this._waterPath = null;
          this._renderMap();
          this.markDirty?.();
          this._setStatus('River guide saved. Place a source near it to preview erosion.');
          this._painting = false;
          this._lastPaintCell = null;
          return;
        }
        if (this.activeTool === 'water-lake') {
          this._finishLakeGrow();
          return;
        }
        if (this._commandHistory.commit()) this.markDirty?.();
        this._painting = false;
        this._lastPaintCell = null;
      }
    };
    canvas.addEventListener('mouseup', endPointer);
    canvas.addEventListener('mouseleave', endPointer);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());  // Prevent context menu
    wrap.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        this._adjustZoom(e.deltaY < 0 ? 1.15 : 0.87);
      }
    }, { passive: false });
    wrap.addEventListener('scroll', () => {
      this._syncViewport();
      this._renderMap();
    }, { passive: true });
  }

  _cellFromEvent(e) {
    const rect = this._canvas.getBoundingClientRect();
    const tw   = this.mapData.map.tileWidth  * this.zoom;
    const th   = this.mapData.map.tileHeight * this.zoom;
    const cx   = Math.floor((this._viewport.x + e.clientX - rect.left) / tw);
    const cy   = Math.floor((this._viewport.y + e.clientY - rect.top) / th);
    const terrainTool = this.activeTool.startsWith('terrain-') || this.activeTool.startsWith('water-');
    const width = terrainTool
      ? (this.mapData.terrain.width || this.mapData.map.width)
      : this.mapData.map.width;
    const height = terrainTool
      ? (this.mapData.terrain.height || this.mapData.map.height)
      : this.mapData.map.height;
    const scaleX = terrainTool
      ? this.mapData.map.width / width
      : 1;
    const scaleY = terrainTool
      ? this.mapData.map.height / height
      : 1;
    const mappedX = Math.floor(cx / scaleX);
    const mappedY = Math.floor(cy / scaleY);
    if (mappedX < 0 || mappedY < 0 || mappedX >= width || mappedY >= height) return null;
    return { x: mappedX, y: mappedY };
  }

  _applyTool(e) {
    const cell = this._cellFromEvent(e);
    if (!cell) return;
    if (!this._isCellInSelection(cell.x, cell.y)) return;
    const key = `${cell.x},${cell.y}`;
    if (this.activeTool !== 'fill' && this._lastPaintCell === key) return;
    this._lastPaintCell = key;

    if (this.activeTool === 'terrain-paint') {
      this._paintTerrain(cell.x, cell.y, this.selectedTerrain);
    } else if (this.activeTool === 'terrain-erase') {
      this._paintTerrain(cell.x, cell.y, '');
    } else if (this.activeTool === 'terrain-fill') {
      if (this.mapData.terrain.data[cell.y * this.mapData.terrain.width + cell.x] === this.selectedTerrain) return;
      this._terrainFloodFill(cell.x, cell.y, this.selectedTerrain);
      this._renderMap();
      return;
    }

    const layer = this.mapData.layers[this.currentLayer];
    if (!layer) {
      this._setStatus('Add a tile layer before painting raw GIDs');
      return;
    }
    const layerWidth = layer.width || this.mapData.map.width;
    const idx = cell.y * layerWidth + cell.x;
    if (this.activeTool === 'paint') {
      const gid = this.selectedGid || 0;
      if (layer.data[idx] === gid) return;
      this._setArrayCell(`layers.${this.currentLayer}.data`, idx, gid);
    } else if (this.activeTool === 'erase') {
      if (layer.data[idx] === 0) return;
      this._setArrayCell(`layers.${this.currentLayer}.data`, idx, 0);
    } else if (this.activeTool === 'fill') {
      if (layer.data[idx] === (this.selectedGid || 0)) return;
      this._floodFill(layer, cell.x, cell.y, layer.data[idx], this.selectedGid || 0);
    }

    this._renderMap();
  }

  _applyWaterTool(cell) {
    if (!this._waterPath) return;
    const previous = this._waterPath.points[this._waterPath.points.length - 1];
    if (previous && previous.x === cell.x && previous.y === cell.y) return;
    this._waterPath.points.push({ x: cell.x, y: cell.y });
    this._renderMap();
  }

  _placeWaterSource(cell) {
    const fields = this.mapData.terrain.fields;
    if (!fields?.elevation?.length) {
      this._setStatus('Generate and apply a continent before placing a water source');
      return;
    }
    const source = {
      id: `source-${Date.now()}`,
      x: cell.x,
      y: cell.y,
      strength: 1,
      weight: this.waterPathWeight,
      seed: Date.now() >>> 0,
    };
    const water = this.mapData.terrain.water;
    this._previewWater({ ...water, sources: [...water.sources, source] });
  }

  _startLakeGrow(cell) {
    if (!this.mapData.terrain.fields?.elevation?.length) {
      this._setStatus('Generate and apply a continent before growing a lake');
      return;
    }
    this._painting = true;
    this._lakePoint = cell;
    this._lakeSeed = Date.now() >>> 0;
    this._lakeTicks = 1;
    this._updateLakePreview();
    this._lakeTimer = setInterval(() => {
      this._lakeTicks += 1;
      this._updateLakePreview();
    }, 120);
  }

  _updateLakePreview() {
    if (!this._lakePoint) return;
    const water = this.mapData.terrain.water;
    const lake = {
      id: `lake-${this._lakeSeed}`,
      x: this._lakePoint.x,
      y: this._lakePoint.y,
      growth: this._lakeTicks * 3,
      seed: this._lakeSeed,
    };
    this._previewWater({ ...water, lakes: [...water.lakes, lake] });
  }

  _finishLakeGrow() {
    clearInterval(this._lakeTimer);
    this._lakeTimer = null;
    this._painting = false;
    this._lakePoint = null;
    this._syncPreviewToolbar();
    this._setStatus('Lake preview ready. Apply to keep the eroded basin.');
  }

  _previewWater(water) {
    if (typeof window.TerrainWaterTools === 'undefined') {
      this._setStatus('Water tools are unavailable');
      return;
    }
    const terrain = this.mapData.terrain;
    const fields = terrain.fields;
    if (!fields?.elevation?.length) return;
    const seaLevel = Number(terrain.recipe?.seaLevel ?? 0.42);
    let result = window.TerrainWaterTools.carveRiver(fields, terrain, water, seaLevel);
    for (const lake of water.lakes) {
      result = window.TerrainWaterTools.growLake(
        { ...fields, elevation: result.elevation },
        { ...terrain, data: result.cells },
        lake
      );
    }
    const changed = [];
    for (let index = 0; index < result.cells.length; index++) {
      if (result.cells[index] !== terrain.data[index]) {
        changed.push({ index, before: terrain.data[index], after: result.cells[index] });
      }
    }
    this._terrainPreview = {
      kind: 'water',
      width: terrain.width,
      height: terrain.height,
      data: result.cells,
      fields: {
        ...fields,
        elevation: result.elevation,
        channel: result.channel || fields.channel,
        flow: result.flow || fields.flow,
      },
      changed,
      water,
    };
    this.showTerrain = true;
    this._syncPreviewToolbar();
    this._renderMap();
  }

  _paintTerrain(x, y, terrainId) {
    const terrain = this.mapData.terrain;
    const radius = Math.floor(Math.max(1, this.terrainBrushSize) / 2);
    let changed = false;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (this.terrainBrushSize % 2 === 0 && (dx === radius || dy === radius)) continue;
        const tx = x + dx;
        const ty = y + dy;
        if (tx < 0 || ty < 0 || tx >= terrain.width || ty >= terrain.height) continue;
        if (!this._isCellInSelection(tx, ty)) continue;
        const index = ty * terrain.width + tx;
        if (terrain.locks[index]) continue;
        if (terrain.data[index] === terrainId) continue;
        this._setArrayCell('terrain.data', index, terrainId);
        changed = true;
      }
    }
    if (changed) {
      this.showTerrain = true;
      this._setStatus(`${terrainId ? this._terrainName(terrainId) : 'Cleared'} region`);
    }
  }

  _terrainFloodFill(startX, startY, replaceId) {
    const terrain = this.mapData.terrain;
    const startIndex = startY * terrain.width + startX;
    const targetId = terrain.data[startIndex] || '';
    if (targetId === replaceId) return;
    const stack = [[startX, startY]];
    const visited = new Set();
    while (stack.length) {
      const [x, y] = stack.pop();
      if (x < 0 || y < 0 || x >= terrain.width || y >= terrain.height) continue;
      if (!this._isCellInSelection(x, y)) continue;
      const index = y * terrain.width + x;
      if (visited.has(index) || (terrain.data[index] || '') !== targetId) continue;
      visited.add(index);
      if (!terrain.locks[index] && terrain.data[index] !== replaceId) {
        this._setArrayCell('terrain.data', index, replaceId);
      }
      stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
  }

  _floodFill(layer, startX, startY, targetGid, replaceGid) {
    if (targetGid === replaceGid) return;
    const width = layer.width || this.mapData.map.width;
    const height = layer.height || this.mapData.map.height;
    const stack   = [[startX, startY]];
    const visited = new Set();
    while (stack.length) {
      const [x, y] = stack.pop();
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      if (!this._isCellInSelection(x, y)) continue;
      const idx = y * width + x;
      if (visited.has(idx)) continue;
      visited.add(idx);
      if (layer.data[idx] !== targetGid) continue;
      this._setArrayCell(`layers.${this.currentLayer}.data`, idx, replaceGid);
      stack.push([x+1,y],[x-1,y],[x,y+1],[x,y-1]);
    }
  }

  _isCellInSelection(x, y) {
    if (!this.selection) return true;
    const terrainTool = this.activeTool?.startsWith('terrain-');
    const scaleX = terrainTool
      ? this.mapData.map.width / this.mapData.terrain.width
      : 1;
    const scaleY = terrainTool
      ? this.mapData.map.height / this.mapData.terrain.height
      : 1;
    const left = x * scaleX;
    const top = y * scaleY;
    const right = (x + 1) * scaleX;
    const bottom = (y + 1) * scaleY;
    return right > this.selection.x
      && left < this.selection.x + this.selection.width
      && bottom > this.selection.y
      && top < this.selection.y + this.selection.height;
  }

  _resolveHistoryTarget(path) {
    const parts = path.split('.');
    let target = this.mapData;
    for (let index = 0; index < parts.length - 1; index++) target = target?.[parts[index]];
    return { target, key: parts[parts.length - 1] };
  }

  _setArrayCell(path, index, value) {
    const { target, key } = this._resolveHistoryTarget(path);
    const array = target?.[key];
    const before = array[index];
    if (Object.is(before, value)) return false;
    this._commandHistory.record(path, index, before, value);
    array[index] = value;
    return true;
  }

  _setHistoryValue(path, value) {
    const { target, key } = this._resolveHistoryTarget(path);
    const before = target[key];
    if (JSON.stringify(before) === JSON.stringify(value)) return false;
    this._commandHistory.record(path, null, before, value);
    target[key] = value;
    return true;
  }

  _setHistoryArray(path, value) {
    const { target, key } = this._resolveHistoryTarget(path);
    const before = target[key];
    if (before === value) return false;
    this._commandHistory.recordArray(path, before, value);
    target[key] = value;
    return true;
  }

  _persistSelection() {
    this.mapData.terrain.selection = this.selection ? { ...this.selection } : null;
    this._rebuildTerrainPalette();
    this._setStatus(this.selection
      ? `Selected ${this.selection.width}×${this.selection.height} at ${this.selection.x}, ${this.selection.y}`
      : 'Selection cleared');
    this.markDirty?.();
  }

  _setSelectionLocked(locked) {
    if (this._terrainPreview) {
      this._setStatus('Apply or cancel the terrain preview before changing protected cells');
      return;
    }
    if (!this.selection) {
      this._setStatus('Select a terrain region before changing locks');
      return;
    }
    if (typeof window.TerrainWorkflow === 'undefined') return;
    const terrainBounds = this._selectionInTerrainBounds();
    if (!terrainBounds) return;
    const result = window.TerrainWorkflow.createLockPreview(
      this.mapData.terrain.locks,
      terrainBounds,
      this.mapData.terrain.width,
      this.mapData.terrain.height,
      locked
    );
    if (!result.changed.length) return;
    this._commandHistory.begin(locked ? 'Lock terrain selection' : 'Unlock terrain selection');
    for (const change of result.changed) {
      this._setArrayCell('terrain.locks', change.index, change.after);
    }
    this._commandHistory.commit();
    this._renderMap();
    this.markDirty?.();
    this._setStatus(`${locked ? 'Protected' : 'Unprotected'} ${result.changed.length} terrain cells`);
  }

  /* ─── Rendering (WebGL) ─────────────────────────────────────────── */

  _fullRefresh() {
    this._rebuildLayerTabs();
    this._rebuildTerrainPalette();
    this._rebuildTilePalette();
    this._resizeCanvas();
    this._initWebGLRenderer();
    this._renderMap();
  }

  _resizeCanvas() {
    if (!this._canvas || !this.mapData) return;
    const { tileWidth, tileHeight } = this.mapData.map;
    
    // Find the maximum layer dimensions needed
    let maxWidth = 0, maxHeight = 0;
    for (const layer of this.mapData.layers) {
      maxWidth = Math.max(maxWidth, layer.width || 0);
      maxHeight = Math.max(maxHeight, layer.height || 0);
    }
    maxWidth = Math.max(
      maxWidth,
      this._terrainPreview?.mapWidth || this.mapData.map.width || 0
    );
    maxHeight = Math.max(
      maxHeight,
      this._terrainPreview?.mapHeight || this.mapData.map.height || 0
    );
    
    // Fallback to map metadata if no layers yet
    if (maxWidth === 0) maxWidth = this._terrainPreview?.mapWidth || this.mapData.map.width || 1024;
    if (maxHeight === 0) maxHeight = this._terrainPreview?.mapHeight || this.mapData.map.height || 768;

    const worldWidth = Math.max(1, maxWidth * tileWidth * this.zoom);
    const worldHeight = Math.max(1, maxHeight * tileHeight * this.zoom);
    this._canvasStage.style.width = `${worldWidth}px`;
    this._canvasStage.style.height = `${worldHeight}px`;

    const wrap = this._canvas.closest('.tilemap-canvas-wrap');
    this._canvas.width = Math.max(256, Math.min(2048, Math.ceil((wrap?.clientWidth || 1024) - 16)));
    this._canvas.height = Math.max(192, Math.min(1536, Math.ceil((wrap?.clientHeight || 768) - 16)));
    this._syncViewport();

    if (this._glRenderer) {
      this._glRenderer.resize(this._canvas.width, this._canvas.height);
      this._glRenderer.setViewport(
        this._viewport.x / this.zoom,
        this._viewport.y / this.zoom,
        this._canvas.width,
        this._canvas.height
      );
      this._glRenderer.setZoom(this.zoom);
    }
  }

  _syncViewport() {
    if (!this._canvas || !this._canvasStage) return;
    const wrap = this._canvas.closest('.tilemap-canvas-wrap');
    if (!wrap) return;
    this._viewport.x = wrap.scrollLeft;
    this._viewport.y = wrap.scrollTop;
    this._canvas.style.left = `${this._viewport.x}px`;
    this._canvas.style.top = `${this._viewport.y}px`;
    if (this._glRenderer) {
      this._glRenderer.setViewport(
        this._viewport.x / this.zoom,
        this._viewport.y / this.zoom,
        this._canvas.width,
        this._canvas.height
      );
    }
  }

  _initWebGLRenderer() {
    if (!this._canvas || !this.mapData) return;

    // Destroy old renderer if exists
    if (this._glRenderer) {
      this._glRenderer.destroy();
      this._glRenderer = null;
    }

    try {
      // Check if TilemapGLRenderer is available
      if (typeof TilemapGLRenderer === 'undefined') {
        console.warn('[TilemapEditor] TilemapGLRenderer not available, falling back to 2D');
        this._glReady = false;
        return;
      }

      this._glRenderer = new TilemapGLRenderer(this._canvas, {
        ...this.mapData,
        tilesets: this.mapData.tilesets.map((tileset) => ({
          ...tileset,
          id: tileset.firstGid,
          imageWidth: tileset.image?.width || this._loadedTilesets.get(tileset.firstGid)?.canvas?.width || 0,
          imageHeight: tileset.image?.height || this._loadedTilesets.get(tileset.firstGid)?.canvas?.height || 0,
        })),
      }, {});
      
      // Load all available D2 tilesets
      for (const [firstGid, entry] of this._loadedTilesets) {
        if (entry.d2Bytes) {
          this._glRenderer.loadTileset(firstGid, entry.d2Bytes);
        }
      }

      this._glReady = [...this._loadedTilesets.values()].some(entry => !!entry.d2Bytes);
      if (!this._glReady) {
        this._glRenderer.destroy();
        this._glRenderer = null;
      }
      console.log('[TilemapEditor] WebGL renderer initialized');
    } catch (e) {
      console.error('[TilemapEditor] WebGL init failed:', e);
      this._glReady = false;
      this._glRenderer = null;
    }
  }

  _renderMap() {
    if (!this.mapData) return;
    const { tileWidth, tileHeight } = this.mapData.map;
    const tw = tileWidth * this.zoom;
    const th = tileHeight * this.zoom;

    // Try to use WebGL renderer
    if (this._glReady && this._glRenderer && !this.showTerrain) {
      try {
        this._glRenderer.render();
        this._renderEditorOverlays(this._ctx, tw, th);
        return;
      } catch (e) {
        console.error('[TilemapEditor] WebGL render failed:', e);
        this._glReady = false;
      }
    }

    // Fallback to 2D canvas (for backward compatibility during development)
    if (!this._ctx) return;
    
    const ctx = this._ctx;
    const firstX = Math.max(0, Math.floor(this._viewport.x / tw));
    const firstY = Math.max(0, Math.floor(this._viewport.y / th));
    const lastX = Math.ceil((this._viewport.x + this._canvas.width) / tw);
    const lastY = Math.ceil((this._viewport.y + this._canvas.height) / th);

    ctx.clearRect(0, 0, this._canvas.width, this._canvas.height);

    if (this.showTerrain) {
      this._renderTerrainPlaceholders(ctx, tw, th);
    }

    // Render each layer with its own dimensions
    for (const layer of this.mapData.layers) {
      if (layer.visible === false) continue;
      if (!layer.data || layer.data.length === 0) continue;
      
      ctx.globalAlpha = typeof layer.opacity === 'number' ? layer.opacity : 1;
      const layerWidth = layer.width || this.mapData.map.width;
      const layerHeight = layer.height || this.mapData.map.height;
      
      for (let ty = firstY; ty < Math.min(lastY, layerHeight); ty++) {
        for (let tx = firstX; tx < Math.min(lastX, layerWidth); tx++) {
          const idx = ty * layerWidth + tx;
          const rawGid = layer.data?.[idx];
          const gid = typeof window.TileGid !== 'undefined' ? window.TileGid.gidIndex(rawGid) : Number(rawGid || 0);
          if (!gid) continue;
          const ts = this._tilesetForGid(gid);
          if (!ts?.canvas) continue;
          const localId = gid - ts.tileset.firstGid;
          const source = this._tilesetSourceRect(ts.tileset, ts.canvas, localId);
          if (!source) continue;
          ctx.drawImage(
            ts.canvas,
            source.x, source.y, source.width, source.height,
            tx * tw - this._viewport.x,
            ty * th - this._viewport.y,
            tw, th
          );
        }
      }
    }
    ctx.globalAlpha = 1;

    // Grid overlay (2D fallback only)
    if (this.showGrid) {
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth   = 0.5;
      const startX = firstX * tw - this._viewport.x;
      const startY = firstY * th - this._viewport.y;
      for (let x = startX; x <= this._canvas.width + tw; x += tw) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, this._canvas.height); ctx.stroke();
      }
      for (let y = startY; y <= this._canvas.height + th; y += th) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this._canvas.width, y); ctx.stroke();
      }
    }

    // Active-layer border
    ctx.strokeStyle = 'rgba(100,180,255,0.35)';
    ctx.lineWidth   = 2;
    ctx.strokeRect(1, 1, this._canvas.width - 2, this._canvas.height - 2);
    this._renderEditorOverlays(ctx, tw, th);
  }

  _renderTerrainPlaceholders(ctx, tw, th) {
    const terrain = this._terrainPreview && this._terrainPreview.width
      ? { ...this.mapData.terrain, ...this._terrainPreview }
      : this.mapData.terrain;
    if (!terrain?.data || terrain.width <= 0 || terrain.height <= 0) return;
    const palette = new Map(this._terrainPalette().map(item => [item.id, item.color]));
    const fields = this._terrainPreview?.fields || terrain.fields;
    const worldWidth = terrain.mapWidth || this.mapData.map.width;
    const worldHeight = terrain.mapHeight || this.mapData.map.height;
    const cellWidth = tw * worldWidth / terrain.width;
    const cellHeight = th * worldHeight / terrain.height;
    const firstX = Math.max(0, Math.floor(this._viewport.x / cellWidth));
    const firstY = Math.max(0, Math.floor(this._viewport.y / cellHeight));
    const lastX = Math.min(terrain.width, Math.ceil((this._viewport.x + this._canvas.width) / cellWidth));
    const lastY = Math.min(terrain.height, Math.ceil((this._viewport.y + this._canvas.height) / cellHeight));
    for (let y = firstY; y < lastY; y++) {
      for (let x = firstX; x < lastX; x++) {
        const terrainId = (this._terrainPreview?.data || terrain.data)[y * terrain.width + x];
        if (!terrainId) continue;
        if (this._terrainView === 'heightmap' && fields?.elevation?.length) {
          const fieldWidth = Number(fields.width || terrain.width);
          const fieldHeight = Number(fields.height || terrain.height);
          const fx = Math.round(x / terrain.width * Math.max(0, fieldWidth - 1));
          const fy = Math.round(y / terrain.height * Math.max(0, fieldHeight - 1));
          const elevation = Number(fields.elevation[fy * fieldWidth + fx]) || 0;
          const shade = Math.max(0, Math.min(255, Math.round(elevation * 255)));
          const waterTint = elevation < this.mapData.terrain.recipe?.seaLevel
            ? 18
            : 0;
          ctx.fillStyle = `rgb(${shade * 0.78},${Math.min(255, shade + waterTint)},${Math.min(255, shade * 0.9 + waterTint * 2)})`;
        } else {
          ctx.fillStyle = palette.get(terrainId) || '#ff00ff';
        }
        ctx.fillRect(
          x * cellWidth - this._viewport.x,
          y * cellHeight - this._viewport.y,
          Math.ceil(cellWidth),
          Math.ceil(cellHeight)
        );
        if (fields?.elevation?.length === terrain.width * terrain.height
          && this._terrainView !== 'heightmap') {
          const index = y * terrain.width + x;
          const elevation = Number(fields.elevation[index]) || 0;
          const left = x > 0 ? Number(fields.elevation[index - 1]) || elevation : elevation;
          const above = y > 0 ? Number(fields.elevation[index - terrain.width]) || elevation : elevation;
          const relief = Math.max(-0.18, Math.min(0.18, (left - elevation) * 0.55 + (above - elevation) * 0.45));
          const water = terrainId === 'ocean' || terrainId === 'shallow' || terrainId === 'river';
          const shade = water
            ? Math.max(0, Math.min(0.24, (0.45 - elevation) * 0.55))
            : relief;
          if (shade > 0) {
            ctx.fillStyle = `rgba(0, 12, 28, ${Math.min(0.28, shade)})`;
            ctx.fillRect(
              x * cellWidth - this._viewport.x,
              y * cellHeight - this._viewport.y,
              Math.ceil(cellWidth),
              Math.ceil(cellHeight)
            );
          } else if (shade < 0) {
            ctx.fillStyle = `rgba(255, 247, 205, ${Math.min(0.18, -shade)})`;
            ctx.fillRect(
              x * cellWidth - this._viewport.x,
              y * cellHeight - this._viewport.y,
              Math.ceil(cellWidth),
              Math.ceil(cellHeight)
            );
          }
        }
        if (this._terrainView !== 'heightmap') {
          this._renderTerrainMicrotexture(
            ctx,
            terrain,
            terrainId,
            x,
            y,
            x * cellWidth - this._viewport.x,
            y * cellHeight - this._viewport.y,
            cellWidth,
            cellHeight
          );
        }
      }
    }
  }

  _renderTerrainMicrotexture(ctx, terrain, terrainId, x, y, left, top, width, height) {
    if (width < 2 || height < 2) return;
    const hash = ((Math.imul(x + 17, 73856093) ^ Math.imul(y + 31, 19349663)) >>> 0) / 0xffffffff;
    if (terrainId === 'mountain' || terrainId === 'snow') {
      const peakWidth = Math.max(1, Math.floor(width * 0.35));
      ctx.fillStyle = terrainId === 'snow' ? 'rgba(255,255,255,0.42)' : 'rgba(220,224,219,0.28)';
      ctx.beginPath();
      ctx.moveTo(left + width * 0.18, top + height * 0.74);
      ctx.lineTo(left + width * (0.45 + hash * 0.12), top + height * 0.16);
      ctx.lineTo(left + width * 0.8, top + height * 0.74);
      ctx.lineTo(left + width * 0.68, top + height * 0.74);
      ctx.lineTo(left + width * (0.45 + hash * 0.12), top + height * 0.36);
      ctx.lineTo(left + width * 0.32, top + height * 0.74);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(20,24,28,0.24)';
      ctx.fillRect(left + width * 0.68, top + height * 0.72, peakWidth, Math.max(1, height * 0.09));
      return;
    }
    if (terrainId === 'forest') {
      ctx.fillStyle = hash > 0.5 ? 'rgba(8,42,18,0.32)' : 'rgba(84,142,60,0.32)';
      ctx.fillRect(
        left + width * (0.18 + hash * 0.28),
        top + height * (0.18 + (1 - hash) * 0.22),
        Math.max(1, width * 0.22),
        Math.max(1, height * 0.38)
      );
      return;
    }
    if (terrainId === 'river') {
      const fields = terrain.fields || this._terrainPreview?.fields;
      const fieldWidth = Number(fields?.width || terrain.width);
      const fieldHeight = Number(fields?.height || terrain.height);
      const fieldX = Math.round(x / terrain.width * Math.max(0, fieldWidth - 1));
      const fieldY = Math.round(y / terrain.height * Math.max(0, fieldHeight - 1));
      const fieldIndex = fieldY * fieldWidth + fieldX;
      const data = this._terrainPreview?.data || terrain.data;
      const neighbors = {
        n: y > 0 ? data[(y - 1) * terrain.width + x] : '',
        s: y < terrain.height - 1 ? data[(y + 1) * terrain.width + x] : '',
        w: x > 0 ? data[y * terrain.width + x - 1] : '',
        e: x < terrain.width - 1 ? data[y * terrain.width + x + 1] : '',
        nw: x > 0 && y > 0 ? data[(y - 1) * terrain.width + x - 1] : '',
        ne: x < terrain.width - 1 && y > 0 ? data[(y - 1) * terrain.width + x + 1] : '',
        sw: x > 0 && y < terrain.height - 1 ? data[(y + 1) * terrain.width + x - 1] : '',
        se: x < terrain.width - 1 && y < terrain.height - 1 ? data[(y + 1) * terrain.width + x + 1] : '',
      };
      const trunk = Number(fields?.discharge?.[fieldIndex] || 0) > 24;
      const thickness = Math.max(1, Math.round((trunk ? 0.48 : 0.26) * Math.min(width, height)));
      ctx.fillStyle = trunk ? 'rgba(157,225,255,0.52)' : 'rgba(136,211,246,0.4)';
      if (neighbors.n === 'river') ctx.fillRect(left + (width - thickness) / 2, top, thickness, height / 2);
      if (neighbors.s === 'river') ctx.fillRect(left + (width - thickness) / 2, top + height / 2, thickness, height / 2);
      if (neighbors.w === 'river') ctx.fillRect(left, top + (height - thickness) / 2, width / 2, thickness);
      if (neighbors.e === 'river') ctx.fillRect(left + width / 2, top + (height - thickness) / 2, width / 2, thickness);
      const drawDiagonal = (neighbor, toX, toY) => {
        if (neighbor !== 'river') return;
        ctx.save();
        ctx.strokeStyle = trunk ? 'rgba(157,225,255,0.52)' : 'rgba(136,211,246,0.4)';
        ctx.lineWidth = thickness;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(left + width / 2, top + height / 2);
        ctx.lineTo(left + toX, top + toY);
        ctx.stroke();
        ctx.restore();
      };
      drawDiagonal(neighbors.nw, 0, 0);
      drawDiagonal(neighbors.ne, width, 0);
      drawDiagonal(neighbors.sw, 0, height);
      drawDiagonal(neighbors.se, width, height);
      if (!Object.values(neighbors).includes('river')) {
        ctx.fillRect(left + (width - thickness) / 2, top + (height - thickness) / 2, thickness, thickness);
      }
      return;
    }
    if (terrainId === 'shallow' && x > 0 && y > 0
      && x < terrain.width - 1 && y < terrain.height - 1) {
      const data = this._terrainPreview?.data || terrain.data;
      const touchesLand = [
        data[y * terrain.width + x - 1],
        data[y * terrain.width + x + 1],
        data[(y - 1) * terrain.width + x],
        data[(y + 1) * terrain.width + x],
      ].some(value => value && !['ocean', 'shallow', 'river'].includes(value));
      if (touchesLand) {
        ctx.fillStyle = 'rgba(235,218,151,0.38)';
        const northLand = (data[(y - 1) * terrain.width + x] || '') !== 'ocean'
          && (data[(y - 1) * terrain.width + x] || '') !== 'shallow';
        const southLand = (data[(y + 1) * terrain.width + x] || '') !== 'ocean'
          && (data[(y + 1) * terrain.width + x] || '') !== 'shallow';
        const westLand = (data[y * terrain.width + x - 1] || '') !== 'ocean'
          && (data[y * terrain.width + x - 1] || '') !== 'shallow';
        const eastLand = (data[y * terrain.width + x + 1] || '') !== 'ocean'
          && (data[y * terrain.width + x + 1] || '') !== 'shallow';
        const edge = Math.max(1, Math.min(width, height) * 0.14);
        if (northLand) ctx.fillRect(left, top, width, edge);
        if (southLand) ctx.fillRect(left, top + height - edge, width, edge);
        if (westLand) ctx.fillRect(left, top, edge, height);
        if (eastLand) ctx.fillRect(left + width - edge, top, edge, height);
      }
    }
  }

  _renderEditorOverlays(ctx, tw, th) {
    if (!ctx) return;
    const terrain = this._terrainPreview && this._terrainPreview.width
      ? { ...this.mapData.terrain, ...this._terrainPreview }
      : this.mapData.terrain;
    const worldWidth = terrain.mapWidth || this.mapData.map.width;
    const worldHeight = terrain.mapHeight || this.mapData.map.height;
    const cellWidth = tw * worldWidth / terrain.width;
    const cellHeight = th * worldHeight / terrain.height;
    const firstX = Math.max(0, Math.floor(this._viewport.x / cellWidth));
    const firstY = Math.max(0, Math.floor(this._viewport.y / cellHeight));
    const lastX = Math.ceil((this._viewport.x + this._canvas.width) / cellWidth);
    const lastY = Math.ceil((this._viewport.y + this._canvas.height) / cellHeight);
    ctx.save();

    if (this._terrainPreview && this.showTerrain) {
      ctx.strokeStyle = 'rgba(255, 220, 90, 0.5)';
      ctx.lineWidth = 1;
      for (const change of this._terrainPreview.changed) {
        const x = change.index % terrain.width;
        const y = Math.floor(change.index / terrain.width);
        if (x < firstX || y < firstY || x >= lastX || y >= lastY) continue;
        ctx.strokeRect(
          x * tw * worldWidth / terrain.width - this._viewport.x + 0.5,
          y * th * worldHeight / terrain.height - this._viewport.y + 0.5,
          Math.max(0, tw * worldWidth / terrain.width - 1),
          Math.max(0, th * worldHeight / terrain.height - 1)
        );
      }
    }

    if (this.showTerrain) {
      ctx.strokeStyle = 'rgba(25, 25, 25, 0.75)';
      ctx.lineWidth = 1.5;
      for (let y = firstY; y < Math.min(lastY, terrain.height); y++) {
        for (let x = firstX; x < Math.min(lastX, terrain.width); x++) {
          if (!terrain.locks[y * terrain.width + x]) continue;
          const left = x * tw * worldWidth / terrain.width - this._viewport.x;
          const top = y * th * worldHeight / terrain.height - this._viewport.y;
          ctx.beginPath();
          ctx.moveTo(left + 1, top + 1);
          ctx.lineTo(left + tw * worldWidth / terrain.width - 1, top + th * worldHeight / terrain.height - 1);
          ctx.moveTo(left + tw * worldWidth / terrain.width - 1, top + 1);
          ctx.lineTo(left + 1, top + th * worldHeight / terrain.height - 1);
          ctx.stroke();
        }
      }
    }

    if (this.mapData.terrain.water?.visible !== false) {
      const water = this._terrainPreview?.water || this.mapData.terrain.water;
      const worldCellWidth = tw * worldWidth / terrain.width;
      const worldCellHeight = th * worldHeight / terrain.height;
      ctx.strokeStyle = 'rgba(120, 215, 255, 0.92)';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const displayedPaths = [
        ...(water?.paths || []),
        ...(this._waterPath?.points?.length ? [this._waterPath] : []),
      ];
      for (const path of displayedPaths) {
        if (!path.points?.length) continue;
        ctx.globalAlpha = 0.45 + (Number(path.weight) || 0.6) * 0.55;
        ctx.lineWidth = Math.max(1, (Number(path.width) || 1) * 2 + 1) * Math.min(1, this.zoom);
        ctx.beginPath();
        path.points.forEach((point, index) => {
          const x = (point.x + 0.5) * worldCellWidth - this._viewport.x;
          const y = (point.y + 0.5) * worldCellHeight - this._viewport.y;
          if (index === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      for (const source of water?.sources || []) {
        const x = (source.x + 0.5) * worldCellWidth - this._viewport.x;
        const y = (source.y + 0.5) * worldCellHeight - this._viewport.y;
        ctx.fillStyle = '#b7efff';
        ctx.strokeStyle = '#237fa6';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(3, 5 * this.zoom), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    if (this.selection) {
      const left = this.selection.x * tw - this._viewport.x;
      const top = this.selection.y * th - this._viewport.y;
      const width = this.selection.width * tw;
      const height = this.selection.height * th;
      ctx.fillStyle = 'rgba(70, 145, 230, 0.12)';
      ctx.fillRect(left, top, width, height);
      ctx.strokeStyle = '#55aaff';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 3]);
      ctx.strokeRect(left + 1, top + 1, Math.max(0, width - 2), Math.max(0, height - 2));
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  _tilesetForGid(gid) {
    const plainGid = typeof window.TileGid !== 'undefined' ? window.TileGid.gidIndex(gid) : Number(gid || 0);
    let best = null;
    for (const [firstGid, entry] of this._loadedTilesets) {
      if (plainGid >= firstGid && (!best || firstGid > best.tileset.firstGid)) best = entry;
    }
    return best;
  }

  _tilesetGeometry(tileset, canvas) {
    const tileWidth = Number(tileset.tileWidth || this.mapData.map.tileWidth || 0);
    const tileHeight = Number(tileset.tileHeight || this.mapData.map.tileHeight || 0);
    const margin = Number(tileset.margin || 0);
    const spacing = Number(tileset.spacing || 0);
    const usableWidth = Math.max(0, canvas.width - margin * 2);
    const inferredColumns = tileWidth > 0
      ? Math.floor((usableWidth + spacing) / (tileWidth + spacing))
      : 0;
    const columns = Math.max(1, Number(tileset.columns) || inferredColumns || 0);
    const rows = Math.max(0, Math.floor((canvas.height - margin * 2 + spacing) / (tileHeight + spacing)));
    const tileCount = Math.max(1, Number(tileset.tileCount) || columns * rows);
    return { tileWidth, tileHeight, margin, spacing, columns, rows, tileCount };
  }

  _tilesetSourceRect(tileset, canvas, localId) {
    const geometry = this._tilesetGeometry(tileset, canvas);
    if (!Number.isInteger(localId) || localId < 0 || localId >= geometry.tileCount) return null;
    return {
      x: geometry.margin + (localId % geometry.columns) * (geometry.tileWidth + geometry.spacing),
      y: geometry.margin + Math.floor(localId / geometry.columns) * (geometry.tileHeight + geometry.spacing),
      width: geometry.tileWidth,
      height: geometry.tileHeight,
    };
  }

  /* ─── Terrain regions ─────────────────────────────────────────────── */

  _terrainPalette() {
    if (Array.isArray(this.mapData.terrain?.palette)) return this.mapData.terrain.palette;
    return typeof window.TerrainGenerator !== 'undefined' ? window.TerrainGenerator.TYPES : [];
  }

  _terrainName(id) {
    return this._terrainPalette().find(item => item.id === id)?.name || id || 'Empty';
  }

  _rebuildTerrainPalette() {
    if (!this._terrainPanelEl) return;
    this._terrainPanelEl.innerHTML = '';

    const header = document.createElement('div');
    header.className = 'te-panel-header';
    const title = document.createElement('span');
    title.textContent = 'Terrain Regions';
    const clearSelectionBtn = document.createElement('button');
    clearSelectionBtn.className = 'te-icon-btn';
    clearSelectionBtn.textContent = '□';
    clearSelectionBtn.title = 'Clear selection';
    clearSelectionBtn.addEventListener('click', () => {
      this.selection = null;
      this._persistSelection();
      this._renderMap();
    });
    const smoothBtn = document.createElement('button');
    smoothBtn.className = 'te-icon-btn';
    smoothBtn.textContent = '≈';
    smoothBtn.title = 'Smooth terrain regions';
    smoothBtn.addEventListener('click', () => this._smoothTerrain());
    header.appendChild(title);
    header.appendChild(clearSelectionBtn);
    header.appendChild(smoothBtn);
    this._terrainPanelEl.appendChild(header);

    const controls = document.createElement('div');
    controls.className = 'te-terrain-controls';
    const label = document.createElement('label');
    label.textContent = 'Brush';
    const brushSize = document.createElement('select');
    brushSize.className = 'te-terrain-size';
    for (const size of [1, 2, 3, 5, 7]) {
      const option = document.createElement('option');
      option.value = String(size);
      option.textContent = `${size}×${size}`;
      option.selected = size === this.terrainBrushSize;
      brushSize.appendChild(option);
    }
    brushSize.addEventListener('change', () => {
      this.terrainBrushSize = Number(brushSize.value);
      this._setStatus(`Terrain brush: ${this.terrainBrushSize}×${this.terrainBrushSize}`);
    });
    label.appendChild(brushSize);
    controls.appendChild(label);
    const pathWeight = document.createElement('label');
    pathWeight.textContent = 'River guide';
    const weightInput = document.createElement('input');
    weightInput.type = 'range';
    weightInput.className = 'te-water-weight';
    weightInput.min = '0.1';
    weightInput.max = '1';
    weightInput.step = '0.05';
    weightInput.value = String(this.waterPathWeight);
    weightInput.title = 'Path influence: low follows height, high follows the painted path';
    weightInput.addEventListener('input', () => {
      this.waterPathWeight = Number(weightInput.value);
    });
    const widthInput = document.createElement('select');
    widthInput.className = 'te-terrain-size';
    for (let size = 1; size <= 4; size++) {
      const option = document.createElement('option');
      option.value = String(size);
      option.textContent = `${size * 2 + 1} cells`;
      option.selected = size === this.waterPathWidth;
      widthInput.appendChild(option);
    }
    widthInput.addEventListener('change', () => {
      this.waterPathWidth = Number(widthInput.value);
    });
    pathWeight.appendChild(weightInput);
    pathWeight.appendChild(widthInput);
    controls.appendChild(pathWeight);
    this._terrainPanelEl.appendChild(controls);

    const palette = document.createElement('div');
    palette.className = 'te-terrain-palette';
    const structureTypes = new Set(['city', 'castle', 'dungeon', 'cave']);
    for (const terrain of this._terrainPalette().filter(item => !structureTypes.has(item.id))) {
      const button = document.createElement('button');
      button.className = 'te-terrain-swatch' + (this.selectedTerrain === terrain.id ? ' selected' : '');
      button.title = terrain.name;
      button.innerHTML = `
        <span class="te-terrain-color" style="background:${terrain.color}"></span>
        <span>${terrain.name}</span>
      `;
      button.addEventListener('click', () => {
        this.selectedTerrain = terrain.id;
        this.showTerrain = true;
        this.mapData.terrain.visible = true;
        const toggle = this._canvas?.closest('.tilemap-editor-container')?.querySelector('#teShowTerrain');
        if (toggle) toggle.checked = true;
        this._selectTool('terrain-paint');
        this._rebuildTerrainPalette();
        this._renderMap();
      });
      palette.appendChild(button);
    }
    this._terrainPanelEl.appendChild(palette);

    const placeCity = document.createElement('button');
    placeCity.className = 'te-btn te-place-site-btn';
    placeCity.textContent = '🏙 Place a City';
    placeCity.title = 'Place one city manually; city generation is a separate future wizard';
    placeCity.addEventListener('click', () => {
      this.selectedTerrain = 'city';
      this.showTerrain = true;
      this._selectTool('terrain-paint');
      this._setStatus('City placement tool: click a land cell. Overworld generation never creates sites automatically.');
    });
    this._terrainPanelEl.appendChild(placeCity);

    const generateSelection = document.createElement('button');
    generateSelection.className = 'te-btn te-place-site-btn';
    generateSelection.textContent = '◈ Generate Selection';
    generateSelection.title = 'Generate placeholder terrain inside the current selection';
    generateSelection.disabled = !this.selection;
    generateSelection.addEventListener('click', () => this._previewTerrainSelection());
    this._terrainPanelEl.appendChild(generateSelection);

    const clearWater = document.createElement('button');
    clearWater.className = 'te-btn te-place-site-btn';
    clearWater.textContent = 'Clear Water Guides';
    clearWater.addEventListener('click', () => {
      const before = this.mapData.terrain.water;
      const after = { visible: true, paths: [], sources: [], lakes: [] };
      this._commandHistory.begin('Clear water guides');
      this._setHistoryValue('terrain.water', after);
      this._commandHistory.commit();
      this._renderMap();
      this.markDirty?.();
      this._setStatus(before.paths.length || before.sources.length || before.lakes.length
        ? 'Cleared water guides; existing eroded terrain remains'
        : 'No water guides to clear');
    });
    this._terrainPanelEl.appendChild(clearWater);
  }

  _selectionInTerrainBounds() {
    if (!this.selection) return null;
    const terrain = this.mapData.terrain;
    const map = this.mapData.map;
    const x1 = Math.floor(this.selection.x * terrain.width / map.width);
    const y1 = Math.floor(this.selection.y * terrain.height / map.height);
    const x2 = Math.ceil((this.selection.x + this.selection.width) * terrain.width / map.width);
    const y2 = Math.ceil((this.selection.y + this.selection.height) * terrain.height / map.height);
    return window.TerrainWorkflow.normalizeBounds(
      { x: x1, y: y1, width: x2 - x1, height: y2 - y1 },
      terrain.width,
      terrain.height
    );
  }

  async _previewTerrainSelection() {
    if (typeof window.TerrainWorkflow === 'undefined'
      || typeof window.TerrainGenerator === 'undefined') {
      this._setStatus('Terrain selection workflow is unavailable');
      return;
    }
    const bounds = this._selectionInTerrainBounds();
    if (!bounds?.width || !bounds?.height) {
      this._setStatus('Select a region before generating terrain');
      return;
    }
    const previous = this.mapData.terrain.recipe || {};
    const values = window.ModalUtils?.showForm
      ? await window.ModalUtils.showForm('Generate Terrain Selection', [
          { name: 'shape', type: 'select', label: 'World shape', defaultValue: previous.shape || 'islands', options: [
            { value: 'islands', text: 'Islands' },
            { value: 'continent', text: 'Continent' },
            { value: 'archipelago', text: 'Archipelago' },
            { value: 'inland', text: 'Inland / mostly land' },
          ] },
          { name: 'seed', type: 'number', label: 'Seed', defaultValue: previous.seed ?? (Date.now() % 1000000), required: true },
          { name: 'scale', type: 'number', label: 'Region scale', defaultValue: previous.scale || 36, min: 4, max: 256, required: true },
          { name: 'seaLevel', type: 'number', label: 'Sea level', defaultValue: previous.seaLevel || 0.42, min: 0.1, max: 0.75, required: true },
          { name: 'featureDensity', type: 'number', label: 'Site density (%)', defaultValue: previous.featureDensity ?? 0, min: 0, max: 100, required: true },
          { name: 'smoothingPasses', type: 'number', label: 'Smoothing passes', defaultValue: previous.smoothingPasses ?? 1, min: 0, max: 3 },
          { name: 'placeFeatures', type: 'checkbox', label: 'Place sites', defaultValue: previous.placeFeatures === true },
        ], { okText: 'Preview' })
      : null;
    if (!values) return;

    const preview = window.TerrainWorkflow.createPreview({
      terrain: this.mapData.terrain,
      bounds,
      recipe: values,
      generator: window.TerrainGenerator,
    });
    this._terrainPreview = {
      kind: 'selection',
      width: this.mapData.terrain.width,
      height: this.mapData.terrain.height,
      data: preview.data,
      changed: preview.changed,
      protectedCells: preview.protectedCells,
      recipe: preview.recipe,
    };
    this.showTerrain = true;
    this._syncPreviewToolbar();
    this._renderMap();
    this._setStatus(
      `Terrain preview: ${preview.changed.length} changed, `
      + `${preview.protectedCells} protected`
    );
  }

  _showTerrainGenerator() {
    const main = this._canvas?.closest('.tilemap-main');
    if (!main || typeof window.TerrainGenerationClient === 'undefined') {
      this._setStatus('Terrain generation worker is unavailable');
      return;
    }
    const createPanel = !this._worldPanel;
    if (createPanel) {
      this._worldPanel = document.createElement('aside');
      this._worldPanel.className = 'te-world-panel';
      main.appendChild(this._worldPanel);
      this._renderWorldInspector(this.mapData.terrain.fields ? 'refine' : 'continent');
    }
    if (!createPanel) this._worldPanel.hidden = !this._worldPanel.hidden;
    this._resizeCanvas();
  }

  _renderWorldInspector(tab = 'continent') {
    const panel = this._worldPanel;
    if (!panel) return;
    const recipe = this.mapData.terrain.recipe || {};
    const hasContinent = !!this.mapData.terrain.fields;
    panel.innerHTML = `
      <div class="te-world-header">
        <div><span class="te-world-icon">◎</span><strong>World</strong></div>
        <button class="te-icon-btn" data-world-action="close" title="Close World inspector">×</button>
      </div>
      <div class="te-world-tabs">
        <button data-world-tab="continent" ${tab === 'continent' ? 'data-active' : ''}>Continent</button>
        <button data-world-tab="climate" ${tab === 'climate' ? 'data-active' : ''} ${hasContinent ? '' : 'disabled'}>Climate & Water</button>
        <button data-world-tab="refine" ${tab === 'refine' ? 'data-active' : ''} ${hasContinent ? '' : 'disabled'}>Refine</button>
      </div>
      <div class="te-world-body"></div>
      <div class="te-world-job" hidden>
        <div class="te-world-job-label">Preparing preview…</div>
        <div class="te-world-progress"><span></span></div>
        <div class="te-world-job-meta">0%</div>
      </div>
      <div class="te-world-actions">
        <button class="te-btn te-world-primary" data-world-action="preview">Preview</button>
        <button class="te-btn" data-world-action="apply" disabled>Apply</button>
        <button class="te-btn" data-world-action="cancel">Cancel</button>
      </div>
    `;
    panel.querySelector('[data-world-action="close"]').addEventListener('click', () => {
      panel.hidden = true;
      this._resizeCanvas();
    });
    panel.querySelectorAll('[data-world-tab]').forEach(button => {
      button.addEventListener('click', () => this._renderWorldInspector(button.dataset.worldTab));
    });
    const body = panel.querySelector('.te-world-body');
    if (tab === 'continent') {
      body.innerHTML = `
        <section class="te-world-section">
          <h4>World size</h4>
          <div class="te-world-columns">
            <label>Width<input name="width" type="number" min="64" step="1" value="${Number(recipe.mapWidth) || this.mapData.map.width}"></label>
            <label>Height<input name="height" type="number" min="64" step="1" value="${Number(recipe.mapHeight) || this.mapData.map.height}"></label>
          </div>
          <label>Seed<div class="te-world-seed"><input name="seed" type="number" value="${Number(recipe.seed) || (Date.now() % 1000000)}"><button class="te-icon-btn" data-world-action="reroll" title="Reroll seed">↻</button></div></label>
          <label>Shape<select name="shape">
            ${['continent', 'islands', 'archipelago', 'inland'].map(value => `<option value="${value}" ${recipe.shape === value ? 'selected' : ''}>${value[0].toUpperCase() + value.slice(1)}</option>`).join('')}
          </select></label>
          <label>Continent LOD<select name="lodScale"><option value="4">1:4 · detailed</option><option value="8" selected>1:8 · balanced</option><option value="16">1:16 · fast</option><option value="32">1:32 · overview</option></select></label>
        </section>
        <section class="te-world-section">
          <h4>Landmass</h4>
          <label>Sea level<input name="seaLevel" type="range" min="0.1" max="0.75" step="0.01" value="${Number(recipe.seaLevel) || 0.42}"><output>${Number(recipe.seaLevel) || 0.42}</output></label>
          <label>Broad landform scale<input name="continentScale" type="range" min="4" max="256" step="1" value="${Number(recipe.continentScale) || 48}"><output>${Number(recipe.continentScale) || 48}</output></label>
        </section>
        <div class="te-world-note">Preview stays on the canvas. Cities and tile layers are separate operations.</div>
      `;
    } else if (tab === 'climate') {
      body.innerHTML = `
        <section class="te-world-section">
          <h4>Weather</h4>
          <label>Weather strength<input name="weatherStrength" type="range" min="0" max="100" value="${Number(recipe.weatherStrength ?? 45)}"><output>${Number(recipe.weatherStrength ?? 45)}</output></label>
          <div class="te-world-columns"><label>Wind X<input name="windX" type="number" min="-1" max="1" step="0.1" value="${Number(recipe.windX ?? 1)}"></label><label>Wind Y<input name="windY" type="number" min="-1" max="1" step="0.1" value="${Number(recipe.windY ?? 0.1)}"></label></div>
          <label>Major waterways<input name="riverCount" type="number" min="0" max="64" value="${Number(recipe.riverCount) || 0}" placeholder="Automatic"></label>
        </section>
        <div class="te-world-note">Regenerates accepted coarse climate and drainage. Refined regions must be reviewed afterward.</div>
      `;
    } else {
      body.innerHTML = `
        <section class="te-world-section">
          <h4>Terrain refinement</h4>
          <div class="te-world-columns"><label>Final width<input name="width" type="number" min="${this.mapData.terrain.width}" value="${this.mapData.terrain.lod?.mapWidth || this.mapData.map.width}"></label><label>Final height<input name="height" type="number" min="${this.mapData.terrain.height}" value="${this.mapData.terrain.lod?.mapHeight || this.mapData.map.height}"></label></div>
          <label>Detail scale<input name="detailScale" type="range" min="2" max="256" value="${Number(recipe.detailScale) || 24}"><output>${Number(recipe.detailScale) || 24}</output></label>
          <label>Detail strength<input name="detailStrength" type="range" min="0" max="100" value="${Number(recipe.detailStrength ?? 35)}"><output>${Number(recipe.detailStrength ?? 35)}</output></label>
          <label class="te-world-check"><input type="checkbox" checked disabled> Preserve locked cells</label>
        </section>
        <div class="te-world-summary">Scope: whole accepted continent<br>Locked cells: ${(this.mapData.terrain.locks || []).filter(Boolean).length}</div>
      `;
    }
    body.querySelectorAll('input[type="range"]').forEach(input => {
      input.addEventListener('input', () => {
        const output = input.parentElement.querySelector('output');
        if (output) output.value = input.value;
        this._markWorldPreviewStale();
      });
    });
    body.querySelectorAll('input:not([type="range"]), select').forEach(input => {
      input.addEventListener('input', () => this._markWorldPreviewStale());
    });
    panel.querySelector('[data-world-action="reroll"]')?.addEventListener('click', () => {
      const seed = panel.querySelector('input[name="seed"]');
      seed.value = String((Date.now() ^ Math.random() * 0xffffffff) >>> 0);
      this._markWorldPreviewStale();
    });
    panel.querySelector('[data-world-action="preview"]').addEventListener('click', () => {
      this._previewWorldOperation(tab, this._readWorldValues(body));
    });
    panel.querySelector('[data-world-action="apply"]').addEventListener('click', () => this._applyWorldPreview());
    panel.querySelector('[data-world-action="cancel"]').addEventListener('click', () => this._cancelWorldJob());
  }

  _readWorldValues(container) {
    const values = {};
    container.querySelectorAll('input[name], select[name]').forEach(input => {
      values[input.name] = input.type === 'number' ? Number(input.value) : input.value;
    });
    return values;
  }

  _previewWorldOperation(tab, values) {
    this._cancelWorldJob(true);
    if (!this._terrainGenerationClient) {
      this._terrainGenerationClient = new window.TerrainGenerationClient.GenerationClient();
    }
    const operation = tab === 'refine' ? 'refine' : 'continent';
    values = { ...(this.mapData.terrain.recipe || {}), ...values };
    if (operation === 'continent') {
      values.width = Number(values.mapWidth || values.width) || this.mapData.map.width;
      values.height = Number(values.mapHeight || values.height) || this.mapData.map.height;
    }
    if (operation === 'refine') {
      values.fields = this.mapData.terrain.fields;
      values.seed = this.mapData.terrain.recipe?.seed;
      values.seaLevel = this.mapData.terrain.recipe?.seaLevel;
    }
    this._worldPreviewTab = tab;
    this._setWorldJobState(true, 0, 'Starting preview…');
    this._terrainGenerationClient.start(operation, values, {
      onProgress: progress => {
        this._setWorldJobState(true, progress.progress, progress.message);
        this._setStatus(progress.message);
      },
      onComplete: generated => this._finishWorldPreview(generated, tab, operation),
      onError: error => {
        this._terrainPreview = null;
        this._syncPreviewToolbar();
        this._setWorldJobState(false, 0, error.message);
        this._renderMap();
        this._setStatus(`Terrain preview failed: ${error.message}`);
      },
    });
  }

  _finishWorldPreview(generated, tab, operation) {
    const locks = [];
    let protectedCells = 0;
    if (operation === 'refine' && this.mapData.terrain.locks.some(Boolean)) {
      const source = this.mapData.terrain;
      for (let y = 0; y < generated.height; y++) {
        const sy = Math.min(source.height - 1, Math.floor(y * source.height / generated.height));
        for (let x = 0; x < generated.width; x++) {
          const sx = Math.min(source.width - 1, Math.floor(x * source.width / generated.width));
          const sourceIndex = sy * source.width + sx;
          if (!source.locks[sourceIndex]) continue;
          const index = y * generated.width + x;
          generated.data[index] = source.data[sourceIndex] || '';
          locks[index] = true;
          protectedCells++;
        }
      }
    }
    this._terrainPreview = {
      kind: operation === 'refine' ? 'overworld-refinement' : 'overworld-continent',
      ...generated,
      data: generated.data,
      changed: [],
      locks,
      protectedCells,
      changedCells: generated.data.length,
    };
    this.showTerrain = true;
    this._syncPreviewToolbar();
    this._resizeCanvas();
    this._renderMap();
    this._setWorldJobState(false, 1, 'Preview ready');
    const apply = this._worldPanel?.querySelector('[data-world-action="apply"]');
    if (apply) apply.disabled = false;
    this._setStatus(
      `Preview ready: ${generated.width}×${generated.height} ${tab} grid`
      + (protectedCells ? ` · ${protectedCells} protected cells preserved` : '')
    );
  }

  _setWorldJobState(running, progress, message) {
    const panel = this._worldPanel;
    if (!panel) return;
    const job = panel.querySelector('.te-world-job');
    job.hidden = false;
    panel.querySelector('.te-world-job-label').textContent = message;
    panel.querySelector('.te-world-job-meta').textContent = `${Math.round(progress * 100)}%`;
    panel.querySelector('.te-world-progress span').style.width = `${Math.round(progress * 100)}%`;
    panel.querySelector('[data-world-action="preview"]').disabled = running;
    panel.querySelector('[data-world-action="apply"]').disabled = running || !this._terrainPreview;
    panel.classList.toggle('is-generating', running);
  }

  _markWorldPreviewStale() {
    if (this._terrainGenerationClient?.isRunning()) {
      this._cancelWorldJob();
      this._setStatus('Generation settings changed; running preview cancelled');
      return;
    }
    if (!this._terrainPreview) return;
    this._terrainPreview = null;
    const apply = this._worldPanel?.querySelector('[data-world-action="apply"]');
    if (apply) apply.disabled = true;
    this._renderMap();
    this._setStatus('Generation settings changed; preview is stale');
  }

  _cancelWorldJob(clearPreview = true) {
    this._terrainGenerationClient?.cancel();
    if (clearPreview) this._terrainPreview = null;
    this._setWorldJobState(false, 0, clearPreview ? 'Preview cancelled' : 'Starting preview…');
    const apply = this._worldPanel?.querySelector('[data-world-action="apply"]');
    if (apply) apply.disabled = true;
    this._renderMap();
    this._setStatus(clearPreview ? 'World preview cancelled' : 'Preparing world preview…');
  }

  _applyWorldPreview() {
    if (!this._terrainPreview) return;
    this._applyTerrainPreview();
    const activeTab = this._worldPreviewTab || 'continent';
    this._renderWorldInspector(activeTab === 'continent' ? 'refine' : activeTab);
  }

  _smoothTerrain() {
    if (!this.mapData.terrain?.data?.length || typeof window.TerrainGenerator === 'undefined') return;
    if (this._terrainPreview) {
      this._setStatus('Apply or cancel the terrain preview before smoothing');
      return;
    }
    const terrain = this.mapData.terrain;
    const smoothed = Array.from(terrain.data);
    window.TerrainGenerator.smoothBiomes(
      smoothed,
      terrain.width,
      terrain.height,
      1
    );
    this._commandHistory.begin('Smooth terrain selection');
    for (let index = 0; index < smoothed.length; index++) {
      const x = index % terrain.width;
      const y = Math.floor(index / terrain.width);
      if (!this._isCellInSelection(x, y) || terrain.locks[index]) continue;
      this._setArrayCell('terrain.data', index, smoothed[index]);
    }
    this._commandHistory.commit();
    this._renderMap();
    this.markDirty?.();
    this._setStatus(this.selection ? 'Smoothed selected terrain regions' : 'Smoothed terrain regions');
  }

  _terrainTypeCounts() {
    return new Set(this.mapData.terrain.data.filter(Boolean)).size;
  }

  _applyTerrainPreview() {
    const preview = this._terrainPreview;
    if (!preview) return;
    if (preview.kind === 'overworld-continent') {
      this._commandHistory.begin('Accept overworld continent');
      this._setHistoryValue('map', {
        ...this.mapData.map,
        width: preview.mapWidth,
        height: preview.mapHeight,
      });
      this._setHistoryValue('terrain.width', preview.width);
      this._setHistoryValue('terrain.height', preview.height);
      this._setHistoryArray('terrain.data', preview.data);
      this._setHistoryArray('terrain.locks', preview.locks || []);
      this._setHistoryValue('terrain.fields', preview.fields);
      this._setHistoryValue('terrain.lod', {
        mapWidth: preview.mapWidth,
        mapHeight: preview.mapHeight,
        scale: preview.recipe.lodScale,
        stage: 'continent',
      });
      this._setHistoryValue('terrain.recipe', {
        ...preview.recipe,
        outputHash: window.TerrainWorkflow.hashCells(preview.data),
      });
      this._setHistoryValue('terrain.recipes', [this.mapData.terrain.recipe]);
      this._setHistoryValue('terrain.visible', true);
      this.selection = null;
      this._setHistoryValue('terrain.selection', null);
      this._terrainPreview = null;
      this._commandHistory.commit();
      this.showTerrain = true;
      this._syncPreviewToolbar();
      this._fullRefresh();
      this.markDirty?.();
      this._setStatus(`Accepted continent LOD at ${preview.width}×${preview.height}`);
      return;
    }
    if (preview.kind === 'overworld-refinement') {
      this._commandHistory.begin('Apply refined overworld');
      this._setHistoryArray('terrain.data', preview.data);
      this._setHistoryValue('terrain.width', preview.width);
      this._setHistoryValue('terrain.height', preview.height);
      this._setHistoryArray('terrain.locks', preview.locks || []);
      this._setHistoryValue('terrain.lod', {
        ...(this.mapData.terrain.lod || {}),
        mapWidth: preview.width,
        mapHeight: preview.height,
        stage: 'refined',
      });
      this._setHistoryValue('map', {
        ...this.mapData.map,
        width: preview.width,
        height: preview.height,
      });
      const recipe = {
        ...this.mapData.terrain.recipe,
        ...preview.recipe,
        outputHash: window.TerrainWorkflow.hashCells(preview.data),
        scope: { x: 0, y: 0, width: preview.width, height: preview.height },
      };
      this._setHistoryValue('terrain.recipe', recipe);
      this._setHistoryValue('terrain.recipes', [...this.mapData.terrain.recipes, recipe]);
      this.selection = null;
      this._setHistoryValue('terrain.selection', null);
      this._terrainPreview = null;
      this._commandHistory.commit();
      this.showTerrain = true;
      this._syncPreviewToolbar();
      this._fullRefresh();
      this.markDirty?.();
      this._setStatus(
        `Applied refined ${preview.width}×${preview.height} overworld; `
        + `${preview.protectedCells || 0} protected cells preserved`
      );
      return;
    }
    if (preview.kind === 'water') {
      this._commandHistory.begin('Apply water erosion');
      this._setHistoryArray('terrain.data', preview.data);
      this._setHistoryValue('terrain.fields', preview.fields);
      this._setHistoryValue('terrain.water', preview.water);
      this._setHistoryValue('terrain.recipe', {
        ...this.mapData.terrain.recipe,
        waterRevision: Number(this.mapData.terrain.recipe?.waterRevision || 0) + 1,
      });
      this._terrainPreview = null;
      this._commandHistory.commit();
      this._syncPreviewToolbar();
      this._renderMap();
      this.markDirty?.();
      this._setStatus(
        `Applied water guide: ${preview.water.paths.length} paths, `
        + `${preview.water.sources.length} sources, ${preview.water.lakes.length} lakes`
      );
      return;
    }
    this._commandHistory.begin('Apply terrain generation');
    for (const change of preview.changed) {
      this._setArrayCell('terrain.data', change.index, change.after);
    }
    this._setHistoryValue('terrain.recipe', preview.recipe);
    this._setHistoryValue('terrain.recipes', [
      ...this.mapData.terrain.recipes,
      { ...preview.recipe, scope: { ...preview.recipe.scope } },
    ]);
    this._setHistoryValue('terrain.visible', true);
    this._terrainPreview = null;
    this._commandHistory.commit();
    this.showTerrain = true;
    const toggle = this._canvas?.closest('.tilemap-editor-container')?.querySelector('#teShowTerrain');
    if (toggle) toggle.checked = true;
    this._syncPreviewToolbar();
    this._renderMap();
    this.markDirty?.();
    this._setStatus(
      `Applied terrain recipe seed ${preview.recipe.seed}; `
      + `${preview.changed.length} cells changed`
    );
  }

  _cancelTerrainPreview() {
    if (!this._terrainPreview) return;
    this._terrainPreview = null;
    this._syncPreviewToolbar();
    this._renderMap();
    this._setStatus('Terrain preview cancelled');
  }

  _showScaleProbe() {
    const source = this._terrainPreview?.fields || this.mapData.terrain.fields;
    if (!source?.elevation?.length || typeof window.TerrainScaleProbe === 'undefined') {
      this._setStatus('Generate and apply a continent before opening the 3D scale probe');
      return;
    }
    this._scaleProbeOverlay?.remove();
    const scale = { ...this.mapData.terrain.scale };
    const effectiveScale = () => {
      const mapWidth = Number(this._terrainPreview?.mapWidth || this.mapData.terrain.lod?.mapWidth || this.mapData.map.width);
      return window.TerrainScaleProbe.physicalScale(scale, source.width, mapWidth);
    };
    const overlay = document.createElement('div');
    overlay.className = 'te-scale-probe';
    overlay.innerHTML = `
      <div class="te-scale-probe-panel">
        <header>
          <div><b>World Scale Probe</b><span>Calibrate terrain using a 6 ft (1.83 m) human.</span></div>
          <button class="te-icon-btn" data-probe="close">×</button>
        </header>
        <div class="te-scale-probe-layout">
          <div class="te-scale-probe-viewport">
            <canvas class="te-scale-probe-canvas" width="960" height="600" tabindex="0"></canvas>
            <div class="te-scale-probe-controls">
              <span><b>W/S + ↑/↓</b> forward/back</span>
              <span><b>Q/E + ←/→</b> turn/orbit</span>
              <span><b>A/D</b> strafe</span>
              <span><b>Mouse</b> look / drag orbit</span>
              <span><b>Shift+Drag</b> pan</span>
              <span><b>Wheel</b> zoom</span>
              <span><b>F</b> follow figure</span>
            </div>
          </div>
          <aside>
            <label>Meters per terrain cell
              <input data-probe="cell-scale" type="number" min="0.1" step="0.1" value="${scale.metersPerCell}">
            </label>
            <label>Normalized elevation span (m)
              <input data-probe="elevation-scale" type="number" min="1" step="100" value="${scale.elevationMeters}">
            </label>
            <label>Camera height above ground (m)
                  <input data-probe="camera-height" type="range" min="1.83" max="1000" step="0.1" value="1.83">
                  <output>1.83 m</output>
            </label>
            <label>Movement
              <select data-probe="movement">
                <option value="1.4">Walk · 1.4 m/s</option>
                <option value="5.5" selected>Run · 5.5 m/s</option>
              </select>
            </label>
            <label>View
              <select data-probe="view-mode">
                <option value="overview" selected>Overview · entire terrain</option>
                <option value="ground">Ground · six-foot eye level</option>
              </select>
            </label>
            <label class="te-probe-check">
              <input data-probe="water-plane" type="checkbox" checked>
              Show sea-level water plane
            </label>
            <div class="te-scale-metrics"></div>
            <label class="te-probe-check">
              <input data-probe="follow" type="checkbox">
              Follow figure with overview camera
            </label>
            <button class="te-btn" data-probe="mouse-look">Enable Mouse Look</button>
            <div class="te-probe-help">Ground mode uses standard FPS controls: click Enable Mouse Look, move the mouse to turn, W/S to move, A/D to strafe, Shift to run, and Escape to release. Overview uses drag to orbit and Shift+drag to pan.</div>
            <button class="te-btn te-world-primary" data-probe="save">Save World Scale</button>
          </aside>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    this._scaleProbeOverlay = overlay;
    const canvas = overlay.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    const spawn = window.TerrainScaleProbe.chooseGroundSpawn(
      source,
      Number(this.mapData.terrain.recipe?.seaLevel ?? 0.42)
    );
    const probeX = spawn.x;
    const probeY = spawn.y;
    const probeAngle = spawn.angle;
    const state = {
      x: (probeX + 0.5) * effectiveScale().metersPerCell,
      y: (probeY + 0.5) * effectiveScale().metersPerCell,
      angle: probeAngle,
      cameraHeight: 1.83,
      viewMode: 'overview',
      orbit: Math.PI * 0.24,
      pitch: 0.72,
      lookPitch: 0,
      waterPlane: true,
      zoom: 1,
      follow: false,
      overviewX: (probeX + 0.5) * effectiveScale().metersPerCell,
      overviewY: (probeY + 0.5) * effectiveScale().metersPerCell,
      dragging: false,
      dragX: 0,
      dragY: 0,
      panning: false,
      speed: 5.5,
      keys: new Set(),
      lastTime: performance.now(),
    };
    const render = (time) => {
      if (!overlay.isConnected) return;
      if (time - state.lastRenderTime < 50) {
        state.animationFrame = requestAnimationFrame(render);
        return;
      }
      const dt = Math.min(0.05, (time - state.lastTime) / 1000);
      state.lastTime = time;
      state.lastRenderTime = time;
      const forward = (state.keys.has('w') || state.keys.has('arrowup') ? 1 : 0)
        - (state.keys.has('s') || state.keys.has('arrowdown') ? 1 : 0);
      if (state.keys.has('q')) {
        if (state.viewMode === 'overview') state.orbit -= dt * 0.9;
        else state.angle -= dt * 1.4;
      }
      if (state.keys.has('e')) {
        if (state.viewMode === 'overview') state.orbit += dt * 0.9;
        else state.angle += dt * 1.4;
      }
      if (state.keys.has('arrowleft')) {
        if (state.viewMode === 'overview') state.orbit -= dt * 0.9;
        else state.angle -= dt * 1.4;
      }
      if (state.keys.has('arrowright')) {
        if (state.viewMode === 'overview') state.orbit += dt * 0.9;
        else state.angle += dt * 1.4;
      }
      const movementScale = state.keys.has('shift') ? 1.55 : 1;
      const strafe = (state.keys.has('d') ? 1 : 0) - (state.keys.has('a') ? 1 : 0);
      if (state.viewMode === 'ground') {
        state.x += Math.sin(state.angle) * forward * state.speed * movementScale * dt;
        state.y -= Math.cos(state.angle) * forward * state.speed * movementScale * dt;
        state.x += Math.cos(state.angle) * strafe * state.speed * movementScale * dt;
        state.y += Math.sin(state.angle) * strafe * state.speed * movementScale * dt;
      } else {
        const sin = Math.sin(state.orbit);
        const cos = Math.cos(state.orbit);
        state.x += (sin * forward + cos * strafe) * state.speed * movementScale * dt;
        state.y += (-cos * forward + sin * strafe) * state.speed * movementScale * dt;
      }
      if (state.viewMode === 'overview' && state.follow) {
        state.overviewX = state.x;
        state.overviewY = state.y;
      }
      const worldScale = effectiveScale();
      state.x = Math.max(0, Math.min(source.width * worldScale.metersPerCell, state.x));
      state.y = Math.max(0, Math.min(source.height * worldScale.metersPerCell, state.y));
      state.overviewX = Math.max(0, Math.min(source.width * worldScale.metersPerCell, state.overviewX));
      state.overviewY = Math.max(0, Math.min(source.height * worldScale.metersPerCell, state.overviewY));
      this._renderScaleProbeFrame(ctx, canvas, source, worldScale, state);
      state.animationFrame = requestAnimationFrame(render);
    };
    const keyDown = event => {
      if (document.activeElement?.matches('input, select, textarea')) return;
      const key = event.key.toLowerCase();
      if (['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) {
        event.preventDefault();
        state.keys.add(key);
      }
      if (key === 'f') {
        state.follow = !state.follow;
        const follow = overlay.querySelector('[data-probe="follow"]');
        if (follow) follow.checked = state.follow;
      }
      if (key === 'shift') state.keys.add('shift');
    };
    const keyUp = event => state.keys.delete(event.key.toLowerCase());
    document.addEventListener('keydown', keyDown, true);
    document.addEventListener('keyup', keyUp, true);
    overlay.querySelector('[data-probe="close"]').addEventListener('click', () => {
      if (state.animationFrame) cancelAnimationFrame(state.animationFrame);
      document.removeEventListener('keydown', keyDown, true);
      document.removeEventListener('keyup', keyUp, true);
      document.removeEventListener('keydown', closeOnEscape, true);
      document.removeEventListener('pointerlockchange', pointerLockChange);
      overlay.remove();
    });
    const closeOnEscape = event => {
      if (event.key !== 'Escape') return;
      if (document.pointerLockElement === canvas) {
        document.exitPointerLock?.();
        return;
      }
      if (state.animationFrame) cancelAnimationFrame(state.animationFrame);
      document.removeEventListener('keydown', keyDown, true);
      document.removeEventListener('keyup', keyUp, true);
      document.removeEventListener('keydown', closeOnEscape, true);
      document.removeEventListener('pointerlockchange', pointerLockChange);
      overlay.remove();
    };
    document.addEventListener('keydown', closeOnEscape, true);
    canvas.addEventListener('pointerdown', event => {
      if (state.viewMode === 'ground' && event.button === 0 && document.pointerLockElement === canvas) return;
      state.dragging = true;
      state.panning = event.shiftKey || event.button === 1 || event.button === 2;
      state.dragX = event.clientX;
      state.dragY = event.clientY;
      canvas.setPointerCapture(event.pointerId);
      canvas.focus();
    });
    canvas.addEventListener('pointermove', event => {
      if (document.pointerLockElement === canvas && state.viewMode === 'ground') {
        state.angle += event.movementX * 0.0032;
        state.lookPitch = Math.max(-1.15, Math.min(1.15, state.lookPitch - event.movementY * 0.0025));
        return;
      }
      if (!state.dragging) return;
      const deltaX = event.clientX - state.dragX;
      const deltaY = event.clientY - state.dragY;
      state.dragX = event.clientX;
      state.dragY = event.clientY;
      if (state.viewMode === 'ground') {
        state.angle += deltaX * 0.006;
        state.lookPitch = Math.max(-1.15, Math.min(1.15, state.lookPitch - deltaY * 0.0045));
        return;
      }
      if (state.panning || state.viewMode === 'overview' && event.buttons === 2) {
        const worldScale = effectiveScale();
        const pixelsPerCell = Math.min(canvas.width / source.width, canvas.height / source.height)
          * 1.02 * state.zoom;
        const metersPerPixel = worldScale.metersPerCell / Math.max(0.01, pixelsPerCell);
        state.overviewX -= deltaX * metersPerPixel;
        state.overviewY -= deltaY * metersPerPixel;
      } else {
        state.orbit += deltaX * 0.008;
      }
      state.follow = false;
      const follow = overlay.querySelector('[data-probe="follow"]');
      if (follow) follow.checked = false;
    });
    canvas.addEventListener('pointerup', event => {
      state.dragging = false;
      state.panning = false;
      canvas.releasePointerCapture(event.pointerId);
    });
    canvas.addEventListener('contextmenu', event => event.preventDefault());
    canvas.addEventListener('wheel', event => {
      event.preventDefault();
      state.zoom = Math.max(0.35, Math.min(6, state.zoom * (event.deltaY < 0 ? 1.12 : 0.89)));
      state.follow = false;
      const follow = overlay.querySelector('[data-probe="follow"]');
      if (follow) follow.checked = false;
    }, { passive: false });
    canvas.addEventListener('dblclick', () => {
      if (state.viewMode === 'ground' && canvas.requestPointerLock) canvas.requestPointerLock();
    });
    overlay.querySelector('[data-probe="mouse-look"]').addEventListener('click', () => {
      if (state.viewMode !== 'ground') {
        state.viewMode = 'ground';
        const viewMode = overlay.querySelector('[data-probe="view-mode"]');
        if (viewMode) viewMode.value = 'ground';
      }
      canvas.requestPointerLock?.();
    });
    const pointerLockChange = () => {
      const button = overlay.querySelector('[data-probe="mouse-look"]');
      if (button) {
        button.textContent = document.pointerLockElement === canvas
          ? 'Mouse Look Enabled · Esc to release'
          : 'Enable Mouse Look';
      }
      state.keys.clear();
      canvas.focus();
    };
    document.addEventListener('pointerlockchange', pointerLockChange);
    overlay.querySelector('[data-probe="cell-scale"]').addEventListener('input', event => {
      const oldScale = effectiveScale();
      const gx = state.x / oldScale.metersPerCell;
      const gy = state.y / oldScale.metersPerCell;
      const cameraX = state.overviewX / oldScale.metersPerCell;
      const cameraY = state.overviewY / oldScale.metersPerCell;
      scale.metersPerCell = Math.max(0.1, Number(event.target.value) || 8);
      const nextScale = effectiveScale();
      state.x = gx * nextScale.metersPerCell;
      state.y = gy * nextScale.metersPerCell;
      state.overviewX = cameraX * nextScale.metersPerCell;
      state.overviewY = cameraY * nextScale.metersPerCell;
    });
    overlay.querySelector('[data-probe="elevation-scale"]').addEventListener('input', event => {
      scale.elevationMeters = Math.max(1, Number(event.target.value) || 2400);
    });
    overlay.querySelector('[data-probe="camera-height"]').addEventListener('input', event => {
      state.cameraHeight = Math.max(1.83, Number(event.target.value));
      event.target.parentElement.querySelector('output').value = `${state.cameraHeight.toFixed(1)} m`;
    });
    overlay.querySelector('[data-probe="movement"]').addEventListener('change', event => {
      state.speed = Number(event.target.value);
    });
    overlay.querySelector('[data-probe="follow"]').addEventListener('change', event => {
      state.follow = event.target.checked;
      canvas.focus();
    });
    overlay.querySelector('[data-probe="water-plane"]').addEventListener('change', event => {
      state.waterPlane = event.target.checked;
      canvas.focus();
    });
    overlay.querySelector('[data-probe="view-mode"]').addEventListener('change', event => {
      state.viewMode = event.target.value;
      if (state.viewMode === 'ground') state.lookPitch = -0.08;
      if (document.pointerLockElement === canvas && state.viewMode !== 'ground') {
        document.exitPointerLock?.();
      }
      canvas.focus();
    });
    overlay.querySelector('[data-probe="save"]').addEventListener('click', () => {
      this._pushUndo();
      this.mapData.terrain.scale = { ...scale };
      this.markDirty?.();
      this._setStatus(`World scale saved: ${scale.metersPerCell} m/cell, ${scale.elevationMeters} m elevation span`);
    });
    state.lastRenderTime = 0;
    state.animationFrame = requestAnimationFrame(render);
    requestAnimationFrame(() => canvas.focus());
  }

  _renderScaleProbeFrame(ctx, canvas, fields, scale, state) {
    if (state.viewMode === 'overview') {
      this._renderScaleProbeOverview(ctx, canvas, fields, scale, state);
      return;
    }
    const width = canvas.width;
    const height = canvas.height;
    const horizon = Math.max(-height * 0.45, Math.min(
      height * 1.15,
      height * 0.42 + state.lookPitch * height * 0.55
    ));
    const sky = ctx.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, '#6d9bc2');
    sky.addColorStop(1, '#d4e3eb');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, horizon);
    ctx.fillStyle = '#243c58';
    ctx.fillRect(0, horizon, width, height - horizon);
    const worldWidth = fields.width * scale.metersPerCell;
    const worldHeight = fields.height * scale.metersPerCell;
    const seaLevel = Number(this.mapData.terrain.recipe?.seaLevel ?? 0.42);
    const currentElevation = window.TerrainScaleProbe.elevationAt(
      fields,
      state.x,
      state.y,
      scale.metersPerCell
    );
    const groundMeters = (currentElevation - seaLevel) * scale.elevationMeters;
    const cameraMeters = groundMeters + state.cameraHeight;
    const focal = Math.min(width, height) * 0.92;
    const maxDistance = Math.min(worldWidth, worldHeight, 4200);
    const sampleStep = Math.max(8, scale.metersPerCell / 12);
    const sin = Math.sin(state.angle);
    const cos = Math.cos(state.angle);
    const project = (wx, wy) => {
      if (wx < 0 || wy < 0 || wx >= worldWidth || wy >= worldHeight) return null;
      const dx = wx - state.x;
      const dy = wy - state.y;
      const forward = dx * sin - dy * cos;
      const side = dx * cos + dy * sin;
      if (forward <= 2 || forward > maxDistance) return null;
      const normalized = window.TerrainScaleProbe.elevationAt(
        fields,
        wx,
        wy,
        scale.metersPerCell
      );
      const altitude = (normalized - seaLevel) * scale.elevationMeters;
      const vertical = altitude - cameraMeters;
      return {
        x: width / 2 + side * focal / forward,
        y: horizon - vertical * focal / forward,
        depth: forward,
        elevation: normalized,
      };
    };
    const isFaceVisible = points => points.filter(point => point?.depth > 0.75).length >= 3
      && !points.every(point => point.x < 0)
      && !points.every(point => point.x > width)
      && !points.every(point => point.y < -height)
      && !points.every(point => point.y > height * 2);
    if (state.waterPlane) {
      const seaY = horizon + cameraMeters * focal / Math.max(700, scale.metersPerCell * 20);
      const waterTop = Math.max(0, Math.min(height, seaY));
      ctx.fillStyle = 'rgba(44, 132, 190, 0.46)';
      if (waterTop < height) {
        ctx.fillRect(0, waterTop, width, height - waterTop);
        ctx.strokeStyle = 'rgba(185, 225, 245, 0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, waterTop + 1);
        ctx.lineTo(width, waterTop + 1);
        ctx.stroke();
      }
    }
    const faces = [];
    const startX = Math.max(0, state.x - maxDistance);
    const endX = Math.min(worldWidth, state.x + maxDistance);
    const startY = Math.max(0, state.y - maxDistance);
    const endY = Math.min(worldHeight, state.y + maxDistance);
    for (let wy = startY; wy < endY - sampleStep; wy += sampleStep) {
      for (let wx = startX; wx < endX - sampleStep; wx += sampleStep) {
        const points = [
          project(wx, wy),
          project(wx + sampleStep, wy),
          project(wx + sampleStep, wy + sampleStep),
          project(wx, wy + sampleStep),
        ];
        if (points.some(point => !point) || !isFaceVisible(points)) continue;
        const depth = points.reduce((sum, point) => sum + point.depth, 0) / 4;
        const elevation = points.reduce((sum, point) => sum + point.elevation, 0) / 4;
        faces.push({ points, depth, elevation });
      }
    }
    faces.sort((a, b) => b.depth - a.depth);
    for (const face of faces) {
      const points = face.points;
      const color = face.elevation < seaLevel
        ? (face.elevation < seaLevel - 0.055 ? [31, 78, 129] : [62, 145, 188])
        : face.elevation > 0.78
          ? [151, 156, 160]
          : face.elevation > 0.62
            ? [94, 112, 82]
            : [56, 126, 63];
      const slopeShade = Math.max(
        0.72,
        1.08 + (points[0].y - points[1].y + points[3].y - points[2].y) / 180
      );
      const fog = Math.min(0.58, face.depth / maxDistance * 0.58);
      const fogColor = [204, 221, 231];
      const blend = (channel, index) => Math.round(
        channel * slopeShade * (1 - fog) + fogColor[index] * fog
      );
      ctx.fillStyle = `rgb(${blend(color[0], 0)},${blend(color[1], 1)},${blend(color[2], 2)})`;
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let index = 1; index < points.length; index++) ctx.lineTo(points[index].x, points[index].y);
      ctx.closePath();
      ctx.fill();
    }
    const figureHeight = 1.8288 / Math.max(1.83, state.cameraHeight) * height * 0.42;
    ctx.fillStyle = '#0d1218';
    ctx.beginPath();
    ctx.arc(width / 2, height - 15 - figureHeight, Math.max(3, figureHeight * 0.08), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(width / 2 - figureHeight * 0.04, height - 12 - figureHeight * 0.92, figureHeight * 0.08, figureHeight * 0.76);
    ctx.strokeStyle = '#0d1218';
    ctx.lineWidth = Math.max(2, figureHeight * 0.035);
    ctx.beginPath();
    ctx.moveTo(width / 2, height - 12 - figureHeight * 0.55);
    ctx.lineTo(width / 2 - figureHeight * 0.16, height - 12 - figureHeight * 0.2);
    ctx.moveTo(width / 2, height - 12 - figureHeight * 0.55);
    ctx.lineTo(width / 2 + figureHeight * 0.16, height - 12 - figureHeight * 0.2);
    ctx.stroke();
    const metrics = overlayMetrics(scale, fields, state, seaLevel);
    const panel = this._scaleProbeOverlay?.querySelector('.te-scale-metrics');
    if (panel) panel.innerHTML = metrics;
    function overlayMetrics(probeScale, probeFields, probeState, normalizedSeaLevel) {
      const world = window.TerrainScaleProbe.worldMetrics(
        probeScale,
        probeFields.width,
        probeFields.height
      );
      const normalizedAltitude = window.TerrainScaleProbe.elevationAt(
        probeFields,
        probeState.x,
        probeState.y,
        probeScale.metersPerCell
      ) - normalizedSeaLevel;
      const probeAltitude = normalizedAltitude * probeScale.elevationMeters;
      return `<b>${world.widthKilometers.toFixed(1)} × ${world.heightKilometers.toFixed(1)} km</b>
        <span>Walk W–E: ${world.walkMinutes.toFixed(0)} min</span>
        <span>Run W–E: ${world.runMinutes.toFixed(0)} min</span>
        <span>Position altitude: ${probeAltitude.toFixed(0)} m</span>`;
    }
  }

  _renderScaleProbeOverview(ctx, canvas, fields, scale, state) {
    const width = canvas.width;
    const height = canvas.height;
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, '#b8d4e4');
    sky.addColorStop(0.56, '#7ea7c2');
    sky.addColorStop(1, '#203c56');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
    const seaLevel = Number(this.mapData.terrain.recipe?.seaLevel ?? 0.42);
    const step = Math.max(1, Math.ceil(Math.max(fields.width, fields.height) / 150));
    const centerX = (state.follow ? state.x : state.overviewX) / scale.metersPerCell;
    const centerY = (state.follow ? state.y : state.overviewY) / scale.metersPerCell;
    const size = Math.min(width / fields.width, height / fields.height) * 1.02 * state.zoom;
    const sin = Math.sin(state.orbit);
    const cos = Math.cos(state.orbit);
    const verticalScale = Math.max(0.015, Math.min(0.12, 500 / scale.elevationMeters));
    const projected = (x, y) => {
      const dx = x - centerX;
      const dy = y - centerY;
      const horizontal = dx * cos - dy * sin;
      const depth = dx * sin + dy * cos;
      const elevation = Number(fields.elevation[y * fields.width + x] || 0);
      const altitude = (elevation - seaLevel) * scale.elevationMeters;
      return {
        x: width * 0.5 + horizontal * size,
        y: height * 0.5 + depth * Math.sin(state.pitch) * size - altitude * verticalScale * state.zoom,
        depth,
        elevation,
      };
    };
    const faces = [];
    for (let y = 0; y < fields.height - step; y += step) {
      for (let x = 0; x < fields.width - step; x += step) {
        const points = [
          projected(x, y),
          projected(Math.min(fields.width - 1, x + step), y),
          projected(Math.min(fields.width - 1, x + step), Math.min(fields.height - 1, y + step)),
          projected(x, Math.min(fields.height - 1, y + step)),
        ];
        faces.push({
          points,
          depth: points.reduce((sum, point) => sum + point.depth, 0) / 4,
          elevation: points.reduce((sum, point) => sum + point.elevation, 0) / 4,
        });
      }
    }
    faces.sort((a, b) => a.depth - b.depth);
    for (const face of faces) {
      const points = face.points;
      const e = face.elevation;
      const base = e < seaLevel
        ? (e < seaLevel - 0.055 ? [31, 78, 129] : [62, 145, 188])
        : e > 0.78
          ? [174, 180, 184]
          : e > 0.62
            ? [103, 119, 87]
            : [55, 132, 69];
      const shade = Math.max(0.68, Math.min(1.18,
        1 + (points[0].y - points[1].y + points[3].y - points[2].y) / 80
      ));
      ctx.fillStyle = `rgb(${Math.min(255, base[0] * shade)},${Math.min(255, base[1] * shade)},${Math.min(255, base[2] * shade)})`;
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let index = 1; index < points.length; index++) ctx.lineTo(points[index].x, points[index].y);
      ctx.closePath();
      ctx.fill();
    }
    const marker = projected(
      Math.max(0, Math.min(fields.width - 1, Math.floor(state.x / scale.metersPerCell))),
      Math.max(0, Math.min(fields.height - 1, Math.floor(state.y / scale.metersPerCell)))
    );
    ctx.fillStyle = '#111820';
    ctx.fillRect(marker.x - 2, marker.y - 12, 4, 12);
    ctx.beginPath();
    ctx.arc(marker.x, marker.y - 12, 3.5, 0, Math.PI * 2);
    ctx.fill();
    const metrics = window.TerrainScaleProbe.worldMetrics(scale, fields.width, fields.height);
    const panel = this._scaleProbeOverlay?.querySelector('.te-scale-metrics');
    if (panel) panel.innerHTML = `<b>${metrics.widthKilometers.toFixed(1)} × ${metrics.heightKilometers.toFixed(1)} km</b>
      <span>Walk W–E: ${metrics.walkMinutes.toFixed(0)} min</span>
      <span>Run W–E: ${metrics.runMinutes.toFixed(0)} min</span>
      <span>Final tile scale: ${scale.outputMetersPerCell?.toFixed(1) || scale.metersPerCell.toFixed(1)} m</span>`;
  }

  _syncPreviewToolbar() {
    const container = this._canvas?.closest('.tilemap-editor-container');
    container?.querySelectorAll('[data-action="apply-generation"], [data-action="cancel-generation"]')
      .forEach(button => {
        button.hidden = !this._terrainPreview || !!this._terrainPreview.kind?.startsWith('overworld-');
      });
  }

  /* ─── Layer tabs ─────────────────────────────────────────────────── */

  _rebuildLayerTabs() {
    if (!this._layerTabsEl) return;
    const el = this._layerTabsEl;
    el.innerHTML = '';

    const hdr = document.createElement('div');
    hdr.className = 'te-panel-header';
    const title = document.createElement('span');
    title.textContent = 'Layers';
    const addBtn = document.createElement('button');
    addBtn.className = 'te-icon-btn';
    addBtn.textContent = '+';
    addBtn.title = 'Add layer';
    addBtn.addEventListener('click', () => this._promptAddLayer());
    hdr.appendChild(title);
    hdr.appendChild(addBtn);
    el.appendChild(hdr);

    const list = document.createElement('div');
    list.className = 'te-layer-list';

    this.mapData.layers.forEach((layer, idx) => {
      const row = document.createElement('div');
      row.className = 'te-layer-row' + (idx === this.currentLayer ? ' active' : '');

      const eyeBtn = document.createElement('button');
      eyeBtn.className = 'te-icon-btn';
      eyeBtn.textContent = layer.visible !== false ? '👁' : '🙈';
      eyeBtn.title = 'Toggle visibility';
      eyeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        layer.visible = layer.visible === false;
        this._rebuildLayerTabs();
        this._renderMap();
        this.markDirty?.();
      });

      const name = document.createElement('span');
      name.className = 'te-layer-name';
      name.textContent = layer.name;
      name.addEventListener('click', () => {
        this.currentLayer = idx;
        this._rebuildLayerTabs();
        this._renderMap();
      });
      name.addEventListener('dblclick', () => this._renameLayer(idx));

      const upBtn = document.createElement('button');
      upBtn.className = 'te-icon-btn';
      upBtn.textContent = '↑';
      upBtn.title = 'Move layer up';
      upBtn.disabled = idx === 0;
      upBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._moveLayer(idx, -1);
      });

      const downBtn = document.createElement('button');
      downBtn.className = 'te-icon-btn';
      downBtn.textContent = '↓';
      downBtn.title = 'Move layer down';
      downBtn.disabled = idx === this.mapData.layers.length - 1;
      downBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._moveLayer(idx, 1);
      });

      const delBtn = document.createElement('button');
      delBtn.className = 'te-icon-btn te-danger';
      delBtn.textContent = '✕';
      delBtn.title = 'Delete layer';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.mapData.layers.length <= 1) { this._setStatus('Cannot delete the last layer'); return; }
        this._pushUndo();
        this.mapData.layers.splice(idx, 1);
        this.currentLayer = Math.min(this.currentLayer, this.mapData.layers.length - 1);
        this._rebuildLayerTabs();
        this._renderMap();
        this.markDirty?.();
      });

      row.appendChild(eyeBtn);
      row.appendChild(name);
      row.appendChild(upBtn);
      row.appendChild(downBtn);
      row.appendChild(delBtn);
      list.appendChild(row);
    });

    el.appendChild(list);
  }

  async _renameLayer(index) {
    const layer = this.mapData.layers[index];
    if (!layer) return;
    const name = window.ModalUtils?.showForm
      ? await window.ModalUtils.showForm('Rename Layer', [
          { name: 'name', type: 'text', label: 'Name', defaultValue: layer.name, required: true },
        ], { okText: 'Rename' })
      : { name: window.prompt('Layer name:', layer.name) };
    if (!name?.name) return;
    this._pushUndo();
    layer.name = String(name.name).trim() || layer.name;
    this._rebuildLayerTabs();
    this.markDirty?.();
  }

  _moveLayer(index, direction) {
    const target = index + direction;
    if (target < 0 || target >= this.mapData.layers.length) return;
    this._pushUndo();
    [this.mapData.layers[index], this.mapData.layers[target]]
      = [this.mapData.layers[target], this.mapData.layers[index]];
    this.currentLayer = target;
    this._fullRefresh();
    this.markDirty?.();
  }

  _promptAddLayer() {
    const name = window.prompt('Layer name:', `Layer ${this.mapData.layers.length + 1}`);
    if (!name) return;
    this._pushUndo();
    this.mapData.layers.push({
      name:    name.trim() || `Layer ${this.mapData.layers.length + 1}`,
      width:   this.mapData.map.width,
      height:  this.mapData.map.height,
      visible: true,
      opacity: 1,
      data:    new Array(this.mapData.map.width * this.mapData.map.height),
    });
    this.currentLayer = this.mapData.layers.length - 1;
    this._rebuildLayerTabs();
    this._renderMap();
    this.markDirty?.();
  }

  /* ─── Tileset panel ──────────────────────────────────────────────── */

  _rebuildTilePalette() {
    if (!this._tilePaletteEl) return;
    this._tilePaletteEl.innerHTML = '';

    if (this._loadedTilesets.size === 0) {
      const hint = document.createElement('div');
      hint.className = 'te-palette-hint';
      hint.textContent = 'No tilesets loaded. Click "+ Tileset from Project" to add one.';
      this._tilePaletteEl.appendChild(hint);
      return;
    }

    for (const [firstGid, entry] of this._loadedTilesets) {
      const { canvas, tileset } = entry;
      const geometry = this._tilesetGeometry(tileset, canvas);
      const { tileWidth, tileHeight, columns, tileCount } = geometry;

      const section = document.createElement('div');
      section.className = 'te-tileset-section';

      const lbl = document.createElement('div');
      lbl.className = 'te-tileset-label';
      lbl.textContent = tileset.name || `GID ${firstGid}`;

      const removeBtn = document.createElement('button');
      removeBtn.className = 'te-icon-btn te-danger';
      removeBtn.textContent = '✕';
      removeBtn.title = 'Remove tileset';
      removeBtn.addEventListener('click', () => {
        this._loadedTilesets.delete(firstGid);
        this.mapData.tilesets = this.mapData.tilesets.filter(ts => ts.firstGid !== firstGid);
        this._rebuildTilePalette();
        this._renderMap();
        this.markDirty?.();
      });
      lbl.appendChild(removeBtn);

      const grid = document.createElement('div');
      grid.className = 'te-palette-grid';
      for (let t = 0; t < tileCount; t++) {
        const tileGid = firstGid + t;
        const source = this._tilesetSourceRect(tileset, canvas, t);
        if (!source) continue;
        const cell = document.createElement('canvas');
        cell.width  = tileWidth;
        cell.height = tileHeight;
        cell.className = 'te-palette-tile' + (tileGid === this.selectedGid ? ' selected' : '');
        cell.title = `GID ${tileGid}`;
        cell.getContext('2d').drawImage(
          canvas,
          source.x, source.y, source.width, source.height,
          0, 0, tileWidth, tileHeight
        );
        cell.addEventListener('click', () => {
          this.selectedGid = tileGid;
          this._selectTool('paint');
          this._rebuildTilePalette();
        });
        grid.appendChild(cell);
      }

      section.appendChild(lbl);
      section.appendChild(grid);
      this._tilePaletteEl.appendChild(section);
    }
  }

  async _promptAddTileset() {
    const explorer = window.gameEmulator?.projectExplorer
                  || window.serviceContainer?.get?.('projectExplorer');
    const project  = explorer?.getFocusedProjectName?.();
    if (!project) { this._setStatus('No active project'); return; }

    // Collect all image files from the entire project
    const imageExts = ['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.texture'];
    const allFiles  = explorer.GetSourceFiles?.() || [];
    const images    = allFiles.filter(f => imageExts.some(x => (f.name || '').toLowerCase().endsWith(x)));

    // Build options list: existing images + upload option
    const options = images.map(f => ({ label: f.name, value: f.fullPath }));
    options.unshift({ label: '📤 Upload New Image…', value: '__upload__' });

    let chosen = null;
    if (window.ModalUtils?.showSelectionList) {
      chosen = await window.ModalUtils.showSelectionList(
        'Add Tileset',
        'Choose a tileset image or upload a new one:',
        options,
        { confirmText: 'Add', cancelText: 'Cancel' }
      );
    } else {
      const idx = parseInt(window.prompt(
        'Pick a tileset image:\n' + options.map((o, i) => `${i}: ${o.label}`).join('\n'), '0'
      ), 10);
      if (!isNaN(idx) && options[idx]) chosen = options[idx].value;
    }

    if (!chosen) return;

    // If user picked the upload option, open file picker
    if (chosen === '__upload__') {
      await this._uploadAndLoadTileset();
      return;
    }

    await this._loadTilesetFromProjectPath(chosen);
  }

  async _uploadAndLoadTileset() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/png,image/jpeg,image/gif,image/bmp,image/webp,.png,.jpg,.jpeg,.gif,.bmp,.webp';
      input.onchange = async (e) => {
        const file = e.target.files?.[0];
        if (!file) { resolve(); return; }
        
        this._setStatus(`Loading tileset: ${file.name}…`);
        try {
          const url = URL.createObjectURL(file);
          await this._loadTilesetFromObjectUrl(url);
          this._setStatus(`Tileset loaded: ${file.name}`);
        } catch (err) {
          this._setStatus(`Error loading tileset: ${err.message}`);
          console.error('Tileset upload error:', err);
        } finally {
          resolve();
        }
      };
      input.click();
    });
  }

  async _loadTilesetFromProjectPath(projectPath) {
    this._setStatus(`Loading tileset: ${projectPath.split('/').pop()}…`);
    try {
      const fm = window.serviceContainer?.get?.('fileManager') || window.fileManager;
      if (!fm) throw new Error('FileManager unavailable');

      const storagePath = window.ProjectPaths?.normalizeStoragePath
        ? window.ProjectPaths.normalizeStoragePath(projectPath)
        : projectPath;
      if (/\.texture$/i.test(projectPath)) {
        await this._loadTilesetTextureMetadata(storagePath);
        return;
      }
      const obj = await fm.loadFile(storagePath);
      if (!obj) throw new Error(`File not found: ${storagePath}`);

      let blob;
      if (obj.content instanceof ArrayBuffer) {
        blob = new Blob([obj.content]);
      } else if (obj.binaryData && typeof obj.fileContent === 'string') {
        const bytes = Uint8Array.from(atob(obj.fileContent), c => c.charCodeAt(0));
        blob = new Blob([bytes]);
      } else if (typeof obj.fileContent === 'string') {
        blob = new Blob([obj.fileContent]);
      } else {
        throw new Error('Unrecognised file content format');
      }

      const url = URL.createObjectURL(blob);
      await this._loadTilesetFromObjectUrl(url, projectPath);
      URL.revokeObjectURL(url);
    } catch (e) {
      this._setStatus(`Failed to load tileset: ${e.message}`);
      console.error('[TilemapEditor] Tileset load error:', e);
    }
  }

  async _loadTilesetTextureMetadata(texturePath) {
    const fm = window.serviceContainer?.get?.('fileManager') || window.fileManager;
    const candidates = [];
    const add = (candidate) => {
      const normalized = window.ProjectPaths?.normalizeStoragePath
        ? window.ProjectPaths.normalizeStoragePath(candidate)
        : String(candidate || '').replace(/\\/g, '/');
      if (normalized && !candidates.includes(normalized)) candidates.push(normalized);
    };
    const owningPath = this.file?.path || this.path;
    if (window.ProjectPaths?.rebaseManagedPath) {
      add(window.ProjectPaths.rebaseManagedPath(texturePath, owningPath));
    }
    add(texturePath);

    let resolvedTexturePath = null;
    let record = null;
    for (const candidate of candidates) {
      record = await fm.loadFile(candidate);
      if (record) {
        resolvedTexturePath = candidate;
        break;
      }
    }
    const content = record?.content ?? record?.fileContent;
    if (content == null) throw new Error(`Texture not found: ${texturePath}`);
    const decoded = typeof content === 'string'
      ? (/^[A-Za-z0-9+/=\s]+$/.test(content.trim()) && !content.trimStart().startsWith('{')
          ? atob(content.replace(/\s/g, ''))
          : content)
      : new TextDecoder('utf-8').decode(content);
    const metadata = JSON.parse(decoded);
    const sourcePath = metadata.sourceImagePath
      || metadata.metadata?.sourceImagePath
      || metadata.sourceImage;
    if (!sourcePath) throw new Error(`Texture has no source image: ${resolvedTexturePath}`);
    await this._loadTilesetImageReference(sourcePath, resolvedTexturePath || texturePath);
  }

  async _loadTilesetImageReference(imagePath, texturePath = '') {
    const fm = window.serviceContainer?.get?.('fileManager') || window.fileManager;
    const candidates = [];
    const add = (path) => {
      const value = window.ProjectPaths?.normalizeStoragePath
        ? window.ProjectPaths.normalizeStoragePath(path)
        : String(path || '').replace(/\\/g, '/');
      if (value && !candidates.includes(value)) candidates.push(value);
    };
    if (texturePath && window.ProjectPaths?.rebaseManagedPath) {
      add(window.ProjectPaths.rebaseManagedPath(imagePath, texturePath));
    }
    add(imagePath);

    let record = null;
    for (const candidate of candidates) {
      record = await fm.loadFile(candidate);
      if (record) break;
    }
    if (!record) throw new Error(`Tileset image not found: ${imagePath}`);

    const content = record.content ?? record.fileContent;
    let blob;
    if (content instanceof ArrayBuffer || ArrayBuffer.isView(content)) {
      const bytes = content instanceof ArrayBuffer
        ? content
        : content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength);
      blob = new Blob([bytes]);
    } else if (/^(data:|blob:)/.test(content)) {
      await this._loadTilesetFromObjectUrl(content, texturePath || imagePath);
      return;
    } else {
      blob = new Blob([Uint8Array.from(atob(content), character => character.charCodeAt(0))]);
    }
    const url = URL.createObjectURL(blob);
    try {
      await this._loadTilesetFromObjectUrl(url, texturePath || imagePath);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async _reloadSavedTilesets() {
    this._restoringTilesets = true;
    this._setStatus(`Restoring ${this.mapData.tilesets?.length || 0} tileset(s)…`);
    const failures = [];
    const savedTilesets = Array.from(this.mapData.tilesets || []);
    this._loadedTilesets.clear();
    this.mapData.tilesets = [];
    for (const tileset of savedTilesets) {
      const reference = tileset.sourceTexturePath
        || tileset.texturePath
        || tileset.image?.source
        || tileset.source;
      if (!reference) continue;
      try {
        if (/\.texture$/i.test(reference)) {
          await this._loadTilesetTextureMetadata(reference);
        } else {
          await this._loadTilesetImageReference(reference);
        }
        const entries = [...this._loadedTilesets.values()];
        const entry = entries[entries.length - 1];
        if (entry) {
          entry.tileset = { ...entry.tileset, ...tileset };
          this.mapData.tilesets.push(entry.tileset);
          this._loadedTilesets.delete(entry.tileset.firstGid);
          entry.tileset.firstGid = Number(tileset.firstGid || entry.tileset.firstGid);
          this._loadedTilesets.set(entry.tileset.firstGid, entry);
        }
      } catch (error) {
        this._setStatus(`Tileset unavailable: ${error.message}`);
        console.warn('[TilemapEditor] Could not restore tileset:', reference, error);
        failures.push(`${reference}: ${error.message}`);
        this.mapData.tilesets.push(tileset);
      }
    }
    this._fullRefresh();
    if (failures.length === 0) {
      this._setStatus(`Loaded ${this._loadedTilesets.size} tileset(s) and ${this.mapData.layers.length} layer(s)`);
    } else {
      this._setStatus(`Some tilesets failed to load: ${failures.join(' | ')}`);
    }
    this._restoringTilesets = false;
    this.markClean?.();
  }

  _loadTilesetFromObjectUrl(url, projectPath) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const offscreen = document.createElement('canvas');
        offscreen.width  = img.width;
        offscreen.height = img.height;
        offscreen.getContext('2d').drawImage(img, 0, 0);

        const normalizedProjectPath = String(projectPath || '');
        const name = (normalizedProjectPath.split('/').pop() || 'tileset').replace(/\.[^.]+$/, '');
        const firstGid = this._nextFirstGid();
        const { tileWidth, tileHeight } = this.mapData.map;
        const columns = Math.floor(img.width / tileWidth);
        const rows = Math.floor(img.height / tileHeight);
        const tileset = {
          name,
          firstGid,
          tileWidth,
          tileHeight,
          tileCount: columns * rows,
          columns,
          margin: 0,
          spacing: 0,
          image: { source: projectPath, width: img.width, height: img.height },
          sourceTexturePath: /\.texture$/i.test(normalizedProjectPath) ? normalizedProjectPath : '',
        };

        this._loadedTilesets.set(firstGid, { canvas: offscreen, tileset });
        this.mapData.tilesets.push(tileset);
        this._rebuildTilePalette();
        this._renderMap();
        this._setStatus(`Loaded tileset: ${name} (GID ${firstGid})`);
        if (!this._restoringTilesets) this.markDirty?.();
        resolve();
      };
      img.onerror = () => {
        const message = `Failed to decode tileset image: ${projectPath || 'uploaded image'}`;
        this._setStatus(message);
        reject(new Error(message));
      };
      img.src = url;
    });
  }

  _nextFirstGid() {
    if (!this.mapData.tilesets.length) return 1;
    const last = this.mapData.tilesets.reduce((m, ts) => ts.firstGid > m.firstGid ? ts : m);
    return last.firstGid + Math.max(1, last.tileCount || 1);
  }

  /* ─── Map properties ─────────────────────────────────────────────── */

  async _promptNewMap() {
    const values = window.ModalUtils?.showForm
      ? await window.ModalUtils.showForm('New Tilemap', [
          { name: 'width', type: 'number', label: 'Map width (tiles)', defaultValue: 256, min: 1, required: true },
          { name: 'height', type: 'number', label: 'Map height (tiles)', defaultValue: 192, min: 1, required: true },
          { name: 'tileWidth', type: 'number', label: 'Tile width (pixels)', defaultValue: 16, min: 1, required: true },
          { name: 'tileHeight', type: 'number', label: 'Tile height (pixels)', defaultValue: 16, min: 1, required: true },
        ], { okText: 'Create' })
      : null;
    if (!values) return;
    const w = Number(values.width);
    const h = Number(values.height);
    const tw = Number(values.tileWidth);
    const th = Number(values.tileHeight);
    if (![w, h, tw, th].every(value => Number.isInteger(value) && value > 0)) return;
    this.mapData = new TilemapData({ map: { width: w, height: h, tileWidth: tw, tileHeight: th } });
    this._loadedTilesets.clear();
    this._commandHistory.reset();
    this.selection = null;
    this._terrainPreview = null;
    this.currentLayer = 0;
    this._fullRefresh();
    this.markDirty?.();
  }

  async _showMapProps() {
    const m = this.mapData.map;
    if (!window.ModalUtils?.showForm) return;
    const values = await window.ModalUtils.showForm('Map Properties', [
      { name: 'width', type: 'number', label: 'Map width (tiles)', defaultValue: m.width, min: 1, required: true },
      { name: 'height', type: 'number', label: 'Map height (tiles)', defaultValue: m.height, min: 1, required: true },
      { name: 'tileWidth', type: 'number', label: 'Tile width (pixels)', defaultValue: m.tileWidth, min: 1, required: true },
      { name: 'tileHeight', type: 'number', label: 'Tile height (pixels)', defaultValue: m.tileHeight, min: 1, required: true },
      {
        name: 'orientation',
        type: 'select',
        label: 'Orientation',
        defaultValue: m.orientation,
        options: ['orthogonal', 'isometric', 'staggered', 'hexagonal'].map(value => ({ value, text: value })),
      },
    ], { okText: 'Apply' });
    if (!values) return;
    const next = {
      width: Number(values.width),
      height: Number(values.height),
      tileWidth: Number(values.tileWidth),
      tileHeight: Number(values.tileHeight),
      orientation: values.orientation,
    };
    if (![next.width, next.height, next.tileWidth, next.tileHeight].every(value => Number.isInteger(value) && value > 0)) return;

    this._pushUndo();
    const resizedLayers = this.mapData.layers.map(layer => {
      const oldWidth = layer.width || m.width;
      const oldHeight = layer.height || m.height;
      const data = new Array(next.width * next.height);
      for (let y = 0; y < Math.min(oldHeight, next.height); y++) {
        for (let x = 0; x < Math.min(oldWidth, next.width); x++) {
          data[y * next.width + x] = layer.data?.[y * oldWidth + x] || 0;
        }
      }
      return { ...layer, width: next.width, height: next.height, data };
    });
    this.mapData.map = { ...m, ...next };
    this.mapData.layers = resizedLayers;
    const terrainData = new Array(next.width * next.height);
    const terrainLocks = new Array(next.width * next.height);
    const oldTerrainWidth = this.mapData.terrain?.width || m.width;
    const oldTerrainHeight = this.mapData.terrain?.height || m.height;
    for (let y = 0; y < Math.min(oldTerrainHeight, next.height); y++) {
      for (let x = 0; x < Math.min(oldTerrainWidth, next.width); x++) {
        terrainData[y * next.width + x]
          = this.mapData.terrain?.data?.[y * oldTerrainWidth + x] || '';
        terrainLocks[y * next.width + x]
          = !!this.mapData.terrain?.locks?.[y * oldTerrainWidth + x];
      }
    }
    this.mapData.terrain = {
      ...this.mapData.terrain,
      width: next.width,
      height: next.height,
      data: terrainData,
      locks: terrainLocks,
      recipe: this.mapData.terrain.recipe,
    };
    if (this.selection) {
      this.selection = window.TerrainWorkflow?.normalizeBounds(
        this.selection,
        next.width,
        next.height
      ) || null;
      if (!this.selection?.width || !this.selection?.height) this.selection = null;
      this.mapData.terrain.selection = this.selection ? { ...this.selection } : null;
    }
    this._fullRefresh();
    this.markDirty?.();
  }

  /* ─── Zoom ───────────────────────────────────────────────────────── */

  _adjustZoom(factor) {
    this.zoom = Math.max(0.00390625, Math.min(8, this.zoom * factor));
    this._resizeCanvas();
    this._renderMap();
    this._setStatus(`Zoom: ${Math.round(this.zoom * 100)}%`);
  }

  _fitView() {
    const wrap = this._canvas?.closest('.tilemap-canvas-wrap');
    if (!wrap || !this.mapData) return;
    const worldWidth = this._terrainPreview?.mapWidth || this.mapData.map.width;
    const worldHeight = this._terrainPreview?.mapHeight || this.mapData.map.height;
    const zw = wrap.clientWidth  / (worldWidth  * this.mapData.map.tileWidth);
    const zh = wrap.clientHeight / (worldHeight * this.mapData.map.tileHeight);
    this.zoom = Math.max(0.00390625, Math.min(4, zw, zh));
    wrap.scrollLeft = 0;
    wrap.scrollTop = 0;
    this._resizeCanvas();
    this._renderMap();
  }

  /* ─── Undo / Redo ────────────────────────────────────────────────── */

  _pushUndo() {
    this._pushUndoSnapshot(JSON.stringify(this.mapData.toJSON()));
  }

  _pushUndoSnapshot(snapshot) {
    if (!snapshot) return;
    this._commandHistory.pushSnapshot(snapshot);
  }

  _undo() {
    const result = this._commandHistory.undo(this.mapData);
    if (!result) return;
    this.mapData = result.state;
    this.selection = this.mapData.terrain.selection ? { ...this.mapData.terrain.selection } : null;
    this._terrainPreview = null;
    this._syncPreviewToolbar();
    this._fullRefresh();
    this.markDirty?.();
  }

  _redo() {
    const result = this._commandHistory.redo(this.mapData);
    if (!result) return;
    this.mapData = result.state;
    this.selection = this.mapData.terrain.selection ? { ...this.mapData.terrain.selection } : null;
    this._terrainPreview = null;
    this._syncPreviewToolbar();
    this._fullRefresh();
    this.markDirty?.();
  }

  /* ─── Keyboard shortcuts ─────────────────────────────────────────── */

  _bindKeyboard() {
    this._keyHandler = (e) => {
      if (!this.isActiveEditor?.()) return;
      if (e.ctrlKey && e.key === 'z') { e.preventDefault(); this._undo(); return; }
      if (e.ctrlKey && e.key === 'y') { e.preventDefault(); this._redo(); return; }
      if (!e.ctrlKey && !e.altKey && !e.metaKey) {
        if (e.key === 'p') this._selectTool('paint');
        if (e.key === 'e') this._selectTool('erase');
        if (e.key === 'f') this._selectTool('fill');
        if (e.key === 's') this._selectTool('select');
        if (e.key === 't') this._selectTool('terrain-paint');
      }
    };
    document.addEventListener('keydown', this._keyHandler);
  }

  destroy() {
    this._terrainGenerationClient?.cancel();
    if (this._keyHandler) document.removeEventListener('keydown', this._keyHandler);
    super.destroy();
  }

  /* ─── TMX import (lazy) ──────────────────────────────────────────── */

  async _importTmx(tmxText) {
    await this._ensureTmxImporter();
    if (typeof TMXImporter === 'undefined') { this._setStatus('TMX importer unavailable'); return; }
    try {
      const parsed = TMXImporter.parse(tmxText);
      this.mapData  = TilemapData.fromJSON(parsed);
      this._syncPersistentEditorState();
      this._setStatus('TMX imported — add tilesets via "+ Tileset from Project"');
    } catch (e) {
      this._setStatus(`TMX parse error: ${e.message}`);
    }
  }

  _ensureTmxImporter() {
    if (typeof TMXImporter !== 'undefined') return Promise.resolve();
    return new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = 'scripts/tilemap-importer.js?v=1';
      s.onload  = resolve;
      s.onerror = resolve;
      document.head.appendChild(s);
    });
  }

  /* ─── Level import (TMX & PNG) ──────────────────────────────────── */

  async _promptImportLevels() {
    const options = [
      { label: 'Tiled Map (.tmx)', value: 'tmx' },
      { label: 'PNG Image', value: 'png' },
    ];

    let chosen = null;
    if (window.ModalUtils?.showSelectionList) {
      chosen = await window.ModalUtils.showSelectionList(
        'Import Levels',
        'Choose import format:',
        options,
        { confirmText: 'Continue', cancelText: 'Cancel' }
      );
    } else {
      const idx = parseInt(window.prompt(
        'Pick import format:\n' + options.map((o, i) => `${i}: ${o.label}`).join('\n'), '0'
      ), 10);
      if (!isNaN(idx) && options[idx]) chosen = options[idx].value;
    }

    if (!chosen) return;

    if (chosen === 'tmx')  { await this._importLevelsTMX(); }
    else if (chosen === 'png') { await this._importLevelsPNG(); }
  }

  async _importLevelsTMX() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.tmx,text/plain,application/xml';
      input.onchange = async (e) => {
        const file = e.target.files?.[0];
        if (!file) { resolve(); return; }

        this._setStatus(`Importing TMX: ${file.name}…`);
        try {
          const text = await file.text();
          await this._importTmx(text);
          this._fullRefresh();
          this._setStatus(`TMX imported: ${file.name}`);
        } catch (err) {
          this._setStatus(`Error importing TMX: ${err.message}`);
          console.error('TMX import error:', err);
        } finally {
          resolve();
        }
      };
      input.click();
    });
  }

  async _importLevelsPNG() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/png,image/jpeg,image/gif,image/bmp,image/webp';

      input.onchange = (e) => {
        const file = e.target.files?.[0];
        if (!file) { resolve(); return; }

        const tileSizeStr = window.prompt(
          'Enter tile size (format: WxH, e.g., 16x16)',
          '16x16'
        );
        if (!tileSizeStr) { resolve(); return; }

        const [tw, th] = tileSizeStr.split('x').map(s => parseInt(s.trim(), 10));
        if (!Number.isInteger(tw) || !Number.isInteger(th) || tw <= 0 || th <= 0) {
          this._setStatus('Invalid tile size');
          resolve();
          return;
        }

        this._setStatus(`Analyzing PNG: ${file.name}…`);
        this._showProgressBar();
        const url = URL.createObjectURL(file);

        this._analyzePngAsLevel(url, tw, th, file.name).then(() => {
          this._hideProgressBar();
          this.markDirty();
          this._fullRefresh();
          this._setStatus(`PNG imported: ${file.name}`);
          resolve();
        }).catch(err => {
          this._hideProgressBar();
          this._setStatus(`Error importing PNG: ${err.message}`);
          console.error('[TilemapEditor] PNG import error:', err);
          resolve();
        });
      };

      input.click();
    });
  }

  async _analyzePngAsLevel(imageUrl, tileWidth, tileHeight, fileName) {
    return new Promise((resolve, reject) => {
      const img = new Image();

      img.onload = async () => {
        try {
          const imageCanvas = document.createElement('canvas');
          imageCanvas.width = img.width;
          imageCanvas.height = img.height;
          const imageCtx = imageCanvas.getContext('2d');
          imageCtx.drawImage(img, 0, 0);

          const tilesWide = Math.floor(img.width / tileWidth);
          const tilesTall = Math.floor(img.height / tileHeight);
          const totalTiles = tilesWide * tilesTall;

          // Extract unique tiles from the image
          const uniqueTiles = []; // Array of { canvas, pixels }
          const tileMap = new Map(); // Map<pixelHash, gid>
          const layerData = new Array(totalTiles).fill(0);

          // Process tiles in chunks to allow progress updates
          const chunkSize = 32;
          for (let startIdx = 0; startIdx < totalTiles; startIdx += chunkSize) {
            const endIdx = Math.min(startIdx + chunkSize, totalTiles);
            
            for (let idx = startIdx; idx < endIdx; idx++) {
              const ty = Math.floor(idx / tilesWide);
              const tx = idx % tilesWide;

              // Extract tile at (tx, ty)
              const tileCanvas = document.createElement('canvas');
              tileCanvas.width = tileWidth;
              tileCanvas.height = tileHeight;
              const tileCtx = tileCanvas.getContext('2d');
              tileCtx.drawImage(
                imageCanvas,
                tx * tileWidth,
                ty * tileHeight,
                tileWidth,
                tileHeight,
                0,
                0,
                tileWidth,
                tileHeight
              );

              // Get pixel data as hash for comparison
              const tileImageData = tileCtx.getImageData(0, 0, tileWidth, tileHeight);
              const pixelHash = this._hashPixels(tileImageData.data);

              // Check if we've seen this tile
              let gid = tileMap.get(pixelHash);
              if (gid === undefined) {
                gid = uniqueTiles.length + 1; // GID starts at 1
                uniqueTiles.push({
                  canvas: tileCanvas,
                  pixelHash,
                });
                tileMap.set(pixelHash, gid);
              }

              layerData[idx] = gid;
            }

            // Yield to UI thread and update progress
            this._updateProgressBar(endIdx / totalTiles);
            await new Promise(r => setTimeout(r, 0));
          }

          // Build tileset canvas by combining all unique tiles
          this._updateProgressBar(0.9); // Show almost done
          const tilesetCanvas = document.createElement('canvas');
          tilesetCanvas.width = tileWidth * uniqueTiles.length;
          tilesetCanvas.height = tileHeight;
          const tilesetCtx = tilesetCanvas.getContext('2d');

          uniqueTiles.forEach((tile, idx) => {
            tilesetCtx.drawImage(tile.canvas, idx * tileWidth, 0);
          });

          // Add to current map data
          const firstGid = Math.max(
            ...Array.from(this.mapData.tilesets).map(ts => (ts.firstGid || 0) + 1),
            1
          );

          // Convert tileset canvas to PNG blob and save via texture pipeline
          const pngBlob = await new Promise(resolve => tilesetCanvas.toBlob(resolve, 'image/png'));
          const timestamp = Date.now();

          // Save PNG + create .texture metadata file
          const textureResult = await this._saveTilesetAsTexture(pngBlob, timestamp, tileWidth, tileHeight);
          if (!textureResult) {
            throw new Error('Failed to save tileset as texture');
          }

          this.mapData.tilesets.push({
            firstGid,
            name: `Import_${timestamp}`,
            tileWidth,
            tileHeight,
            tileCount: uniqueTiles.length,
            columns: uniqueTiles.length,
            image: {
              source: textureResult.texturePath,  // Reference the .texture file, not PNG
              width: tilesetCanvas.width,
              height: tilesetCanvas.height,
            },
          });

          // Cache the tileset canvas for rendering
          this._loadedTilesets.set(firstGid, {
            canvas: tilesetCanvas,
            tileset: this.mapData.tilesets[this.mapData.tilesets.length - 1],
          });

          // Offset layer GIDs to match tileset's firstGid
          // Local tile IDs are 1-N, but need to be absolute GIDs starting at firstGid
          const gidOffset = firstGid - 1;
          for (let i = 0; i < layerData.length; i++) {
            if (layerData[i] > 0) {
              layerData[i] += gidOffset;
            }
          }

          // Create new layer at PNG dimensions (don't resize to map size)
          const newLayer = {
            name: fileName.replace(/\.[^.]+$/, ''),
            width: tilesWide,
            height: tilesTall,
            visible: true,
            opacity: 1,
            data: layerData,
          };

          this._setStatus(`PNG imported as layer: ${fileName} (${tilesWide}×${tilesTall})`);

          this.mapData.layers.push(newLayer);

          this.currentLayer = this.mapData.layers.length - 1;  // Switch to new layer

          this._rebuildLayerTabs();
          this._rebuildTilePalette();
          this._renderMap();
          this._updateProgressBar(1.0);

          resolve();
        } catch (e) {
          reject(e);
        }
      };
      
      img.onerror = () => {
        reject(new Error('Failed to load PNG image'));
      };
      
      img.onabort = () => {
        reject(new Error('PNG image load aborted'));
      };
      
      img.src = imageUrl;
    });
  }

  _hashPixels(pixelData) {
    let result = '';
    for (let index = 0; index < pixelData.length; index += 8192) {
      result += btoa(String.fromCharCode(...pixelData.subarray(index, Math.min(index + 8192, pixelData.length))));
    }
    return result;
  }

  /* ─── Texture file creation (PNG → .texture metadata) ───────────── */

  async _saveTilesetAsTexture(pngBlob, timestamp, tileWidth, tileHeight) {
    // Save PNG file and create .texture metadata
    try {
      const fm = window.serviceContainer?.get?.('fileManager') || window.fileManager;
      if (!fm || !fm.saveFile) {
        console.error('[TilemapEditor] FileManager not available:', { fm: !!fm, saveFile: fm?.saveFile });
        alert('ERROR: FileManager not available - cannot save tileset PNG');
        throw new Error('FileManager unavailable');
      }

      const pngFileName = `tileset_${timestamp}.png`;
      const pngPath = `Sources/Images/${pngFileName}`;
      const arrayBuffer = await pngBlob.arrayBuffer();
      
      console.log('[TilemapEditor] Saving PNG:', { pngPath, size: arrayBuffer.byteLength });
      await fm.saveFile(pngPath, arrayBuffer);
      console.log('[TilemapEditor] PNG saved successfully');

      // Create .texture metadata file
      const textureName = `tileset_${timestamp}`;
      const textureMetadata = {
        version: 1,
        sourceImagePath: pngPath,
        outputPixelFormat: 'd2_mode_i8',
        paletteOffset: 0,
        useColorKey: true,
        colorKey: '#ff00ff',
        compressionType: 'none',
        tileWidth,
        tileHeight,
      };

      const texturePath = `Sources/Images/${textureName}.texture`;
      const textureJson = JSON.stringify(textureMetadata, null, 2);
      
      console.log('[TilemapEditor] Saving texture metadata:', { texturePath, metadata: textureMetadata });
      await fm.saveFile(texturePath, textureJson);
      console.log('[TilemapEditor] Texture file saved successfully');

      // Refresh project explorer to show new files
      const explorer = window.gameEmulator?.projectExplorer || window.serviceContainer?.get?.('projectExplorer');
      if (explorer?.refresh) {
        console.log('[TilemapEditor] Refreshing project explorer');
        explorer.refresh();
      }

      return { texturePath, pngPath, textureName };
    } catch (err) {
      console.error('[TilemapEditor] Error saving tileset:', err);
      alert(`Error saving tileset: ${err.message}`);
      throw err;
    }
  }

  /* ─── Progress bar ──────────────────────────────────────────────── */

  _showProgressBar() {
    if (this._progressBarEl) return; // Already showing
    this._progressBarEl = document.createElement('div');
    this._progressBarEl.className = 'tilemap-progress-overlay';
    this._progressBarEl.innerHTML = `
      <div class="tilemap-progress-box">
        <div class="tilemap-progress-label">Processing…</div>
        <div class="tilemap-progress-bar">
          <div class="tilemap-progress-fill" style="width: 0%"></div>
        </div>
        <div class="tilemap-progress-percent">0%</div>
      </div>
    `;
    document.body.appendChild(this._progressBarEl);
  }

  _hideProgressBar() {
    if (this._progressBarEl) {
      this._progressBarEl.remove();
      this._progressBarEl = null;
    }
  }

  _updateProgressBar(fraction) {
    if (!this._progressBarEl) return;
    const percent = Math.round(fraction * 100);
    const fill = this._progressBarEl.querySelector('.tilemap-progress-fill');
    const label = this._progressBarEl.querySelector('.tilemap-progress-percent');
    if (fill) fill.style.width = percent + '%';
    if (label) label.textContent = percent + '%';
  }

  /* ─── Status ─────────────────────────────────────────────────────── */

  _setStatus(msg) {
    if (this._statusEl) this._statusEl.textContent = msg;
  }

  /* ─── EditorBase overrides ───────────────────────────────────────── */

  getContent() {
    return JSON.stringify(this.mapData?.toJSON() ?? new TilemapData().toJSON(), null, 2);
  }

  isModified() {
    if (this.isNewResource && !this.isDirty) return false;
    return super.isModified();
  }

  /* ─── Static interface ───────────────────────────────────────────── */

  static getFileExtensions() { return ['.tilemap', '.tmj']; }
  static getFileExtension()  { return '.tilemap'; }
  static getDisplayName()    { return 'Tilemap Editor'; }
  static getIcon()           { return '🗺️'; }
  static getPriority()       { return 8; }
  static canCreate = true;
  static getDefaultFolder()  { return 'Sources/Maps'; }
  static getCreateIcon() { return '🗺️'; }
  static getCreateLabel() { return 'Tilemap'; }

  static createNew() {
    return JSON.stringify(new TilemapData().toJSON(), null, 2);
  }
}

try {
  TilemapEditor.registerComponent();
} catch (err) {
  console.error('[TilemapEditor] registerComponent() failed:', err);
}

window.TilemapEditor = TilemapEditor;
