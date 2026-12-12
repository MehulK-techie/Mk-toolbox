use std::collections::HashMap;
use std::sync::Mutex;

use tokio_util::sync::CancellationToken;

/// Registry of running background jobs (downloads, ffmpeg encodes), keyed by
/// a frontend-generated id, so that any of them can be cancelled.
#[derive(Default)]
pub struct Jobs(Mutex<HashMap<String, CancellationToken>>);

impl Jobs {
    pub fn register(&self, id: &str) -> Result<CancellationToken, String> {
        let mut map = self.0.lock().map_err(|_| "job registry poisoned")?;
        if map.contains_key(id) {
            return Err(format!("A job with id {id} is already running"));
        }
        let token = CancellationToken::new();
        map.insert(id.to_string(), token.clone());
        Ok(token)
    }

    pub fn finish(&self, id: &str) {
        if let Ok(mut map) = self.0.lock() {
            map.remove(id);
        }
    }

    pub fn cancel(&self, id: &str) -> bool {
        match self.0.lock() {
            Ok(map) => match map.get(id) {
                Some(token) => {
                    token.cancel();
                    true
                }
                None => false,
            },
            Err(_) => false,
        }
    }
}
