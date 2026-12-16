import { parseSource } from '../vendor/source-map.js';
import { analyze } from './analysis.ts';
import { review } from './engine.ts';
import type { Packet, Transfer } from './types.ts';
import { packetJson, parsePacket } from './parse.ts';

export type Diagnostic = { code: string; pointers: string[]; line?: number; column?: number };
export type Preflight =
  | { valid: false; error: Diagnostic }
  | { valid: true; warnings: Diagnostic[] };

const reasons = new Map([
  ['Invalid JSON or excessive nesting.', 'invalid_json'],
  ['Expected a JSON document up to 128 KiB.', 'file_limit'],
  ['Expected an object.', 'object_required'],
  ['Required field missing.', 'missing_field'],
  ['Unexpected field.', 'unknown_field'],
  ['Use 1–32 ASCII letters, digits, underscores or hyphens.', 'invalid_id'],
  ['Use nonblank text up to 300 characters.', 'invalid_text'],
  ['Use nonblank text up to 80 characters.', 'invalid_text'],
  ['Expected a valid calendar date in YYYY-MM-DD.', 'invalid_day'],
  ['Start must not follow end.', 'reversed_period'],
  ['Expected 1–100 entries.', 'flag_count'],
  ['Expected 0–100 entries.', 'row_count'],
  ['Duplicate ID.', 'duplicate_id'],
  ['Unsupported relationship role.', 'unknown_role'],
  ['An assertion requires exactly one link.', 'assertion_target'],
  ['Unsupported evidence type.', 'unknown_evidence'],
  ['Use an integer from 1 to 10000000000 written in decimal digits.', 'invalid_paise'],
]);

const fields = new Set([
  'caseId', 'recipientId', 'recipientPersonId', 'from', 'to', 'alertReason', 'flaggedIds',
  'credits', 'evidence', 'rowId', 'transactionId', 'date', 'senderId', 'paise', 'displayName',
  'type', 'personId', 'role', 'claim',
]);

// Forward only recognized field names, array indices and fixed error codes.
// Input text, unknown key names and exception messages must stay local.
function intakeError(error: unknown): Diagnostic {
  const fallback = { code: 'invalid_packet', pointers: [''] };
  if (!(error instanceof TypeError)) return fallback;
  const duplicate = /^Packet: Duplicate field at line (\d+)\.$/.exec(error.message);
  if (duplicate) return { code: 'duplicate_field', pointers: [''], line: Number(duplicate[1]) };
  const [path, reason] = error.message.split(': ');
  const code = reasons.get(reason);
  if (!code || path === 'Packet') return code ? { code, pointers: [''] } : fallback;
  if (!path.startsWith('/') || path.slice(1).split('/').some(k => !fields.has(k) && !/^\d{1,2}$/.test(k))) {
    return fallback;
  }
  return { code, pointers: [path] };
}

// Only re-read bytes that passed the parser's size and syntax checks.
// Missing properties point to the enclosing object where they must be added.
function locate(source: string, error: Diagnostic) {
  if (['invalid_json', 'file_limit', 'duplicate_field', 'invalid_packet'].includes(error.code)) return error;
  // Report positions in the same JSON text validated by parsePacket.
  // Column one starts after the optional UTF-8 signature.
  const { data, pointers } = parseSource(packetJson(source));
  const path = error.pointers[0];
  if (error.code === 'duplicate_id') {
    // Alert IDs are unique within the flags. Source row IDs share a separate
    // namespace across both record lists. Transaction IDs can repeat.
    const seen = new Map<string, string>();
    const remember = (id: string, ptr: string) => {
      if (ptr === path) {
        const previous = seen.get(id);
        if (previous) error.pointers.push(previous);
      } else if (!seen.has(id)) seen.set(id, ptr);
    };
    if (path.startsWith('/flaggedIds/')) {
      data.flaggedIds.forEach((id: string, i: number) => remember(id, '/flaggedIds/' + i));
    } else {
      for (const key of ['credits', 'evidence']) {
        if (!Array.isArray(data[key])) continue;
        data[key].forEach((row: { rowId?: string } | null, i: number) => {
          if (typeof row?.rowId === 'string') remember(row.rowId, '/' + key + '/' + i + '/rowId');
        });
      }
    }
  }
  const point = pointers[path]?.value ?? pointers[path.slice(0, path.lastIndexOf('/'))]?.value;
  return point ? { ...error, line: point.line + 1, column: point.column + 1 } : error;
}

