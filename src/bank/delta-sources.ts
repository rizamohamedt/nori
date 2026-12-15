import type { Credit, Evidence, Packet } from './types.ts';

type Row = Credit | Evidence;

function catalog(packet: Packet) {
  const rows = new Map<string, { row: Row; pointer: string }>();
  for (const group of ['credits', 'evidence'] as const) {
    packet[group].forEach((row, i) => rows.set(row.rowId, { row, pointer: '/' + group + '/' + i }));
  }
  return rows;
}

// One location per row, even if many transfers depend on the same evidence.
export function sourceLocations(packet: Packet) {
  return [...catalog(packet)].map(([rowId, { pointer }]) => ({ rowId, pointer }));
}

// A shared source ID does not prove continuity when it targets another entity.
// The separators cannot occur in validated IDs.
function target(row: Row) {
  if (!('type' in row)) return 'credit/' + row.transactionId + '/' + row.recipientId;
  if (row.type === 'relationship') return 'link/' + row.personId + '/' + row.recipientPersonId;
  if (row.type === 'ownership') return 'owner/' + row.senderId;
  return row.senderId ? 'assertion/account/' + row.senderId : 'assertion/transfer/' + row.transactionId;
}

// The parser limits all source rows to flat records with known field names.
// Retain field names and row locations, never the submitted text or its hash.
export function sourceChanges(original: Packet, revised: Packet) {
  const a = catalog(original);
  const b = catalog(revised);
  const ids = [...new Set([...a.keys(), ...b.keys()])].sort();
  return ids.flatMap(rowId => {
    const left = a.get(rowId);
    const right = b.get(rowId);
    const fields = [...new Set([...Object.keys(left?.row ?? {}), ...Object.keys(right?.row ?? {})])]
      .filter(key => (left && Reflect.get(left.row, key)) !== (right && Reflect.get(right.row, key))).sort();
    if (!fields.length) return [];
    const status = !left ? 'added' : !right ? 'removed' :
      target(left.row) === target(right.row) ? 'edited' : 'retargeted';
    return [{
      rowId, fields, before: left?.pointer ?? null, after: right?.pointer ?? null,
      status,
    }];
  });
}
