use std::{
    sync::{Arc, Mutex, PoisonError, mpsc},
    time::{Duration, Instant},
};

pub struct Inbox<T> {
    gate: Arc<Mutex<mpsc::Sender<T>>>,
    events: mpsc::Receiver<T>,
}

pub struct Outbox<T>(Arc<Mutex<mpsc::Sender<T>>>);

impl<T> Clone for Outbox<T> {
    fn clone(&self) -> Self {
        Self(Arc::clone(&self.0))
    }
}

impl<T> Outbox<T> {
    pub fn send(&self, event: impl FnOnce(Instant) -> T) {
        let sender = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let _ = sender.send(event(Instant::now()));
    }
}

impl<T> Inbox<T> {
    pub fn new() -> Self {
        let (sender, events) = mpsc::channel();
        Self {
            gate: Arc::new(Mutex::new(sender)),
            events,
        }
    }

    pub fn outbox(&self) -> Outbox<T> {
        Outbox(Arc::clone(&self.gate))
    }

    pub fn next(&self, wait: Duration) -> (Instant, Vec<T>) {
        let first = self.events.recv_timeout(wait).ok();
        let _gate = self.gate.lock().unwrap_or_else(PoisonError::into_inner);
        let now = Instant::now();
        (
            now,
            first.into_iter().chain(self.events.try_iter()).collect(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_round_takes_every_event_sent_before_it_in_order_each_stamped_by_its_instant_and_none_sent_after()
     {
        let inbox = Inbox::new();
        let outbox = inbox.outbox();
        for n in 0..5000 {
            outbox.send(|at| (n, at));
        }
        let (now, events) = inbox.next(Duration::ZERO);
        let order: Vec<i32> = events.iter().map(|(n, _)| *n).collect();
        assert_eq!(order, (0..5000).collect::<Vec<_>>());
        assert!(events.iter().all(|(_, at)| *at <= now));
        outbox.send(|at| (5000, at));
        let (later, events) = inbox.next(Duration::ZERO);
        assert_eq!(events.len(), 1);
        assert!(events[0].1 >= now && events[0].1 <= later);
    }

    #[test]
    fn a_round_with_nothing_sent_waits_for_the_first_event() {
        let inbox = Inbox::new();
        let outbox = inbox.outbox();
        let sender = std::thread::spawn(move || outbox.send(|at| at));
        let (now, events) = inbox.next(Duration::from_secs(30));
        sender.join().unwrap();
        assert_eq!(events.len(), 1);
        assert!(events[0] <= now);
    }
}
