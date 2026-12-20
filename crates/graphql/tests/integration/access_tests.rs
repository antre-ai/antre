//! Every field of the schema is behind a declared operation.

use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{Arc, Mutex},
    time::Duration,
};

use {
    antre_graphql::{
        access::{AccessDenied, AccessPolicy, CallerAccess},
        operations::{Operation, all_operations},
    },
    async_graphql::{
        Request,
        parser::{
            parse_schema,
            types::{BaseType, FieldDefinition, TypeKind, TypeSystemDefinition},
        },
    },
    serde_json::json,
    tokio_stream::StreamExt,
};

use crate::common::{MockDispatch, build_test_schema};

const ROOTS: [(&str, &str); 3] = [
    ("query", "QueryRoot"),
    ("mutation", "MutationRoot"),
    ("subscription", "SubscriptionRoot"),
];

/// Refuses everything, and keeps what it was asked.
#[derive(Default)]
struct DenyAll {
    asked: Mutex<Vec<String>>,
}

impl DenyAll {
    fn refuse(&self, name: &str) -> Result<(), AccessDenied> {
        self.asked
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .push(name.to_string());
        Err(AccessDenied {
            code: "UNAUTHORIZED".into(),
            message: format!("refused: {name}"),
        })
    }
}

impl AccessPolicy for DenyAll {
    fn check_method(&self, method: &str) -> Result<(), AccessDenied> {
        self.refuse(method)
    }

    fn check_event(&self, event: &str) -> Result<(), AccessDenied> {
        self.refuse(event)
    }
}

/// The object types of the schema, with their fields.
fn object_types() -> BTreeMap<String, Vec<FieldDefinition>> {
    let (schema, _) = build_test_schema(MockDispatch::new());
    let document = parse_schema(schema.sdl()).expect("schema parses");
    document
        .definitions
        .into_iter()
        .filter_map(|definition| match definition {
            TypeSystemDefinition::Type(definition) => Some(definition.node),
            _ => None,
        })
        .filter_map(|definition| match definition.kind {
            TypeKind::Object(object) => Some((
                definition.name.node.to_string(),
                object.fields.into_iter().map(|field| field.node).collect(),
            )),
            _ => None,
        })
        .collect()
}

fn named_type(base: &BaseType) -> &str {
    match base {
        BaseType::Named(name) => name.as_str(),
        BaseType::List(inner) => named_type(&inner.base),
    }
}

/// An operation of the schema, with a document that runs it.
struct Case {
    type_name: String,
    field: String,
    document: String,
}

/// Every field reached through namespaces only, found from the schema itself.
fn cases() -> Vec<Case> {
    let types = object_types();
    let namespaces: BTreeSet<&str> = all_operations()
        .filter_map(|(_, _, operation)| match operation {
            Operation::Namespace(child) => Some(child),
            _ => None,
        })
        .collect();
    let mut cases = Vec::new();
    for (keyword, root) in ROOTS {
        let mut pending = vec![(root.to_string(), Vec::<String>::new())];
        while let Some((type_name, parents)) = pending.pop() {
            for field in &types[&type_name] {
                let name = field.name.node.to_string();
                let target = named_type(&field.ty.node.base);
                if namespaces.contains(target) {
                    let mut parents = parents.clone();
                    parents.push(name);
                    pending.push((target.to_string(), parents));
                    continue;
                }
                let selection = if types.contains_key(target) {
                    " { __typename }"
                } else {
                    ""
                };
                let open: String = parents
                    .iter()
                    .map(|parent| format!("{parent} {{ "))
                    .collect();
                let close = " }".repeat(parents.len());
                cases.push(Case {
                    document: format!(
                        "{keyword} {{ {open}{name}{}{selection}{close} }}",
                        arguments(field)
                    ),
                    type_name: type_name.clone(),
                    field: name,
                });
            }
        }
    }
    cases
}

/// A value for each required argument, so that the document is valid.
fn arguments(field: &FieldDefinition) -> String {
    let values: Vec<String> = field
        .arguments
        .iter()
        .map(|argument| &argument.node)
        .filter(|argument| !argument.ty.node.nullable && argument.default_value.is_none())
        .map(|argument| {
            let value = match &argument.ty.node.base {
                BaseType::List(_) => "[]",
                BaseType::Named(name) => match name.as_str() {
                    "Int" | "Float" => "1",
                    "Boolean" => "true",
                    "Json" => "{}",
                    _ => "\"x\"",
                },
            };
            format!("{}: {value}", argument.name.node)
        })
        .collect();
    if values.is_empty() {
        String::new()
    } else {
        format!("({})", values.join(", "))
    }
}

#[test]
fn every_field_of_the_schema_declares_its_operation() {
    let types = object_types();
    let declared: BTreeMap<(&str, &str), Operation> = all_operations()
        .map(|(type_name, field, operation)| ((type_name, field), operation))
        .collect();

    let missing: Vec<String> = cases()
        .iter()
        .filter(|case| !declared.contains_key(&(case.type_name.as_str(), case.field.as_str())))
        .map(|case| format!("{}.{}", case.type_name, case.field))
        .collect();
    assert!(
        missing.is_empty(),
        "declare these fields in operations.rs: {missing:?}"
    );

    for ((type_name, field), operation) in declared {
        let definition = types
            .get(type_name)
            .and_then(|fields| fields.iter().find(|entry| entry.name.node == field))
            .unwrap_or_else(|| panic!("{type_name}.{field} is declared but not in the schema"));
        if let Operation::Namespace(child) = operation {
            assert_eq!(named_type(&definition.ty.node.base), child);
        }
    }
}

/// The check stops at the operation, so a result must not hold a resolver that
/// takes arguments and does work of its own.
#[test]
fn the_fields_of_a_result_take_no_argument() {
    let operation_types: BTreeSet<&str> =
        all_operations().map(|(type_name, ..)| type_name).collect();
    for (type_name, fields) in object_types() {
        if operation_types.contains(type_name.as_str()) {
            continue;
        }
        for field in fields {
            assert!(
                field.arguments.is_empty(),
                "{type_name}.{} takes arguments",
                field.name.node
            );
        }
    }
}

#[tokio::test]
async fn a_refused_operation_never_reaches_its_service() {
    let mock = MockDispatch::new();
    let (schema, events) = build_test_schema(mock.clone());

    for case in cases() {
        let policy = Arc::new(DenyAll::default());
        let request = Request::new(&case.document)
            .data(CallerAccess(Arc::clone(&policy) as Arc<dyn AccessPolicy>));
        let mut answers = schema.execute_stream(request);
        let answer = tokio::time::timeout(Duration::from_secs(5), answers.next())
            .await
            .unwrap_or_else(|_| panic!("{} stays open", case.document))
            .unwrap_or_else(|| panic!("{} has no answer", case.document));

        let asked = policy
            .asked
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        assert_eq!(asked.len(), 1, "{}: {:?}", case.document, answer.errors);
        assert_eq!(
            answer.errors[0].message,
            format!("refused: {}", asked[0]),
            "{}",
            case.document
        );
    }
    assert_eq!(mock.call_count(), 0);
    assert_eq!(events.receiver_count(), 0, "a refused subscription listens");
}

#[tokio::test]
async fn a_request_without_a_caller_is_refused() {
    let mock = MockDispatch::new();
    mock.set_response("health", json!({ "ok": true, "connections": 1 }));
    let (schema, _) = build_test_schema(mock.clone());

    let answer = schema.execute("{ health { ok } }").await;

    assert_eq!(answer.errors[0].message, "unknown caller");
    assert_eq!(mock.call_count(), 0);
}
