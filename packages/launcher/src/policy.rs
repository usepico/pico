use std::time::Duration;

#[derive(Clone, Debug, PartialEq)]
pub struct Timing {
    pub ready_timeout: Duration,
    pub backoff_base: Duration,
    pub backoff_max: Duration,
    pub stable_after: Duration,
    pub stop_grace: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            ready_timeout: Duration::from_secs(90),
            backoff_base: Duration::from_secs(1),
            backoff_max: Duration::from_secs(60),
            stable_after: Duration::from_secs(60),
            stop_grace: Duration::from_secs(10),
        }
    }
}

#[derive(Default)]
pub struct Backoff {
    consecutive: u32,
}

impl Backoff {
    pub fn record(&mut self, up_for: Option<Duration>, timing: &Timing) -> Duration {
        if up_for.is_some_and(|up| up >= timing.stable_after) {
            self.consecutive = 0;
        }
        self.consecutive = self.consecutive.saturating_add(1);
        let doublings = self.consecutive.saturating_sub(1).min(31);
        timing
            .backoff_base
            .saturating_mul(1 << doublings)
            .min(timing.backoff_max)
    }

    pub fn reset(&mut self) {
        self.consecutive = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn delays(backoff: &mut Backoff, ups: &[Option<u64>]) -> Vec<u64> {
        ups.iter()
            .map(|up| {
                backoff
                    .record(up.map(Duration::from_secs), &Timing::default())
                    .as_secs()
            })
            .collect()
    }

    #[test]
    fn the_default_limits_are_the_agreed_ones() {
        let secs = Duration::from_secs;
        assert_eq!(
            Timing::default(),
            Timing {
                ready_timeout: secs(90),
                backoff_base: secs(1),
                backoff_max: secs(60),
                stable_after: secs(60),
                stop_grace: secs(10),
            }
        );
    }

    #[test]
    fn the_delay_doubles_from_one_second_per_consecutive_failure_up_to_a_minute() {
        let mut backoff = Backoff::default();
        assert_eq!(
            delays(&mut backoff, &[Some(1); 8]),
            vec![1, 2, 4, 8, 16, 32, 60, 60]
        );
    }

    #[test]
    fn a_failure_after_a_minute_up_starts_the_delays_over() {
        let mut backoff = Backoff::default();
        assert_eq!(
            delays(&mut backoff, &[None, Some(59), Some(60), None]),
            vec![1, 2, 1, 2]
        );
    }

    #[test]
    fn a_reset_starts_the_delays_over() {
        let mut backoff = Backoff::default();
        delays(&mut backoff, &[None, None, None]);
        backoff.reset();
        assert_eq!(delays(&mut backoff, &[None]), vec![1]);
    }
}
