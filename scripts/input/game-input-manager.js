// game-input-manager.js
// Dedicated input manager for game emulator that captures keyboard input
// without interfering with other controls like Monaco Editor

class GameInputManager {
  constructor() {
    this.isActive = false;
    this.gameCanvas = null;
    this.keyStates = new Map(); // Track current key states
    this.frameKeys = {
      held: 0,      // Keys currently held down (bitmask)
      pressed: 0,   // Keys pressed this frame (bitmask)
      released: 0   // Keys released this frame (bitmask)
    };
    
    // Previous frame state for calculating pressed/released
    this.previousKeys = 0;
    this.touch = { down: false, x: 0, y: 0 };
    this.touchPointerId = null;
    this.touchReleasePending = false;
    
    // Key mappings based on the Lua interface
    this.buttonMap = {
      // Main action buttons
      'KeyZ': 0x0001,     // B button (bit 0)
      'KeyX': 0x0100,     // A button (bit 8) 
      'KeyA': 0x0002,     // Y button (bit 1)
      'KeyS': 0x0200,     // X button (bit 9)
      
      // D-pad
      'ArrowUp': 0x0010,    // Up (bit 4)
      'ArrowDown': 0x0020,  // Down (bit 5)
      'ArrowLeft': 0x0040,  // Left (bit 6)
      'ArrowRight': 0x0080, // Right (bit 7)
      
      // System buttons
      'Enter': 0x0008,      // Start (bit 3)
      'NumpadEnter': 0x0008, // Start (bit 3)
      'Space': 0x0004,      // Select (bit 2)
      'ShiftLeft': 0x0400,  // L shoulder (bit 10)
      'ShiftRight': 0x0800  // R shoulder (bit 11)
    };

    this.virtualButtonMap = {
      b: 0x0001,
      y: 0x0002,
      select: 0x0004,
      start: 0x0008,
      up: 0x0010,
      down: 0x0020,
      left: 0x0040,
      right: 0x0080,
      a: 0x0100,
      x: 0x0200,
      l: 0x0400,
      r: 0x0800
    };
    
    // Reverse mapping for debugging
    this.buttonNames = {
      0x0001: 'B',
      0x0002: 'Y', 
      0x0004: 'Select',
      0x0008: 'Start',
      0x0010: 'Up',
      0x0020: 'Down',
      0x0040: 'Left',
      0x0080: 'Right',
      0x0100: 'A',
      0x0200: 'X',
      0x0400: 'L',
      0x0800: 'R'
    };
    
    // Bound event handlers
    this.boundKeyDown = this.handleKeyDown.bind(this);
    this.boundKeyUp = this.handleKeyUp.bind(this);
    this.boundFocus = this.handleFocus.bind(this);
    this.boundBlur = this.handleBlur.bind(this);
    this.boundClick = this.handleClick.bind(this);
    this.boundPointerDown = this.handlePointerDown.bind(this);
    this.boundPointerMove = this.handlePointerMove.bind(this);
    this.boundPointerUp = this.handlePointerUp.bind(this);
    
    console.log('[GameInputManager] Initialized with button mappings:', this.buttonMap);
  }
  
  /**
   * Initialize input manager and bind to game canvas
   * @param {HTMLCanvasElement} canvas - The game canvas element
   */
  initialize(canvas) {
    if (!canvas) {
      console.error('[GameInputManager] No canvas provided for initialization');
      return false;
    }
    
    this.gameCanvas = canvas;
    this.previousTouchAction = canvas.style.touchAction;
    canvas.style.touchAction = 'none';
    console.log('[GameInputManager] Initializing with canvas:', canvas.id || 'unnamed');
    
    // Make canvas focusable
    if (!canvas.hasAttribute('tabindex')) {
      canvas.setAttribute('tabindex', '0');
    }
    
    // Set up canvas styling for focus indication
    this.setupCanvasStyles(canvas);
    
    // Add event listeners
    this.addEventListeners();
    
    console.log('[GameInputManager] Initialization complete');
    return true;
  }
  
