//! Construction of the `nostr-sdk` client used for every account.

use std::ops::Deref;

use nostr_sdk::prelude::{
    Client, Event, EventBuilder, FinalizeEvent, Keys, SendEventOutput, SignerAuthenticator,
};

use crate::error::Error;

/// The relay client of one account, together with the keys that sign for it.
///
/// Since nostr-sdk 0.45 the client no longer holds a signer: events are signed
/// before they are handed to it, and NIP-42 `AUTH` goes through a separate
/// authenticator. Keeping both here means every publish signs with the
/// account's own keys, the way `send_event_builder` used to. It derefs to
/// [`Client`] for everything that does not sign (relays, subscriptions,
/// notifications).
#[derive(Clone)]
pub struct AccountClient {
    client: Client,
    keys: Keys,
}

impl AccountClient {
    /// Build the relay client with both trust-relevant options pinned explicitly
    /// rather than inherited from upstream defaults:
    ///
    /// * `verify_subscriptions` (off by default) makes the SDK drop events that
    ///   do not match the filters we asked for. Relays are untrusted and can push
    ///   anything down the socket, and an inbound event is agent input — so this
    ///   is a prompt-injection boundary, not a tidiness knob. Group access is
    ///   re-checked in `bus` regardless.
    /// * NIP-42 authentication answers relay challenges with the account keys.
    ///   Buzz relays challenge every connection before granting NIP-29 group
    ///   scopes, and without an authenticator the SDK leaves challenges
    ///   unanswered.
    ///
    /// Both settings decide what reaches the agent, so they are built here — and
    /// exercised end to end against a relay in `tests/` — rather than inline
    /// where a subscription change could quietly break delivery.
    #[must_use]
    pub fn new(keys: Keys) -> Self {
        let client = Client::builder()
            .verify_subscriptions(true)
            .authenticator(SignerAuthenticator::new(keys.clone()))
            .build();
        Self { client, keys }
    }

    /// The keys this account signs with.
    #[must_use]
    pub fn keys(&self) -> &Keys {
        &self.keys
    }

    /// Sign `builder` with the account keys.
    pub fn sign(&self, builder: EventBuilder) -> Result<Event, Error> {
        Ok(builder.finalize(&self.keys)?)
    }

    /// Sign `builder` with the account keys and send it to every write relay.
    pub async fn publish(&self, builder: EventBuilder) -> Result<SendEventOutput, Error> {
        let event = self.sign(builder)?;
        Ok(self.client.send_event(&event).await?)
    }
}

impl std::fmt::Debug for AccountClient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AccountClient")
            .field("pubkey", &self.keys.public_key().to_hex())
            .finish_non_exhaustive()
    }
}

impl Deref for AccountClient {
    type Target = Client;

    fn deref(&self) -> &Client {
        &self.client
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use nostr_sdk::prelude::Kind;

    use super::*;

    #[test]
    fn sign_uses_the_account_keys() {
        let keys = Keys::generate();
        let client = AccountClient::new(keys.clone());
        let event = client
            .sign(EventBuilder::new(Kind::TextNote, "hi"))
            .expect("sign");
        assert_eq!(event.pubkey, keys.public_key());
        assert!(event.verify().is_ok());
    }

    #[tokio::test]
    async fn publish_without_relays_fails() {
        let client = AccountClient::new(Keys::generate());
        let result = client
            .publish(EventBuilder::new(Kind::TextNote, "hi"))
            .await;
        assert!(result.is_err(), "publishing with no relay must fail");
    }
}
