//! Who may resolve which field.
//!
//! Every query, mutation and subscription names the RPC method or the gateway
//! event it stands for. The scope it needs is decided by the [`AccessPolicy`]
//! of the caller, from the scope table of the RPC layer: no scope is written
//! here. A field without a declaration is refused for everyone.

use std::sync::Arc;

use async_graphql::{
    Context, Error, ErrorExtensions, PathSegment, ServerError, ServerResult, Value,
    extensions::{Extension, ExtensionContext, ExtensionFactory, NextResolve, ResolveInfo},
};

use crate::operations::{Operation, find_operation, is_operation_type};

/// What the caller of a request may do.
pub trait AccessPolicy: Send + Sync {
    /// Whether the caller may call this RPC method.
    fn check_method(&self, method: &str) -> Result<(), AccessDenied>;

    /// Whether the caller may receive this gateway event.
    fn check_event(&self, event: &str) -> Result<(), AccessDenied>;
}

/// A refusal, as shown to the caller.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{message}")]
pub struct AccessDenied {
    pub code: String,
    pub message: String,
}

impl AccessDenied {
    fn unauthorized(message: impl Into<String>) -> Self {
        Self {
            code: "UNAUTHORIZED".into(),
            message: message.into(),
        }
    }

    fn into_error(self) -> Error {
        let code = self.code;
        Error::new(self.message).extend_with(|_, extensions| extensions.set("code", code))
    }
}

/// The policy of one request, set in its data by the transport.
#[derive(Clone)]
pub struct CallerAccess(pub Arc<dyn AccessPolicy>);

fn check_operation(
    caller: Option<&CallerAccess>,
    parent_type: &str,
    field: &str,
) -> Result<Operation, AccessDenied> {
    let Some(CallerAccess(policy)) = caller else {
        return Err(AccessDenied::unauthorized("unknown caller"));
    };
    let Some(operation) = find_operation(parent_type, field) else {
        return Err(AccessDenied::unauthorized(format!(
            "no scope is declared for {parent_type}.{field}"
        )));
    };
    match operation {
        Operation::Namespace(_) => {},
        Operation::Method(method) => policy.check_method(method)?,
        Operation::Event(event) => policy.check_event(event)?,
    }
    Ok(operation)
}

/// Guard of every subscription, checked before its stream is opened.
///
/// [`AccessControl`] only sees a subscription once it has an event to send.
pub(crate) fn check_subscription(ctx: &Context<'_>) -> async_graphql::Result<()> {
    check_operation(
        ctx.data_opt::<CallerAccess>(),
        "SubscriptionRoot",
        ctx.field().name(),
    )
    .map(|_| ())
    .map_err(AccessDenied::into_error)
}

/// Checks every field before its resolver runs, wherever it is in the document.
pub(crate) struct AccessControl;

impl ExtensionFactory for AccessControl {
    fn create(&self) -> Arc<dyn Extension> {
        Arc::new(Self)
    }
}

impl AccessControl {
    fn check(ctx: &ExtensionContext<'_>, info: &ResolveInfo<'_>) -> Result<(), AccessDenied> {
        // Introspection describes the schema, which is public. The `__` prefix is
        // reserved by the GraphQL specification.
        if info.name.starts_with("__") || info.parent_type.starts_with("__") {
            return Ok(());
        }
        // The fields of a result, behind an operation that was already checked.
        if !is_operation_type(info.parent_type) {
            return Ok(());
        }
        let operation =
            check_operation(ctx.data_opt::<CallerAccess>(), info.parent_type, info.name)?;
        // A namespace that returned another type would open fields nobody checks.
        if let Operation::Namespace(child) = operation
            && info.return_type.trim_end_matches('!') != child
        {
            return Err(AccessDenied::unauthorized(format!(
                "no scope is declared for {}.{}",
                info.parent_type, info.name
            )));
        }
        Ok(())
    }
}

#[async_trait::async_trait]
impl Extension for AccessControl {
    async fn resolve(
        &self,
        ctx: &ExtensionContext<'_>,
        info: ResolveInfo<'_>,
        next: NextResolve<'_>,
    ) -> ServerResult<Option<Value>> {
        if let Err(denied) = Self::check(ctx, &info) {
            let path = info
                .path_node
                .to_string_vec()
                .into_iter()
                .map(PathSegment::Field)
                .collect();
            let error: ServerError = denied.into_error().into_server_error(info.field.name.pos);
            return Err(error.with_path(path));
        }
        next.run(ctx, info).await
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    struct AllowAll;

    impl AccessPolicy for AllowAll {
        fn check_method(&self, _method: &str) -> Result<(), AccessDenied> {
            Ok(())
        }

        fn check_event(&self, _event: &str) -> Result<(), AccessDenied> {
            Ok(())
        }
    }

    #[test]
    fn a_field_without_a_declaration_is_refused_to_everyone() {
        let caller = CallerAccess(Arc::new(AllowAll));
        assert!(check_operation(Some(&caller), "ChatMutation", "send").is_ok());
        for (parent_type, field) in [
            ("ChatMutation", "sendTwice"),
            ("QueryRoot", "secrets"),
            ("SubscriptionRoot", "secretEvent"),
        ] {
            let denied = check_operation(Some(&caller), parent_type, field)
                .expect_err("the field is not declared");
            assert!(denied.message.contains(&format!("{parent_type}.{field}")));
        }
    }
}
