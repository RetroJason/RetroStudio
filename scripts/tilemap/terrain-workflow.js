const TerrainWorkflow = (() => {
  function normalizeBounds(bounds, width, height) {
    const source = bounds || { x: 0, y: 0, width, height };
    const x1 = Math.max(0, Math.min(width, Math.floor(Number(source.x) || 0)));
    const y1 = Math.max(0, Math.min(height, Math.floor(Number(source.y) || 0)));
    const x2 = Math.max(x1, Math.min(width, Math.ceil(Number(source.x || 0) + Number(source.width || 0))));
    const y2 = Math.max(y1, Math.min(height, Math.ceil(Number(source.y || 0) + Number(source.height || 0))));
    return {
      x: x1,
      y: y1,
      width: Math.max(0, x2 - x1),
      height: Math.max(0, y2 - y1),
    };
  }

  function hashCells(cells) {
    let hash = 0x811c9dc5;
    for (const value of cells) {
      const text = String(value ?? '');
      for (let index = 0; index < text.length; index++) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
      }
      hash ^= 0xff;
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  function createPreview(options) {
    const terrain = options.terrain;
    const bounds = normalizeBounds(options.bounds, terrain.width, terrain.height);
    if (!bounds.width || !bounds.height) throw new Error('Terrain generation bounds must not be empty');
    const generated = options.generator.generate({
      ...options.recipe,
      width: bounds.width,
      height: bounds.height,
    });
    const data = Array.from(terrain.data || []);
    const locks = Array.from(terrain.locks || []);
    const changed = [];
    let protectedCells = 0;
    for (let y = 0; y < bounds.height; y++) {
      for (let x = 0; x < bounds.width; x++) {
        const mapIndex = (bounds.y + y) * terrain.width + bounds.x + x;
        const generatedIndex = y * bounds.width + x;
        if (locks[mapIndex]) {
          protectedCells++;
          continue;
        }
        const after = generated.cells[generatedIndex] || '';
        if (data[mapIndex] === after) continue;
        changed.push({ index: mapIndex, before: data[mapIndex] || '', after });
        data[mapIndex] = after;
      }
    }
    const recipe = {
      ...generated.recipe,
      scope: { ...bounds },
      protectedCells,
      changedCells: changed.length,
      outputHash: hashCells(generated.cells),
    };
    return {
      data,
      bounds,
      changed,
      protectedCells,
      recipe,
    };
  }

  function createLockPreview(locks, bounds, width, height, locked) {
    const selection = normalizeBounds(bounds, width, height);
    const next = Array.from(locks || []);
    const changed = [];
    for (let y = selection.y; y < selection.y + selection.height; y++) {
      for (let x = selection.x; x < selection.x + selection.width; x++) {
        const index = y * width + x;
        const before = !!next[index];
        if (before === !!locked) continue;
        next[index] = !!locked;
        changed.push({ index, before, after: !!locked });
      }
    }
    return { locks: next, changed, bounds: selection };
  }

  function isInBounds(bounds, x, y) {
    return !bounds
      || (x >= bounds.x && x < bounds.x + bounds.width && y >= bounds.y && y < bounds.y + bounds.height);
  }

  return {
    normalizeBounds,
    hashCells,
    createPreview,
    createLockPreview,
    isInBounds,
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = TerrainWorkflow;
}

if (typeof window !== 'undefined') {
  window.TerrainWorkflow = TerrainWorkflow;
}
