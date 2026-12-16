import assert from 'node:assert/strict';
import { test } from 'node:test';
import { liveEndpoints } from '../src/trueforge.js';

test('an isolated rehearsal can move both ports while retaining the loopback host', () => {
  assert.deepEqual(liveEndpoints({}), { desk: 'http://127.0.0.1:4281', forge: 'http://127.0.0.1:18891' });
  assert.deepEqual(liveEndpoints({ NORI_DESK_PORT: '34281', NORI_FORGE_PORT: '38891' }),
    { desk: 'http://127.0.0.1:34281', forge: 'http://127.0.0.1:38891' });
  for (const port of ['0', '443', '1023', '65536', '4281/', '004281', '4281.0', '4281\n', '4281@host', '']) {
    assert.throws(() => liveEndpoints({ NORI_DESK_PORT: port }), /distinct local ports/);
    assert.throws(() => liveEndpoints({ NORI_FORGE_PORT: port }), /distinct local ports/);
  }
  assert.throws(() => liveEndpoints({ NORI_DESK_PORT: '18891' }), /distinct local ports/);
});
