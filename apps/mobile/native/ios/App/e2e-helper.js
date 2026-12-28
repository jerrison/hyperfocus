(() => {
  const pending = new Map();
  let nextId = 1;
  const api = {
    _resolve(id, value) {
      const entry = pending.get(id);
      if (entry) {
        pending.delete(id);
        entry.resolve(value);
      }
    },
    _reject(id, message) {
      const entry = pending.get(id);
      if (entry) {
        pending.delete(id);
        entry.reject(new Error(message));
      }
    },
    call(type, payload) {
      return new Promise((resolve, reject) => {
        const id = String(nextId++);
        pending.set(id, { resolve, reject });
        window.webkit.messageHandlers.superfocusE2E.postMessage(Object.assign({ type, id }, payload || {}));
      });
    },
    screenshot(name) {
      return this.call('screenshot', { name });
    },
    hostScreenshot(name) {
      return this.call('hostScreenshot', { name });
    },
    hostOpenUrl(url) {
      return this.call('hostOpenUrl', { url });
    },
    hostShare(payload) {
      return this.call('hostShare', payload);
    },
    hostAppearance(dark) {
      return this.call('hostAppearance', { dark });
    },
    log(message) {
      return this.call('log', { message: String(message) });
    },
    done(payload) {
      return this.call('done', payload);
    },
  };
  window.__sfE2E = api;
})();
