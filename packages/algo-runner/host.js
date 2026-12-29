(function () {
  const config = window.__ALGO_RUNNER_CONFIG__ || {};
  const allowedParentOrigins = Array.isArray(config.allowedParentOrigins)
    ? config.allowedParentOrigins
    : [];

  const state = {
    port: null,
    strategies: new Map(),
    workers: new Map(),
    running: new Map(),
  };

  const ALLOWED_WORKER_EVENTS = new Set(['log', 'metric', 'order', 'stopped', 'error']);

  window.addEventListener('message', function (event) {
    if (!event.data || event.data.type !== 'runner.handshake') {
      return;
    }

    // Fail closed: require non-empty parent origin allowlist and strict parent window source
    if (allowedParentOrigins.length === 0 || !allowedParentOrigins.includes(event.origin)) {
      return;
    }

    if (window.parent === window || event.source !== window.parent) {
      return;
    }

    if (
      typeof event.data.parentOrigin !== 'string' ||
      event.data.parentOrigin !== event.origin
    ) {
      return;
    }

    const port = event.ports && event.ports[0];
    if (!port) {
      return;
    }

    if (state.port && state.port !== port) {
      try {
        state.port.close();
      } catch (_error) {}
    }

    state.port = port;
    port.onmessage = onPortMessage;
    if (typeof port.start === 'function') {
      port.start();
    }

    port.postMessage({
      type: 'runner.ready',
      version: 1,
      capabilities: ['importStrategy', 'listStrategies', 'startStrategy', 'stopStrategy', 'getRunning'],
    });
  });

  function onPortMessage(event) {
    const message = event.data || {};
    const requestId = message.requestId;
    if (!message.type || !requestId) {
      return;
    }

    Promise.resolve()
      .then(function () {
        switch (message.type) {
          case 'runner.importStrategy':
            return importStrategy(message.payload || {});
          case 'runner.listStrategies':
            return listStrategies();
          case 'runner.startStrategy':
            return startStrategy(message.payload || {});
          case 'runner.stopStrategy':
            return stopStrategy((message.payload || {}).systemId);
          case 'runner.getRunning':
            return getRunning();
          default:
            throw new Error('Unsupported runner command: ' + message.type);
        }
      })
      .then(function (result) {
        reply(requestId, result);
      })
      .catch(function (error) {
        fail(requestId, error);
      });
  }

  function importStrategy(payload) {
    if (!payload.id || !payload.source) {
      throw new Error('Strategy payload requires id and source');
    }

    state.strategies.set(payload.id, {
      id: payload.id,
      source: payload.source,
      name: payload.name || payload.id,
      meta: payload.meta || {},
    });

    return { ok: true };
  }

  function listStrategies() {
    return Array.from(state.strategies.values()).map(function (strategy) {
      return {
        id: strategy.id,
        name: strategy.name,
        meta: strategy.meta,
      };
    });
  }

  function startStrategy(payload) {
    if (!payload.systemId || !payload.source) {
      throw new Error('Start payload requires systemId and source');
    }

    stopExisting(payload.systemId);

    const worker = new Worker('./host-worker.js');
    const startedAt = Date.now();
    const runningRow = {
      systemId: payload.systemId,
      startedAt: startedAt,
      amount: Number((payload.config || {}).amount || 0),
      pnlUsd: 0,
      status: 'running',
    };

    const boundSystemId = String(payload.systemId);
    state.running.set(boundSystemId, runningRow);
    state.workers.set(boundSystemId, worker);

    worker.onmessage = function (workerEvent) {
      const raw = workerEvent.data;
      if (!raw || typeof raw !== 'object' || !ALLOWED_WORKER_EVENTS.has(raw.type)) {
        return;
      }

      // Enforce systemId binding so a worker cannot spoof events or stop other strategies
      const data = Object.assign({}, raw, { systemId: boundSystemId });

      if (data.type === 'metric') {
        const pnlNum = Number(data.pnl);
        if (!Number.isFinite(pnlNum)) {
          return;
        }
        data.pnl = pnlNum;
        const live = state.running.get(boundSystemId);
        if (live) {
          live.pnlUsd = pnlNum;
          state.running.set(boundSystemId, live);
        }
      }

      if (data.type === 'stopped' || data.type === 'error') {
        const live = state.running.get(boundSystemId);
        if (live) {
          live.status = 'stopped';
          state.running.set(boundSystemId, live);
        }
        stopExisting(boundSystemId);
      }

      emitEvent(data);
    };

    worker.postMessage({
      type: 'run',
      systemId: payload.systemId,
      source: payload.source,
      config: payload.config || {},
      meta: payload.meta || {},
    });

    return {
      systemId: payload.systemId,
      startedAt: startedAt,
    };
  }

  function stopStrategy(systemId) {
    if (!systemId) {
      throw new Error('stopStrategy requires systemId');
    }

    const worker = state.workers.get(systemId);
    if (worker) {
      worker.postMessage({ type: 'stop', systemId: systemId });
    } else {
      stopExisting(systemId);
      emitEvent({ type: 'stopped', systemId: systemId });
    }

    return { ok: true };
  }

  function getRunning() {
    return Array.from(state.running.values());
  }

  function stopExisting(systemId) {
    const worker = state.workers.get(systemId);
    if (worker) {
      try {
        worker.terminate();
      } catch (_error) {}
      state.workers.delete(systemId);
    }

    const runningRow = state.running.get(systemId);
    if (runningRow) {
      runningRow.status = 'stopped';
      state.running.set(systemId, runningRow);
    }
  }

  function reply(requestId, result) {
    if (!state.port) {
      return;
    }

    state.port.postMessage({
      type: 'runner.response',
      requestId: requestId,
      ok: true,
      result: result,
    });
  }

  function fail(requestId, error) {
    if (!state.port) {
      return;
    }

    state.port.postMessage({
      type: 'runner.response',
      requestId: requestId,
      ok: false,
      error: error && error.message ? error.message : String(error),
    });
  }

  function emitEvent(event) {
    if (!state.port || !event || !event.type) {
      return;
    }

    state.port.postMessage({
      type: 'runner.event',
      event: event,
    });
  }
})();
