//! Who may watch and who may drive a session's terminal or browser view:
//! full-access logins and admin keys drive, read and write keys watch.

use {antre_gateway::auth::AuthIdentity, antre_protocol::scopes};

/// What an identity may do with a session terminal: full access and admin
/// keys type, read and write keys only watch.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Access {
    Write,
    Read,
    None,
}

pub(crate) fn access(identity: Option<&AuthIdentity>) -> Access {
    let Some(identity) = identity else {
        return Access::Write;
    };
    if identity.has_scope(scopes::ADMIN) {
        Access::Write
    } else if identity.has_scope(scopes::READ) || identity.has_scope(scopes::WRITE) {
        Access::Read
    } else {
        Access::None
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, antre_gateway::auth::AuthMethod};

    fn key(scopes: &[&str]) -> AuthIdentity {
        AuthIdentity {
            method: AuthMethod::ApiKey,
            scopes: scopes.iter().map(|scope| (*scope).to_string()).collect(),
        }
    }

    #[test]
    fn only_full_access_and_admin_keys_type() {
        assert_eq!(access(None), Access::Write);
        assert_eq!(
            access(Some(&AuthIdentity {
                method: AuthMethod::Password,
                scopes: Vec::new(),
            })),
            Access::Write
        );
        assert_eq!(access(Some(&key(&[]))), Access::Write);
        assert_eq!(access(Some(&key(&[scopes::ADMIN]))), Access::Write);
        assert_eq!(access(Some(&key(&[scopes::WRITE]))), Access::Read);
        assert_eq!(access(Some(&key(&[scopes::READ]))), Access::Read);
        assert_eq!(access(Some(&key(&[scopes::APPROVALS]))), Access::None);
    }
}
