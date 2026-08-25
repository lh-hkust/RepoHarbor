use async_trait::async_trait;
use tokio::sync::broadcast;
use tokio_util::sync::CancellationToken;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::{Mutex, Semaphore};
use std::path::PathBuf;
use chrono::{DateTime, Utc};
use crate::error::DbError;
use crate::models::*;
use crate::repository::DatabaseRepository;

#[derive(Debug, Clone, serde::Serialize)]
pub enum TaskSource {
    Manual,
    Scheduler,
}

impl std::fmt::Display for TaskSource {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            TaskSource::Manual => write!(f, "manual"),
            TaskSource::Scheduler => write!(f, "scheduler"),
        }
    }
}

impl std::str::FromStr for TaskSource {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "manual" => Ok(TaskSource::Manual),
            "scheduler" => Ok(TaskSource::Scheduler),
            _ => Err(format!("unknown task source: {}", s)),
        }
    }
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(tag = "type")]
pub enum TaskEvent {
    PhaseChange {
        task_id: String,
        phase: String,
        current: u64,
        total: u64,
    },
    TaskCompleted {
        task_id: String,
        status: String,
        duration_secs: u64,
        files_added: Option<u64>,
        files_modified: Option<u64>,
        files_deleted: Option<u64>,
        error: Option<String>,
        category: Option<String>,
        preview_id: Option<String>,
        preview: Option<serde_json::Value>,
    },
}

#[derive(Debug, thiserror::Error)]
pub enum TaskError {
    #[error("item {0} is already running")]
    AlreadyRunning(String),
    #[error("task {0} not found")]
    NotFound(String),
    #[error("database error: {0}")]
    Db(#[from] DbError),
    #[error("internal error: {0}")]
    Internal(String),
}

impl From<TaskError> for crate::error::DbError {
    fn from(e: TaskError) -> Self {
        match e {
            TaskError::Db(e) => e,
            TaskError::AlreadyRunning(msg) => DbError::Conflict(msg),
            TaskError::NotFound(msg) => DbError::NotFound(msg),
            TaskError::Internal(msg) => DbError::Sqlx(sqlx::Error::Protocol(msg.into())),
        }
    }
}

#[async_trait]
pub trait TaskManager: Send + Sync {
    async fn submit(&self, item_id: String, source: TaskSource) -> Result<String, TaskError>;
    async fn submit_preview(&self, item_id: String, source: TaskSource) -> Result<String, TaskError>;
    async fn submit_release(&self, item_id: String, source: TaskSource) -> Result<String, TaskError>;
    async fn cancel(&self, task_id: &str) -> Result<(), TaskError>;
    async fn is_item_running(&self, item_id: &str) -> bool;
    async fn running_count(&self) -> usize;
    fn subscribe(&self) -> broadcast::Receiver<TaskEvent>;
    async fn get_task_status(&self, task_id: &str) -> Option<RunningTaskInfo>;
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct RunningTaskInfo {
    pub task_id: String,
    pub item_id: String,
    pub source: String,
    pub phase: Option<String>,
    pub current: u64,
    pub total: u64,
    pub started_at: DateTime<Utc>,
}
