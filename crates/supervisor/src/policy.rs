use std::{
    collections::VecDeque,
    time::{Duration, Instant},
};

pub const CRASH_LIMIT: usize = 3;

#[derive(Clone, Debug)]
pub struct Timing {
    pub ready_timeout: Duration,
    pub backoff_base: Duration,
    pub backoff_max: Duration,
    pub stable_after: Duration,
    pub crash_window: Duration,
    pub stop_grace: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            ready_timeout: Duration::from_secs(90),
            backoff_base: Duration::from_secs(1),
            backoff_max: Duration::from_secs(60),
            stable_after: Duration::from_secs(60),
            crash_window: Duration::from_secs(300),
            stop_grace: Duration::from_secs(10),
        }
    }
}

#[derive(Default)]
pub struct Failures {
    window: VecDeque<Instant>,
    consecutive: u32,
}

impl Failures {
    pub fn record(&mut self, now: Instant, up_for: Option<Duration>, timing: &Timing) -> Duration {
        if up_for.is_some_and(|up| up >= timing.stable_after) {
            self.consecutive = 0;
        }
        self.consecutive = self.consecutive.saturating_add(1);
        self.window
            .retain(|at| now.duration_since(*at) < timing.crash_window);
        self.window.push_back(now);
        let doublings = self.consecutive.saturating_sub(1).min(31);
        timing
            .backoff_base
            .saturating_mul(1 << doublings)
            .min(timing.backoff_max)
    }

    pub fn in_window(&self, now: Instant, timing: &Timing) -> usize {
        self.window
            .iter()
            .filter(|at| now.saturating_duration_since(**at) < timing.crash_window)
            .count()
    }

    pub fn reset(&mut self) {
        self.window.clear();
        self.consecutive = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn timing() -> Timing {
        Timing {
            backoff_base: Duration::from_secs(1),
            backoff_max: Duration::from_secs(8),
            stable_after: Duration::from_secs(60),
            crash_window: Duration::from_secs(300),
            ..Timing::default()
        }
    }

    #[test]
    fn the_delay_doubles_per_consecutive_failure_up_to_the_cap() {
        let timing = timing();
        let mut failures = Failures::default();
        let start = Instant::now();
        let delays: Vec<u64> = (0..6)
            .map(|n| {
                failures
                    .record(
                        start + Duration::from_secs(n),
                        Some(Duration::from_secs(1)),
                        &timing,
                    )
                    .as_secs()
            })
            .collect();
        assert_eq!(delays, vec![1, 2, 4, 8, 8, 8]);
    }

    #[test]
    fn a_run_up_longer_than_stable_starts_the_delays_over() {
        let timing = timing();
        let mut failures = Failures::default();
        let start = Instant::now();
        failures.record(start, None, &timing);
        failures.record(start + Duration::from_secs(400), None, &timing);
        let after_stable = failures.record(
            start + Duration::from_secs(800),
            Some(Duration::from_secs(60)),
            &timing,
        );
        assert_eq!(after_stable, Duration::from_secs(1));
    }

    #[test]
    fn only_failures_within_the_window_count() {
        let timing = timing();
        let mut failures = Failures::default();
        let start = Instant::now();
        failures.record(start, None, &timing);
        failures.record(start + Duration::from_secs(100), None, &timing);
        failures.record(start + Duration::from_secs(299), None, &timing);
        assert_eq!(
            failures.in_window(start + Duration::from_secs(299), &timing),
            CRASH_LIMIT
        );
        assert_eq!(
            failures.in_window(start + Duration::from_secs(300), &timing),
            2
        );
    }
}
