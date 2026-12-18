use {super::*, std::sync::Mutex};

/// Reports an account, and remembers the output cap it was called with.
#[derive(Default)]
struct Inner {
    caps: Arc<Mutex<Vec<Option<u32>>>>,
    fast: bool,
}

#[async_trait::async_trait]
impl LlmProvider for Inner {
    fn name(&self) -> &str {
        "inner"
    }

    fn id(&self) -> &str {
        "raw"
    }

    fn account(&self) -> Option<AccountRef> {
        Some(AccountRef {
            id: "acc_inner".into(),
            slug: if self.fast {
                "fast"
            } else {
                "slow"
            }
            .into(),
            label: "Inner".into(),
        })
    }

    async fn complete(
        &self,
        _messages: &[ChatMessage],
        _tools: &[serde_json::Value],
    ) -> anyhow::Result<CompletionResponse> {
        anyhow::bail!("refused")
    }

    async fn complete_with_options(
        &self,
        messages: &[ChatMessage],
        tools: &[serde_json::Value],
        options: &AgentToolControls,
    ) -> anyhow::Result<CompletionResponse> {
        self.caps.lock().unwrap().push(options.max_output_tokens);
        self.complete(messages, tools).await
    }

    fn stream(
        &self,
        _messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        Box::pin(tokio_stream::empty())
    }

    fn stream_with_tools_and_options(
        &self,
        messages: Vec<ChatMessage>,
        _tools: Vec<serde_json::Value>,
        options: AgentToolControls,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        self.caps.lock().unwrap().push(options.max_output_tokens);
        self.stream(messages)
    }

    fn supports_fast_mode(&self) -> bool {
        true
    }

    fn with_fast_mode(self: Arc<Self>) -> Option<Arc<dyn LlmProvider>> {
        Some(Arc::new(Self {
            caps: Arc::clone(&self.caps),
            fast: true,
        }))
    }

    fn probe_timeout(&self) -> Duration {
        Duration::from_secs(7)
    }
}

#[tokio::test]
async fn the_registered_model_keeps_its_account_cap_and_fast_mode() {
    let spec = antre_model_catalog::ModelSpec {
        max_output: Some(1_000),
        ..antre_model_catalog::ModelSpec::new("raw")
    };
    antre_model_catalog::global::write(|catalog| {
        catalog.set_provider_rows(
            antre_model_catalog::Source::Live,
            "registered-model-test",
            vec![spec],
        );
    });
    let inner = Inner::default();
    let caps = Arc::clone(&inner.caps);
    let provider = Arc::new(RegistryModelProvider {
        model_id: "registered-model-test::raw".into(),
        catalog_provider: "registered-model-test".into(),
        catalog_model: "raw".into(),
        inner: Arc::new(inner),
    });
    assert!(provider.supports_fast_mode());
    assert_eq!(provider.probe_timeout(), Duration::from_secs(7));

    let fast = provider.with_fast_mode().unwrap();
    assert_eq!(fast.id(), "registered-model-test::raw");
    assert_eq!(fast.context_limits().max_output, Some(1_000));
    assert_eq!(fast.account().unwrap().slug, "fast");

    let identity =
        ProviderIdentity::new("inner", "registered-model-test::raw").with_account(fast.account());
    let options = AgentToolControls {
        max_output_tokens: Some(64_000),
        ..AgentToolControls::default()
    };
    let mut attempts = Vec::new();
    let refused = fast
        .complete_with_options_tracked(&[], &[], &options, &mut |attempt| attempts.push(attempt))
        .await;
    assert!(refused.is_err());
    assert_eq!(attempts, [
        ProviderAttemptEvent::Started(identity.clone()),
        ProviderAttemptEvent::Failed {
            identity: identity.clone(),
            error: "refused".into(),
        },
    ]);
    let events: Vec<TrackedStreamEvent> = fast
        .stream_with_tools_and_options_tracked(vec![], vec![], options)
        .collect()
        .await;
    assert!(matches!(
        events.as_slice(),
        [TrackedStreamEvent::Attempt(ProviderAttemptEvent::Started(started))] if *started == identity
    ));
    assert_eq!(*caps.lock().unwrap(), [Some(1_000), Some(1_000)]);
}

/// A wrapper that leaves out a method gets the trait's default and silently
/// loses what the wrapped provider does.
#[test]
fn wrappers_forward_every_method() {
    let crates = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let read = |path: &str| std::fs::read_to_string(crates.join(path)).unwrap();
    let methods = |source: &str, start: &str| -> Vec<String> {
        let body = source.split_once(start).unwrap().1;
        let body = body.split_once("\n}").unwrap().0;
        body.lines()
            .filter_map(|line| {
                let line = line.strip_prefix("    ")?;
                let line = line.strip_prefix("async ").unwrap_or(line);
                let (name, _) = line.strip_prefix("fn ")?.split_once('(')?;
                Some(name.to_string())
            })
            .collect()
    };
    let wanted = methods(&read("agents/src/model/stream.rs"), "pub trait LlmProvider");
    assert!(wanted.len() > 20, "{wanted:?}");
    for (path, wrapper) in [
        ("agents/src/provider_accounts.rs", "AccountPool"),
        ("agents/src/provider_chain.rs", "ProviderChain"),
        ("providers/src/opencode_zen.rs", "ZenProvider"),
        (
            "providers/src/registry/registered_model.rs",
            "RegistryModelProvider",
        ),
    ] {
        let found = methods(&read(path), &format!("impl LlmProvider for {wrapper}"));
        let missing: Vec<&String> = wanted.iter().filter(|name| !found.contains(name)).collect();
        assert!(missing.is_empty(), "{wrapper} does not forward {missing:?}");
    }
}
