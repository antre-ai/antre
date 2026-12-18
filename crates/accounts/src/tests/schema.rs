//! What the tables refuse, whatever the code above them does.

use sqlx::SqlitePool;

use super::store::pool;

async fn refused(pool: &SqlitePool, why: &str, sql: &str) {
    match sqlx::query(sql).execute(pool).await {
        Ok(_) => panic!("accepted: {why}"),
        Err(sqlx::Error::Database(error)) => {
            assert!(
                error.message().contains("constraint") || error.message().contains("cannot store"),
                "{why}: {error}"
            );
        },
        Err(error) => panic!("{why}: {error}"),
    }
}

async fn accepted(pool: &SqlitePool, sql: &str) {
    sqlx::raw_sql(sql).execute(pool).await.unwrap();
}

async fn filled() -> SqlitePool {
    let pool = pool().await;
    crate::run_migrations(&pool).await.unwrap();
    accepted(
        &pool,
        "INSERT INTO providers (id, kind, origin, endpoint, created_at, updated_at) VALUES
             ('kimi-code', 'builtin', 'builtin', NULL, 1, 1),
             ('anthropic', 'builtin', 'builtin', NULL, 1, 1),
             ('custom-x', 'custom', 'ui', 'http://x', 1, 1);
         INSERT INTO provider_accounts
             (id, provider_id, slug, credential, origin, position, standby, created_at, updated_at)
         VALUES
             ('acc_1', 'kimi-code', 'main', 'api_key', 'config', 0, 0, 1, 1),
             ('acc_2', 'kimi-code', 'second', 'api_key', 'ui', 1, 0, 1, 1),
             ('acc_3', 'kimi-code', 'kimi_api_key', 'api_key', 'env', 2, 1, 1, 1),
             ('acc_4', 'kimi-code', 'login', 'oauth', 'config', 3, 0, 1, 1),
             ('acc_5', 'anthropic', 'p', 'setup_token', 'config', 0, 0, 1, 1),
             ('acc_6', 'custom-x', 'none', 'none', 'ui', 0, 0, 1, 1);
         INSERT INTO provider_credentials
             (account_id, credential, origin, reference, secret, protection, updated_at)
         VALUES
             ('acc_1', 'api_key', 'config', 'providers.kimi-code.api_key', NULL, NULL, 1),
             ('acc_2', 'api_key', 'ui', NULL, 's', 'plain', 1),
             ('acc_3', 'api_key', 'env', 'KIMI_API_KEY', NULL, NULL, 1),
             ('acc_4', 'oauth', 'config', NULL, '{}', 'vault', 1);
         INSERT INTO provider_account_limits
             (account_id, kind, retry_at, reset_known, reported_at)
         VALUES ('acc_2', 'quota_5h', 10, 1, 1), ('acc_2', 'quota_weekly', 10, 1, 1);
         INSERT INTO provider_aliases
             (old_provider, provider_id, account_id, origin, created_at)
         VALUES ('custom-old', 'kimi-code', 'acc_2', 'config', 1);
         INSERT INTO provider_model_aliases VALUES ('custom-old', 'a', 'b');",
    )
    .await;
    pool
}

