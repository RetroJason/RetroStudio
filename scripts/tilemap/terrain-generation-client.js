const TerrainGenerationClient = (() => {
  class GenerationClient {
    constructor(options = {}) {
      this.workerUrl = options.workerUrl || 'scripts/tilemap/terrain-generation-worker.js';
      this.worker = null;
      this.currentJob = null;
      this.nextId = 1;
    }

    start(operation, values, callbacks = {}) {
      this.cancel();
      const jobId = `terrain-${Date.now()}-${this.nextId++}`;
      const worker = new Worker(this.workerUrl);
      this.worker = worker;
      this.currentJob = jobId;
      worker.onmessage = (event) => {
        const message = event.data || {};
        if (message.jobId !== jobId || this.currentJob !== jobId) return;
        if (message.type === 'progress') {
          callbacks.onProgress?.(message);
          return;
        }
        if (message.type === 'complete') {
          callbacks.onComplete?.(message.result);
          this._dispose(jobId);
          return;
        }
        if (message.type === 'error') {
          callbacks.onError?.(new Error(message.error || 'Terrain generation failed'));
          this._dispose(jobId);
        }
      };
      worker.onerror = (event) => {
        if (this.currentJob !== jobId) return;
        callbacks.onError?.(new Error(event.message || 'Terrain generation worker failed'));
        this._dispose(jobId);
      };
      worker.postMessage({ type: 'start', jobId, operation, options: values });
      return jobId;
    }

    cancel() {
      if (!this.worker) return;
      try {
        this.worker.postMessage({ type: 'cancel', jobId: this.currentJob });
      } catch (_) {}
      this.worker.terminate();
      this.worker = null;
      this.currentJob = null;
    }

    isRunning() {
      return !!this.worker;
    }

    _dispose(jobId) {
      if (this.currentJob !== jobId) return;
      this.worker?.terminate();
      this.worker = null;
      this.currentJob = null;
    }
  }

  return { GenerationClient };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = TerrainGenerationClient;
}

if (typeof window !== 'undefined') {
  window.TerrainGenerationClient = TerrainGenerationClient;
}
