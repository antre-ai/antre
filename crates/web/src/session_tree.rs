//! Groups a flat session list into trees, so a page of the list never splits
//! a session from its parent.

use std::collections::HashMap;

/// Splits `items` into trees, one per root session.
///
/// A tree is placed where its first member appears in `items`, so a child
/// updated recently pulls its whole tree up in a list sorted by recency.
/// Members keep their relative order. A session whose parent is absent, or
/// that sits on a parent cycle, counts as a root.
pub fn group_by_tree<T>(
    items: Vec<T>,
    key: impl Fn(&T) -> &str,
    parent: impl Fn(&T) -> Option<&str>,
) -> Vec<Vec<T>> {
    let index: HashMap<&str, usize> = items
        .iter()
        .enumerate()
        .map(|(position, item)| (key(item), position))
        .collect();
    let roots: Vec<usize> = (0..items.len())
        .map(|position| {
            let mut current = position;
            let mut steps = 0;
            while let Some(&up) = parent(&items[current]).and_then(|id| index.get(id)) {
                steps += 1;
                if up == position || steps > items.len() {
                    return position;
                }
                current = up;
            }
            current
        })
        .collect();

    let mut slot_of_root: HashMap<usize, usize> = HashMap::new();
    let mut groups: Vec<Vec<T>> = Vec::new();
    for (item, root) in items.into_iter().zip(roots) {
        let slot = *slot_of_root.entry(root).or_insert_with(|| {
            groups.push(Vec::new());
            groups.len() - 1
        });
        groups[slot].push(item);
    }
    groups
}

/// Session JSON as served by `sessions.list`: `key` and `parentSessionKey`.
pub fn group_json_by_tree(items: Vec<serde_json::Value>) -> Vec<Vec<serde_json::Value>> {
    group_by_tree(
        items,
        |item| {
            item.get("key")
                .and_then(|value| value.as_str())
                .unwrap_or("")
        },
        |item| {
            item.get("parentSessionKey")
                .and_then(|value| value.as_str())
        },
    )
}

/// One page of a session list, `limit` trees long, starting at tree `cursor`.
/// Returns the page and the cursor of the next one, if any. Pages hold whole
/// trees, so a child never arrives without its parent.
pub fn page_of_trees(
    items: Vec<serde_json::Value>,
    cursor: usize,
    limit: usize,
) -> (Vec<serde_json::Value>, Option<usize>) {
    let trees = group_json_by_tree(items);
    let start = cursor.min(trees.len());
    let end = start.saturating_add(limit).min(trees.len());
    let next = (end < trees.len()).then_some(end);
    (
        trees
            .into_iter()
            .skip(start)
            .take(end - start)
            .flatten()
            .collect(),
        next,
    )
}

#[cfg(test)]
mod tests {
    use {super::*, serde_json::json};

    fn keys(groups: &[Vec<serde_json::Value>]) -> Vec<Vec<&str>> {
        groups
            .iter()
            .map(|group| {
                group
                    .iter()
                    .filter_map(|item| item["key"].as_str())
                    .collect()
            })
            .collect()
    }

    #[test]
    fn a_child_listed_before_its_parent_joins_the_parent_tree() {
        let groups = group_json_by_tree(vec![
            json!({"key": "child", "parentSessionKey": "parent"}),
            json!({"key": "other"}),
            json!({"key": "parent"}),
            json!({"key": "grandchild", "parentSessionKey": "child"}),
        ]);
        assert_eq!(keys(&groups), [
            vec!["child", "parent", "grandchild"],
            vec!["other"]
        ]);
    }

    #[test]
    fn pages_never_split_a_tree() {
        let sessions = vec![
            json!({"key": "a"}),
            json!({"key": "b-child", "parentSessionKey": "b"}),
            json!({"key": "c"}),
            json!({"key": "b"}),
        ];
        let (first, next) = page_of_trees(sessions.clone(), 0, 2);
        let first: Vec<_> = first
            .iter()
            .filter_map(|item| item["key"].as_str())
            .collect();
        assert_eq!(first, ["a", "b-child", "b"]);
        assert_eq!(next, Some(2));
        let (second, next) = page_of_trees(sessions, 2, 2);
        assert_eq!(second.len(), 1);
        assert_eq!(second[0]["key"], "c");
        assert_eq!(next, None);
    }

    #[test]
    fn a_missing_parent_makes_the_child_a_root() {
        let groups = group_json_by_tree(vec![
            json!({"key": "orphan", "parentSessionKey": "gone"}),
            json!({"key": "root"}),
        ]);
        assert_eq!(keys(&groups), [vec!["orphan"], vec!["root"]]);
    }

    #[test]
    fn a_parent_cycle_does_not_loop() {
        let groups = group_json_by_tree(vec![
            json!({"key": "a", "parentSessionKey": "b"}),
            json!({"key": "b", "parentSessionKey": "a"}),
        ]);
        assert_eq!(groups.iter().map(Vec::len).sum::<usize>(), 2);
    }
}
