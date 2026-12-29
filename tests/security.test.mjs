import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const {
  resolveSafeStaticPath,
  createStaticServer,
} = require('../packages/web-ui/server.js');

test('web-ui static server blocks path traversal, dotfiles, and non-GET/HEAD methods', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-web-static-'));
  const distDir = path.join(tmpRoot, 'dist');
  fs.mkdirSync(distDir, { recursive: true });
  fs.writeFileSync(path.join(distDir, 'index.html'), '<h1>ok</h1>', 'utf8');
  fs.writeFileSync(path.join(distDir, '.env'), 'SECRET=1', 'utf8');
  fs.writeFileSync(path.join(tmpRoot, 'secret.txt'), 'TOP_SECRET', 'utf8');

  try {
    assert.equal(resolveSafeStaticPath(distDir, '/'), path.join(distDir, 'index.html'));
    assert.equal(resolveSafeStaticPath(distDir, '/index.html?v=1'), path.join(distDir, 'index.html'));

    const malicious = [
      '/../secret.txt',
      '/%2e%2e/secret.txt',
      '/sub/../../secret.txt',
      '/..\\secret.txt',
      '/.env',
      '/index.html%00.png',
      '/%E0%A4%A',
    ];
    for (const bad of malicious) {
      assert.equal(resolveSafeStaticPath(distDir, bad), null, `expected null for ${bad}`);
    }

    const server = createStaticServer(distDir);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    const httpReq = (method, reqPath) =>
      new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, method, path: reqPath }, (res) => {
          let body = '';
          res.on('data', (c) => { body += c; });
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
        });
        req.on('error', reject);
        req.end();
      });

    try {
      const ok = await httpReq('GET', '/');
      assert.equal(ok.status, 200);
      assert.equal(ok.body, '<h1>ok</h1>');
      assert.equal(ok.headers['x-content-type-options'], 'nosniff');
      assert.equal(ok.headers['x-frame-options'], 'DENY');
      assert.equal(ok.headers['referrer-policy'], 'strict-origin-when-cross-origin');

      const traversal = await httpReq('GET', '/%2e%2e/secret.txt');
      assert.equal(traversal.status, 403);
      assert.equal(traversal.body.includes('TOP_SECRET'), false);

      const dotfile = await httpReq('GET', '/.env');
      assert.equal(dotfile.status, 403);

      const methodNotAllowed = await httpReq('POST', '/');
      assert.equal(methodNotAllowed.status, 405);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

function loadAlgoHost(allowedParentOrigins) {
  const hostSrc = fs.readFileSync(path.join(repoRoot, 'packages/algo-runner/host.js'), 'utf8');
  const listeners = new Map();
  const createdWorkers = [];
  const fakeParent = { name: 'parent' };

  class MockWorker {
    constructor(url) {
      this.url = url;
      this.posted = [];
      this.terminated = false;
      this.onmessage = null;
      createdWorkers.push(this);
    }
    postMessage(msg) {
      this.posted.push(msg);
    }
    terminate() {
      this.terminated = true;
    }
  }

  const fakeWindow = {
    __ALGO_RUNNER_CONFIG__: { allowedParentOrigins },
    parent: fakeParent,
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
  };

  const sandbox = {
    window: fakeWindow,
    Worker: MockWorker,
    Map,
    Set,
    Array,
    Number,
    String,
    Object,
    Promise,
    Error,
    Date,
  };
  vm.runInNewContext(hostSrc, sandbox);
  return {
    messageHandler: listeners.get('message'),
    fakeParent,
    createdWorkers,
  };
}

function makeMockPort() {
  const sent = [];
  return {
    sent,
    onmessage: null,
    closed: false,
    start() {},
    close() { this.closed = true; },
    postMessage(msg) { sent.push(msg); },
  };
}

test('algo-runner host.js fails closed on empty allowlist, untrusted origin, and non-parent source', () => {
  // Empty allowlist must fail closed
  const emptyHost = loadAlgoHost([]);
  const p1 = makeMockPort();
  emptyHost.messageHandler({
    origin: 'https://evil.example',
    source: emptyHost.fakeParent,
    data: { type: 'runner.handshake', parentOrigin: 'https://evil.example' },
    ports: [p1],
  });
  assert.equal(p1.sent.length, 0);

  // Untrusted origin rejected
  const host = loadAlgoHost(['https://layerwallet.com']);
  const p2 = makeMockPort();
  host.messageHandler({
    origin: 'https://evil.example',
    source: host.fakeParent,
    data: { type: 'runner.handshake', parentOrigin: 'https://evil.example' },
    ports: [p2],
  });
  assert.equal(p2.sent.length, 0);

  // Non-parent source rejected even with matching origin
  const p3 = makeMockPort();
  host.messageHandler({
    origin: 'https://layerwallet.com',
    source: { name: 'popup' },
    data: { type: 'runner.handshake', parentOrigin: 'https://layerwallet.com' },
    ports: [p3],
  });
  assert.equal(p3.sent.length, 0);
});

test('algo-runner host.js binds systemId per worker to prevent cross-strategy spoofing/DoS', async () => {
  const host = loadAlgoHost(['https://layerwallet.com']);
  const port = makeMockPort();
  host.messageHandler({
    origin: 'https://layerwallet.com',
    source: host.fakeParent,
    data: { type: 'runner.handshake', parentOrigin: 'https://layerwallet.com' },
    ports: [port],
  });
  assert.equal(port.sent[0].type, 'runner.ready');

  port.onmessage({ data: { type: 'runner.startStrategy', requestId: 'r1', payload: { systemId: 'strat-A', source: 'function onTick(){}' } } });
  port.onmessage({ data: { type: 'runner.startStrategy', requestId: 'r2', payload: { systemId: 'strat-B', source: 'function onTick(){}' } } });
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(host.createdWorkers.length, 2);
  const [workerA, workerB] = host.createdWorkers;

  // Worker A tries to spoof an order and a stop event targeting strat-B
  workerA.onmessage({ data: { type: 'order', systemId: 'strat-B', order: { side: 'buy', qty: 999 } } });
  workerA.onmessage({ data: { type: 'metric', systemId: 'strat-B', pnl: Infinity } });
  workerA.onmessage({ data: { type: 'stopped', systemId: 'strat-B' } });

  const orderEvents = port.sent.filter((m) => m.type === 'runner.event' && m.event.type === 'order');
  assert.equal(orderEvents.length, 1);
  assert.equal(orderEvents[0].event.systemId, 'strat-A');

  const metricEvents = port.sent.filter((m) => m.type === 'runner.event' && m.event.type === 'metric');
  assert.equal(metricEvents.length, 0, 'non-finite pnl must be dropped');

  // Worker A stopping itself must NOT terminate Worker B
  assert.equal(workerA.terminated, true);
  assert.equal(workerB.terminated, false);
});

test('algo-runner host-worker.js shadows dangerous globals and freezes api', () => {
  const workerSrc = fs.readFileSync(path.join(repoRoot, 'packages/algo-runner/host-worker.js'), 'utf8');
  const posted = [];
  const fakeSelf = {
    postMessage(msg) { posted.push(msg); },
    onmessage: null,
  };
  const sandbox = {
    self: fakeSelf,
    postMessage: fakeSelf.postMessage,
    importScripts: () => { throw new Error('importScripts should be shadowed'); },
    fetch: () => { throw new Error('fetch should be shadowed'); },
    WebSocket: function () { throw new Error('WebSocket should be shadowed'); },
    XMLHttpRequest: function () { throw new Error('XHR should be shadowed'); },
    Worker: function () { throw new Error('Worker should be shadowed'); },
    setTimeout: () => 1,
    clearTimeout: () => {},
    Number,
    Object,
    Array,
    String,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(workerSrc, sandbox);

  fakeSelf.onmessage({
    data: {
      type: 'run',
      systemId: 'sys-1',
      source: `
        function start(api) {
          api.log(
            typeof importScripts,
            typeof fetch,
            typeof WebSocket,
            typeof self,
            typeof postMessage,
            Object.isFrozen(api)
          );
          api.metric(NaN);
          api.metric(42.5);
        }
      `,
      config: {},
      meta: {},
    },
  });

  const logs = posted.filter((m) => m.type === 'log');
  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0].args, ['undefined', 'undefined', 'undefined', 'undefined', 'undefined', true]);

  const metrics = posted.filter((m) => m.type === 'metric');
  assert.equal(metrics.length, 1);
  assert.equal(metrics[0].pnl, 42.5);
});

