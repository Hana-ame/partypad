import test from 'node:test';
import assert from 'node:assert/strict';
import { buildJoinUrl, buildPeerOptions, TRANSPORT_MODE } from '../src/core/constants.js';
import { PeerTransport } from '../src/core/transport.js';

test('buildJoinUrl preserves GitHub Pages subpath and strips frontend adapter subpath', () => {
  assert.equal(
    buildJoinUrl('ABCDEF', 'https://hana-ame.github.io/partypad/host-demo.html'),
    'https://hana-ame.github.io/partypad/#/pad?room=ABCDEF',
  );
  assert.equal(
    buildJoinUrl('XYZ234', 'http://localhost:5173/host-demo.html'),
    'http://localhost:5173/#/pad?room=XYZ234',
  );

  // Simulate window.location inside adapters/frontend/example-canvas.html
  const prevWindow = globalThis.window;
  try {
    globalThis.window = {
      location: {
        href: 'https://hana-ame.github.io/partypad/adapters/frontend/example-canvas.html',
      },
    };
    assert.equal(
      buildJoinUrl('GAME99'),
      'https://hana-ame.github.io/partypad/#/pad?room=GAME99',
    );
  } finally {
    globalThis.window = prevWindow;
  }
});

test('buildPeerOptions merges custom iceServers without mutating input', () => {
  const orig = { debug: 1, host: 'peer.example.com' };
  const ice = [{ urls: 'turn:turn.example.com:3478', username: 'u', credential: 'p' }];
  const opts = buildPeerOptions(orig, ice);

  assert.equal(opts.debug, 1);
  assert.equal(opts.host, 'peer.example.com');
  assert.deepEqual(opts.config.iceServers, ice);
  assert.equal(orig.config, undefined);
});

test('PeerTransport uses non-destructive datachannel listener and reports kcpActive accurately', () => {
  const listeners = new Map();
  let peerjsHandlerCalled = false;
  const mockPc = {
    ondatachannel: () => { peerjsHandlerCalled = true; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
  };

  const connListeners = new Map();
  const mockConn = {
    open: true,
    peerConnection: mockPc,
    on(ev, fn) { connListeners.set(ev, fn); },
    once(ev, fn) { connListeners.set(ev, fn); },
    send() {},
    close() {},
  };

  let fastReadyCount = 0;
  const transport = new PeerTransport(mockConn, {
    mode: TRANSPORT_MODE.KCP,
    isInitiator: false,
    handlers: {
      onFastChannelReady: () => { fastReadyCount++; },
    },
  });

  // Before fast DC arrives, kcpActive must be false
  assert.equal(transport.getStats().fastChannelOpen, false);
  assert.equal(transport.getStats().kcpActive, false);

  // Original PeerJS ondatachannel must remain intact
  mockPc.ondatachannel();
  assert.equal(peerjsHandlerCalled, true);

  // Simulate incoming partypad-fast channel already open
  const mockDc = { label: 'partypad-fast', readyState: 'open', send() {}, close() {} };
  for (const fn of listeners.get('datachannel') || []) {
    fn({ channel: mockDc });
  }

  assert.equal(fastReadyCount, 1);
  assert.equal(transport.getStats().fastChannelOpen, true);
  assert.equal(transport.getStats().kcpActive, true);

  transport.close();
  assert.equal((listeners.get('datachannel') || new Set()).size, 0);
});
