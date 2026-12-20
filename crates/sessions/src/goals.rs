//! `/goal`: a session goal the agent keeps working toward across turns,
//! stored in SQLite so it survives a restart.

use {
    antre_protocol::GoalReason,
    serde::{Deserialize, Serialize},
    sqlx::{Row, SqlitePool, sqlite::SqliteRow},
};

use crate::Result;

/// Where a goal stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GoalStatus {
    /// Each finished turn is checked, and another one starts until done.
    Active,
    /// Kept, but no new turn starts until resumed.
    Paused,
    /// The check found the goal met.
    Done,
    /// The check found the agent cannot go further without help.
    Blocked,
    /// Stopped by the user.
    Stopped,
    /// The turn budget ran out before the goal was met.
    BudgetExhausted,
}

impl GoalStatus {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Paused => "paused",
            Self::Done => "done",
            Self::Blocked => "blocked",
            Self::Stopped => "stopped",
            Self::BudgetExhausted => "budget_exhausted",
        }
    }

    /// Unknown values come from a newer build; they are read as stopped so
    /// nothing keeps running on them.
    #[must_use]
    pub fn parse(value: &str) -> Self {
        match value {
            "active" => Self::Active,
            "paused" => Self::Paused,
            "done" => Self::Done,
            "blocked" => Self::Blocked,
            "budget_exhausted" => Self::BudgetExhausted,
            _ => Self::Stopped,
        }
    }

    /// The goal ended and will not run again unless set anew.
    #[must_use]
    pub fn is_finished(self) -> bool {
        !matches!(self, Self::Active | Self::Paused)
    }
}

/// A session's goal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionGoal {
    pub session_key: String,
    pub objective: String,
    /// What "done" means, when the user said it.
    pub criteria: Option<String>,
    pub status: GoalStatus,
    /// Turns the goal may use; `None` runs until it is met, blocked or stopped.
    pub max_turns: Option<u32>,
    pub turns_used: u32,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
    /// Why the last check decided what it did.
    pub last_reason: Option<String>,
    /// The same reason as a code and its values, when it is not free text.
    pub last_reason_code: Option<GoalReason>,
    /// Command that must pass before the check may call the goal done.
    pub check_command: Option<String>,
}

impl SessionGoal {
    /// A reason the server gives: its code, with the English sentence beside it.
    pub fn set_reason(&mut self, reason: GoalReason) {
        self.last_reason = Some(reason.to_string());
        self.last_reason_code = Some(reason);
    }

    /// A reason in free text, as the progress check wrote it.
    pub fn set_reason_text(&mut self, reason: String) {
        self.last_reason = Some(reason).filter(|reason| !reason.is_empty());
        self.last_reason_code = None;
    }

    pub fn clear_reason(&mut self) {
        self.last_reason = None;
        self.last_reason_code = None;
    }

    #[must_use]
    pub fn turns_left(&self) -> Option<u32> {
        self.max_turns
            .map(|max_turns| max_turns.saturating_sub(self.turns_used))
    }

    /// `" of N"` when the goal has a budget, else empty: reads after a turn count.
    #[must_use]
    pub fn budget_suffix(&self) -> String {
        self.max_turns
            .map(|max_turns| format!(" of {max_turns}"))
            .unwrap_or_default()
    }
}

/// SQLite storage for session goals.
#[derive(Debug, Clone)]
pub struct GoalStore {
    pool: SqlitePool,
}

impl GoalStore {
    #[must_use]
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }

    #[tracing::instrument(skip(self, goal), fields(session = %goal.session_key))]
    pub async fn save(&self, goal: &SessionGoal) -> Result<()> {
        let reason_code = goal
            .last_reason_code
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        sqlx::query(
            "INSERT INTO session_goals (session_key, objective, criteria, status, max_turns, \
             turns_used, created_at, updated_at, last_reason, last_reason_code, \
             check_command) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT(session_key) DO UPDATE SET objective = excluded.objective, \
             criteria = excluded.criteria, status = excluded.status, \
             max_turns = excluded.max_turns, turns_used = excluded.turns_used, \
             created_at = excluded.created_at, updated_at = excluded.updated_at, \
             last_reason = excluded.last_reason, \
             last_reason_code = excluded.last_reason_code, check_command = excluded.check_command",
        )
        .bind(&goal.session_key)
        .bind(&goal.objective)
        .bind(&goal.criteria)
        .bind(goal.status.as_str())
        .bind(i64::from(goal.max_turns.unwrap_or(NO_BUDGET)))
        .bind(i64::from(goal.turns_used))
        .bind(goal.created_at_ms)
        .bind(goal.updated_at_ms)
        .bind(&goal.last_reason)
        .bind(reason_code)
        .bind(&goal.check_command)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn get(&self, session_key: &str) -> Result<Option<SessionGoal>> {
        let row = sqlx::query("SELECT * FROM session_goals WHERE session_key = ?")
            .bind(session_key)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.as_ref().map(goal_from_row))
    }

    pub async fn delete(&self, session_key: &str) -> Result<()> {
        sqlx::query("DELETE FROM session_goals WHERE session_key = ?")
            .bind(session_key)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Goals still being pursued, for resuming after a restart.
    pub async fn active(&self) -> Result<Vec<SessionGoal>> {
        let rows = sqlx::query("SELECT * FROM session_goals WHERE status = 'active'")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows.iter().map(goal_from_row).collect())
    }
}

