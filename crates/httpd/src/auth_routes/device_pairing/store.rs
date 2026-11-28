//! In-memory pairing state. Codes live minutes, so a daemon restart simply
//! cancels the ones in flight.

use std::{
    collections::HashMap,
    net::IpAddr,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use antre_gateway::auth::DeviceLabel;

use super::codes;

/// How long a code shown on a signed-in device can be redeemed.
pub(crate) const OFFER_TTL: Duration = Duration::from_secs(3 * 60);
/// How long a new device waits for someone to approve its code.
pub(crate) const REQUEST_TTL: Duration = Duration::from_secs(5 * 60);
const MAX_OFFERS: usize = 16;
const MAX_REQUESTS: usize = 32;
const MAX_REQUESTS_PER_ADDRESS: usize = 3;
/// Wrong codes tolerated, from all addresses together, while codes are
/// pending. Past it every pending code is cancelled, which defeats guessing
/// spread over many addresses.
pub(crate) const MAX_FAILED_CODES: u32 = 20;

struct Offer {
    id: String,
    expires: Instant,
    used_by: Option<DeviceLabel>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RequestState {
    Pending,
    Approved,
    Denied,
}

struct Request {
    poll_token: String,
    device: DeviceLabel,
    address: IpAddr,
    created: Instant,
    expires: Instant,
    state: RequestState,
}

#[derive(Default)]
struct State {
    /// Keyed by canonical code.
    offers: HashMap<String, Offer>,
    /// Keyed by canonical code.
    requests: HashMap<String, Request>,
    failed_codes: u32,
}

impl State {
    fn expire(&mut self, now: Instant) {
        self.offers.retain(|_, offer| offer.expires > now);
        self.requests.retain(|_, request| request.expires > now);
        if self.offers.values().all(|offer| offer.used_by.is_some()) {
            self.failed_codes = 0;
        }
    }

    fn unused_code(&self) -> String {
        loop {
            let code = codes::generate();
            if !self.offers.contains_key(&code) && !self.requests.contains_key(&code) {
                return code;
            }
        }
    }
}

/// A code a signed-in device shows for a new device to type or scan.
#[derive(Debug)]
pub(crate) struct NewOffer {
    pub id: String,
    pub code: String,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum OfferStatus {
    Pending { expires_in: Duration },
    Used { device: DeviceLabel },
    Gone,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum RedeemOutcome {
    Redeemed,
    Rejected,
    /// This failure crossed [`MAX_FAILED_CODES`]: every pending code is gone.
    LockedOut,
}

/// A code a new device shows for a signed-in device to approve.
#[derive(Debug)]
pub(crate) struct NewRequest {
    pub code: String,
    pub poll_token: String,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum RequestRefused {
    TooManyFromAddress,
    TooManyPending,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum PollOutcome {
    Pending { expires_in: Duration },
    Approved(DeviceLabel),
    Denied,
    Gone,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct RequestDetails {
    pub device: DeviceLabel,
    pub address: IpAddr,
    pub age: Duration,
    pub expires_in: Duration,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Decision {
    Approve,
    Deny,
}

/// Pending pairing codes in both directions.
#[derive(Clone, Default)]
pub struct DevicePairing(Arc<Mutex<State>>);

impl DevicePairing {
    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub(crate) fn create_offer(&self, now: Instant) -> NewOffer {
        let mut state = self.state();
        state.expire(now);
        while state.offers.len() >= MAX_OFFERS {
            let Some(oldest) = state
                .offers
                .iter()
                .min_by_key(|(_, offer)| offer.expires)
                .map(|(code, _)| code.clone())
            else {
                break;
            };
            state.offers.remove(&oldest);
        }
        let code = state.unused_code();
        let id = random_hex(16);
        state.offers.insert(code.clone(), Offer {
            id: id.clone(),
            expires: now + OFFER_TTL,
            used_by: None,
        });
        NewOffer { id, code }
    }

    pub(crate) fn offer_status(&self, id: &str, now: Instant) -> OfferStatus {
        let mut state = self.state();
        state.expire(now);
        state
            .offers
            .values()
            .find(|offer| offer.id == id)
            .map_or(OfferStatus::Gone, |offer| match &offer.used_by {
                Some(device) => OfferStatus::Used {
                    device: device.clone(),
                },
                None => OfferStatus::Pending {
                    expires_in: offer.expires.saturating_duration_since(now),
                },
            })
    }

    /// Cancel an unused offer. True when there was one to cancel.
    pub(crate) fn cancel_offer(&self, id: &str) -> bool {
        let mut state = self.state();
        let before = state.offers.len();
        state
            .offers
            .retain(|_, offer| offer.id != id || offer.used_by.is_some());
        state.offers.len() != before
    }

    /// Spend the offer behind `code` on `device`.
    pub(crate) fn redeem_offer(
        &self,
        code: &str,
        device: &DeviceLabel,
        now: Instant,
    ) -> RedeemOutcome {
        let mut state = self.state();
        state.expire(now);
        let offer = codes::normalize(code).and_then(|code| state.offers.get_mut(&code));
        if let Some(offer) = offer.filter(|offer| offer.used_by.is_none()) {
            offer.used_by = Some(device.clone());
            return RedeemOutcome::Redeemed;
        }
        state.failed_codes += 1;
        if state.failed_codes >= MAX_FAILED_CODES {
            state.offers.retain(|_, offer| offer.used_by.is_some());
            state.failed_codes = 0;
            return RedeemOutcome::LockedOut;
        }
        RedeemOutcome::Rejected
    }

    pub(crate) fn create_request(
        &self,
        device: DeviceLabel,
        address: IpAddr,
        now: Instant,
    ) -> Result<NewRequest, RequestRefused> {
        let mut state = self.state();
        state.expire(now);
        let pending = || {
            state
                .requests
                .values()
                .filter(|request| request.state == RequestState::Pending)
        };
        if pending()
            .filter(|request| request.address == address)
            .count()
            >= MAX_REQUESTS_PER_ADDRESS
        {
            return Err(RequestRefused::TooManyFromAddress);
        }
        if state.requests.len() >= MAX_REQUESTS {
            return Err(RequestRefused::TooManyPending);
        }
        let code = state.unused_code();
        let poll_token = random_hex(32);
        state.requests.insert(code.clone(), Request {
            poll_token: poll_token.clone(),
            device,
            address,
            created: now,
            expires: now + REQUEST_TTL,
            state: RequestState::Pending,
        });
        Ok(NewRequest { code, poll_token })
    }

    /// What the new device learns when it asks. An approval or a denial is
    /// handed out once, then the request is gone.
    pub(crate) fn poll_request(&self, poll_token: &str, now: Instant) -> PollOutcome {
        let mut state = self.state();
        state.expire(now);
        let Some(code) = state
            .requests
            .iter()
            .find(|(_, request)| constant_time_eq(&request.poll_token, poll_token))
            .map(|(code, _)| code.clone())
        else {
            return PollOutcome::Gone;
        };
        let Some(request) = state.requests.get(&code) else {
            return PollOutcome::Gone;
        };
        let outcome = match request.state {
            RequestState::Pending => {
                return PollOutcome::Pending {
                    expires_in: request.expires.saturating_duration_since(now),
                };
            },
            RequestState::Approved => PollOutcome::Approved(request.device.clone()),
            RequestState::Denied => PollOutcome::Denied,
        };
        state.requests.remove(&code);
        outcome
    }

    /// The pending request behind `code`, for the approver to check.
    pub(crate) fn inspect_request(&self, code: &str, now: Instant) -> Option<RequestDetails> {
        let mut state = self.state();
        state.expire(now);
        let request = state
            .requests
            .get(&codes::normalize(code)?)
            .filter(|request| request.state == RequestState::Pending)?;
        Some(RequestDetails {
            device: request.device.clone(),
            address: request.address,
            age: now.saturating_duration_since(request.created),
            expires_in: request.expires.saturating_duration_since(now),
        })
    }

    /// Approve or deny the pending request behind `code`. Returns the
    /// device it was for, or `None` when there is no such pending request.
    pub(crate) fn decide(
        &self,
        code: &str,
        decision: Decision,
        now: Instant,
    ) -> Option<DeviceLabel> {
        let mut state = self.state();
        state.expire(now);
        let request = state
            .requests
            .get_mut(&codes::normalize(code)?)
            .filter(|request| request.state == RequestState::Pending)?;
        request.state = match decision {
            Decision::Approve => RequestState::Approved,
            Decision::Deny => RequestState::Denied,
        };
        Some(request.device.clone())
    }
}

fn random_hex(bytes: usize) -> String {
    (0..bytes)
        .map(|_| format!("{:02x}", rand::random::<u8>()))
        .collect()
}

fn constant_time_eq(left: &str, right: &str) -> bool {
    left.len() == right.len()
        && left
            .bytes()
            .zip(right.bytes())
            .fold(0u8, |acc, (a, b)| acc | (a ^ b))
            == 0
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {super::*, antre_gateway::auth::DeviceKind};

    fn laptop() -> DeviceLabel {
        DeviceLabel::new("Laptop", DeviceKind::Desktop).unwrap()
    }

    fn address(last: u8) -> IpAddr {
        IpAddr::from([203, 0, 113, last])
    }

    #[test]
    fn an_offer_redeems_once_and_reports_who_used_it() {
        let pairing = DevicePairing::default();
        let now = Instant::now();
        let offer = pairing.create_offer(now);

        assert!(matches!(
            pairing.offer_status(&offer.id, now),
            OfferStatus::Pending { .. }
        ));
        let typed = codes::display(&offer.code).to_lowercase();
        assert_eq!(
            pairing.redeem_offer(&typed, &laptop(), now),
            RedeemOutcome::Redeemed
        );
        assert_eq!(
            pairing.redeem_offer(&offer.code, &laptop(), now),
            RedeemOutcome::Rejected
        );
        assert_eq!(pairing.offer_status(&offer.id, now), OfferStatus::Used {
            device: laptop()
        });
    }

    #[test]
    fn an_expired_offer_cannot_be_redeemed() {
        let pairing = DevicePairing::default();
        let now = Instant::now();
        let offer = pairing.create_offer(now);
        let later = now + OFFER_TTL + Duration::from_secs(1);
        assert_eq!(
            pairing.redeem_offer(&offer.code, &laptop(), later),
            RedeemOutcome::Rejected
        );
        assert_eq!(pairing.offer_status(&offer.id, later), OfferStatus::Gone);
    }

    #[test]
    fn a_cancelled_offer_is_gone() {
        let pairing = DevicePairing::default();
        let now = Instant::now();
        let offer = pairing.create_offer(now);
        assert!(pairing.cancel_offer(&offer.id));
        assert!(!pairing.cancel_offer(&offer.id));
        assert_eq!(
            pairing.redeem_offer(&offer.code, &laptop(), now),
            RedeemOutcome::Rejected
        );
    }

    #[test]
    fn too_many_wrong_codes_cancel_every_pending_offer() {
        let pairing = DevicePairing::default();
        let now = Instant::now();
        let offer = pairing.create_offer(now);
        for _ in 1..MAX_FAILED_CODES {
            assert_eq!(
                pairing.redeem_offer("WRONG-CODE", &laptop(), now),
                RedeemOutcome::Rejected
            );
        }
        assert_eq!(
            pairing.redeem_offer("WRONGCOD", &laptop(), now),
            RedeemOutcome::LockedOut
        );
        assert_eq!(
            pairing.redeem_offer(&offer.code, &laptop(), now),
            RedeemOutcome::Rejected
        );
        assert_eq!(pairing.offer_status(&offer.id, now), OfferStatus::Gone);
    }

    #[test]
    fn pending_offers_are_bounded() {
        let pairing = DevicePairing::default();
        let now = Instant::now();
        let first = pairing.create_offer(now);
        for step in 1..=MAX_OFFERS {
            pairing.create_offer(now + Duration::from_millis(step as u64));
        }
        assert_eq!(pairing.offer_status(&first.id, now), OfferStatus::Gone);
    }

    #[test]
    fn an_approved_request_is_handed_over_once() {
        let pairing = DevicePairing::default();
        let now = Instant::now();
        let request = pairing.create_request(laptop(), address(1), now).unwrap();

        assert!(matches!(
            pairing.poll_request(&request.poll_token, now),
            PollOutcome::Pending { .. }
        ));
        let details = pairing.inspect_request(&request.code, now).unwrap();
        assert_eq!(details.device, laptop());
        assert_eq!(details.address, address(1));

        assert_eq!(
            pairing.decide(&request.code, Decision::Approve, now),
            Some(laptop())
        );
        assert_eq!(pairing.decide(&request.code, Decision::Deny, now), None);
        assert_eq!(
            pairing.poll_request(&request.poll_token, now),
            PollOutcome::Approved(laptop())
        );
        assert_eq!(
            pairing.poll_request(&request.poll_token, now),
            PollOutcome::Gone
        );
    }

    #[test]
    fn a_denied_request_tells_the_device_once() {
        let pairing = DevicePairing::default();
        let now = Instant::now();
        let request = pairing.create_request(laptop(), address(1), now).unwrap();
        assert!(pairing.decide(&request.code, Decision::Deny, now).is_some());
        assert!(pairing.inspect_request(&request.code, now).is_none());
        assert_eq!(
            pairing.poll_request(&request.poll_token, now),
            PollOutcome::Denied
        );
        assert_eq!(
            pairing.poll_request(&request.poll_token, now),
            PollOutcome::Gone
        );
    }

    #[test]
    fn an_expired_request_cannot_be_approved() {
        let pairing = DevicePairing::default();
        let now = Instant::now();
        let request = pairing.create_request(laptop(), address(1), now).unwrap();
        let later = now + REQUEST_TTL + Duration::from_secs(1);
        assert_eq!(
            pairing.decide(&request.code, Decision::Approve, later),
            None
        );
        assert_eq!(
            pairing.poll_request(&request.poll_token, later),
            PollOutcome::Gone
        );
    }

    #[test]
    fn one_address_cannot_flood_requests() {
        let pairing = DevicePairing::default();
        let now = Instant::now();
        for _ in 0..MAX_REQUESTS_PER_ADDRESS {
            pairing.create_request(laptop(), address(1), now).unwrap();
        }
        assert_eq!(
            pairing
                .create_request(laptop(), address(1), now)
                .unwrap_err(),
            RequestRefused::TooManyFromAddress
        );
        assert!(pairing.create_request(laptop(), address(2), now).is_ok());
    }

    #[test]
    fn requests_are_bounded_overall() {
        let pairing = DevicePairing::default();
        let now = Instant::now();
        for index in 0..MAX_REQUESTS {
            pairing
                .create_request(laptop(), address(index as u8), now)
                .unwrap();
        }
        assert_eq!(
            pairing
                .create_request(laptop(), address(250), now)
                .unwrap_err(),
            RequestRefused::TooManyPending
        );
    }

    #[test]
    fn offer_and_request_codes_do_not_cross() {
        let pairing = DevicePairing::default();
        let now = Instant::now();
        let request = pairing.create_request(laptop(), address(1), now).unwrap();
        assert_eq!(
            pairing.redeem_offer(&request.code, &laptop(), now),
            RedeemOutcome::Rejected
        );
        let offer = pairing.create_offer(now);
        assert!(pairing.inspect_request(&offer.code, now).is_none());
    }
}
