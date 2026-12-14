//! The inbound DM pipeline end to end, against nostr-sdk's in-process relay.
//!
//! Each test runs the production subscription loop (`bus::run_subscription_loop`)
//! on an [`AccountClient`] and talks to it from a second client the way a
//! Nostr user would: NIP-04 and NIP-44 DMs, NIP-59 gift wraps, slash command
//! replies, the OTP challenge, a relay restart and a relay that demands NIP-42
//! `AUTH`. No network access is involved: the relay binds to loopback.

#![allow(clippy::expect_used, clippy::unwrap_used)]

use std::{
    sync::{Arc, Mutex, RwLock},
    time::Duration,
};

use {
    antre_channels::{
        ChannelEvent, ChannelEventSink, ChannelMessageMeta, ChannelReplyTarget,
        Result as ChannelResult, gating::DmPolicy, otp::OtpState,
    },
    antre_nostr::{
        bus, client::AccountClient, config::NostrAccountConfig, gift_wrap, groups,
        reply_ctx::ReplyContexts,
    },
    async_trait::async_trait,
    nostr_sdk::prelude::{
        ClientNotification, EventBuilder, Filter, FinalizeEvent, Keys, Kind, LocalRelay,
        LocalRelayBuilderNip42, PublicKey, RelayStatus, RelayUrl, StreamExt, Tag, nip04, nip44,
    },
    tokio_util::sync::CancellationToken,
};

/// Upper bound for anything that should happen promptly on loopback.
const PROMPT: Duration = Duration::from_secs(10);

/// Upper bound for the SDK's own reconnect, whose first retry waits about ten
/// seconds by default.
const RECONNECT: Duration = Duration::from_secs(45);

/// Records what the subscription loop hands to the gateway.
#[derive(Default)]
struct RecordingSink {
    dispatched: Mutex<Vec<(String, String)>>,
    disabled: Mutex<Vec<String>>,
    otp_challenges: Mutex<usize>,
}

impl RecordingSink {
    fn dispatched(&self) -> Vec<(String, String)> {
        self.dispatched.lock().unwrap().clone()
    }