  /**
   * Set up canvas styles for proper focus indication
   */
  setupCanvasStyles(canvas) {
    // Add focus styles if not already present
    if (!document.querySelector('#game-input-styles')) {
      const style = document.createElement('style');
      style.id = 'game-input-styles';
      style.textContent = `
        #game-canvas {
          outline: none; /* Remove default focus outline */
        }
        
        #game-canvas:focus {
          box-shadow: none;
        }
      `;
      document.head.appendChild(style);
    }
  }
  
  /**
   * Add event listeners for input capture
   */
  addEventListeners() {
    if (!this.gameCanvas) return;
    
    // Canvas focus events
    this.gameCanvas.addEventListener('focus', this.boundFocus);
    this.gameCanvas.addEventListener('blur', this.boundBlur);
    this.gameCanvas.addEventListener('click', this.boundClick);
    this.gameCanvas.addEventListener('pointerdown', this.boundPointerDown);
    this.gameCanvas.addEventListener('pointermove', this.boundPointerMove);
    this.gameCanvas.addEventListener('pointerup', this.boundPointerUp);
    this.gameCanvas.addEventListener('pointercancel', this.boundPointerUp);
    this.gameCanvas.addEventListener('lostpointercapture', this.boundPointerUp);
    
    // Key events on window in the capture phase so editor/UI handlers do not
    // consume game input before the emulator sees it.
    window.addEventListener('keydown', this.boundKeyDown, true);
    window.addEventListener('keyup', this.boundKeyUp, true);

    this.setCaptureActive(this.isCanvasFocused());
    
    console.log('[GameInputManager] Event listeners added');
  }
  
  /**
   * Remove event listeners
   */
  removeEventListeners() {
    if (this.gameCanvas) {
      this.gameCanvas.removeEventListener('focus', this.boundFocus);
      this.gameCanvas.removeEventListener('blur', this.boundBlur);
      this.gameCanvas.removeEventListener('click', this.boundClick);
      this.gameCanvas.removeEventListener('pointerdown', this.boundPointerDown);
      this.gameCanvas.removeEventListener('pointermove', this.boundPointerMove);
      this.gameCanvas.removeEventListener('pointerup', this.boundPointerUp);
      this.gameCanvas.removeEventListener('pointercancel', this.boundPointerUp);
      this.gameCanvas.removeEventListener('lostpointercapture', this.boundPointerUp);
    }
    
    window.removeEventListener('keydown', this.boundKeyDown, true);
    window.removeEventListener('keyup', this.boundKeyUp, true);
    
    console.log('[GameInputManager] Event listeners removed');
  }

  isCanvasFocused() {
    return !!this.gameCanvas && document.activeElement === this.gameCanvas;
  }

  setCaptureActive(isActive, options = {}) {
    const clearKeys = options.clearKeys === true;

    this.isActive = isActive;
    if (!this.gameCanvas) {
      return;
    }

    if (isActive) {
      this.updateInputStatus(true);
      return;
    }

    this.updateInputStatus(false);

    if (clearKeys) {
      this.clearKeyStates();
    }
  }
  
  /**
   * Handle canvas gaining focus
   */
  handleFocus(event) {
    console.log('[GameInputManager] Canvas gained focus - input capture active');
    this.setCaptureActive(true);
  }
  
  /**
   * Handle canvas losing focus
   */
  handleBlur(event) {
    console.log('[GameInputManager] Canvas lost focus - input capture inactive');
    this.setCaptureActive(false, { clearKeys: true });
  }
  
  /**
   * Handle canvas click to focus
   */
  handleClick(event) {
    // Ensure canvas gets focus when clicked
    if (!this.isCanvasFocused()) {
      console.log('[GameInputManager] Canvas clicked - requesting focus');
      this.gameCanvas.focus();
    }
  }

  updateTouchPosition(event) {
    const rect = this.gameCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height || !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
    this.touch.x = Math.max(0, Math.min(this.gameCanvas.width - 1,
      Math.floor((event.clientX - rect.left) * this.gameCanvas.width / rect.width)));
    this.touch.y = Math.max(0, Math.min(this.gameCanvas.height - 1,
      Math.floor((event.clientY - rect.top) * this.gameCanvas.height / rect.height)));
  }

