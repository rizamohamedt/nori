function covers(period, date) {
    return period.from <= date && date <= period.to;
}
const ids = (rows)=>rows.map((row)=>row.rowId).sort();
const compare = (a, b)=>a < b ? -1 : a > b ? 1 : 0;
function trace(packet, credits) {
    const { transactionId, senderId, date, paise } = credits[0];
    const assertions = packet.evidence.filter((e)=>e.type === 'assertion' && covers(e, date) && (e.transactionId === transactionId || e.senderId === senderId));
    const transfer = {
        transactionId,
        senderId,
        date,
        paise,
        flagged: packet.flaggedIds.includes(transactionId),
        creditIds: ids(credits),
        ownerIds: [],
        relationshipIds: [],
        assertionIds: ids(assertions)
    };
    const active = packet.evidence.filter((e)=>covers(e, date));
    const owners = active.filter((e)=>e.type === 'ownership' && e.senderId === senderId);
    const base = {
        ...transfer,
        ownerIds: ids(owners)
    };
    if (!owners.length) return {
        ...base,
        verdict: 'missing_owner'
    };
    const personId = owners[0].personId;
    if (owners.some((e)=>e.personId !== personId)) return {
        ...base,
        verdict: 'owner_conflict'
    };
    const links = active.filter((e)=>e.type === 'relationship' && e.personId === personId && e.recipientPersonId === packet.recipientPersonId);
    const owned = {
        ...base,
        personId,
        relationshipIds: ids(links)
    };
    if (!links.length) return {
        ...owned,
        verdict: 'missing_relationship'
    };
    const role = links[0].role;
    if (links.some((e)=>e.role !== role)) return {
        ...owned,
        verdict: 'relationship_conflict'
    };
    return {
        ...owned,
        role,
        verdict: role === 'other' ? 'other' : 'family'
    };
}
function recommendations(packet, moves, exclusions, missing) {
    const actions = [];
    function add(id, text, sources) {
        if (sources.length) actions.push({
            id,
            text,
            sources: [
                ...new Set(sources)
            ].sort()
        });
    }
    const held = (verdict)=>moves.filter((t)=>t.verdict === verdict);
    add('conflicting_duplicate', 'Request corrected ledger entries for the conflicting transaction IDs.', exclusions.filter((x)=>x.reason === 'conflicting_duplicate').flatMap((x)=>x.creditIds));
    add('missing_flag', 'Request the statement entries for the absent flagged IDs.', missing.map((id)=>'/flaggedIds/' + packet.flaggedIds.indexOf(id)));
    add('owner_conflict', 'Reconcile the conflicting dated account ownership records.', held('owner_conflict').flatMap((t)=>t.ownerIds));
    add('relationship_conflict', 'Resolve the inconsistent relationship records for the booking dates.', held('relationship_conflict').flatMap((t)=>t.relationshipIds));
    add('missing_owner', 'Request proof of sender account ownership covering the affected booking dates.', held('missing_owner').flatMap((t)=>t.creditIds));
    add('missing_relationship', 'Request dated evidence linking the documented sender to the recipient.', held('missing_relationship').flatMap((t)=>[
            ...t.creditIds,
            ...t.ownerIds
        ]));
    add('other', 'Review the documented other relationship separately from family transfers.', held('other').flatMap((t)=>t.relationshipIds));
    add('scope', 'Check the excluded recipient accounts and dates against the alert scope.', exclusions.filter((x)=>x.reason !== 'conflicting_duplicate').flatMap((x)=>x.creditIds));
    if (!actions.length) add('review', 'Review the documented links and request separate evidence of funds origin if needed.', [
        '/caseId'
    ]);
    return actions;
}
export function review(packet) {
    const groups = new Map();
    const exclusions = [];
    const present = new Set(packet.credits.map((row)=>row.transactionId));
    for (const row of packet.credits){
        const { transactionId } = row;
        const reason = row.recipientId !== packet.recipientId ? 'wrong_recipient' : !covers(packet, row.date) ? 'outside_period' : null;
        if (reason) {
            exclusions.push({
                transactionId,
                reason,
                creditIds: [
                    row.rowId
                ]
            });
            continue;
        }
        const group = groups.get(transactionId) ?? [];
        group.push(row);
        groups.set(transactionId, group);
    }
    const transfers = [];
    for (const [transactionId, group] of groups){
        const [first] = group;
        if (group.some((c)=>c.senderId !== first.senderId || c.date !== first.date || c.paise !== first.paise)) {
            exclusions.push({
                transactionId,
                reason: 'conflicting_duplicate',
                creditIds: ids(group)
            });
        } else {
            transfers.push(trace(packet, group));
        }
    }
    transfers.sort((a, b)=>compare(a.date, b.date) || compare(a.transactionId, b.transactionId));
    exclusions.sort((a, b)=>compare(a.transactionId, b.transactionId) || compare(a.creditIds[0], b.creditIds[0]));
    const used = new Set(transfers.flatMap((t)=>[
            ...t.ownerIds,
            ...t.relationshipIds,
            ...t.assertionIds
        ]));
    const ledgerPaise = transfers.reduce((n, t)=>n + t.paise, 0);
    const familyPaise = transfers.reduce((n, t)=>n + (t.verdict === 'family' ? t.paise : 0), 0);
    const missingFlags = packet.flaggedIds.filter((id)=>!present.has(id)).sort();
    return {
        ledgerPaise,
        familyPaise,
        unattributedPaise: ledgerPaise - familyPaise,
        partial: exclusions.some((x)=>x.reason === 'conflicting_duplicate'),
        transfers,
        exclusions,
        missingFlags,
        unusedEvidenceIds: ids(packet.evidence.filter((e)=>!used.has(e.rowId))),
        actions: recommendations(packet, transfers, exclusions, missingFlags)
    };
}