#[tokio::test]
async fn impossible_rows_are_refused() {
    let pool = filled().await;
    let provider = |values: &str| {
        format!(
            "INSERT INTO providers (id, kind, origin, endpoint, created_at, updated_at)
             VALUES ({values}, 1, 1)"
        )
    };
    let account = |values: &str| {
        format!(
            "INSERT INTO provider_accounts (id, provider_id, slug, credential, origin, position,
                 standby, created_at, updated_at) VALUES ('acc_9', {values}, 1, 1)"
        )
    };
    let credential = |values: &str| {
        format!(
            "INSERT INTO provider_credentials (account_id, credential, origin, reference, secret,
                 protection, updated_at) VALUES ({values}, 1)"
        )
    };
    let limit = |values: &str| {
        format!(
            "INSERT INTO provider_account_limits (account_id, kind, retry_at, reset_known,
                 reported_at) VALUES ('acc_2', {values})"
        )
    };
    let alias = |values: &str| {
        format!(
            "INSERT INTO provider_aliases (old_provider, provider_id, account_id, origin,
                 created_at) VALUES ({values}, 'config', 1)"
        )
    };
    let set = |values: &str| {
        format!("UPDATE provider_credentials SET {values} WHERE account_id = 'acc_2'")
    };
    for (why, sql) in [
        (
            "UI provider without endpoint",
            provider("'custom-y', 'custom', 'ui', NULL"),
        ),
        (
            "custom name on a builtin",
            provider("'custom-z', 'builtin', 'builtin', NULL"),
        ),
        (
            "space in a provider id",
            provider("'a b', 'builtin', 'builtin', NULL"),
        ),
        (
            "no provider id",
            provider("NULL, 'builtin', 'builtin', NULL"),
        ),
        (
            "same slug",
            account("'kimi-code', 'main', 'api_key', 'ui', 9, 0"),
        ),
        (
            "same position",
            account("'kimi-code', 'z', 'api_key', 'ui', 1, 0"),
        ),
        (
            "reserved slug",
            account("'kimi-code', 'auto', 'api_key', 'ui', 9, 0"),
        ),
        (
            "regular environment account",
            account("'kimi-code', 'z', 'api_key', 'env', 9, 0"),
        ),
        (
            "external key",
            account("'kimi-code', 'z', 'api_key', 'external', 9, 0"),
        ),
        (
            "unknown provider",
            account("'nope', 'z', 'api_key', 'ui', 9, 0"),
        ),
        (
            "copy of a file secret",
            credential("'acc_5', 'setup_token', 'config', NULL, 's', 'plain'"),
        ),
        (
            "secret and reference",
            credential("'acc_5', 'setup_token', 'config', 'r', 's', 'plain'"),
        ),
        (
            "neither secret nor reference",
            credential("'acc_5', 'setup_token', 'config', NULL, NULL, NULL"),
        ),
        (
            "credential of an account without one",
            credential("'acc_6', 'none', 'ui', NULL, 's', 'plain'"),
        ),
        (
            "credential of another kind",
            credential("'acc_6', 'api_key', 'ui', NULL, 's', 'plain'"),
        ),
        ("unknown protection", set("protection = 'x'")),
        ("secret without protection", set("protection = NULL")),
        ("refused key with a reset", limit("'auth', 10, 1, 1")),
        ("retry before the report", limit("'billing', 1, 0, 5")),
        ("text in a number", limit("'rate_limit', 'soon', 0, 1")),
        (
            "alias to another provider's account",
            alias("'custom-b', 'anthropic', 'acc_2'"),
        ),
        ("alias to itself", alias("'kimi-code', 'kimi-code', NULL")),
        (
            "deletion of a provider in use",
            "DELETE FROM providers WHERE id = 'kimi-code'".to_string(),
        ),
        (
            "model with its provider",
            "INSERT INTO provider_models VALUES ('kimi-code', 0, 'kimi-code::k3')".to_string(),
        ),
    ] {
        refused(&pool, why, &sql).await;
    }
}

#[tokio::test]
async fn deletions_cascade_and_removed_slugs_are_free() {
    let pool = filled().await;
    accepted(
        &pool,
        "UPDATE provider_accounts SET removed_at = 5 WHERE id = 'acc_2';
         INSERT INTO provider_accounts
             (id, provider_id, slug, credential, origin, position, created_at, updated_at)
         VALUES ('acc_7', 'kimi-code', 'second', 'api_key', 'ui', 1, 1, 1);",
    )
    .await;
    refused(
        &pool,
        "two live accounts with a slug",
        "UPDATE provider_accounts SET removed_at = NULL WHERE id = 'acc_2'",
    )
    .await;
    accepted(&pool, "DELETE FROM provider_accounts WHERE id = 'acc_2'").await;
    for table in [
        "provider_account_limits",
        "provider_aliases",
        "provider_model_aliases",
    ] {
        let left: i64 = sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {table}"))
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(left, 0, "{table}");
    }
    let broken: Vec<(String,)> = sqlx::query_as("SELECT \"table\" FROM pragma_foreign_key_check")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert!(broken.is_empty());
}
