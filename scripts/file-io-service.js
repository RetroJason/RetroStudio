// file-io-service.js
// Handles file persistence across different environments

class FileIOService {
  constructor(options = {}) {
    this.storageType = 'indexeddb'; // 'indexeddb', 'localstorage', 'filesystem', 'nodejs'
    this.db = null;
    this.dbName = 'RetroStudioFiles';
    this.dbVersion = 1;
    this.initPromise = null; // Track initialization
    this.clearOnStartup = options.clearOnStartup || false; // Clear IndexedDB on startup
    // Node.js backend: storage paths resolve under this directory (defaults to process.cwd()).
    this.nodeRootDir = options.nodeRootDir || null;
    
    this.initPromise = this.initialize();
  }
  
  async initialize() {
    // Try to determine the best storage method
    if (this.isVsCodeWebview()) {
      this.storageType = 'vscode';
      this.initVsCodeBridge();
      console.log('[FileIOService] Using VS Code workspace storage');
    } else if (this.isNodeEnvironment()) {
      this.storageType = 'nodejs';
      console.log('[FileIOService] Using Node.js filesystem');
    } else if (this.supportsIndexedDB()) {
      this.storageType = 'indexeddb';
      await this.initIndexedDB();
      
      // Clear database on startup if requested
      if (this.clearOnStartup) {
        console.log('[FileIOService] Clearing IndexedDB on startup...');
        const clearedCount = await this.clearAll(true); // Skip ensureReady to avoid circular dependency
        console.log(`[FileIOService] Cleared ${clearedCount ? 'all' : 'no'} files from IndexedDB`);
      }
      
      console.log('[FileIOService] Using IndexedDB');
      // Note: File System Access API may also be available, but we prefer IndexedDB
    } else {
  // Force IndexedDB-only approach; if unavailable, operations will fail loudly
  this.storageType = 'indexeddb';
  console.error('[FileIOService] IndexedDB not supported in this environment');
    }
    
    return this;
  }
  
  // Ensure service is ready before operations
  async ensureReady() {
    if (this.initPromise) {
      await this.initPromise;
    }
    return this;
  }
  
  isNodeEnvironment() {
    return typeof process !== 'undefined' && process.versions && process.versions.node;
  }
  
  supportsFileSystemAccess() {
    return 'showOpenFilePicker' in window && 'showSaveFilePicker' in window;
  }
  
  supportsIndexedDB() {
    return 'indexedDB' in window;
  }
  
  async initIndexedDB() {
    try {
      return new Promise((resolve, reject) => {
        const request = indexedDB.open(this.dbName, this.dbVersion);
        
        request.onerror = () => {
          console.error('[FileIOService] IndexedDB failed');
          this.db = null;
          resolve();
        };
        
        request.onsuccess = () => {
          this.db = request.result;
          console.log('[FileIOService] IndexedDB initialized successfully');
          resolve();
        };
        
        request.onupgradeneeded = (event) => {
          const db = event.target.result;
          
          // Create object store for files
          if (!db.objectStoreNames.contains('files')) {
            const store = db.createObjectStore('files', { keyPath: 'path' });
            store.createIndex('filename', 'filename', { unique: false });
            store.createIndex('directory', 'directory', { unique: false });
          }
        };
      });
    } catch (error) {
      console.error('[FileIOService] IndexedDB initialization failed:', error);
      this.db = null;
    }
  }

  getProjectPaths() {
    return window.ProjectPaths || null;
  }

  normalizeManagedPath(path) {
    if (typeof path !== 'string' || path.length === 0) {
      return path;
    }

    const projectPaths = this.getProjectPaths();
    if (projectPaths && typeof projectPaths.normalizeStoragePath === 'function') {
      return projectPaths.normalizeStoragePath(path);
    }

    return String(path).replace(/\\/g, '/');
  }

  resolveListScope(directoryPath = '') {
    const projectPaths = this.getProjectPaths();
    if (!projectPaths) {
      return directoryPath;
    }

    if (typeof directoryPath === 'string' && directoryPath.length > 0) {
      return this.normalizeManagedPath(directoryPath);
    }

    const projectName = projectPaths.getFocusedProjectName?.();
    return projectName || directoryPath;
  }
  