export const samples = {
  "ordinary": {
    "caseId": "CASE4714",
    "recipientId": "AC9",
    "recipientPersonId": "P9",
    "from": "2026-12-01",
    "to": "2026-12-15",
    "alertReason": "Review the context for the flagged incoming credits.",
    "flaggedIds": [
      "T1",
      "T2",
      "T3",
      "T4"
    ],
    "credits": [
      {
        "rowId": "C1",
        "transactionId": "T1",
        "date": "2026-12-01",
        "senderId": "AC1",
        "displayName": "River Linden",
        "recipientId": "AC9",
        "paise": 4000000
      },
      {
        "rowId": "C2",
        "transactionId": "T2",
        "date": "2026-12-05",
        "senderId": "AC1",
        "displayName": "River Linden",
        "recipientId": "AC9",
        "paise": 4000000
      },
      {
        "rowId": "C3",
        "transactionId": "T3",
        "date": "2026-12-10",
        "senderId": "AC1",
        "displayName": "River Linden",
        "recipientId": "AC9",
        "paise": 4000000
      },
      {
        "rowId": "C4",
        "transactionId": "T4",
        "date": "2026-12-15",
        "senderId": "AC1",
        "displayName": "River Linden",
        "recipientId": "AC9",
        "paise": 4000000
      }
    ],
    "evidence": [
      {
        "rowId": "O1",
        "type": "ownership",
        "senderId": "AC1",
        "personId": "P1",
        "from": "2026-12-01",
        "to": "2026-12-15"
      },
      {
        "rowId": "R1",
        "type": "relationship",
        "personId": "P1",
        "recipientPersonId": "P9",
        "role": "parent",
        "from": "2026-12-01",
        "to": "2026-12-15"
      }
    ]
  },
  "decoy": {
    "caseId": "CASE4714",
    "recipientId": "AC9",
    "recipientPersonId": "P9",
    "from": "2026-12-01",
    "to": "2026-12-15",
    "alertReason": "Review the context for the flagged incoming credits.",
    "flaggedIds": [
      "T1",
      "T2",
      "T3",
      "T4"
    ],
    "credits": [
      {
        "rowId": "C1",
        "transactionId": "T1",
        "date": "2026-12-01",
        "senderId": "AC1",
        "displayName": "River Linden",
        "recipientId": "AC9",
        "paise": 4000000
      },
      {
        "rowId": "C2",
        "transactionId": "T2",
        "date": "2026-12-05",
        "senderId": "AC1",
        "displayName": "River Linden",
        "recipientId": "AC9",
        "paise": 4000000
      },
      {
        "rowId": "C3",
        "transactionId": "T3",
        "date": "2026-12-10",
        "senderId": "AC1",
        "displayName": "River Linden",
        "recipientId": "AC9",
        "paise": 4000000
      },
      {
        "rowId": "C4",
        "transactionId": "T4",
        "date": "2026-12-15",
        "senderId": "AC2",
        "displayName": "River Linden",
        "recipientId": "AC9",
        "paise": 4000000
      }
    ],
    "evidence": [
      {
        "rowId": "O1",
        "type": "ownership",
        "senderId": "AC1",
        "personId": "P1",
        "from": "2026-12-01",
        "to": "2026-12-15"
      },
      {
        "rowId": "R1",
        "type": "relationship",
        "personId": "P1",
        "recipientPersonId": "P9",
        "role": "parent",
        "from": "2026-12-01",
        "to": "2026-12-15"
      }
    ]
  },
  "conflict": {
    "caseId": "CASE4714",
    "recipientId": "AC9",
    "recipientPersonId": "P9",
    "from": "2026-12-01",
    "to": "2026-12-15",
    "alertReason": "Review the context for the flagged incoming credits.",
    "flaggedIds": [
      "T1",
      "T2",
      "T3",
      "T4"
    ],
    "credits": [
      {
        "rowId": "C1",
        "transactionId": "T1",
        "date": "2026-12-01",
        "senderId": "AC1",
        "displayName": "River Linden",
        "recipientId": "AC9",
        "paise": 4000000
      },
      {
        "rowId": "C2",
        "transactionId": "T2",
        "date": "2026-12-05",
        "senderId": "AC1",
        "displayName": "River Linden",
        "recipientId": "AC9",
        "paise": 4000000
      },
      {
        "rowId": "C3",
        "transactionId": "T3",
        "date": "2026-12-10",
        "senderId": "AC1",
        "displayName": "River Linden",
        "recipientId": "AC9",
        "paise": 4000000
      },
      {
        "rowId": "C4",
        "transactionId": "T4",
        "date": "2026-12-15",
        "senderId": "AC1",
        "displayName": "River Linden",
        "recipientId": "AC9",
        "paise": 4000000
      },
      {
        "rowId": "C5",
        "transactionId": "T4",
        "date": "2026-12-15",
        "senderId": "AC1",
        "displayName": "River Linden",
        "recipientId": "AC9",
        "paise": 4000001
      }
    ],
    "evidence": [
      {
        "rowId": "O1",
        "type": "ownership",
        "senderId": "AC1",
        "personId": "P1",
        "from": "2026-12-01",
        "to": "2026-12-15"
      },
      {
        "rowId": "R1",
        "type": "relationship",
        "personId": "P1",
        "recipientPersonId": "P9",
        "role": "parent",
        "from": "2026-12-01",
        "to": "2026-12-15"
      }
    ]
  }
};
