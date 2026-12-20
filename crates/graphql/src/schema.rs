//! Schema construction and type alias.

use std::sync::Arc;

use {
    antre_service_traits::Services, async_graphql::Schema, serde_json::Value,
    tokio::sync::broadcast,
};

use crate::{
    access::AccessControl, context::GqlContext, mutations::MutationRoot, queries::QueryRoot,
    subscriptions::SubscriptionRoot,
};

/// The full Antre GraphQL schema type.
pub type AntreSchema = Schema<QueryRoot, MutationRoot, SubscriptionRoot>;

/// Build the GraphQL schema with a services bundle and broadcast channel.
///
/// The `services` bundle holds all domain service trait objects. Both the RPC
/// layer and GraphQL resolvers share these same instances — no indirection.
///
/// The `broadcast_tx` is a `tokio::sync::broadcast::Sender` that carries
/// `(event_name, payload)` tuples for subscriptions.
///
/// Each request must carry a [`crate::access::CallerAccess`] in its data, or
/// every operation is refused.
pub fn build_schema(
    services: Arc<Services>,
    broadcast_tx: broadcast::Sender<(String, Value)>,
) -> AntreSchema {
    let ctx = Arc::new(GqlContext {
        broadcast_tx,
        services,
    });

    Schema::build(QueryRoot, MutationRoot, SubscriptionRoot)
        .data(ctx)
        .extension(AccessControl)
        .finish()
}
