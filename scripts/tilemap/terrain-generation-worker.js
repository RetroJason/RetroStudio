self.importScripts('./terrain-generator.js?v=5');

let activeJob = null;

function postProgress(jobId, stage, progress, message) {
  self.postMessage({ type: 'progress', jobId, stage, progress, message });
}

function validateResult(result, job) {
  if (!result || !Number.isInteger(result.width) || !Number.isInteger(result.height)) {
    throw new Error('Terrain generator returned invalid dimensions');
  }
  if (!Array.isArray(result.cells) || result.cells.length !== result.width * result.height) {
    throw new Error('Terrain generator returned an incomplete cell grid');
  }
  return {
    ...result,
    data: result.cells,
    jobId: job.id,
    recipe: { ...result.recipe },
  };
}

self.onmessage = (event) => {
  const message = event.data || {};
  if (message.type === 'cancel') {
    if (activeJob?.id === message.jobId) activeJob = null;
    return;
  }
  if (message.type !== 'start') return;
  const job = {
    id: String(message.jobId),
    operation: message.operation,
    options: { ...(message.options || {}) },
  };
  activeJob = job;
  try {
    postProgress(job.id, 'fields', 0.08, 'Building continental fields…');
    let generated;
    if (job.operation === 'continent') {
      generated = self.TerrainGenerator.generateOverworldContinent(job.options);
      postProgress(job.id, 'weather', 0.48, 'Applying weather and drainage…');
    } else if (job.operation === 'refine') {
      generated = self.TerrainGenerator.refineOverworld(job.options);
      postProgress(job.id, 'detail', 0.58, 'Expanding terrain detail…');
    } else {
      throw new Error(`Unknown terrain generation operation '${job.operation}'`);
    }
    if (!activeJob || activeJob.id !== job.id) return;
    postProgress(job.id, 'classify', 0.88, 'Classifying terrain…');
    const result = validateResult(generated, job);
    postProgress(job.id, 'complete', 1, 'Preview ready');
    self.postMessage({ type: 'complete', jobId: job.id, operation: job.operation, result });
  } catch (error) {
    self.postMessage({
      type: 'error',
      jobId: job.id,
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    if (activeJob?.id === job.id) activeJob = null;
  }
};
