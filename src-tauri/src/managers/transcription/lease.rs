//! Which model the engine holds when a background job needs another one than
//! dictation: a job borrows the engine for one step at a time, and dictation
//! takes its own model back.

use anyhow::Result;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};

/// The engine as the lease sees it.
pub(super) trait Engine {
    /// The model that is loaded and usable as it is.
    fn loaded(&self) -> Option<String>;
    /// `quietly`: the app is not told, as for a job's own model.
    fn load(&self, model: &str, quietly: bool) -> Result<()>;
    fn unload(&self);
}

#[derive(Default)]
pub(super) struct Lease {
    /// Held while the loaded model is replaced, and while a job runs on it.
    swap: Mutex<()>,
    /// The engine may hold a job's model instead of dictation's.
    lent: AtomicBool,
}

impl Lease {
    fn lock(&self) -> MutexGuard<'_, ()> {
        self.swap.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(super) fn lent(&self) -> bool {
        self.lent.load(Ordering::Acquire)
    }

    /// The engine was unloaded.
    pub(super) fn forget(&self) {
        self.lent.store(false, Ordering::Release);
    }

    /// Runs `task` with `model` loaded, loading it only if it isn't. `None`,
    /// with nothing done, while `blocked` says that dictation has the engine.
    pub(super) fn run<T>(
        &self,
        engine: &impl Engine,
        model: &str,
        selected: &str,
        blocked: impl FnOnce() -> bool,
        task: impl FnOnce() -> T,
    ) -> Result<Option<T>> {
        let _swap = self.lock();
        // Asked under the lock: dictation takes it before it uses the engine.
        if blocked() {
            return Ok(None);
        }
        if engine.loaded().as_deref() != Some(model) {
            // Until the load succeeds, nothing says what the engine holds.
            self.lent.store(true, Ordering::Release);
            engine.load(model, model != selected)?;
        }
        self.lent.store(model != selected, Ordering::Release);
        Ok(Some(task()))
    }

    /// Loads dictation's model unless it is loaded.
    pub(super) fn ensure(&self, engine: &impl Engine, selected: &str) -> Result<()> {
        let _swap = self.lock();
        self.ensure_locked(engine, selected)
    }

    /// Like [`ensure`](Self::ensure), but only after a job borrowed the engine.
    pub(super) fn reclaim(&self, engine: &impl Engine, selected: &str) -> Result<()> {
        let _swap = self.lock();
        if !self.lent() {
            return Ok(());
        }
        self.ensure_locked(engine, selected)
    }

    fn ensure_locked(&self, engine: &impl Engine, selected: &str) -> Result<()> {
        if engine.loaded().as_deref() != Some(selected) {
            engine.load(selected, false)?;
        }
        self.forget();
        Ok(())
    }

    /// A load someone asked for by name, never under a job's step.
    pub(super) fn load(&self, load: impl FnOnce() -> Result<()>) -> Result<()> {
        let _swap = self.lock();
        load()?;
        self.forget();
        Ok(())
    }

