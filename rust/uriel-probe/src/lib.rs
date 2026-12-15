//! Acceptance probe for a future embedded Uriel evidence store. The live bank
//! path and SQLite receipt state do not depend on this crate.

#[cfg(test)]
mod tests {
    use std::{fs, path::Path};
    use uriel_core::{Graph, MemoryBudget, Props, RelId, Result, Value};

    fn props(rows: &[(&str, &str)]) -> Props {
        rows.iter()
            .map(|&(key, value)| (key.to_string(), Value::from(value)))
            .collect()
    }

    fn write_evidence(path: &Path, source: Option<&str>) -> Result<Option<RelId>> {
        let graph = Graph::open(path, MemoryBudget::mib(80))?;
        let mut tx = graph.begin_write()?;
        let account = tx.create_node(&["SenderAccount"], props(&[("id", "AC1")]))?;
        let person = tx.create_node(&["Person"], props(&[("id", "P1")]))?;
        let edge = source
            .map(|s| {
                tx.create_rel(
                    account,
                    person,
                    "DOCUMENTED_OWNER",
                    props(&[("source", s), ("from", "2026-12-01"), ("to", "2026-12-15")]),
                )
            })
            .transpose()?;
        tx.commit()?;
        Ok(edge)
    }

    #[test]
    fn case_files_preserve_evidence_through_reopen_and_cold_restore() {
        let directory = tempfile::tempdir().unwrap();
        let case_a = directory.path().join("case-a.redb");
        let case_b = directory.path().join("case-b.redb");
        let restored = directory.path().join("restored-a.redb");

        let id = write_evidence(&case_a, Some("/evidence/0"))
            .unwrap()
            .unwrap();
        write_evidence(&case_b, None).unwrap();
        // The writer has closed the file. This is a cold copy, not a live backup.
        fs::copy(&case_a, &restored).unwrap();

        for path in [case_a, restored] {
            let graph = Graph::open_read_only(path, MemoryBudget::mib(80)).unwrap();
            let read = graph.begin_read().unwrap();
            let evidence = read.get_rel(id).unwrap().unwrap();
            assert_eq!(
                evidence.props,
                props(&[
                    ("source", "/evidence/0"),
                    ("from", "2026-12-01"),
                    ("to", "2026-12-15")
                ])
            );
        }
        let other = Graph::open_read_only(case_b, MemoryBudget::mib(80)).unwrap();
        assert!(other.begin_read().unwrap().get_rel(id).unwrap().is_none());
    }
}
