use {super::*, secrecy::SecretString};

fn test_voice_provider(id: VoiceProviderId) -> VoiceProviderInfo {
    let meta = id.meta();
    VoiceProviderInfo {
        id,
        name: String::new(),
        provider_type: String::new(),
        category: String::new(),
        available: false,
        enabled: false,
        preferred: false,
        key_source: None,
        key_placeholder: meta.key_placeholder.map(str::to_string),
        key_url: meta.key_url.map(str::to_string),
        key_url_label: meta.key_url_label.map(str::to_string),
        binary_path: None,
        status: None,
        capabilities: serde_json::json!({}),
        settings: serde_json::json!({}),
        settings_summary: None,
    }
}

#[test]
fn parse_voice_provider_list_aliases() {
    assert_eq!(
        VoiceProviderId::parse_tts_list_id("openai"),
        Some(VoiceProviderId::OpenaiTts)
    );
    assert_eq!(
        VoiceProviderId::parse_tts_list_id("google-tts"),
        Some(VoiceProviderId::GoogleTts)
    );
    assert_eq!(
        VoiceProviderId::parse_stt_list_id("elevenlabs"),
        Some(VoiceProviderId::ElevenlabsStt)
    );
    assert_eq!(
        VoiceProviderId::parse_stt_list_id("sherpa-onnx"),
        Some(VoiceProviderId::SherpaOnnx)
    );
}

#[test]
fn filter_listed_voice_providers_keeps_all_when_list_is_empty() {
    let filtered = filter_listed_voice_providers(
        vec![
            test_voice_provider(VoiceProviderId::OpenaiTts),
            test_voice_provider(VoiceProviderId::GoogleTts),
        ],
        &[],
        VoiceProviderId::parse_tts_list_id,
    );
    assert_eq!(filtered.len(), 2);
}

#[test]
fn filter_listed_voice_providers_filters_tts_ids() {
    let filtered = filter_listed_voice_providers(
        vec![
            test_voice_provider(VoiceProviderId::OpenaiTts),
            test_voice_provider(VoiceProviderId::GoogleTts),
            test_voice_provider(VoiceProviderId::Piper),
        ],
        &["openai".to_string(), "piper".to_string()],
        VoiceProviderId::parse_tts_list_id,
    );
    let ids: Vec<_> = filtered.into_iter().map(|p| p.id).collect();
    assert_eq!(ids, vec![
        VoiceProviderId::OpenaiTts,
        VoiceProviderId::Piper
    ]);
}

#[tokio::test]
async fn detect_voice_providers_marks_selected_stt_provider_when_some() {
    let mut config = antre_config::AntreConfig::default();
    config.voice.stt.enabled = true;
    config.voice.stt.provider = Some(VoiceSttProvider::Whisper);
    config.voice.stt.whisper.api_key = Some(SecretString::from("test-whisper-key".to_string()));

    let detected = detect_voice_providers(&config).await;
    let Some(stt) = detected["stt"].as_array() else {
        panic!("stt list missing");
    };
    let Some(whisper) = stt.iter().find(|provider| provider["id"] == "whisper") else {
        panic!("whisper provider missing");
    };

    assert_eq!(whisper["enabled"], serde_json::json!(true));
}

#[tokio::test]
async fn detect_voice_providers_does_not_mark_stt_preferred_when_none() {
    let mut config = antre_config::AntreConfig::default();
    config.voice.stt.enabled = true;
    config.voice.stt.provider = None;
    config.voice.stt.whisper.api_key = Some(SecretString::from("test-whisper-key".to_string()));

    let detected = detect_voice_providers(&config).await;
    let Some(stt) = detected["stt"].as_array() else {
        panic!("stt list missing");
    };
    let preferred_count = stt
        .iter()
        .filter(|provider| provider["preferred"].as_bool() == Some(true))
        .count();

    assert_eq!(preferred_count, 0);
}

#[test]
fn apply_voice_provider_settings_stores_base_urls() {
    let mut config = antre_config::AntreConfig::default();

    apply_voice_provider_settings(
        &mut config,
        "openai",
        &serde_json::json!({
            "baseUrl": "http://127.0.0.1:8003/v1",
        }),
    );
    apply_voice_provider_settings(
        &mut config,
        "whisper",
        &serde_json::json!({
            "baseUrl": "http://127.0.0.1:8001/v1",
            "model": "gpt-4o-mini-transcribe",
            "realtimeModel": "gpt-realtime-whisper",
        }),
    );
    assert_eq!(
        config.voice.stt.whisper.realtime_model.as_deref(),
        Some("gpt-realtime-whisper")
    );

    assert_eq!(
        config.voice.tts.openai.base_url.as_deref(),
        Some("http://127.0.0.1:8003/v1")
    );
    assert_eq!(
        config.voice.stt.whisper.base_url.as_deref(),
        Some("http://127.0.0.1:8001/v1")
    );
    assert_eq!(config.voice.stt.provider, Some(VoiceSttProvider::Whisper));
    assert!(config.voice.stt.enabled);
    assert_eq!(
        config.voice.stt.whisper.model.as_deref(),
        Some("gpt-4o-mini-transcribe")
    );
}