  handlePointerDown(event) {
    if (this.touchPointerId !== null || (event.pointerType === 'mouse' && event.button !== 0)) return;
    if (!this.isCanvasFocused()) this.gameCanvas.focus();
    this.updateTouchPosition(event);
    this.touch.down = true;
    this.touchReleasePending = false;
    this.touchPointerId = event.pointerId;
    this.gameCanvas.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  handlePointerMove(event) {
    if (event.pointerId === this.touchPointerId) this.updateTouchPosition(event);
  }

  handlePointerUp(event) {
    if (event.pointerId !== this.touchPointerId) return;
    this.updateTouchPosition(event);
    this.touchPointerId = null;
    this.touchReleasePending = true;
  }

  getTouch() {
    return { ...this.touch };
  }
  
  /**
   * Handle keydown events
   */
  handleKeyDown(event) {
    if (!this.buttonMap.hasOwnProperty(event.code)) {
      return;
    }

    const isFocused = this.isCanvasFocused();
    if (this.isActive !== isFocused) {
      this.setCaptureActive(isFocused, { clearKeys: !isFocused });
    }

    if (!isFocused) {
      return;
    }
    
    // Prevent default for game keys to avoid browser shortcuts
    event.preventDefault();
    event.stopPropagation();
    
    const button = this.buttonMap[event.code];
    const buttonName = this.buttonNames[button];
    
    // Only process if this key wasn't already held
    if (!this.keyStates.has(event.code)) {
      console.log(`[GameInputManager] Key pressed: ${event.code} -> ${buttonName} (0x${button.toString(16).padStart(4, '0')})`);
      this.keyStates.set(event.code, true);
      
      // Update frame key states
      this.frameKeys.held |= button;
      this.frameKeys.pressed |= button;
    }
  }
  
  /**
   * Handle keyup events
   */
  handleKeyUp(event) {
    if (!this.buttonMap.hasOwnProperty(event.code)) {
      return;
    }

    const isFocused = this.isCanvasFocused();
    if (this.isActive !== isFocused) {
      this.setCaptureActive(isFocused, { clearKeys: !isFocused });
    }

    if (!isFocused) {
      return;
    }
    
    event.preventDefault();
    event.stopPropagation();
    
    const button = this.buttonMap[event.code];
    const buttonName = this.buttonNames[button];
    
    // Only process if this key was actually held
    if (this.keyStates.has(event.code)) {
      console.log(`[GameInputManager] Key released: ${event.code} -> ${buttonName} (0x${button.toString(16).padStart(4, '0')})`);
      this.keyStates.delete(event.code);
      
      // Update frame key states
      this.frameKeys.held &= ~button;
      this.frameKeys.released |= button;
    }
  }
  
  /**
   * Update input status display
   */
  updateInputStatus(isActive) {
    const statusElement = document.querySelector('.input-status');
    if (statusElement) {
      // Keep status rendering static to avoid class-based layout side effects.
      statusElement.className = 'input-status';
    }
  }
  
  /**
   * Clear all key states (called when losing focus)
   */
  clearKeyStates() {
    this.keyStates.clear();
    this.frameKeys.held = 0;
    this.frameKeys.pressed = 0;
    this.frameKeys.released = 0;
    this.previousKeys = 0;
    console.log('[GameInputManager] Cleared all key states');
  }

  setVirtualButton(buttonName, isPressed) {
    if (typeof buttonName !== 'string') {
      throw new Error('Virtual button name must be a string.');
    }

    const normalizedButtonName = buttonName.trim().toLowerCase();
    const button = this.virtualButtonMap[normalizedButtonName];
    if (!button) {
      throw new Error(`Unknown virtual game button: ${buttonName}`);
    }

    const virtualKey = `Virtual:${normalizedButtonName}`;
    if (isPressed) {
      if (!this.keyStates.has(virtualKey)) {
        this.keyStates.set(virtualKey, true);
        this.frameKeys.held |= button;
        this.frameKeys.pressed |= button;
      }
      this.setCaptureActive(true);
      return;
    }

    if (this.keyStates.has(virtualKey)) {
      this.keyStates.delete(virtualKey);
      this.frameKeys.held &= ~button;
      this.frameKeys.released |= button;
    }
  }
  
  /**
   * Show input indicator on canvas
   */
  showInputIndicator() {
    // Input active feedback is now represented only by frame border color.
  }
  
  /**
   * Hide input indicator
   */
  hideInputIndicator() {
    const indicator = document.getElementById('game-input-indicator');
    if (indicator) {
      indicator.remove();
    }
  }
  
  /**
   * Mark the start of a frame.
   * Pressed/released edges stay available until the end of the frame so Lua
   * code can observe one-frame transitions via Input.IsKeyPressed/Released.
   */
  updateFrame() {
    this.previousKeys = this.frameKeys.held;
  }

  /**
   * Finalize a frame after the game update has consumed edge-triggered input.
   */
  endFrame() {
    if (this.touchReleasePending) {
      this.touch.down = false;
      this.touchReleasePending = false;
    }
    this.frameKeys.pressed = 0;
    this.frameKeys.released = 0;
  }
  
  // === PUBLIC API FOR LUA INTERFACE ===
  
  /**
   * Get keys currently held (bit array)
   * Implements: UInt16 Input.GetKeysHeld()
   */
  getKeysHeld() {
    return this.frameKeys.held;
  }
  
  /**
   * Get keys pressed this frame (bit array)
   * Implements: UInt16 Input.GetKeysPressed()
   */
  getKeysPressed() {
    return this.frameKeys.pressed;
  }
  
  /**
   * Get keys released this frame (bit array)
   * Implements: UInt16 Input.GetKeysReleased()
   */
  getKeysReleased() {
    return this.frameKeys.released;
  }
  
  /**
   * Check if a specific key is held
   * Implements: Boolean Input.IsKeyHeld(Keys key)
   */
  isKeyHeld(keyMask) {
    return (this.frameKeys.held & keyMask) !== 0;
  }
  
  /**
   * Check if a specific key was pressed this frame
   * Implements: Boolean Input.IsKeyPressed(Keys key)
   */
  isKeyPressed(keyMask) {
    return (this.frameKeys.pressed & keyMask) !== 0;
  }
  
  /**
   * Check if a specific key was released this frame
   * Implements: Boolean Input.IsKeyReleased(Keys key)
   */
  isKeyReleased(keyMask) {
    return (this.frameKeys.released & keyMask) !== 0;
  }
  
  /**
   * Get debug information about current input state
   */
  getDebugInfo() {
    const heldButtons = [];
    for (const [mask, name] of Object.entries(this.buttonNames)) {
      if (this.frameKeys.held & parseInt(mask)) {
        heldButtons.push(name);
      }
    }
    
    return {
      active: this.isActive,
      keysHeld: `0x${this.frameKeys.held.toString(16).padStart(4, '0')}`,
      keysPressed: `0x${this.frameKeys.pressed.toString(16).padStart(4, '0')}`,
      keysReleased: `0x${this.frameKeys.released.toString(16).padStart(4, '0')}`,
      buttonsHeld: heldButtons.join(', ') || 'none',
      activeKeyStates: Array.from(this.keyStates.keys())
    };
  }
  
  /**
   * Activate input capture (focus the canvas)
   */
  activate() {
    if (this.gameCanvas) {
      this.gameCanvas.focus();
    }
  }
  
  /**
   * Deactivate input capture
   */
  deactivate() {
    if (this.gameCanvas) {
      this.gameCanvas.blur();
    }
  }
  
  /**
   * Cleanup and destroy the input manager
   */
  destroy() {
    this.removeEventListeners();
    this.hideInputIndicator();
    this.clearKeyStates();
    if (this.gameCanvas) this.gameCanvas.style.touchAction = this.previousTouchAction;
    this.touch.down = false;
    this.touchPointerId = null;
    this.touchReleasePending = false;
    this.gameCanvas = null;
    this.isActive = false;
    console.log('[GameInputManager] Destroyed');
  }
}

// Export for use in other modules
window.GameInputManager = GameInputManager;

export default GameInputManager;
