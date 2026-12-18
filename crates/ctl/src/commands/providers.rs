//! Provider management subcommands.

use {
    clap::{Subcommand, ValueEnum},
    serde_json::{Value, json},
};

use crate::client::CtlClient;

#[derive(Subcommand)]
pub enum ProvidersCommand {
    /// List available providers and their configuration status.
    List,
    /// Save an API key for a provider.
    SaveKey {
        /// Provider name (e.g. openai, anthropic, gemini).
        #[arg(long)]
        provider: String,
        /// API key value.
        #[arg(long)]
        key: String,
    },
    /// Validate a provider's API key.
    Validate {
        /// Provider name.
        #[arg(long)]
        provider: String,
    },
    /// Remove a provider's API key.
    RemoveKey {
        /// Provider name.
        #[arg(long)]
        provider: String,
    },
    /// Manage the accounts of a provider.
    #[command(subcommand)]
    Accounts(AccountsCommand),
}

#[derive(Subcommand)]
pub enum AccountsCommand {
    /// List a provider's accounts, in the order Automatic tries them.
    List {
        /// Provider name.
        #[arg(long)]
        provider: String,
    },
    /// List the accounts a session or an agent can choose from.
    Choices,
    /// Choose which accounts are tried first.
    Order {
        /// Provider name.
        #[arg(long)]
        provider: String,
        /// Account ids or names, first to try first. The others follow.
        #[arg(required = true)]
        accounts: Vec<String>,
    },
    /// Choose what Automatic does when an account reaches its limit.
    Automatic {
        /// Provider name.
        #[arg(long)]
        provider: String,
        #[arg(value_enum)]
        mode: AutomaticMode,
    },
}

#[derive(Clone, Copy, ValueEnum)]
pub enum AutomaticMode {
    /// Move to the next account.
    Rotate,
    /// Always use the first account.
    First,
}

impl AutomaticMode {
    fn as_str(self) -> &'static str {
        match self {
            Self::Rotate => "rotate",
            Self::First => "first",
        }
    }
}

/// The RPC method and parameters of a command.
fn request(cmd: ProvidersCommand) -> (&'static str, Value) {
    match cmd {
        ProvidersCommand::List => ("providers.available", Value::Null),
        ProvidersCommand::SaveKey { provider, key } => (
            "providers.save_key",
            json!({ "provider": provider, "apiKey": key }),
        ),
        ProvidersCommand::Validate { provider } => {
            ("providers.validate_key", json!({ "provider": provider }))
        },
        ProvidersCommand::RemoveKey { provider } => {
            ("providers.remove_key", json!({ "provider": provider }))
        },
        ProvidersCommand::Accounts(cmd) => accounts_request(cmd),
    }
}

fn accounts_request(cmd: AccountsCommand) -> (&'static str, Value) {
    match cmd {
        AccountsCommand::List { provider } => {
            ("providers.accounts.list", json!({ "provider": provider }))
        },
        AccountsCommand::Choices => ("providers.accounts.choices", json!({})),
        AccountsCommand::Order { provider, accounts } => (
            "providers.accounts.reorder",
            json!({ "provider": provider, "ids": accounts }),
        ),
        AccountsCommand::Automatic { provider, mode } => (
            "providers.accounts.automatic",
            json!({ "provider": provider, "automatic": mode.as_str() }),
        ),
    }
}

pub async fn run(client: &mut CtlClient, cmd: ProvidersCommand) -> anyhow::Result<Value> {
    let (method, params) = request(cmd);
    client.call(method, params).await.map_err(Into::into)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(clap::Parser)]
    struct Cli {
        #[command(subcommand)]
        command: ProvidersCommand,
    }

    fn parsed(args: &[&str]) -> (&'static str, Value) {
        use clap::Parser;
        let args = std::iter::once("providers").chain(args.iter().copied());
        match Cli::try_parse_from(args) {
            Ok(cli) => request(cli.command),
            Err(error) => panic!("{error}"),
        }
    }

    #[test]
    fn save_key_uses_the_name_the_server_reads() {
        assert_eq!(
            parsed(&["save-key", "--provider", "openai", "--key", "sk-test"]),
            (
                "providers.save_key",
                json!({ "provider": "openai", "apiKey": "sk-test" })
            )
        );
    }

    #[test]
    fn accounts_are_listed_and_chosen() {
        assert_eq!(
            parsed(&["accounts", "list", "--provider", "zai"]),
            ("providers.accounts.list", json!({ "provider": "zai" }))
        );
        assert_eq!(
            parsed(&["accounts", "choices"]),
            ("providers.accounts.choices", json!({}))
        );
        assert_eq!(
            parsed(&["accounts", "order", "--provider", "zai", "work", "personal"]),
            (
                "providers.accounts.reorder",
                json!({ "provider": "zai", "ids": ["work", "personal"] })
            )
        );
        assert_eq!(
            parsed(&["accounts", "automatic", "--provider", "zai", "first"]),
            (
                "providers.accounts.automatic",
                json!({ "provider": "zai", "automatic": "first" })
            )
        );
    }
}
