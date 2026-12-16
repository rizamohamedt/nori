"""Recompute the owner challenge from the packets alone, using the field instructions."""
import json
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

ACTIONS = (
    'conflicting_duplicate', 'missing_flag', 'owner_conflict',
    'relationship_conflict', 'missing_owner', 'missing_relationship',
    'other', 'scope', 'review',
)


@dataclass
class Booking:
    tx: str
    sender: str
    amount: int
    flagged: bool
    bucket: str
    person: str | None
    citations: set[str]


def row_ids(rows):
    return {row['rowId'] for row in rows}


def covers(record, day):
    return record['from'] <= day <= record['to']


def total(bookings, flagged_only=False):
    return sum(b.amount for b in bookings if b.flagged or not flagged_only)


def largest(bookings, field):
    partition = defaultdict(list)
    for b in bookings:
        key = getattr(b, field)
        assert key is not None
        partition[key].append(b)
    if not partition:
        return None, []
    winner = min(partition, key=lambda key: (-total(partition[key]),
                                            -total(partition[key], True), key))
    return winner, partition[winner]


def assess(p):
    actions = {name: set() for name in ACTIONS}
    actions['review'].add('/caseId')
    flags = set(p['flaggedIds'])
    absent = flags.difference(r['transactionId'] for r in p['credits'])
    for n, tx in enumerate(p['flaggedIds']):
        if tx in absent:
            actions['missing_flag'].add(f'/flaggedIds/{n}')
    unpriced = absent.copy()

    groups = defaultdict(list)
    for r in p['credits']:
        if r['recipientId'] == p['recipientId'] and covers(p, r['date']):
            groups[r['transactionId']].append(r)
        else:
            actions['scope'].add(r['rowId'])
            unpriced.add(r['transactionId'])

    ledger = []
    for tx, copies in groups.items():
        cids = row_ids(copies)
        variants = {(r['senderId'], r['date'], r['paise']) for r in copies}
        if len(variants) != 1:
            actions['conflicting_duplicate'].update(cids)
            unpriced.add(tx)
            continue
        sender, day, amount = variants.pop()
        evidence = [r for r in p['evidence'] if covers(r, day)]
        owners = [r for r in evidence if r['type'] == 'ownership' and r['senderId'] == sender]
        people = {r['personId'] for r in owners}
        person = None
        relationships = []
        if len(people) != 1:
            bucket = 'ownerGap'
            if people:
                actions['owner_conflict'].update(row_ids(owners))
            else:
                actions['missing_owner'].update(cids)
        else:
            person = people.pop()
            relationships = [r for r in evidence if r['type'] == 'relationship'
                             and r['personId'] == person
                             and r['recipientPersonId'] == p['recipientPersonId']]
            roles = {r['role'] for r in relationships}
            if not roles:
                bucket = 'relationshipGap'
                actions['missing_relationship'].update(cids | row_ids(owners))
            elif len(roles) > 1:
                bucket = 'relationshipGap'
                actions['relationship_conflict'].update(row_ids(relationships))
            elif roles == {'other'}:
                bucket = 'other'
                actions['other'].update(row_ids(relationships))
            else:
                assert roles <= {'spouse', 'parent', 'child', 'sibling'}
                bucket = 'family'
        ledger.append(Booking(tx, sender, amount, tx in flags, bucket, person,
                              cids | row_ids(owners) | row_ids(relationships)))

    first = next(action for action in ACTIONS if actions[action])
    buckets = defaultdict(list)
    for booking in ledger:
        buckets[booking.bucket].append(booking)
    gaps = buckets['ownerGap'] + buckets['relationshipGap']
    sender, sender_rows = largest(gaps, 'sender')
    person, person_rows = largest(buckets['relationshipGap'], 'person')
    out = dict(
        counted=total(ledger), family=total(buckets['family']), other=total(buckets['other']),
        gap=total(gaps), flaggedGap=total(gaps, True), partial=bool(actions['conflicting_duplicate']),
        first=first, sources=sorted(actions[first]), topSender=sender, topGap=total(sender_rows),
        unpriced=sorted(unpriced), ownerGap=total(buckets['ownerGap']),
        relationshipGap=total(buckets['relationshipGap']), topPerson=person,
        personGap=total(person_rows), personFlaggedGap=total(person_rows, True),
        personAccounts=sorted({b.sender for b in person_rows}),
        personTransfers=sorted({b.tx for b in person_rows}),
        personSources=sorted({source for b in person_rows for source in b.citations}),
    )
    assert out['counted'] == out['family'] + out['other'] + out['gap']
    assert out['gap'] == out['ownerGap'] + out['relationshipGap']
    assert 0 <= out['personFlaggedGap'] <= out['personGap'] <= out['relationshipGap']
    assert len(out) == 19
    return out


if __name__ == '__main__':
    import sys
    packets = [json.loads(line) for line in sys.stdin]
    key = json.loads(Path(__file__).with_name('answers.json').read_text(encoding='utf-8'))
    results = [{'id': case['id'], 'expected': assess(case['packet'])} for case in packets]
    if len(results) != 10 or results != key['answers']:
        raise SystemExit('The packet stream and the independent calculation disagree with the answer key.')
    print('Independent calculation matched all 19 fields on 10 packets.')