  // Save file content to persistent storage
  async saveFile(path, content, metadata = {}) {
    const normalizedPath = this.normalizeManagedPath(path);
    console.log(`[FileIOService] saveFile called:`);
    console.log(`[FileIOService] - Path: ${normalizedPath}`);
    console.log(`[FileIOService] - Content type: ${typeof content}`);
    console.log(`[FileIOService] - Content length: ${content.length}`);
    
    // Safe preview generation for different content types
    let preview = '';
    if (typeof content === 'string') {
      preview = content.substring(0, 100) + '...';
    } else if (content instanceof ArrayBuffer) {
      const view = new Uint8Array(content);
      preview = `ArrayBuffer[${content.byteLength}] first bytes: ${Array.from(view.slice(0, 10)).join(' ')}...`;
    } else if (content instanceof Uint8Array) {
      preview = `Uint8Array[${content.length}] first bytes: ${Array.from(content.slice(0, 10)).join(' ')}...`;
    } else {
      preview = `${typeof content} content`;
    }
    console.log(`[FileIOService] - Content preview: ${preview}`);
    console.log(`[FileIOService] - Metadata:`, metadata);
    
    // Handle binary data conversion for storage
    let processedContent = content;
    let isBinaryData = false;

    // Only encode as base64 if content is actually binary types (ArrayBuffer/Uint8Array)
    // Editors are responsible for providing content in the correct format
    
    // Helper to safely convert binary to base64 without blowing the call stack
    const toBase64 = (bufOrBytes) => {
      const bytes = bufOrBytes instanceof Uint8Array ? bufOrBytes : new Uint8Array(bufOrBytes);
      const chunkSize = 0x8000; // 32KB chunks to avoid argument limits
      let binary = '';
      for (let i = 0; i < bytes.length; i += chunkSize) {
        const end = Math.min(i + chunkSize, bytes.length);
        // Build chunk string without spread/apply to avoid stack overflow
        let chunkStr = '';
        for (let j = i; j < end; j++) {
          chunkStr += String.fromCharCode(bytes[j]);
        }
        binary += chunkStr;
      }
      return btoa(binary);
    };

    try {
      // Only encode truly binary content types
      if (content instanceof ArrayBuffer) {
        processedContent = toBase64(content);
        isBinaryData = true;
      } else if (content instanceof Uint8Array) {
        processedContent = toBase64(content);
        isBinaryData = true;
      } else if (metadata.binaryData === true) {
        // Editor explicitly requested binary encoding
        if (typeof content === 'string') {
          processedContent = btoa(content);
          isBinaryData = true;
        }
      }
    } catch (e) {
      console.error('[FileIOService] Failed to encode binary content, aborting save for path:', path, e);
      throw e;
    }
    
    const fileData = {
      path: normalizedPath,
      filename: normalizedPath.split('/').pop(),
      directory: normalizedPath.includes('/') ? normalizedPath.substring(0, normalizedPath.lastIndexOf('/')) : '',
      fileContent: processedContent,  // Use fileContent instead of content
      lastModified: Date.now(),
      size: content instanceof ArrayBuffer ? content.byteLength : 
            typeof content === 'string' ? content.length :
            new Blob([content]).size,
      binaryData: isBinaryData,
      ...metadata
    };
    
    console.log(`[FileIOService] Final fileData being stored:`);
    console.log(`[FileIOService] - processedContent type: ${typeof processedContent}`);
    console.log(`[FileIOService] - processedContent length: ${processedContent.length}`);
    console.log(`[FileIOService] - processedContent preview: ${processedContent.substring(0, 100)}...`);
    console.log(`[FileIOService] - isBinaryData: ${isBinaryData}`);
    console.log(`[FileIOService] - fileData.binaryData: ${fileData.binaryData}`);
    
    try {
      // Ensure the service is ready
      await this.ensureReady();
      
      switch (this.storageType) {
        case 'indexeddb':
          return await this.saveToIndexedDB(fileData);
        case 'vscode':
          return await this.saveToVsCode(fileData);
        case 'nodejs':
          return await this.saveToNodeFS(fileData);
        default:
          throw new Error('Unsupported storage type');
      }
    } catch (error) {
      console.error('[FileIOService] Save failed:', error);
      throw error;
    }
  }
  
