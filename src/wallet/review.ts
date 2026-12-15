import { parseSource } from '../vendor/source-map.js';

const address = /^0x[\da-f]{40}$/i;
const hash = /^0x[\da-f]{64}$/i;
const quantity = /^(0|[1-9]\d{0,77})$/;
const uint256 = (1n << 256n) - 1n;
const fields = ['txHash', 'logIndex', 'token', 'from', 'to', 'amountBaseUnits', 'timestamp'];

type Event = {
  txHash: string; logIndex: number; token: string;
  from: string; to: string; amountBaseUnits: string; timestamp: string;
};
type Sourced = { event: Event; source: string };
type Export = { wallet: string; events: Event[] };

function record(value: unknown, keys: string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) {
    throw new TypeError('Invalid ' + label + ' fields');
  }
  return value as Record<string, unknown>;
}

function hex(value: unknown, regex: RegExp, label: string): string {
  if (typeof value !== 'string' || !regex.test(value)) throw new TypeError('Invalid ' + label);
  return value.toLowerCase();
}

// A fractional or exponent token can round to a different event's integer key.
function unsignedId(value: unknown, token: string): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && String(value) === token;
}

function parseEvent(value: unknown, indexToken: string): Event {
  const { txHash, logIndex, token, from, to, amountBaseUnits, timestamp } = record(value, fields, 'event');
  if (!unsignedId(logIndex, indexToken)) {
    throw new TypeError('Invalid log index');
  }
  if (typeof amountBaseUnits !== 'string' || !quantity.test(amountBaseUnits) || BigInt(amountBaseUnits) > uint256) {
    throw new TypeError('Invalid amount in token base units');
  }
  if (typeof timestamp !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(timestamp) ||
      !Number.isFinite(Date.parse(timestamp)) || new Date(timestamp).toISOString() !== timestamp) {
    throw new TypeError('Invalid UTC timestamp');
  }
  return {
    txHash: hex(txHash, hash, 'transaction hash'), logIndex, token: hex(token, address, 'token'),
    from: hex(from, address, 'sender'), to: hex(to, address, 'recipient'), amountBaseUnits, timestamp,
  };
}

function parseExports(source: string): { chainId: number; exports: Export[] } {
  if (Buffer.byteLength(source) > 131072) throw new TypeError('Wallet packet exceeds 128 KiB');
  const json = source.replace(/^\uFEFF/, '');
  const { data, pointers } = parseSource(json, 5);
  const tokenAt = (path: string) => {
    const span = pointers[path];
    return span ? json.slice(span.value.pos, span.valueEnd.pos) : '';
  };
  const { chainId, exports } = record(data, ['chainId', 'exports'], 'packet');
  if (!unsignedId(chainId, tokenAt('/chainId')) || chainId === 0) {
    throw new TypeError('Invalid chain ID');
  }
  if (!Array.isArray(exports) || exports.length < 1 || exports.length > 10) {
    throw new TypeError('Expected 1–10 wallet exports');
  }
  let count = 0;
  const parsed = exports.map((value, exportIndex) => {
    const { wallet, events } = record(value, ['wallet', 'events'], 'wallet export');
    const walletId = hex(wallet, address, 'wallet address');
    if (!Array.isArray(events) || (count += events.length) > 100) throw new TypeError('Expected at most 100 event observations');
    const entries = events.map((entry, eventIndex) =>
      parseEvent(entry, tokenAt(`/exports/${exportIndex}/events/${eventIndex}/logIndex`)));
    if (entries.some(event => event.from !== walletId && event.to !== walletId)) {
      throw new TypeError('Event does not involve its export wallet');
    }
    return { wallet: walletId, events: entries };
  });
  return { chainId, exports: parsed };
}

function compareIdentity(a: Event, b: Event) {
  return a.txHash.localeCompare(b.txHash) || a.logIndex - b.logIndex;
}

export function reviewWalletExports(source: string) {
  const packet = parseExports(source);
  const byEvent = new Map<string, Sourced[]>();
  packet.exports.forEach(({ events }, exportIndex) => events.forEach((event, eventIndex) => {
    const id = [packet.chainId, event.txHash, event.logIndex].join(':');
    const rows = byEvent.get(id) ?? [];
    rows.push({ event, source: '/exports/' + exportIndex + '/events/' + eventIndex });
    byEvent.set(id, rows);
  }));

  const transfers = [];
  const conflicts = [];
  for (const [id, rows] of byEvent) {
    const { event } = rows[0];
    if (rows.some(row => fields.some(key => row.event[key as keyof Event] !== event[key as keyof Event]))) {
      conflicts.push({ id, observations: rows });
    } else {
      transfers.push({ id, ...event, sources: rows.map(row => row.source) });
    }
  }
  transfers.sort((a, b) => a.timestamp.localeCompare(b.timestamp) || compareIdentity(a, b));
  conflicts.sort((a, b) => compareIdentity(a.observations[0].event, b.observations[0].event));
  const addresses = new Set(packet.exports.map(entry => entry.wallet));
  for (const { event } of [...byEvent.values()].flat()) {
    addresses.add(event.from);
    addresses.add(event.to);
  }
  return {
    chainId: packet.chainId,
    transfers,
    conflicts,
    wallets: [...addresses].sort().map(address => ({ address, ownership: 'unverified' })),
  };
}
