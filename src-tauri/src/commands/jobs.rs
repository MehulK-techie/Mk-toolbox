//! Registry of running background jobs (downloads, encodes, transcriptions,
//! requests), keyed by a frontend-generated id, so any of them can be
//! cancelled and all of them can be stopped before the app exits.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use tauri::State;
use tokio_util::sync::CancellationToken;

#[derive(Default)]
struct Shared {
    map: Mutex<HashMap<String, CancellationToken>>,
    closing: AtomicBool,
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, CancellationToken>> {
        self.map.lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[derive(Default, Clone)]
pub struct Jobs(Arc<Shared>);

/// Keeps a job registered while it runs; dropping it (return, `?`, panic)
/// always unregisters it.
pub struct JobGuard {
    shared: Arc<Shared>,
    id: String,
    pub token: CancellationToken,
}

impl Drop for JobGuard {
    fn drop(&mut self) {
        self.shared.lock().remove(&self.id);
    }
}

pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

impl Jobs {
    pub fn register(&self, id: &str) -> Result<JobGuard, String> {
        if !valid_id(id) {
            return Err("Invalid job id".into());
        }
        if self.0.closing.load(Ordering::SeqCst) {
            return Err("MK Toolbox is closing".into());
        }
        let mut map = self.0.lock();
        if map.contains_key(id) {
            return Err(format!("A job with id {id} is already running"));
        }
        let token = CancellationToken::new();
        map.insert(id.to_string(), token.clone());
        Ok(JobGuard { shared: self.0.clone(), id: id.to_string(), token })
    }

    pub fn cancel(&self, id: &str) -> bool {
        self.0.lock().get(id).map(|t| t.cancel()).is_some()
    }

    pub fn active(&self) -> usize {
        self.0.lock().len()
    }

    /// Refuse new jobs, cancel the running ones and wait for them to clean up.
    pub async fn shutdown(&self, limit: Duration) -> bool {
        self.0.closing.store(true, Ordering::SeqCst);
        for t in self.0.lock().values() {
            t.cancel();
        }
        let until = tokio::time::Instant::now() + limit;
        while self.active() > 0 {
            if tokio::time::Instant::now() >= until {
                return false;
            }
            tokio::time::sleep(Duration::from_millis(40)).await;
        }
        true
    }
}

/// Cancel any running job.
#[tauri::command]
pub fn cancel_job(jobs: State<'_, Jobs>, id: String) -> bool {
    jobs.cancel(&id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn guards_unregister_and_shutdown_drains() {
        let jobs = Jobs::default();
        {
            let _g = jobs.register("a").unwrap();
            assert!(jobs.register("a").is_err());
            assert_eq!(jobs.active(), 1);
        }
        assert_eq!(jobs.active(), 0);
        assert!(jobs.register("../x").is_err());
        assert!(!jobs.cancel("nope"));

        let g = jobs.register("slow").unwrap();
        tokio::spawn(async move {
            g.token.cancelled().await;
            tokio::time::sleep(Duration::from_millis(50)).await;
            drop(g);
        });
        assert!(jobs.shutdown(Duration::from_secs(2)).await);
        assert!(jobs.register("late").is_err());
    }
}