  // Load file content from persistent storage
  async loadFile(path) {
    const normalizedPath = this.normalizeManagedPath(path);
    try {
      // Ensure the service is ready
      await this.ensureReady();
      
      switch (this.storageType) {
        case 'indexeddb':
          return await this.loadFromIndexedDB(normalizedPath);
        case 'vscode':
          return await this.loadFromVsCode(normalizedPath);
        case 'nodejs':
          return await this.loadFromNodeFS(normalizedPath);
        default:
          throw new Error('Unsupported storage type');
      }
    } catch (error) {
      console.error('[FileIOService] Load failed:', error);
      return null;
    }
  }
  
  // IndexedDB implementation
  async saveToIndexedDB(fileData) {
    if (!this.db) {
  throw new Error('IndexedDB not ready');
    }
    
    return new Promise((resolve, reject) => {
      try {
        const transaction = this.db.transaction(['files'], 'readwrite');
        const store = transaction.objectStore('files');
        const request = store.put(fileData);
        
  request.onsuccess = () => {
          console.log(`[FileIOService] Saved to IndexedDB: ${fileData.path}`);
          resolve(fileData);
        };
  request.onerror = () => reject(request.error);
        
  transaction.onerror = () => reject(transaction.error);
      } catch (error) {
  reject(error);
      }
    });
  }
  
  async loadFromIndexedDB(path) {
    if (!this.db) {
  throw new Error('IndexedDB not ready');
    }
    
    return new Promise((resolve, reject) => {
      try {
        // Validate the path parameter
        if (!path || typeof path !== 'string') {
          console.error('[FileIOService] Invalid path for IndexedDB get:', typeof path, path);
          reject(new Error(`Invalid path: ${path}`));
          return;
        }
        
        const transaction = this.db.transaction(['files'], 'readonly');
        const store = transaction.objectStore('files');
        const request = store.get(path);
        
        request.onsuccess = () => {
          const result = request.result;
          if (result) {
            const fileContentType = typeof result.fileContent;
            const fileContentLength = typeof result.fileContent === 'string'
              ? result.fileContent.length
              : (result.fileContent instanceof ArrayBuffer
                ? result.fileContent.byteLength
                : (ArrayBuffer.isView(result.fileContent) ? result.fileContent.byteLength : null));
            console.log(`[FileIOService] IndexedDB hit for ${path} (binary=${!!result.binaryData}, type=${fileContentType}${fileContentLength !== null ? `, size=${fileContentLength}` : ''})`);
            
            // Decode base64 to ArrayBuffer if binary
            if (result.binaryData && result.fileContent) {
              try {
                const binaryString = atob(result.fileContent);
                const bytes = new Uint8Array(binaryString.length);
                for (let i = 0; i < binaryString.length; i++) {
                  bytes[i] = binaryString.charCodeAt(i);
                }
                result.content = bytes.buffer;
              } catch (err) {
                console.warn(`[FileIOService] Failed to decode binary data for ${path}:`, err);
                result.content = result.fileContent;
              }
            } else {
              result.content = result.fileContent;
            }
            console.log(`[FileIOService] Loaded from IndexedDB: ${path}`);
            resolve(result);
          } else {
            // Normalize missing record to null
            resolve(null);
          }
        };
  request.onerror = () => reject(request.error);
        
  transaction.onerror = () => reject(transaction.error);
      } catch (error) {
  reject(error);
      }
    });
  }
  
  // localStorage implementation (for simple fallback)
  // Removed localStorage fallbacks for pure IndexedDB approach
  
  // File System Access API implementation
  async saveToFileSystem(fileData) { throw new Error('File System Access not supported'); }
  async loadFromFileSystem(path) { throw new Error('File System Access not supported'); }
  
