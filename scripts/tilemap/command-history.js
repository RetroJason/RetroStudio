const TilemapCommandHistory = (() => {
  function cloneValue(value) {
    if (value === undefined || value === null || typeof value !== 'object') return value;
    return Array.isArray(value) ? value.map(cloneValue) : { ...value };
  }

  class CommandHistory {
    constructor(options = {}) {
      this.maxEntries = Math.max(1, Number(options.maxEntries) || 50);
      this.serialize = options.serialize || (state => JSON.stringify(state));
      this.deserialize = options.deserialize || (snapshot => JSON.parse(snapshot));
      this.undoStack = [];
      this.redoStack = [];
      this.transaction = null;
    }

    begin(label = 'Edit') {
      if (this.transaction) throw new Error(`Cannot begin '${label}' while '${this.transaction.label}' is active`);
      this.transaction = { type: 'diff', label, changes: new Map() };
    }

    record(path, index, before, after) {
      if (!this.transaction) throw new Error('Cannot record a change outside a command transaction');
      if (Object.is(before, after)) return false;
      const key = `${path}::${index === null ? 'value' : index}`;
      const existing = this.transaction.changes.get(key);
      if (existing) {
        existing.after = cloneValue(after);
        if (Object.is(existing.before, existing.after)) this.transaction.changes.delete(key);
      } else {
        this.transaction.changes.set(key, {
          path,
          index,
          before: cloneValue(before),
          after: cloneValue(after),
        });
      }
      return true;
    }

    recordArray(path, before, after) {
      if (!this.transaction) throw new Error('Cannot record an array replacement outside a command transaction');
      if (before === after) return false;
      const key = `${path}::array`;
      this.transaction.changes.set(key, {
        path,
        index: null,
        before,
        after,
        replaceArray: true,
      });
      return true;
    }

    commit() {
      const transaction = this.transaction;
      this.transaction = null;
      if (!transaction || transaction.changes.size === 0) return false;
      this._push({
        type: 'diff',
        label: transaction.label,
        changes: [...transaction.changes.values()],
      });
      return true;
    }

    cancel() {
      this.transaction = null;
    }

    pushSnapshot(snapshot, label = 'Edit') {
      if (!snapshot) return false;
      this._push({ type: 'snapshot', label, snapshot });
      return true;
    }

    undo(state) {
      const command = this.undoStack.pop();
      if (!command) return null;
      if (command.type === 'snapshot') {
        const restored = this.deserialize(command.snapshot);
        this.redoStack.push({
          type: 'snapshot',
          label: command.label,
          snapshot: this.serialize(state),
        });
        return { state: restored, command };
      }
      this._applyDiff(state, command.changes, 'before');
      this.redoStack.push(command);
      return { state, command };
    }

    redo(state) {
      const command = this.redoStack.pop();
      if (!command) return null;
      if (command.type === 'snapshot') {
        const restored = this.deserialize(command.snapshot);
        this.undoStack.push({
          type: 'snapshot',
          label: command.label,
          snapshot: this.serialize(state),
        });
        return { state: restored, command };
      }
      this._applyDiff(state, command.changes, 'after');
      this.undoStack.push(command);
      return { state, command };
    }

    reset() {
      this.undoStack.length = 0;
      this.redoStack.length = 0;
      this.transaction = null;
    }

    _push(command) {
      this.undoStack.push(command);
      this.redoStack.length = 0;
      if (this.undoStack.length > this.maxEntries) {
        this.undoStack.splice(0, this.undoStack.length - this.maxEntries);
      }
    }

    _resolveTarget(state, path) {
      const parts = path.split('.');
      let target = state;
      for (let index = 0; index < parts.length - 1; index++) {
        target = target?.[parts[index]];
      }
      return { object: target, key: parts[parts.length - 1] };
    }

    _applyDiff(state, changes, direction) {
      for (const change of changes) {
        const { object, key } = this._resolveTarget(state, change.path);
        const target = object?.[key];
        if (change.replaceArray) {
          object[key] = change[direction];
        } else if (change.index === null) {
          object[key] = cloneValue(change[direction]);
        } else if (Array.isArray(target) || ArrayBuffer.isView(target)) {
          target[change.index] = cloneValue(change[direction]);
        } else {
          throw new Error(`Cannot apply history change to '${change.path}'`);
        }
      }
    }
  }

  return { CommandHistory };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = TilemapCommandHistory;
}

if (typeof window !== 'undefined') {
  window.TilemapCommandHistory = TilemapCommandHistory;
}
