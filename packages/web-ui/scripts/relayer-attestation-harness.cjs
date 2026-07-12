const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

const loadTsModule = (relativePath, dependencies = {}) => {
  const source = fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2018,
      module: ts.ModuleKind.CommonJS,
      experimentalDecorators: true,
    },
  }).outputText;
  const module = { exports: {} };
  const localRequire = (request) => dependencies[request] || require(request);
  new Function('require', 'module', 'exports', compiled)(localRequire, module, module.exports);
  return module.exports;
};

const angularCore = { Injectable: () => (target) => target };
const relayerModule = loadTsModule('src/app/@core/services/relayer-ws.service.ts', {
  '@angular/core': angularCore,
});
const attestationModule = loadTsModule('src/app/@core/services/attestation.service.ts', {
  '@angular/core': angularCore,
  'ngx-toastr': {},
  './auth.service': {},
  './rpc.service': {},
  './api.service': {},
  './wallet.service': {},
  './balance.service': {},
  './relayer-ws.service': {},
  'src/environments/environment': {},
});

const { RelayerWsService, selectRelayerTransport, wsBackoffMs } = relayerModule;
const { findActiveAttestationForAddress } = attestationModule;

const httpsTransport = selectRelayerTransport(
  'https://testnet-api.layerwallet.com/relayer',
  'https:'
);
assert.equal(httpsTransport.wsUrl, 'wss://testnet-api.layerwallet.com/ws');
assert.equal(httpsTransport.httpUrl, 'https://testnet-api.layerwallet.com/relayer');

const legacyTransport = selectRelayerTransport('http://127.0.0.1:8000/relayer', 'http:');
assert.equal(legacyTransport.wsUrl, 'ws://127.0.0.1:8000/ws');
assert.equal(legacyTransport.httpUrl, 'http://127.0.0.1:8000/relayer');
assert.equal(wsBackoffMs(1), 1000);
assert.equal(wsBackoffMs(6), 30000);

const queriedAddress = 'tltc1queriedaddress';
const response = [
  { data: { address: 'tltc1otheraddress', status: 'active' } },
  { data: { address: queriedAddress, status: 'revoked' } },
  { data: { address: queriedAddress, status: 'active', listId: 0 } },
];
assert.equal(findActiveAttestationForAddress(response, queriedAddress), response[2]);
assert.equal(findActiveAttestationForAddress(response, 'tltc1missing'), null);
const directRow = { address: queriedAddress, status: 'active' };
assert.equal(findActiveAttestationForAddress([directRow], queriedAddress), directRow);

const originalWebSocket = global.WebSocket;
const originalFetch = global.fetch;
const originalLocation = global.location;
const websocketUrls = [];
const fetchUrls = [];

class FailingWebSocket {
  static OPEN = 1;
  readyState = 0;
  onopen;
  onmessage;
  onerror;
  onclose;

  constructor(url) {
    websocketUrls.push(url);
    queueMicrotask(() => this.onerror && this.onerror(new Error('unavailable')));
  }

  close() {}
  send() {}
}

global.location = { protocol: 'https:' };
global.WebSocket = FailingWebSocket;
global.fetch = async (url) => {
  fetchUrls.push(url);
  return { ok: true, text: async () => JSON.stringify({ ok: 'http-fallback' }) };
};

(async () => {
  const service = new RelayerWsService();
  service.setBaseUrl('https://testnet-api.layerwallet.com/relayer');
  assert.deepEqual(await service.request('/rpc/tl_getAttestations', { method: 'POST', body: { address: queriedAddress } }), {
    ok: 'http-fallback',
  });
  assert.deepEqual(await service.request('/rpc/tl_getAttestations', { method: 'POST', body: { address: queriedAddress } }), {
    ok: 'http-fallback',
  });

  assert.deepEqual(websocketUrls, ['wss://testnet-api.layerwallet.com/ws']);
  assert.deepEqual(fetchUrls, [
    'https://testnet-api.layerwallet.com/relayer/rpc/tl_getAttestations',
    'https://testnet-api.layerwallet.com/relayer/rpc/tl_getAttestations',
  ]);
  console.log('[unit] relayer transport and attestation harness passed');
})().catch((error) => {
  console.error('[unit] relayer transport and attestation harness failed:', error);
  process.exitCode = 1;
}).finally(() => {
  global.WebSocket = originalWebSocket;
  global.fetch = originalFetch;
  global.location = originalLocation;
});
