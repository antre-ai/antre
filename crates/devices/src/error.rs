#[derive(Debug, thiserror::Error)]
pub enum DeviceError {
    #[error("{0} is not available on this machine")]
    Unavailable(&'static str),
    #[error("unknown device: {0}")]
    UnknownDevice(String),
    #[error("invalid {what}: {value}")]
    Invalid { what: &'static str, value: String },
    #[error("{program} failed: {message}")]
    Command { program: String, message: String },
    #[error("{0} timed out")]
    Timeout(String),
    #[error("{0}")]
    Unsupported(&'static str),
    #[error("could not read the screen image: {0}")]
    Image(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

impl DeviceError {
    pub(crate) fn invalid(what: &'static str, value: impl Into<String>) -> Self {
        Self::Invalid {
            what,
            value: value.into(),
        }
    }
}