function warnings(packet: Packet) {
  const report = review(packet);
  const rows = new Map<string, string>();
  for (const key of ['credits', 'evidence'] as const) {
    packet[key].forEach((row, i) => rows.set(row.rowId, '/' + key + '/' + i));
  }
  // One record per finding. Overlapping links can affect every booking, so
  // include each cited row once even when the input reaches both size caps.
  const findings = new Map<string, Set<string>>();
  function add(code: string, ids: string[]) {
    const pointers = findings.get(code) ?? new Set<string>();
    for (const id of ids) {
      const pointer = rows.get(id) ?? (/^\/flaggedIds\/\d+$/.test(id) ? id : undefined);
      if (!pointer) throw new Error('Unknown source in review.');
      pointers.add(pointer);
    }
    findings.set(code, pointers);
  }
  for (const item of report.exclusions) add(item.reason, item.creditIds);
  for (const id of report.missingFlags) add('missing_flag', ['/flaggedIds/' + packet.flaggedIds.indexOf(id)]);
  for (const row of report.transfers) {
    if (row.creditIds.length > 1) add('repeated_credit', row.creditIds);
    if (row.verdict !== 'family') {
      add(row.verdict, [...row.creditIds, ...row.ownerIds, ...row.relationshipIds]);
      if (row.assertionIds.length) add('unsupported_assertion', [...row.creditIds, ...row.assertionIds]);
    }
  }
  const { coverage, collisions } = analyze(packet, report);
  for (const unused of coverage) add('unused_' + unused.reason, [unused.rowId]);
  for (const collision of collisions) add('same_display_name', collision.sources);
  for (const { code, rows } of bookingMatches(report.transfers)) add(code, rows.flatMap(t => t.creditIds));
  return [...findings].map(([code, paths]) => ({ code, pointers: [...paths] }));
}

// Keep individual groups for the desk. Preflight collapses their pointers by
// warning code, so independently matching accounts must not be inferred there.
export function bookingMatches(transfers: Transfer[]) {
  // Counted transfers already have distinct IDs for this recipient. Cite
  // matching bookings without merging them. ISO dates start at midnight UTC.
  const bookingKey = (t: Transfer, offsetDays: number) =>
    JSON.stringify([t.senderId, Date.parse(t.date) / 86_400_000 + offsetDays, t.paise]);
  const bookings = Map.groupBy(transfers, t => bookingKey(t, 0));
  const matches: { code: string; rows: Transfer[] }[] = [];
  for (const group of bookings.values()) {
    if (group.length > 1) matches.push({ code: 'same_sender_date_and_amount', rows: group });
    const previous = bookings.get(bookingKey(group[0], -1));
    if (previous) {
      matches.push({ code: 'same_sender_and_amount_on_consecutive_days', rows: [...previous, ...group] });
    }
  }
  return matches;
}

export function preflight(source: string): Preflight {
  let packet: Packet;
  try {
    packet = parsePacket(source);
  } catch (error) {
    return { valid: false, error: locate(source, intakeError(error)) };
  }
  return { valid: true, warnings: warnings(packet) };
}

export const byteLimit = 128 * 1024;

// Match the HTTP loader exactly. Retain a leading BOM so that a preflight
// cannot silently change bytes the server or a digest check would reject.
export function preflightBytes(input: Uint8Array): Preflight {
  if (input.byteLength > byteLimit) return { valid: false, error: { code: 'file_limit', pointers: [''] } };
  let source: string;
  try {
    source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input);
  } catch {
    return { valid: false, error: { code: 'invalid_utf8', pointers: [''] } };
  }
  return preflight(source);
}
