use serde_json::Value;

const MAX_EDITS: usize = 16;

struct ResolvedEdit<'a> {
    start: usize,
    end: usize,
    replace: &'a str,
    index: usize,
}

pub(super) fn patch(source: &str, edits: &Value, max: usize) -> Result<String, String> {
    let items = edits
        .as_array()
        .ok_or_else(|| "edits must be an array".to_string())?;
    if items.is_empty() {
        return Err("edits must not be empty".to_string());
    }
    if items.len() > MAX_EDITS {
        return Err(format!("too many edits: max {MAX_EDITS}"));
    }

    let mut resolved = Vec::with_capacity(items.len());
    for (index, item) in items.iter().enumerate() {
        let map = item
            .as_object()
            .ok_or_else(|| format!("edit {index} must be an object"))?;
        for key in map.keys() {
            if key != "find" && key != "replace" {
                return Err(format!("edit {index} has unknown key: {key}"));
            }
        }
        let find = map
            .get("find")
            .and_then(Value::as_str)
            .ok_or_else(|| format!("edit {index} must have string 'find'"))?;
        let replace = map
            .get("replace")
            .and_then(Value::as_str)
            .ok_or_else(|| format!("edit {index} must have string 'replace'"))?;

        if find.is_empty() {
            return Err(format!("edit {index} 'find' must not be empty"));
        }
        if find == replace {
            return Err(format!("edit {index} is a no-op"));
        }

        let start = source
            .find(find)
            .ok_or_else(|| format!("edit {index} 'find' not found"))?;
        let next = start + find.chars().next().expect("non-empty").len_utf8();
        if source[next..].contains(find) {
            return Err(format!("edit {index} 'find' is ambiguous"));
        }
        let end = start + find.len();
        resolved.push(ResolvedEdit {
            start,
            end,
            replace,
            index,
        });
    }

    resolved.sort_unstable_by_key(|edit| (edit.start, edit.end));
    for pair in resolved.windows(2) {
        if pair[1].start < pair[0].end {
            return Err(format!(
                "edits {} and {} overlap",
                pair[0].index, pair[1].index
            ));
        }
    }

    let removed: usize = resolved.iter().map(|edit| edit.end - edit.start).sum();
    let mut out_len = source.len() - removed;
    for edit in &resolved {
        out_len = out_len
            .checked_add(edit.replace.len())
            .ok_or_else(|| "output exceeds max size".to_string())?;
        if out_len > max {
            return Err(format!("output size exceeds max {max}"));
        }
    }

    let mut out = String::with_capacity(out_len);
    let mut cursor = 0;
    for edit in &resolved {
        out.push_str(&source[cursor..edit.start]);
        out.push_str(edit.replace);
        cursor = edit.end;
    }
    out.push_str(&source[cursor..]);

    if out == source {
        return Err("patch is a no-op".to_string());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::patch;
    use serde_json::json;

    #[test]
    fn applies_single_multiple_adjacent_and_swap_edits() {
        let out = patch(
            "hello world",
            &json!([{"find": "world", "replace": "rust"}]),
            64,
        )
        .unwrap();
        assert_eq!(out, "hello rust");

        // Out-of-order, adjacent, and swap against ORIGINAL only.
        let out = patch(
            "abcd",
            &json!([
                {"find": "cd", "replace": "AB"},
                {"find": "ab", "replace": "CD"}
            ]),
            64,
        )
        .unwrap();
        assert_eq!(out, "CDAB");

        let out = patch(
            "a1b2",
            &json!([
                {"find": "a1", "replace": "b2"},
                {"find": "b2", "replace": "a1"}
            ]),
            64,
        )
        .unwrap();
        assert_eq!(out, "b2a1");
    }

    #[test]
    fn handles_unicode_and_overlapping_unicode_matches() {
        let out = patch(
            "café 🚀 αβ",
            &json!([
                {"find": "é", "replace": "é"},
                {"find": "🚀", "replace": "✨"},
                {"find": "αβ", "replace": "γ"}
            ]),
            64,
        )
        .unwrap();
        assert_eq!(out, "café ✨ γ");

        // Overlapping multibyte match must be rejected as ambiguous.
        assert!(patch("ééé", &json!([{"find": "éé", "replace": "x"}]), 64).is_err());
    }

    #[test]
    fn rejects_invalid_shapes_and_counts() {
        assert!(patch("abc", &json!({}), 64).is_err());
        assert!(patch("abc", &json!([]), 64).is_err());
        assert!(patch("abc", &json!(["not-an-object"]), 64).is_err());
        assert!(patch("abc", &json!([{"find": "a"}]), 64).is_err());
        assert!(patch("abc", &json!([{"find": "a", "replace": 1}]), 64).is_err());
        assert!(
            patch(
                "abc",
                &json!([{"find": "a", "replace": "b", "extra": true}]),
                64
            )
            .is_err()
        );

        let too_many: Vec<_> = (0..17)
            .map(|i| json!({"find": format!("k{i};"), "replace": format!("v{i};")}))
            .collect();
        let src: String = (0..17).map(|i| format!("k{i};")).collect();
        assert!(patch(&src, &json!(too_many), 256).is_err());

        let sixteen: Vec<_> = (0..16)
            .map(|i| json!({"find": format!("k{i};"), "replace": format!("v{i};")}))
            .collect();
        let src16: String = (0..16).map(|i| format!("k{i};")).collect();
        let expected16: String = (0..16).map(|i| format!("v{i};")).collect();
        assert_eq!(patch(&src16, &json!(sixteen), 256).unwrap(), expected16);
    }

    #[test]
    fn rejects_empty_missing_ambiguous_overlap_noop_and_oversized() {
        // Empty find and missing target.
        assert!(patch("abc", &json!([{"find": "", "replace": "x"}]), 64).is_err());
        assert!(patch("abc", &json!([{"find": "z", "replace": "x"}]), 64).is_err());

        // Ambiguous non-overlapping and overlapping ASCII matches.
        assert!(patch("aba", &json!([{"find": "a", "replace": "x"}]), 64).is_err());
        assert!(patch("aaa", &json!([{"find": "aa", "replace": "x"}]), 64).is_err());

        // Overlapping edits: partial, nested, identical.
        assert!(
            patch(
                "abcde",
                &json!([
                    {"find": "abc", "replace": "X"},
                    {"find": "cde", "replace": "Y"}
                ]),
                64
            )
            .is_err()
        );
        assert!(
            patch(
                "abcde",
                &json!([
                    {"find": "abcde", "replace": "X"},
                    {"find": "bcd", "replace": "Y"}
                ]),
                64
            )
            .is_err()
        );
        assert!(
            patch(
                "abc",
                &json!([
                    {"find": "ab", "replace": "X"},
                    {"find": "ab", "replace": "Y"}
                ]),
                64
            )
            .is_err()
        );

        // Per-edit and whole-patch no-ops.
        assert!(patch("abc", &json!([{"find": "a", "replace": "a"}]), 64).is_err());
        assert!(
            patch(
                "abc",
                &json!([
                    {"find": "a", "replace": "a"},
                    {"find": "b", "replace": "B"}
                ]),
                64
            )
            .is_err()
        );
        assert!(
            patch(
                "foo bar",
                &json!([
                    {"find": "foo ", "replace": "foo"},
                    {"find": "bar", "replace": " bar"}
                ]),
                64
            )
            .is_err()
        );

        // Size limit: reject > max, allow == max, allow shrinking source > max.
        assert!(patch("hi", &json!([{"find": "hi", "replace": "hello"}]), 4).is_err());
        assert_eq!(
            patch("hi", &json!([{"find": "hi", "replace": "hello"}]), 5).unwrap(),
            "hello"
        );
        assert_eq!(
            patch(
                "hello world",
                &json!([{"find": "hello ", "replace": ""}]),
                5
            )
            .unwrap(),
            "world"
        );
    }
}
