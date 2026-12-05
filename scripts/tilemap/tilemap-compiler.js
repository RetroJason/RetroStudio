const TilemapCompiler = (() => {
  const PROFILES = Object.freeze({
    'firmware-static': Object.freeze({
      id: 'firmware-static',
      version: 1,
      representation: 'static-raw-gids',
      terrainIntent: 'source-only',
      maximumVisibleLayers: 1,
    }),
  });

  function getProfile(profileId = 'firmware-static') {
    const profile = PROFILES[profileId];
    if (!profile) throw new Error(`Unknown tilemap build profile '${profileId}'`);
    return profile;
  }

  function compile(source, options = {}) {
    if (!source?.map || !Array.isArray(source.layers) || !Array.isArray(source.tilesets)) {
      throw new Error('Tilemap compiler requires map, layers, and tilesets');
    }
    const profile = getProfile(options.profileId || source.buildProfile || 'firmware-static');
    if (profile.id !== 'firmware-static') {
      throw new Error(`Tilemap build profile '${profile.id}' is not implemented`);
    }
    const terrain = source.terrain || {};
    const terrainCells = terrain.data || [];
    const lockedCells = (terrain.locks || []).filter(Boolean).length;
    return {
      profile: { ...profile },
      map: { ...source.map },
      layers: source.layers.map(layer => ({
        ...layer,
        data: Array.from(layer.data || []),
      })),
      tilesets: source.tilesets.map(tileset => ({ ...tileset })),
      sourceIntent: {
        terrain: {
          width: Number(terrain.width || source.map.width),
          height: Number(terrain.height || source.map.height),
          cells: terrainCells,
          locks: terrain.locks || [],
          recipes: Array.from(terrain.recipes || []),
          lod: terrain.lod ? { ...terrain.lod } : null,
          fields: terrain.fields ? {
            width: terrain.fields.width,
            height: terrain.fields.height,
            elevation: terrain.fields.elevation || [],
            moisture: terrain.fields.moisture || [],
            temperature: terrain.fields.temperature || [],
            flow: terrain.fields.flow || [],
            ridge: terrain.fields.ridge || [],
            pass: terrain.fields.pass || [],
            discharge: terrain.fields.discharge || [],
            receiver: terrain.fields.receiver || [],
            channel: terrain.fields.channel || [],
            outlets: terrain.fields.outlets || [],
            riverDistance: terrain.fields.riverDistance || [],
          } : null,
          sites: Array.from(terrain.sites || []),
        },
      },
      report: {
        rawGidCells: source.layers.reduce((sum, layer) => sum + (layer.data?.length || 0), 0),
        terrainCells: terrainCells.filter(Boolean).length,
        lockedCells,
        lodStage: terrain.lod?.stage || null,
        compiledTerrain: false,
      },
    };
  }

  return { PROFILES, getProfile, compile };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = TilemapCompiler;
}

if (typeof window !== 'undefined') {
  window.TilemapCompiler = TilemapCompiler;
}
