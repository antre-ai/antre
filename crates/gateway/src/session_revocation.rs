//! Drop the live connections of one revoked browser session.

use antre_protocol::EventFrame;

use crate::state::GatewayState;

impl GatewayState {
    /// Send `auth.credentials_changed` to the WebSocket clients opened with
    /// browser session `session_id`, then close them. Other clients stay
    /// connected. Returns how many were closed.
    pub async fn disconnect_auth_session(&self, session_id: &str, reason: &str) -> usize {
        let frame = EventFrame::new(
            "auth.credentials_changed",
            serde_json::json!({ "reason": reason }),
            self.broadcaster.next_seq(),
        );
        let json = serde_json::to_string(&frame).ok();
        let conn_ids: Vec<String> = {
            let registry = self.client_registry.read().await;
            registry
                .clients
                .values()
                .filter(|client| client.auth_session_id.as_deref() == Some(session_id))
                .map(|client| {
                    if let Some(json) = &json {
                        client.send(json);
                    }
                    client.conn_id.clone()
                })
                .collect()
        };
        for conn_id in &conn_ids {
            self.close_client(conn_id).await;
        }
        if !conn_ids.is_empty() {
            tracing::info!(
                reason,
                closed = conn_ids.len(),
                "disconnected the clients of a revoked session"
            );
        }
        conn_ids.len()
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use crate::state::tests::{mock_client, test_state};

    #[tokio::test]
    async fn only_the_revoked_sessions_clients_are_dropped() {
        let state = test_state();
        let (mut phone, mut phone_rx) = mock_client("phone");
        phone.auth_session_id = Some("aaaa".into());
        let (mut laptop, mut laptop_rx) = mock_client("laptop");
        laptop.auth_session_id = Some("bbbb".into());
        let (api_client, _api_rx) = mock_client("api");
        state.register_client(phone).await;
        state.register_client(laptop).await;
        state.register_client(api_client).await;

        assert_eq!(
            state
                .disconnect_auth_session("aaaa", "session_revoked")
                .await,
            1
        );

        assert_eq!(state.client_count().await, 2);
        let frame = phone_rx.try_recv().unwrap();
        assert!(frame.contains("auth.credentials_changed"));
        assert!(frame.contains("session_revoked"));
        assert!(laptop_rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn an_unknown_session_closes_nothing() {
        let state = test_state();
        let (client, _rx) = mock_client("conn");
        state.register_client(client).await;
        assert_eq!(
            state
                .disconnect_auth_session("zzzz", "session_revoked")
                .await,
            0
        );
        assert_eq!(state.client_count().await, 1);
    }
}