  // Node.js filesystem implementation (used by the headless CLI build).
  // Records mirror IndexedDB ones: binary files load as { content: ArrayBuffer,
  // fileContent: base64, binaryData: true }, text files as strings.
  getNodeModule(name) {
    if (typeof require === 'function') return require(name);
    if (typeof process !== 'undefined' && typeof process.getBuiltinModule === 'function') {
      return process.getBuiltinModule(name);
    }
    throw new Error('Node.js environment not available');
  }

  resolveNodePath(storagePath) {
    const pathModule = this.getNodeModule('path');
    const root = pathModule.resolve(this.nodeRootDir || process.cwd());
    const fullPath = pathModule.resolve(root, String(storagePath || '').replace(/\\/g, '/').replace(/^\/+/, ''));
    if (fullPath !== root && !fullPath.startsWith(root + pathModule.sep)) {
      throw new Error(`Path escapes the Node storage root: ${storagePath}`);
    }
    return fullPath;
  }

  // Same text/binary split ProjectExplorer.addFileToProject and CopyBuilder use.
  isNodeTextPath(storagePath) {
    const ext = String(storagePath || '').toLowerCase().split('/').pop().split('.').pop();
    return ['lua', 'txt', 'pal', 'sfx', 'p8mus', 'p8', 'sprite', 'json', 'package', 'font', 'texture',
      'frameset', 'tilemap', 'tmj', 'xml', 'csv', 'md', 'ini'].includes(ext);
  }

  async saveToNodeFS(fileData) {
    const fs = this.getNodeModule('fs').promises;
    const pathModule = this.getNodeModule('path');
    const fullPath = this.resolveNodePath(fileData.path);
    await fs.mkdir(pathModule.dirname(fullPath), { recursive: true });

    const stored = fileData.fileContent;
    const bytes = (fileData.binaryData && typeof stored === 'string')
      ? Buffer.from(stored, 'base64')
      : Buffer.from(typeof stored === 'string' ? stored : String(stored ?? ''), 'utf8');
    await fs.writeFile(fullPath, bytes);
    return fileData;
  }
  
  async loadFromNodeFS(path) {
    const fs = this.getNodeModule('fs').promises;
    const fullPath = this.resolveNodePath(path);
    let raw;
    let stats;
    try {
      stats = await fs.stat(fullPath);
      if (!stats.isFile()) return null;
      raw = await fs.readFile(fullPath);
    } catch (error) {
      if (error.code === 'ENOENT') {
        return null;
      }
      throw error;
    }

    const isText = this.isNodeTextPath(path);
    let content;
    if (isText) {
      content = raw.toString('utf8');
    } else {
      content = new ArrayBuffer(raw.length);
      new Uint8Array(content).set(raw);
    }
    return {
      path,
      filename: path.split('/').pop(),
      directory: path.includes('/') ? path.substring(0, path.lastIndexOf('/')) : '',
      content,
      fileContent: isText ? content : raw.toString('base64'),
      binaryData: !isText,
      lastModified: stats.mtime.getTime(),
      size: stats.size
    };
  }

