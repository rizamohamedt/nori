import { readFileSync } from 'node:fs';
import type { Packet, Transfer } from './types.ts';

const artifact = new URL('../../.live/bank-ontology/nori_bank_ontology.wasm', import.meta.url);
const roles = ['parent', 'sibling', 'child', 'spouse', 'other'] as const;
const unresolved = ['missing_owner', 'owner_conflict', 'missing_relationship', 'relationship_conflict'] as const;
const day = (iso: string) => Number(iso.replaceAll('-', ''));

type Abi = {
  add_owner(account: number, person: number, from: number, to: number, row: number): void;
  add_relationship(person: number, recipient: number, role: number, from: number, to: number, row: number): void;
  trace(account: number, recipient: number, date: number): number;
  source_count(kind: number): number;
  source_row(kind: number, index: number): number;
};
type EvidenceTrace = Pick<Transfer, 'verdict' | 'ownerIds' | 'relationshipIds' | 'personId' | 'role'>;
export type TraceEvidence = (senderId: string, date: string) => EvidenceTrace;
let compiled: WebAssembly.Module | undefined;

// Compile once, instantiate per immutable case so evidence cannot cross cases.
export function rustEvidence(packet: Packet): TraceEvidence {
  compiled ??= new WebAssembly.Module(readFileSync(artifact));
  const abi = new WebAssembly.Instance(compiled).exports as unknown as Abi;
  const entityIds = new Map<string, number>();
  function intern(id: string) {
    if (!entityIds.has(id)) entityIds.set(id, entityIds.size + 1);
    return entityIds.get(id)!;
  }
  const recipient = intern(packet.recipientPersonId);
  for (const [index, row] of packet.evidence.entries()) {
    if (row.type === 'ownership') {
      abi.add_owner(intern(row.senderId), intern(row.personId), day(row.from), day(row.to), index);
    } else if (row.type === 'relationship') {
      abi.add_relationship(intern(row.personId), intern(row.recipientPersonId), roles.indexOf(row.role),
        day(row.from), day(row.to), index);
    }
  }
  const pointers = (kind: number) =>
    Array.from({ length: abi.source_count(kind) }, (_, i) => packet.evidence[abi.source_row(kind, i)]);
  return (senderId, date) => {
    const code = abi.trace(intern(senderId), recipient, day(date));
    const owners = pointers(0);
    const links = pointers(1);
    const base = {
      ownerIds: owners.map(row => row.rowId).sort(),
      relationshipIds: links.map(row => row.rowId).sort(),
    };
    if (code < 2) return { ...base, verdict: unresolved[code] };
    const owner = owners[0];
    if (owner.type !== 'ownership') throw new Error('Invalid Rust ownership source');
    const identified = { ...base, personId: owner.personId };
    if (code < 4) return { ...identified, verdict: unresolved[code] };
    const role = roles[code - 4];
    if (!role) throw new Error('Invalid Rust relationship role');
    return { ...identified, role, verdict: role === 'other' ? 'other' : 'family' };
  };
}