/// `max_turns` is `NOT NULL` in SQLite; 0 stores "no budget" (a real budget is at least 1).
const NO_BUDGET: u32 = 0;

fn count(row: &SqliteRow, column: &str) -> u32 {
    u32::try_from(row.get::<i64, _>(column)).unwrap_or_default()
}

fn goal_from_row(row: &SqliteRow) -> SessionGoal {
    SessionGoal {
        session_key: row.get("session_key"),
        objective: row.get("objective"),
        criteria: row.get("criteria"),
        status: GoalStatus::parse(row.get::<&str, _>("status")),
        max_turns: Some(count(row, "max_turns")).filter(|turns| *turns != NO_BUDGET),
        turns_used: count(row, "turns_used"),
        created_at_ms: row.get("created_at"),
        updated_at_ms: row.get("updated_at"),
        last_reason: row.get("last_reason"),
        // A code of a newer build has no meaning here; its sentence remains.
        last_reason_code: row
            .get::<Option<&str>, _>("last_reason_code")
            .and_then(|code| serde_json::from_str(code).ok()),
        check_command: row.get("check_command"),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    async fn store() -> GoalStore {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        antre_accounts::run_migrations(&pool).await.unwrap();
        crate::run_migrations(&pool).await.unwrap();
        GoalStore::new(pool)
    }

    fn goal(key: &str, status: GoalStatus) -> SessionGoal {
        SessionGoal {
            session_key: key.into(),
            objective: "make the tests pass".into(),
            criteria: Some("cargo test is green".into()),
            status,
            max_turns: Some(10),
            turns_used: 0,
            created_at_ms: 1,
            updated_at_ms: 1,
            last_reason: None,
            last_reason_code: None,
            check_command: None,
        }
    }

    #[tokio::test]
    async fn goals_round_trip_and_replace_per_session() {
        let store = store().await;
        let mut first = goal("main", GoalStatus::Active);
        store.save(&first).await.unwrap();
        first.turns_used = 3;
        first.status = GoalStatus::Done;
        first.last_reason = Some("all green".into());
        first.check_command = Some("cargo test -p antre-sessions".into());
        store.save(&first).await.unwrap();
        assert_eq!(store.get("main").await.unwrap(), Some(first));
        store.delete("main").await.unwrap();
        assert_eq!(store.get("main").await.unwrap(), None);
    }

    #[tokio::test]
    async fn a_reason_keeps_its_code_and_its_values() {
        let store = store().await;
        let mut blocked = goal("main", GoalStatus::Blocked);
        blocked.set_reason(GoalReason::NoProgress { turns: 5 });
        store.save(&blocked).await.unwrap();
        assert_eq!(store.get("main").await.unwrap(), Some(blocked.clone()));

        sqlx::query("UPDATE session_goals SET last_reason_code = '{\"code\":\"later\"}'")
            .execute(&store.pool)
            .await
            .unwrap();
        let newer = store.get("main").await.unwrap().unwrap();
        assert_eq!(newer.last_reason_code, None);
        assert_eq!(newer.last_reason, blocked.last_reason);

        blocked.set_reason_text("two tests left".into());
        assert_eq!(blocked.last_reason_code, None);
        assert_eq!(blocked.last_reason.as_deref(), Some("two tests left"));
        blocked.set_reason_text(String::new());
        assert_eq!(blocked.last_reason, None);
    }

    #[tokio::test]
    async fn only_active_goals_are_listed_for_resume() {
        let store = store().await;
        store.save(&goal("a", GoalStatus::Active)).await.unwrap();
        store.save(&goal("b", GoalStatus::Paused)).await.unwrap();
        store.save(&goal("c", GoalStatus::Done)).await.unwrap();
        let active = store.active().await.unwrap();
        assert_eq!(active.len(), 1);
        assert_eq!(active[0].session_key, "a");
    }

    #[test]
    fn statuses_round_trip_and_finished_ones_are_known() {
        for status in [
            GoalStatus::Active,
            GoalStatus::Paused,
            GoalStatus::Done,
            GoalStatus::Blocked,
            GoalStatus::Stopped,
            GoalStatus::BudgetExhausted,
        ] {
            assert_eq!(GoalStatus::parse(status.as_str()), status);
        }
        assert_eq!(GoalStatus::parse("later"), GoalStatus::Stopped);
        assert!(!GoalStatus::Paused.is_finished());
        assert!(GoalStatus::BudgetExhausted.is_finished());
    }

    #[test]
    fn turns_left_never_underflows() {
        let mut over = goal("x", GoalStatus::Active);
        over.turns_used = 12;
        assert_eq!(over.turns_left(), Some(0));
        assert_eq!(over.budget_suffix(), " of 10");
    }

    #[tokio::test]
    async fn goals_without_a_budget_round_trip() {
        let store = store().await;
        let mut open = goal("open", GoalStatus::Active);
        open.max_turns = None;
        open.turns_used = 40;
        store.save(&open).await.unwrap();
        let loaded = store.get("open").await.unwrap().unwrap();
        assert_eq!(loaded.max_turns, None);
        assert_eq!(loaded.turns_left(), None);
        assert_eq!(loaded.budget_suffix(), "");
    }
}
