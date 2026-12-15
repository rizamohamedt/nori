// Node supplies bounded, validated rows. The ABI uses case-local numeric IDs
// and row indexes. The module has no host imports, sockets, or filesystem access.
use std::cell::RefCell;
use std::collections::BTreeMap;

#[derive(Clone, Copy)]
struct Link {
    target: u32,
    from: u32,
    to: u32,
    row: u32,
}

#[derive(Default)]
struct Index {
    ownership: BTreeMap<u32, Vec<Link>>,
    relationships: BTreeMap<(u32, u32), Vec<Link>>,
    owner_rows: Vec<u32>,
    relationship_rows: Vec<u32>,
}

fn resolve(links: Option<&Vec<Link>>, day: u32, sources: &mut Vec<u32>) -> Option<Result<u32, ()>> {
    sources.clear();
    let mut target = None;
    let mut conflict = false;
    for link in links
        .into_iter()
        .flatten()
        .filter(|link| link.from <= day && day <= link.to)
    {
        sources.push(link.row);
        match target {
            None => target = Some(link.target),
            Some(previous) => conflict |= previous != link.target,
        }
    }
    if conflict {
        Some(Err(()))
    } else {
        target.map(Ok)
    }
}

thread_local! {
    static INDEX: RefCell<Index> = RefCell::new(Index::default());
}

#[no_mangle]
pub extern "C" fn add_owner(account: u32, person: u32, from: u32, to: u32, row: u32) {
    INDEX.with(|index| {
        index
            .borrow_mut()
            .ownership
            .entry(account)
            .or_default()
            .push(Link {
                target: person,
                from,
                to,
                row,
            });
    });
}

#[no_mangle]
pub extern "C" fn add_relationship(
    person: u32,
    recipient: u32,
    role: u32,
    from: u32,
    to: u32,
    row: u32,
) {
    INDEX.with(|index| {
        index
            .borrow_mut()
            .relationships
            .entry((person, recipient))
            .or_default()
            .push(Link {
                target: role,
                from,
                to,
                row,
            });
    });
}

#[no_mangle]
pub extern "C" fn trace(account: u32, recipient: u32, day: u32) -> u32 {
    INDEX.with(|index| {
        let mut index = index.borrow_mut();
        let Index {
            ownership,
            relationships,
            owner_rows,
            relationship_rows,
        } = &mut *index;
        relationship_rows.clear();
        let person = match resolve(ownership.get(&account), day, owner_rows) {
            None => return 0,
            Some(Err(())) => return 1,
            Some(Ok(person)) => person,
        };
        match resolve(
            relationships.get(&(person, recipient)),
            day,
            relationship_rows,
        ) {
            None => 2,
            Some(Err(())) => 3,
            Some(Ok(role)) => 4 + role,
        }
    })
}

#[no_mangle]
pub extern "C" fn source_count(kind: u32) -> u32 {
    INDEX.with(|index| {
        let index = index.borrow();
        if kind == 0 {
            index.owner_rows.len() as u32
        } else {
            index.relationship_rows.len() as u32
        }
    })
}

#[no_mangle]
pub extern "C" fn source_row(kind: u32, position: usize) -> u32 {
    INDEX.with(|index| {
        let index = index.borrow();
        let rows = if kind == 0 {
            &index.owner_rows
        } else {
            &index.relationship_rows
        };
        rows.get(position).copied().unwrap_or(u32::MAX)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conflict_preserves_sources_and_clears_prior_relationship() {
        add_owner(1, 2, 1, 5, 0);
        add_relationship(2, 3, 0, 1, 5, 1);
        assert_eq!(trace(1, 3, 5), 4);
        assert_eq!(source_row(1, 0), 1);
        add_owner(1, 4, 5, 7, 2);
        assert_eq!(trace(1, 3, 5), 1);
        assert_eq!(source_row(0, 0), 0);
        assert_eq!(source_row(0, 1), 2);
        assert_eq!(source_count(1), 0);
        assert_eq!(trace(1, 3, 8), 0);
    }
}
