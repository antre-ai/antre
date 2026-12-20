//! Device records written by older releases.

use std::sync::Arc;

/// Persisted layout of `wacore::store::Device` as of whatsapp-rust 0.5.
///
/// postcard is not self-describing, so records written before 0.6 fail to
/// decode once `Device` gained trailing fields (`server_has_prekeys`,
/// `nct_salt`, `server_cert_chain`). Losing this record would drop the
/// WhatsApp pairing and force a QR re-scan, so `load()` falls back to this
/// shim and upgrades the record in place. Field order, types and serde
/// attributes must match 0.5 exactly.
#[derive(serde::Serialize, serde::Deserialize)]
pub(super) struct LegacyDevice05 {
    pub(super) pn: Option<wacore_binary::jid::Jid>,
    pub(super) lid: Option<wacore_binary::jid::Jid>,
    pub(super) registration_id: u32,
    #[serde(with = "wacore::store::device::key_pair_serde")]
    pub(super) noise_key: wacore::libsignal::protocol::KeyPair,
    #[serde(with = "wacore::store::device::key_pair_serde")]
    pub(super) identity_key: wacore::libsignal::protocol::KeyPair,
    #[serde(with = "wacore::store::device::key_pair_serde")]
    pub(super) signed_pre_key: wacore::libsignal::protocol::KeyPair,
    pub(super) signed_pre_key_id: u32,
    #[serde(with = "serde_big_array::BigArray")]
    pub(super) signed_pre_key_signature: [u8; 64],
    pub(super) adv_secret_key: [u8; 32],
    #[serde(with = "wacore::store::device::account_serde", default)]
    pub(super) account: Option<Arc<waproto::whatsapp::AdvSignedDeviceIdentity>>,
    pub(super) push_name: String,
    pub(super) app_version_primary: u32,
    pub(super) app_version_secondary: u32,
    pub(super) app_version_tertiary: u32,
    pub(super) app_version_last_fetched_ms: i64,
    #[serde(default)]
    pub(super) edge_routing_info: Option<Vec<u8>>,
    #[serde(default)]
    pub(super) props_hash: Option<String>,
    #[serde(default)]
    pub(super) next_pre_key_id: u32,
}

impl From<LegacyDevice05> for wacore::store::Device {
    fn from(legacy: LegacyDevice05) -> Self {
        Self {
            pn: legacy.pn,
            lid: legacy.lid,
            registration_id: legacy.registration_id,
            noise_key: legacy.noise_key,
            identity_key: legacy.identity_key,
            signed_pre_key: legacy.signed_pre_key,
            signed_pre_key_id: legacy.signed_pre_key_id,
            signed_pre_key_signature: legacy.signed_pre_key_signature,
            adv_secret_key: legacy.adv_secret_key,
            account: legacy.account,
            push_name: legacy.push_name,
            app_version_primary: legacy.app_version_primary,
            app_version_secondary: legacy.app_version_secondary,
            app_version_tertiary: legacy.app_version_tertiary,
            app_version_last_fetched_ms: legacy.app_version_last_fetched_ms,
            device_props: Default::default(),
            client_profile: Default::default(),
            edge_routing_info: legacy.edge_routing_info,
            props_hash: legacy.props_hash,
            next_pre_key_id: legacy.next_pre_key_id,
            first_unupload_pre_key_id: 0,
            server_has_prekeys: false,
            nct_salt: None,
            nct_salt_sync_seen: false,
            server_cert_chain: None,
            login_counter: 0,
            // 0.5-era records predate the migration flag. `false` is the safe
            // default: PN wire addressing delivers for both populations, and a
            // migrated account re-learns the flag from the primary's mapping
            // sync on the next connect.
            lid_migrated: false,
        }
    }
}
