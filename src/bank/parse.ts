import { parseSource } from '../vendor/source-map.js';
import type { Packet } from './types.ts';

type Fields = Record<string, unknown>;

function reject(path: string, message: string): never {
  throw new TypeError((path || 'Packet') + ': ' + message);
}

function checkObject(value: unknown, path: string, required: string[], optional: string[] = []): Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) reject(path, 'Expected an object.');
  for (const field of required) {
    if (!Object.hasOwn(value, field)) reject(path + '/' + field, 'Required field missing.');
  }
  if (Object.keys(value).some(k => !required.includes(k) && !optional.includes(k))) {
    reject(path, 'Unexpected field.');
  }
  return value as Fields;
}

function checkId(value: unknown, path: string): asserts value is string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(value)) {
    reject(path, 'Use 1–32 ASCII letters, digits, underscores or hyphens.');
  }
}

function checkText(value: unknown, path: string, max: number) {
  if (typeof value !== 'string' || !value.trim() || [...value].length > max || !value.isWellFormed()) {
    reject(path, 'Use nonblank text up to ' + max + ' characters.');
  }
}

function checkDay(value: unknown, path: string): asserts value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')
      || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    reject(path, 'Expected a valid calendar date in YYYY-MM-DD.');
  }
}

function checkPeriod(value: Fields, path: string) {
  checkDay(value.from, path + '/from');
  checkDay(value.to, path + '/to');
  if (value.from > value.to) reject(path, 'Start must not follow end.');
}

function checkRecords(value: unknown, path: string, min = 0): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > 100) reject(path, 'Expected ' + min + '–100 entries.');
  return value;
}

function unique(value: unknown, path: string, seen: Set<string>) {
  checkId(value, path);
  if (seen.has(value)) reject(path, 'Duplicate ID.');
  seen.add(value);
}

const period = ['rowId', 'type', 'from', 'to'];
function checkEvidence(value: unknown, path: string, seen: Set<string>) {
  const type = (value as Fields | null)?.type;
  let row: Fields;
  switch (type) {
    case 'ownership':
      row = checkObject(value, path, [...period, 'senderId', 'personId']);
      checkId(row.senderId, path + '/senderId');
      checkId(row.personId, path + '/personId');
      break;
    case 'relationship':
      row = checkObject(value, path, [...period, 'personId', 'recipientPersonId', 'role']);
      checkId(row.personId, path + '/personId');
      checkId(row.recipientPersonId, path + '/recipientPersonId');
      if (!['parent', 'sibling', 'child', 'spouse', 'other'].some(role => role === row.role)) {
        reject(path + '/role', 'Unsupported relationship role.');
      }
      break;
    case 'assertion': {
      row = checkObject(value, path, [...period, 'claim'], ['senderId', 'transactionId']);
      const sender = Object.hasOwn(row, 'senderId');
      if (sender === Object.hasOwn(row, 'transactionId')) reject(path, 'An assertion requires exactly one link.');
      const key = sender ? 'senderId' : 'transactionId';
      checkId(row[key], path + '/' + key);
      checkText(row.claim, path + '/claim', 300);
      break;
    }
    default: reject(path + '/type', 'Unsupported evidence type.');
  }
  unique(row.rowId, path + '/rowId', seen);
  checkPeriod(row, path);
}

// Only report trusted field paths. Raw JSON parser messages can contain input text.
function readSource(source: string) {
  try {
    return parseSource(source);
  } catch (error) {
    if (error instanceof SyntaxError && /^Duplicate field at line \d+\.$/.test(error.message)) {
      reject('', error.message);
    }
    reject('', 'Invalid JSON or excessive nesting.');
  }
}

// A marker is part of the original bytes used for limits, retries and filing hashes.
// Ignore exactly one at the start of the JSON view.
export function packetJson(source: string): string {
  return source.startsWith('\uFEFF') ? source.slice(1) : source;
}

export function parsePacket(source: string): Packet {
  if (typeof source !== 'string' || Buffer.byteLength(source, 'utf8') > 131072) {
    reject('', 'Expected a JSON document up to 128 KiB.');
  }
  const json = packetJson(source);
  const { data, pointers } = readSource(json);
  const packet = checkObject(data, '', ['caseId', 'recipientId', 'recipientPersonId', 'from', 'to',
    'alertReason', 'flaggedIds', 'credits', 'evidence']);
  checkPeriod(packet, '');
  for (const field of ['caseId', 'recipientId', 'recipientPersonId']) checkId(packet[field], '/' + field);
  checkText(packet.alertReason, '/alertReason', 300);
  const flags = new Set<string>();
  checkRecords(packet.flaggedIds, '/flaggedIds', 1).forEach((id, n) => unique(id, '/flaggedIds/' + n, flags));
  const seen = new Set<string>();
  checkRecords(packet.credits, '/credits').forEach((value, index) => {
    const path = '/credits/' + index;
    const row = checkObject(value, path, ['rowId', 'transactionId', 'senderId', 'recipientId', 'date', 'paise'], ['displayName']);
    unique(row.rowId, path + '/rowId', seen);
    for (const field of ['transactionId', 'senderId', 'recipientId']) checkId(row[field], path + '/' + field);
    if (Object.hasOwn(row, 'displayName')) checkText(row.displayName, path + '/displayName', 80);
    checkDay(row.date, path + '/date');
    // Reject decimal or exponent notation even if JSON.parse rounded it to an integer.
    const location = pointers[path + '/paise'];
    const token = json.slice(location.value.pos, location.valueEnd.pos);
    if (!/^[1-9][0-9]*$/.test(token) || typeof row.paise !== 'number' || row.paise > 10_000_000_000) {
      reject(path + '/paise', 'Use an integer from 1 to 10000000000 written in decimal digits.');
    }
  });
  checkRecords(packet.evidence, '/evidence').forEach((row, n) => checkEvidence(row, '/evidence/' + n, seen));
  return data as Packet;
}