    /// Lets go of a job's model once no job needs it. Never blocks: whoever
    /// holds the engine is about to decide what it holds.
    pub(super) fn release(&self, engine: &impl Engine) {
        let Ok(_swap) = self.swap.try_lock() else {
            return;
        };
        if self.lent() {
            engine.unload();
            self.forget();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[derive(Default)]
    struct Fake {
        loaded: RefCell<Option<String>>,
        /// Every load and unload, in order.
        log: RefCell<Vec<String>>,
    }

    impl Fake {
        fn with(model: &str) -> Self {
            let fake = Self::default();
            *fake.loaded.borrow_mut() = Some(model.to_string());
            fake
        }

        fn log(&self) -> Vec<String> {
            self.log.borrow_mut().drain(..).collect()
        }
    }

    impl Engine for Fake {
        fn loaded(&self) -> Option<String> {
            self.loaded.borrow().clone()
        }

        fn load(&self, model: &str, quietly: bool) -> Result<()> {
            let how = if quietly { "quietly " } else { "" };
            self.log.borrow_mut().push(format!("{how}load {model}"));
            if model == "broken" {
                anyhow::bail!("cannot load");
            }
            *self.loaded.borrow_mut() = Some(model.to_string());
            Ok(())
        }

        fn unload(&self) {
            self.log.borrow_mut().push("unload".to_string());
            *self.loaded.borrow_mut() = None;
        }
    }

    fn job(lease: &Lease, engine: &Fake, model: &str) -> Result<Option<String>> {
        lease.run(engine, model, "mine", || false, || engine.loaded().unwrap())
    }

    #[test]
    fn a_job_loads_its_model_quietly_and_only_once() {
        let (lease, engine) = (Lease::default(), Fake::with("mine"));
        for _ in 0..3 {
            assert_eq!(job(&lease, &engine, "other").unwrap().unwrap(), "other");
        }
        assert_eq!(engine.log(), ["quietly load other"]);
        assert!(lease.lent());
    }

    #[test]
    fn jobs_on_the_selected_model_borrow_nothing() {
        let (lease, engine) = (Lease::default(), Fake::default());
        job(&lease, &engine, "mine").unwrap();
        job(&lease, &engine, "mine").unwrap();
        assert_eq!(engine.log(), ["load mine"]);
        assert!(!lease.lent());
    }

    #[test]
    fn nothing_happens_while_dictation_has_the_engine() {
        let (lease, engine) = (Lease::default(), Fake::with("mine"));
        let done = lease.run(&engine, "other", "mine", || true, || panic!("ran"));
        assert_eq!(done.unwrap(), None::<()>);
        assert!(engine.log().is_empty());
        assert!(!lease.lent());
    }

    #[test]
    fn dictation_takes_its_model_back_and_the_job_borrows_it_again() {
        let (lease, engine) = (Lease::default(), Fake::with("mine"));
        job(&lease, &engine, "other").unwrap();
        lease.reclaim(&engine, "mine").unwrap();
        assert!(!lease.lent());
        lease.reclaim(&engine, "mine").unwrap();
        assert_eq!(job(&lease, &engine, "other").unwrap().unwrap(), "other");
        assert_eq!(
            engine.log(),
            ["quietly load other", "load mine", "quietly load other"]
        );
    }

    #[test]
    fn reclaiming_leaves_a_model_that_was_loaded_by_name() {
        let (lease, engine) = (Lease::default(), Fake::with("named"));
        lease.reclaim(&engine, "mine").unwrap();
        assert!(engine.log().is_empty());
    }

    #[test]
    fn a_failed_load_never_passes_a_jobs_model_off_as_dictations() {
        let (lease, engine) = (Lease::default(), Fake::with("mine"));
        job(&lease, &engine, "other").unwrap();
        assert!(job(&lease, &engine, "broken").is_err());
        assert!(lease.lent());
        assert!(lease.reclaim(&engine, "broken").is_err());
        assert!(lease.lent());
        engine.log();
        lease.reclaim(&engine, "mine").unwrap();
        assert_eq!(engine.log(), ["load mine"]);
    }

    #[test]
    fn only_a_borrowed_engine_is_released() {
        let (lease, engine) = (Lease::default(), Fake::with("mine"));
        lease.release(&engine);
        assert!(engine.log().is_empty());
        job(&lease, &engine, "other").unwrap();
        engine.log();
        lease.release(&engine);
        assert_eq!(engine.log(), ["unload"]);
        assert!(!lease.lent());
    }

    #[test]
    fn a_load_by_name_ends_the_loan() {
        let (lease, engine) = (Lease::default(), Fake::with("mine"));
        job(&lease, &engine, "other").unwrap();
        lease.load(|| engine.load("named", false)).unwrap();
        assert!(!lease.lent());
    }
}