test('static regression assertions across hardened Electron, crypto, wallet, and relayer files', () => {
  for (const rel of ['builder/electron-builder.ts', 'packages/web-ui/electron-builder.ts']) {
    const src = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
    assert.equal(src.includes('nodeIntegration: false'), true, `${rel} must disable nodeIntegration`);
    assert.equal(src.includes('contextIsolation: true'), true, `${rel} must enable contextIsolation`);
    assert.equal(src.includes('sandbox: true'), true, `${rel} must enable sandbox`);
    assert.equal(src.includes('ELECTRON_DISABLE_SECURITY_WARNINGS'), false, `${rel} must not disable security warnings`);
    assert.equal(src.includes("will-navigate"), true, `${rel} must guard will-navigate`);
  }

  const encSrc = fs.readFileSync(path.join(repoRoot, 'packages/web-ui/src/app/utils/crypto.util.ts'), 'utf8');
  assert.equal(encSrc.includes('PBKDF2'), true);
  assert.equal(encSrc.includes('HmacSHA256'), true);
  assert.equal(encSrc.includes('constantTimeEqualHex'), true);

  for (const rel of [
    'packages/web-ui/src/app/@core/apis/crypto.util.ts',
    'packages/web-ui/src/app/@core/services/utils/crypto.util.ts',
  ]) {
    const src = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
    assert.equal(src.includes('network.toLowerCase()'), false, `${rel} must not silently fall back to LTCTEST`);
    assert.equal(src.includes('validateSignaturesOfAllInputs'), true, `${rel} must validate PSBT signatures`);
    assert.equal(src.includes('Number.isSafeInteger'), true, `${rel} must bound satoshi values`);
  }

  const authSrc = fs.readFileSync(path.join(repoRoot, 'packages/web-ui/src/app/@core/services/auth.service.ts'), 'utf8');
  assert.equal(authSrc.includes("this.mnemonic = '';"), true, 'auth.service logout must clear mnemonic');

  const headerSrc = fs.readFileSync(path.join(repoRoot, 'packages/web-ui/src/app/@theme/components/header/header.component.ts'), 'utf8');
  assert.equal(headerSrc.includes('noopener,noreferrer'), true, 'window.open must set noopener,noreferrer');

  const relayerWsSrc = fs.readFileSync(path.join(repoRoot, 'packages/web-ui/src/app/@core/services/relayer-ws.service.ts'), 'utf8');
  assert.equal(relayerWsSrc.includes('path.startsWith("//")'), true, 'sanitizePath must block protocol-relative paths');
  assert.equal(relayerWsSrc.includes('url.origin !== parsedBase.origin'), true, 'requestHttp must verify origin');
});