  async listFromNodeFS(directoryPath) {
    const fs = this.getNodeModule('fs').promises;
    const pathModule = this.getNodeModule('path');
    const prefix = String(directoryPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const results = [];
    const walk = async (relDir) => {
      let entries;
      try {
        entries = await fs.readdir(this.resolveNodePath(relDir), { withFileTypes: true });
      } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return;
        throw error;
      }
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const entry of entries) {
        const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          await walk(relPath);
        } else if (entry.isFile()) {
          const stats = await fs.stat(pathModule.join(this.resolveNodePath(relDir), entry.name));
          results.push({
            path: relPath,
            filename: entry.name,
            directory: relDir,
            binaryData: !this.isNodeTextPath(relPath),
            lastModified: stats.mtime.getTime(),
            size: stats.size
          });
        }
      }
    };
    await walk(prefix);
    return results;
  }

  async deleteFromNodeFS(path) {
    const fs = this.getNodeModule('fs').promises;
    try {
      await fs.unlink(this.resolveNodePath(path));
      return true;
    } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  }
  
  // List files in a directory
  async listFiles(directoryPath = '') {
    try {
      await this.ensureReady();
      const scopedDirectoryPath = this.resolveListScope(directoryPath);

      switch (this.storageType) {
        case 'indexeddb':
          return await this.listFromIndexedDB(scopedDirectoryPath);
        case 'vscode':
          return await this.listFromVsCode(scopedDirectoryPath);
        case 'nodejs':
          return await this.listFromNodeFS(scopedDirectoryPath);
        default:
          return [];
      }
    } catch (error) {
      console.error('[FileIOService] List files failed:', error);
      return [];
    }
  }
  
  async listFromIndexedDB(directoryPath) {
    // Support exact directory listing and prefix search (case-insensitive)
    const hasDir = typeof directoryPath === 'string' && directoryPath.length > 0;
    const dirLower = hasDir ? directoryPath.toLowerCase() : '';
    const dirBoundary = hasDir ? `${dirLower}/` : '';
    
    return new Promise((resolve, reject) => {
      try {
        const transaction = this.db.transaction(['files'], 'readonly');
        const store = transaction.objectStore('files');
        const results = [];
        const request = store.openCursor();
        
        request.onsuccess = (event) => {
          const cursor = event.target.result;
          if (cursor) {
            const value = cursor.value;
            if (!hasDir) {
              results.push(value);
            } else {
              const path = (value.path || '').toLowerCase();
              const dir = (value.directory || '').toLowerCase();
              if (path === dirLower || dir === dirLower || path.startsWith(dirBoundary)) {
                results.push(value);
              }
            }
            cursor.continue();
          } else {
            resolve(results);
          }
        };
        request.onerror = () => reject(request.error);
      } catch (err) {
        reject(err);
      }
    });
  }
  
  // Removed localStorage listing for pure IndexedDB approach
  
  // Delete a file
  async deleteFile(path) {
    const normalizedPath = this.normalizeManagedPath(path);
    try {
      await this.ensureReady();
      switch (this.storageType) {
        case 'indexeddb':
          return await this.deleteFromIndexedDB(normalizedPath);
        case 'vscode':
          return await this.deleteFromVsCode(normalizedPath);
        case 'nodejs':
          return await this.deleteFromNodeFS(normalizedPath);
        default:
          return false;
      }
    } catch (error) {
      console.error('[FileIOService] Delete failed:', error);
      return false;
    }
  }
  
  async deleteFromIndexedDB(path) {
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(['files'], 'readwrite');
      const store = transaction.objectStore('files');
      const request = store.delete(path);
      
      request.onsuccess = () => resolve(true);
      request.onerror = () => reject(request.error);
    });
  }
  
  // Removed localStorage delete for pure IndexedDB approach

  // Danger: Clear all persisted files in IndexedDB
  async clearAll(skipEnsureReady = false) {
    if (!skipEnsureReady) {
      await this.ensureReady();
    }
    if (!this.db) {
      console.warn('[FileIOService] clearAll called but no database available');
      return 0;
    }
    
    console.log('[FileIOService] Clearing all files from IndexedDB...');
    return new Promise((resolve, reject) => {
      try {
        const tx = this.db.transaction(['files'], 'readwrite');
        const store = tx.objectStore('files');
        const clearReq = store.clear();
        clearReq.onsuccess = () => {
          console.log('[FileIOService] Successfully cleared all files from IndexedDB');
          resolve(1);
        };
        clearReq.onerror = () => {
          console.error('[FileIOService] Error clearing IndexedDB:', clearReq.error);
          reject(clearReq.error);
        };
      } catch (e) {
        console.error('[FileIOService] Exception during clearAll:', e);
        reject(e);
      }
    });
  }

  // Helper functions to get specific file types from specific directories
  
  /**
   * Get all source Lua scripts (excluding compiled game objects)
   */
  async getSourceScripts() {
    await this.ensureReady();
    const allFiles = await this.listFiles();
    
    // Filter for source Lua files - exclude Build and game object directories
    return allFiles.filter(file => {
      const path = file.path || file;
      const lowerPath = path.toLowerCase();
      
      // Include .lua files that are NOT in build directories or game objects
      return lowerPath.endsWith('.lua') && 
             !lowerPath.includes('/build/') && 
             !lowerPath.includes('\\build\\') &&
             !lowerPath.includes('/gameobjects/') &&
             !lowerPath.includes('\\gameobjects\\') &&
             !lowerPath.includes('.sfx/') &&
             !lowerPath.startsWith('build/') &&
             !lowerPath.startsWith('build\\') &&
             !lowerPath.startsWith('gameobjects/') &&
             !lowerPath.startsWith('gameobjects\\');
    });
  }

  /**
   * Get all source palettes (excluding compiled versions)
   */
  async getSourcePalettes() {
    await this.ensureReady();
    const allFiles = await this.listFiles();
    
    return allFiles.filter(file => {
      const path = file.path || file;
      const lowerPath = path.toLowerCase();
      
      // Include .pal files that are NOT in build directories
      return lowerPath.endsWith('.pal') && 
             !lowerPath.includes('/build/') && 
             !lowerPath.includes('\\build\\') &&
             !lowerPath.includes('.sfx/') &&
             !lowerPath.startsWith('build/') &&
             !lowerPath.startsWith('build\\');
    });
  }

  /**
   * Get all source audio files (excluding compiled versions)
   */
  async getSourceAudio() {
    await this.ensureReady();
    const allFiles = await this.listFiles();
    
    const audioExtensions = ['.wav', '.mod', '.xm', '.s3m', '.it', '.mptm'];
    
    return allFiles.filter(file => {
      const path = file.path || file;
      const lowerPath = path.toLowerCase();
      
      // Include audio files that are NOT in build directories
      const hasAudioExt = audioExtensions.some(ext => lowerPath.endsWith(ext));
      return hasAudioExt && 
             !lowerPath.includes('/build/') && 
             !lowerPath.includes('\\build\\') &&
             !lowerPath.includes('.sfx/') &&
             !lowerPath.startsWith('build/') &&
             !lowerPath.startsWith('build\\');
    });
  }

  /**
   * Get all source image files (excluding compiled versions)
   */
  async getSourceImages() {
    await this.ensureReady();
    const allFiles = await this.listFiles();
    
    const imageExtensions = ['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp'];
    
    return allFiles.filter(file => {
      const path = file.path || file;
      const lowerPath = path.toLowerCase();
      
      // Include image files that are NOT in build directories
      const hasImageExt = imageExtensions.some(ext => lowerPath.endsWith(ext));
      return hasImageExt && 
             !lowerPath.includes('/build/') && 
             !lowerPath.includes('\\build\\') &&
             !lowerPath.includes('.sfx/') &&
             !lowerPath.startsWith('build/') &&
             !lowerPath.startsWith('build\\');
    });
  }

  /**
   * Get compiled game object SFX files
   */
  async getGameObjectSfx() {
    await this.ensureReady();
    const allFiles = await this.listFiles();
    
    return allFiles.filter(file => {
      const path = file.path || file;
      const lowerPath = path.toLowerCase();
      
      // Include files from .sfx directories or gameobjects directories
      return (lowerPath.includes('.sfx/') || 
              lowerPath.includes('\\gameobjects\\') ||
              lowerPath.includes('/gameobjects/')) &&
             (lowerPath.endsWith('.wav') || 
              lowerPath.endsWith('.mod') ||
              lowerPath.endsWith('.xm') ||
              lowerPath.endsWith('.s3m') ||
              lowerPath.endsWith('.it'));
    });
  }

  /**
   * Get all build output files
   */
  async getBuildFiles() {
    await this.ensureReady();
    const allFiles = await this.listFiles();
    
    return allFiles.filter(file => {
      const path = file.path || file;
      const lowerPath = path.toLowerCase();
      
      // Include files from build directories
      return lowerPath.includes('/build/') || 
             lowerPath.includes('\\build\\') ||
             lowerPath.startsWith('build/') ||
             lowerPath.startsWith('build\\');
    });
  }

  /**
   * Get files from a specific source directory
   */
  async getSourceDirectory(dirName) {
    await this.ensureReady();
    const allFiles = await this.listFiles();
    
    return allFiles.filter(file => {
      const path = file.path || file;
      const lowerPath = path.toLowerCase();
      const lowerDirName = dirName.toLowerCase();
      
      // Include files from the specified directory that are NOT in build
      return (lowerPath.includes(`/${lowerDirName}/`) || 
              lowerPath.includes(`\\${lowerDirName}\\`) ||
              lowerPath.startsWith(`${lowerDirName}/`) ||
              lowerPath.startsWith(`${lowerDirName}\\`)) &&
             !lowerPath.includes('/build/') && 
             !lowerPath.includes('\\build\\') &&
             !lowerPath.startsWith('build/') &&
             !lowerPath.startsWith('build\\');
    });
  }

  /**
   * Check if a path is a source file (not compiled/build)
   */
  isSourceFile(path) {
    const lowerPath = path.toLowerCase();
    return !lowerPath.includes('/build/') && 
           !lowerPath.includes('\\build\\') &&
           !lowerPath.includes('.sfx/') &&
           !lowerPath.startsWith('build/') &&
           !lowerPath.startsWith('build\\') &&
           !lowerPath.startsWith('gameobjects/') &&
           !lowerPath.startsWith('gameobjects\\');
  }

  /**
   * Check if a path is a build/compiled file
   */
  isBuildFile(path) {
    const lowerPath = path.toLowerCase();
    return lowerPath.includes('/build/') || 
           lowerPath.includes('\\build\\') ||
           lowerPath.includes('.sfx/') ||
           lowerPath.startsWith('build/') ||
           lowerPath.startsWith('build\\') ||
           lowerPath.startsWith('gameobjects/') ||
           lowerPath.startsWith('gameobjects\\');
  }

  // ---- VS Code webview backend (Retrowww/apps/vscode-retrostudio) ----
  // Selected only when the extension injects window.__RETROSTUDIO_VSCODE__.
  // File operations are proxied over postMessage to the extension host, which
  // reads/writes real files in the workspace folder with vscode.workspace.fs.
  isVsCodeWebview() {
    const host = typeof window !== 'undefined' ? window.__RETROSTUDIO_VSCODE__ : null;
    return !!host && host.storage === 'vscode'
      && (!!host.vscodeApi || typeof acquireVsCodeApi === 'function');
  }

  initVsCodeBridge() {
    const host = window.__RETROSTUDIO_VSCODE__;
    // acquireVsCodeApi() may only be called once per webview; share the handle.
    if (!host.vscodeApi) host.vscodeApi = acquireVsCodeApi();
    this.vscodeApi = host.vscodeApi;
    this.vscodePending = new Map();
    this.vscodeNextId = 1;
    // Per-session record of how each path was saved, so reloads round-trip exactly.
    this.vscodeMeta = new Map();
    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (!msg || msg.channel !== 'retrostudio' || typeof msg.replyTo !== 'string') return;
      const pending = this.vscodePending.get(msg.replyTo);
      if (!pending) return;
      this.vscodePending.delete(msg.replyTo);
      if (msg.ok) pending.resolve(msg.result);
      else pending.reject(new Error(msg.error || 'VS Code host request failed'));
    });
  }

  vscodeRequest(op, args = {}) {
    const id = `fio-${this.vscodeNextId++}`;
    return new Promise((resolve, reject) => {
      this.vscodePending.set(id, { resolve, reject });
      this.vscodeApi.postMessage({ channel: 'retrostudio', id, op, ...args });
    });
  }

  // Files saved without a session record are classified by extension, matching
  // ProjectExplorer.addFileToProject's text list.
  isVsCodeTextPath(path) {
    const ext = String(path || '').toLowerCase().split('/').pop().split('.').pop();
    return ['lua', 'txt', 'pal', 'sfx', 'p8mus', 'p8', 'sprite', 'json', 'package', 'font', 'texture',
      'frameset', 'tilemap', 'tmj', 'tmx', 'xml', 'csv', 'md', 'ini'].includes(ext);
  }

  async saveToVsCode(fileData) {
    const stored = fileData.fileContent;
    let encoding = 'utf8';
    let data;
    if (fileData.binaryData && typeof stored === 'string') {
      encoding = 'base64';
      data = stored;
    } else if (typeof stored === 'string') {
      data = stored;
    } else if (typeof Blob !== 'undefined' && stored instanceof Blob) {
      const bytes = new Uint8Array(await stored.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      }
      encoding = 'base64';
      data = btoa(binary);
    } else {
      data = stored && typeof stored === 'object' ? JSON.stringify(stored) : String(stored ?? '');
    }
    await this.vscodeRequest('fs.write', { path: fileData.path, encoding, data });
    this.vscodeMeta.set(fileData.path, { binaryData: encoding === 'base64', builderId: fileData.builderId });
    return fileData;
  }

  async loadFromVsCode(path) {
    if (!path || typeof path !== 'string') {
      throw new Error(`Invalid path: ${path}`);
    }
    const res = await this.vscodeRequest('fs.read', { path });
    if (!res || !res.exists) return null;

    const binaryString = atob(res.base64 || '');
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    const meta = this.vscodeMeta.get(path);
    let isText = meta ? !meta.binaryData : this.isVsCodeTextPath(path);
    let text = null;
    if (isText) {
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch (_) {
        isText = false;
      }
    }
    return {
      ...(meta && meta.builderId ? { builderId: meta.builderId } : {}),
      path,
      filename: path.split('/').pop(),
      directory: path.includes('/') ? path.substring(0, path.lastIndexOf('/')) : '',
      content: isText ? text : bytes.buffer,
      fileContent: isText ? text : (res.base64 || ''),
      binaryData: !isText,
      lastModified: res.mtime || Date.now(),
      size: typeof res.size === 'number' ? res.size : bytes.length
    };
  }

  // Same scoping rules as listFromIndexedDB.
  async listFromVsCode(directoryPath) {
    const res = await this.vscodeRequest('fs.list');
    const hasDir = typeof directoryPath === 'string' && directoryPath.length > 0;
    const dirLower = hasDir ? directoryPath.toLowerCase() : '';
    const dirBoundary = hasDir ? `${dirLower}/` : '';
    const results = [];
    for (const file of (res && res.files) || []) {
      const path = file.path;
      const directory = path.includes('/') ? path.substring(0, path.lastIndexOf('/')) : '';
      const pathLower = path.toLowerCase();
      if (hasDir && !(pathLower === dirLower || directory.toLowerCase() === dirLower || pathLower.startsWith(dirBoundary))) {
        continue;
      }
      const meta = this.vscodeMeta.get(path);
      results.push({
        path,
        filename: path.split('/').pop(),
        directory,
        binaryData: meta ? !!meta.binaryData : !this.isVsCodeTextPath(path),
        ...(meta && meta.builderId ? { builderId: meta.builderId } : {})
      });
    }
    return results;
  }

  async deleteFromVsCode(path) {
    const res = await this.vscodeRequest('fs.delete', { path });
    this.vscodeMeta.delete(path);
    return !!(res && res.deleted);
  }
}

// Create global instance and initialize it
const fileIOService = new FileIOService({ clearOnStartup: false });

// Register with ServiceContainer immediately - before initialization completes
if (!window.serviceContainer) {
  throw new Error('ServiceContainer is not available. Cannot register FileIOService.');
}

if (typeof window.serviceContainer.registerSingleton !== 'function') {
  throw new Error('ServiceContainer.registerSingleton is not available. Service registration failed.');
}

// Register the service immediately so it's available for dependency injection
window.serviceContainer.registerSingleton('fileIOService', fileIOService);
console.log('[FileIOService] Registered with ServiceContainer immediately');

// Also make it available globally
window.fileIOService = fileIOService;

// Handle initialization completion separately
fileIOService.initPromise.then(() => {
  console.log('[FileIOService] Initialization complete and service ready');
}).catch(error => {
  console.error('[FileIOService] Critical initialization failure:', error);
  // Don't provide fallbacks for critical services - let it fail
  throw error;
});