    async fn wait_for_dispatch(&self, count: usize, within: Duration) -> Vec<(String, String)> {
        tokio::time::timeout(within, async {
            loop {
                let got = self.dispatched();
                if got.len() >= count {
                    return got;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("message dispatched to the gateway in time")
    }
}

#[async_trait]
impl ChannelEventSink for RecordingSink {
    async fn emit(&self, event: ChannelEvent) {
        if matches!(event, ChannelEvent::OtpChallenge { .. }) {
            *self.otp_challenges.lock().unwrap() += 1;
        }
    }

    async fn dispatch_to_chat(
        &self,
        text: &str,
        reply_to: ChannelReplyTarget,
        _meta: ChannelMessageMeta,
    ) {
        self.dispatched
            .lock()
            .unwrap()
            .push((reply_to.chat_id, text.to_string()));
    }

    async fn dispatch_command(
        &self,
        command: &str,
        _reply_to: ChannelReplyTarget,
        _sender_id: Option<&str>,
    ) -> ChannelResult<String> {
        Ok(format!("ran {command}"))
    }

    async fn request_disable_account(&self, _channel_type: &str, account_id: &str, _reason: &str) {
        self.disabled.lock().unwrap().push(account_id.to_string());
    }
}

/// A bot account running the production subscription loop.
struct Bot {
    client: AccountClient,
    keys: Keys,
    sink: Arc<RecordingSink>,
    cancel: CancellationToken,
    task: tokio::task::JoinHandle<()>,
}

impl Bot {
    async fn start(url: &RelayUrl, config: NostrAccountConfig) -> Self {
        let keys = Keys::generate();
        let client = AccountClient::new(keys.clone());
        client.add_relay(url).await.expect("add relay");
        client.connect().and_wait(PROMPT).await;

        let allowlist = antre_nostr::keys::normalize_pubkeys(&config.allowed_pubkeys);
        let otp = OtpState::new(config.otp_cooldown_secs);
        let sink = Arc::new(RecordingSink::default());
        let cancel = CancellationToken::new();
        let task = tokio::spawn(bus::run_subscription_loop(
            client.clone(),
            keys.clone(),
            Arc::new(tokio::sync::RwLock::new(config)),
            Arc::new(RwLock::new(allowlist)),
            Arc::new(Mutex::new(otp)),
            Arc::new(Mutex::new(ReplyContexts::new())),
            "acct".to_string(),
            Arc::clone(&sink) as Arc<dyn ChannelEventSink>,
            cancel.clone(),
        ));
        // The loop subscribes asynchronously; wait until every REQ is out so a
        // message published next is not older than the subscription.
        wait_for_subscriptions(&client).await;

        Self {
            client,
            keys,
            sink,
            cancel,
            task,
        }
    }

    fn pubkey(&self) -> PublicKey {
        self.keys.public_key()
    }

    async fn stop(self) {
        self.cancel.cancel();
        self.task.await.expect("loop task");
        self.client.shutdown().await;
    }
}

async fn wait_for_subscriptions(client: &AccountClient) {
    tokio::time::timeout(PROMPT, async {
        while client.subscriptions().await.len() < 2 {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("subscription loop subscribed");
}

/// Open DM policy, so a test only exercises delivery.
fn open_config() -> NostrAccountConfig {
    NostrAccountConfig {
        dm_policy: DmPolicy::Open,
        ..Default::default()
    }
}

/// A user client connected to `url`.
async fn user(url: &RelayUrl) -> AccountClient {
    let client = AccountClient::new(Keys::generate());
    client.add_relay(url).await.expect("add relay");
    client.connect().and_wait(PROMPT).await;
    client
}

async fn running_relay(builder: nostr_sdk::prelude::LocalRelayBuilder) -> (LocalRelay, RelayUrl) {
    let relay = builder.build();
    relay.run().await.expect("start relay");
    let url = relay.url().await;
    (relay, url)
}

/// Publish a legacy kind:4 DM whose content was encrypted with `encrypt`.
async fn send_kind4(from: &AccountClient, to: PublicKey, content: String) {
    let output = from
        .publish(EventBuilder::new(Kind::EncryptedDirectMessage, content).tag(Tag::public_key(to)))
        .await
        .expect("publish DM");
    assert!(!output.success.is_empty(), "relay accepted the DM");
}

/// Wait for the next gift wrap addressed to `user` and return its plaintext.
async fn next_gift_wrapped_reply(
    user: &AccountClient,
    notifications: &mut (impl StreamExt<Item = ClientNotification> + Unpin),
) -> (PublicKey, String) {
    tokio::time::timeout(PROMPT, async {
        loop {
            if let Some(ClientNotification::Event { event, .. }) = notifications.next().await
                && event.kind == Kind::GiftWrap
            {
                let (sender, text, _) =
                    gift_wrap::unwrap_gift_wrap(user.keys(), &event).expect("unwrap reply");
                return (sender, text);
            }
        }
    })
    .await
    .expect("gift-wrapped reply in time")
}

/// Subscribe `user` to gift wraps addressed to it and return its notifications.
async fn gift_wrap_inbox(
    user: &AccountClient,
) -> impl StreamExt<Item = ClientNotification> + Unpin + use<> {
    let notifications = user.notifications();
    user.subscribe(
        Filter::new()
            .kind(Kind::GiftWrap)
            .pubkey(user.keys().public_key()),
    )
    .await
    .expect("subscribe to gift wraps");
    notifications
}

#[tokio::test]
async fn nip04_dm_reaches_the_gateway() {
    let (_relay, url) = running_relay(LocalRelay::builder()).await;
    let bot = Bot::start(&url, open_config()).await;
    let alice = user(&url).await;

    let content = nip04::encrypt(alice.keys().secret_key(), &bot.pubkey(), "hello over nip04")
        .expect("encrypt");
    send_kind4(&alice, bot.pubkey(), content).await;

    let got = bot.sink.wait_for_dispatch(1, PROMPT).await;
    assert_eq!(got, vec![(
        alice.keys().public_key().to_hex(),
        "hello over nip04".to_string()
    )]);
    bot.stop().await;
}

#[tokio::test]
async fn nip44_payload_in_a_kind4_dm_is_decrypted() {
    let (_relay, url) = running_relay(LocalRelay::builder()).await;
    let bot = Bot::start(&url, open_config()).await;
    let alice = user(&url).await;

    let content = nip44::encrypt(
        alice.keys().secret_key(),
        &bot.pubkey(),
        "hello over nip44",
        nip44::Version::V2,
    )
    .expect("encrypt");
    send_kind4(&alice, bot.pubkey(), content).await;

    let got = bot.sink.wait_for_dispatch(1, PROMPT).await;
    assert_eq!(got[0].1, "hello over nip44");
    bot.stop().await;
}

#[tokio::test]
async fn gift_wrapped_dm_reaches_the_gateway() {
    let (_relay, url) = running_relay(LocalRelay::builder()).await;
    let bot = Bot::start(&url, open_config()).await;
    let alice = user(&url).await;

    let wrap =
        gift_wrap::gift_wrap_dm(alice.keys(), &bot.pubkey(), "hello under wraps").expect("wrap");
    alice.send_event(&wrap).await.expect("publish gift wrap");

    let got = bot.sink.wait_for_dispatch(1, PROMPT).await;
    assert_eq!(got, vec![(
        alice.keys().public_key().to_hex(),
        "hello under wraps".to_string()
    )]);
    bot.stop().await;
}

/// A slash command is answered by a gift-wrapped DM from the bot, which the
/// sender can unwrap — the full send path of a reply.
#[tokio::test]
async fn command_reply_comes_back_gift_wrapped() {
    let (_relay, url) = running_relay(LocalRelay::builder()).await;
    let bot = Bot::start(&url, open_config()).await;
    let alice = user(&url).await;
    let mut inbox = gift_wrap_inbox(&alice).await;

    let wrap = gift_wrap::gift_wrap_dm(alice.keys(), &bot.pubkey(), "/new").expect("wrap");
    alice.send_event(&wrap).await.expect("publish gift wrap");

    let (sender, text) = next_gift_wrapped_reply(&alice, &mut inbox).await;
    assert_eq!(sender, bot.pubkey());
    assert_eq!(text, "ran new");
    assert!(
        bot.sink.dispatched().is_empty(),
        "commands never reach the chat"
    );
    bot.stop().await;
}

/// A stranger is never left without an answer: with OTP self-approval on, the
/// bot replies with the challenge prompt and raises the challenge for the admin.
#[tokio::test]
async fn stranger_gets_the_otp_challenge_in_reply() {
    let (_relay, url) = running_relay(LocalRelay::builder()).await;
    let bot = Bot::start(&url, NostrAccountConfig {
        dm_policy: DmPolicy::Allowlist,
        otp_self_approval: true,
        ..Default::default()
    })
    .await;
    let stranger = user(&url).await;
    let mut inbox = gift_wrap_inbox(&stranger).await;

    let wrap = gift_wrap::gift_wrap_dm(stranger.keys(), &bot.pubkey(), "let me in").expect("wrap");
    stranger.send_event(&wrap).await.expect("publish gift wrap");

    let (sender, text) = next_gift_wrapped_reply(&stranger, &mut inbox).await;
    assert_eq!(sender, bot.pubkey());
    assert!(text.contains("PIN challenge"), "unexpected reply: {text}");
    assert_eq!(*bot.sink.otp_challenges.lock().unwrap(), 1);
    assert!(
        bot.sink.dispatched().is_empty(),
        "stranger must not reach the chat"
    );
    bot.stop().await;
}

/// The SDK keeps the loop's subscriptions across a reconnect: after the relay
/// restarts, the bot is subscribed again without any action on our side.
#[tokio::test]
async fn dms_flow_again_after_the_relay_restarts() {
    let (relay, url) = running_relay(LocalRelay::builder()).await;
    let port: u16 = url
        .to_string()
        .trim_end_matches('/')
        .rsplit(':')
        .next()
        .and_then(|port| port.parse().ok())
        .expect("relay port");

    let bot = Bot::start(&url, open_config()).await;
    relay.shutdown();
    let relay_handle = bot.client.relay(&url).await.expect("relay").expect("added");
    tokio::time::timeout(PROMPT, async {
        while relay_handle.status() == RelayStatus::Connected {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("bot noticed the relay went away");

    let (_restarted, _) = running_relay(LocalRelay::builder().port(port)).await;
    tokio::time::timeout(RECONNECT, async {
        while relay_handle.status() != RelayStatus::Connected {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .expect("bot reconnected to the restarted relay");

    let alice = user(&url).await;
    let wrap = gift_wrap::gift_wrap_dm(alice.keys(), &bot.pubkey(), "still there?").expect("wrap");
    alice.send_event(&wrap).await.expect("publish gift wrap");

    let got = bot.sink.wait_for_dispatch(1, PROMPT).await;
    assert_eq!(got[0].1, "still there?");
    bot.stop().await;
}

/// A relay that demands NIP-42 `AUTH` for both reading and writing (as Buzz
/// does before granting group scopes) still delivers DMs to the bot and
/// accepts its group replies: the account client answers the challenge.
#[tokio::test]
async fn nip42_relay_is_authenticated_for_reads_and_writes() {
    let (_relay, url) =
        running_relay(LocalRelay::builder().nip42(LocalRelayBuilderNip42::read_and_write())).await;

    // A client without an authenticator is refused, so the relay really
    // enforces AUTH and the assertions below are meaningful.
    let anonymous = nostr_sdk::prelude::Client::new();
    anonymous.add_relay(&url).await.expect("add relay");
    anonymous.connect().and_wait(PROMPT).await;
    let refused = anonymous
        .send_event(
            &EventBuilder::new(Kind::TextNote, "anon")
                .finalize(&Keys::generate())
                .expect("sign"),
        )
        .await;
    assert!(
        refused.map(|out| out.success.is_empty()).unwrap_or(true),
        "relay must refuse unauthenticated writes"
    );

    let bot = Bot::start(&url, NostrAccountConfig {
        dm_policy: DmPolicy::Open,
        groups: vec!["grp".to_string()],
        ..Default::default()
    })
    .await;
    let alice = user(&url).await;

    let wrap = gift_wrap::gift_wrap_dm(alice.keys(), &bot.pubkey(), "authed hello").expect("wrap");
    alice.send_event(&wrap).await.expect("publish gift wrap");
    let got = bot.sink.wait_for_dispatch(1, PROMPT).await;
    assert_eq!(got[0].1, "authed hello");

    groups::send_group_message(
        &bot.client,
        groups::group_chat_kind(),
        "grp",
        "reply",
        None,
        None,
    )
    .await
    .expect("authenticated group publish is accepted");
    bot.stop().await;
}

/// Shutting the client down ends the notification stream; the loop must ask
/// the gateway to disable the account rather than spin or exit silently.
#[tokio::test]
async fn client_shutdown_requests_account_disable() {
    let (_relay, url) = running_relay(LocalRelay::builder()).await;
    let bot = Bot::start(&url, open_config()).await;

    bot.client.shutdown().await;
    tokio::time::timeout(PROMPT, bot.task)
        .await
        .expect("loop exits after shutdown")
        .expect("loop task");
    assert_eq!(*bot.sink.disabled.lock().unwrap(), vec!["acct".to_string()]);
}