#[test]
fn apply_voice_provider_settings_clears_base_urls_when_requested() {
    let mut config = antre_config::AntreConfig::default();
    config.voice.tts.openai.base_url = Some("http://127.0.0.1:8003/v1".to_string());
    config.voice.stt.whisper.base_url = Some("http://127.0.0.1:8001/v1".to_string());
    config.voice.stt.whisper.model = Some("gpt-4o-mini-transcribe".to_string());

    apply_voice_provider_settings(
        &mut config,
        "openai",
        &serde_json::json!({
            "baseUrl": "",
        }),
    );
    apply_voice_provider_settings(
        &mut config,
        "whisper",
        &serde_json::json!({
            "baseUrl": "",
            "model": "",
        }),
    );

    assert_eq!(config.voice.tts.openai.base_url, None);
    assert_eq!(config.voice.stt.whisper.base_url, None);
    assert_eq!(config.voice.stt.whisper.model, None);
}

#[tokio::test]
async fn detect_voice_providers_marks_whisper_available_when_base_url_configured() {
    let mut config = antre_config::AntreConfig::default();
    config.voice.stt.whisper.base_url = Some("http://127.0.0.1:8001/v1".to_string());

    let detected = detect_voice_providers(&config).await;
    let Some(stt) = detected["stt"].as_array() else {
        panic!("stt list missing");
    };
    let Some(whisper) = stt.iter().find(|provider| provider["id"] == "whisper") else {
        panic!("whisper provider missing");
    };

    assert_eq!(whisper["available"], serde_json::json!(true));
    assert_eq!(whisper["keySource"], serde_json::json!("config"));
    assert_eq!(
        whisper["settings"]["baseUrl"],
        serde_json::json!("http://127.0.0.1:8001/v1")
    );
    assert_eq!(
        whisper["capabilities"]["realtimeModelChoices"],
        serde_json::json!([
            "gpt-live-transcribe",
            "gpt-realtime-whisper",
            "gpt-4o-transcribe",
            "gpt-4o-mini-transcribe"
        ])
    );
}

#[test]
fn apply_voice_provider_settings_stores_gemini_models() {
    let mut config = antre_config::AntreConfig::default();
    apply_voice_provider_settings(
        &mut config,
        "gemini",
        &serde_json::json!({
            "model": "gemini-3.5-transcribe",
            "realtimeModel": "gemini-3.5-transcribe-live",
        }),
    );
    assert_eq!(
        config.voice.stt.gemini.model.as_deref(),
        Some("gemini-3.5-transcribe")
    );
    assert_eq!(
        config.voice.stt.gemini.realtime_model.as_deref(),
        Some("gemini-3.5-transcribe-live")
    );

    apply_voice_provider_settings(
        &mut config,
        "gemini",
        &serde_json::json!({ "realtimeModel": "" }),
    );
    assert_eq!(config.voice.stt.gemini.realtime_model, None);

    let gemini = enrich_voice_provider(test_voice_provider(VoiceProviderId::Gemini), &config);
    assert_eq!(
        gemini.capabilities["realtimeModelChoices"],
        serde_json::json!(["gemini-3.5-transcribe-live"])
    );
    assert_eq!(
        gemini.settings["model"],
        serde_json::json!("gemini-3.5-transcribe")
    );
}

#[test]
fn voxtral_compatibility_reports_stable_codes() {
    let python = serde_json::json!({ "available": true, "sufficient": false, "version": "3.8.10" });
    let cuda = serde_json::json!({ "available": true, "sufficient": false, "memory_mb": 6144 });
    let (compatible, reasons) = check_voxtral_compatibility("macos", "aarch64", &python, &cuda);
    assert!(!compatible);
    assert_eq!(reasons, vec![
        VoxtralIssue::MacosLimited,
        VoxtralIssue::ArmLimited,
        VoxtralIssue::PythonTooOld,
        VoxtralIssue::GpuLowVram,
    ]);
    assert_eq!(
        serde_json::to_value(&reasons).unwrap_or_default(),
        serde_json::json!([
            "macos_limited",
            "arm_limited",
            "python_too_old",
            "gpu_low_vram"
        ])
    );
}

#[test]
fn voxtral_compatibility_reports_missing_python_and_gpu() {
    let missing = serde_json::json!({ "available": false });
    let (compatible, reasons) =
        check_voxtral_compatibility("windows", "x86_64", &missing, &missing);
    assert!(!compatible);
    assert_eq!(reasons, vec![
        VoxtralIssue::WindowsNeedsWsl,
        VoxtralIssue::PythonMissing,
        VoxtralIssue::NoNvidiaGpu,
    ]);
}

#[test]
fn voxtral_compatibility_passes_on_capable_linux() {
    let python = serde_json::json!({ "available": true, "sufficient": true });
    let cuda = serde_json::json!({ "available": true, "sufficient": true });
    let (compatible, reasons) = check_voxtral_compatibility("linux", "x86_64", &python, &cuda);
    assert!(compatible);
    assert!(reasons.is_empty());
}

#[test]
fn provider_info_sends_codes_instead_of_english_text() {
    let mut provider = test_voice_provider(VoiceProviderId::VoxtralLocal);
    provider.status = Some(VoiceProviderStatus::ServerNotRunning);
    let json = serde_json::to_value(&provider).unwrap_or_default();
    assert_eq!(json["id"], "voxtral-local");
    assert_eq!(json["status"], "server_not_running");
    assert!(json.get("description").is_none());
    assert!(json.get("hint").is_none());
    assert!(json.get("statusMessage").is_none());
}

#[test]
fn generic_api_key_placeholders_are_left_to_the_ui() {
    let deepgram =
        serde_json::to_value(test_voice_provider(VoiceProviderId::Deepgram)).unwrap_or_default();
    assert!(deepgram.get("keyPlaceholder").is_none());
    let groq = serde_json::to_value(test_voice_provider(VoiceProviderId::Groq)).unwrap_or_default();
    assert_eq!(groq["keyPlaceholder"], "gsk_...");
}
