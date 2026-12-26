use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};
use tauri::ipc::{Channel, InvokeResponseBody};

/// Output that comes this soon after a message waits for the next one, so a
/// flood is grouped while the echo of a key goes out at once.
pub const GROUP_INTERVAL: Duration = Duration::from_millis(8);

/// xterm parses a message without a break, so a larger one would delay a frame.
pub const MAX_GROUP_BYTES: usize = 64 * 1024;

/// Bytes the pane has not acknowledged: reading stops at the high mark and goes
/// on at the low one, which must stay above `ACK_EVERY_BYTES` in lib/outputAck.ts.
pub const HIGH_WATERMARK: u64 = 512 * 1024;
const LOW_WATERMARK: u64 = 128 * 1024;

/// How often a paused session asks its pane for the current totals, in case an
/// acknowledgement was lost.
const PROBE_INTERVAL: Duration = Duration::from_millis(if cfg!(test) { 20 } else { 1000 });

/// A window that answers nothing for this long is suspended or gone. The program
/// must not stop for it, so it gets another `HIGH_WATERMARK` each time.
const SILENCE_LIMIT: Duration = Duration::from_millis(if cfg!(test) { 3000 } else { 5000 });

/// How long an exit waits for the pane to receive the last output.
pub const EXIT_DELIVERY_LIMIT: Duration = Duration::from_secs(1);

/// The one thing the reader needs from a sink's channel: converting bytes into a
/// delivery. Narrowed to a trait so the publish/split contract is unit-testable
/// with a plain stand-in instead of a real Tauri channel.
pub trait SinkChannel {
    fn deliver(&mut self, chunk: Vec<u8>);
}

impl SinkChannel for Channel<InvokeResponseBody> {
    fn deliver(&mut self, chunk: Vec<u8>) {
        let _ = self.send(InvokeResponseBody::Raw(chunk));
    }
}

/// The live-channel target together with the scrollback position published
/// alongside the output: `scrollback_end` is the absolute end offset of the last
/// chunk persisted and handed to this sink. One mutex covers both, which is what
/// makes `pty_attach`'s reported mark and its channel swap atomic.
struct Sink<C> {
    // None while no pane is listening: output is still persisted, just not sent.
    channel: Option<C>,
    scrollback_end: Option<u64>,
    // Published but not sent yet. Always empty without a channel.
    pending: Vec<u8>,
    last_sent: Option<Instant>,
    // Totals for the current channel. The pane reports its own totals rather than
    // amounts, so a later report makes up for a lost one.
    sent: u64,
    received: u64,
    parsed: u64,
    last_answer: Instant,
    ended: bool,
    closed: bool,
}

impl<C: SinkChannel> Sink<C> {
    fn flush(&mut self) {
        if let (Some(channel), false) = (self.channel.as_mut(), self.pending.is_empty()) {
            self.sent += self.pending.len() as u64;
            self.last_sent = Some(Instant::now());
            channel.deliver(std::mem::take(&mut self.pending));
        }
    }

    /// An empty message: the pane answers it at once with its totals.
    fn probe(&mut self) {
        if let Some(channel) = self.channel.as_mut() {
            channel.deliver(Vec::new());
        }
    }

    fn group_due_in(&self) -> Duration {
        self.last_sent.map_or(Duration::ZERO, |sent| GROUP_INTERVAL.saturating_sub(sent.elapsed()))
    }
}

impl<C> Sink<C> {
    /// Pending bytes go with the old channel: the mark already covers them.
    fn set_channel(&mut self, channel: Option<C>) {
        self.channel = channel;
        self.pending = Vec::new();
        self.last_sent = None;
        (self.sent, self.received, self.parsed) = (0, 0, 0);
        self.last_answer = Instant::now();
    }

    fn unparsed(&self) -> u64 {
        self.sent.saturating_sub(self.parsed) + self.pending.len() as u64
    }
}

/// A session's output on its way to the pane that is attached, if any.
pub struct Output<C> {
    sink: Mutex<Sink<C>>,
    changed: Condvar,
}

impl<C> Output<C> {
    pub fn new(channel: C, scrollback_end: Option<u64>) -> Self {
        Self {
            sink: Mutex::new(Sink {
                channel: Some(channel),
                scrollback_end,
                pending: Vec::new(),
                last_sent: None,
                sent: 0,
                received: 0,
                parsed: 0,
                last_answer: Instant::now(),
                ended: false,
                closed: false,
            }),
            changed: Condvar::new(),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Sink<C>> {
        self.sink.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Swap a fresh channel in and report the scrollback offset published at that
    /// exact instant — the replay's end. Whatever is sent from here on is live and
    /// belongs after that prefix.
    pub fn attach(&self, channel: C) -> Option<u64> {
        let mut sink = self.lock();
        sink.set_channel(Some(channel));
        self.changed.notify_all();
        sink.scrollback_end
    }

    /// Stop sending, unless another pane attached its own channel in the meantime.
    /// Dropping the channel also lets the frontend free what its handler holds.
    pub fn detach(&self, is_own: impl FnOnce(&C) -> bool) {
        let mut sink = self.lock();
        if sink.channel.as_ref().is_some_and(is_own) {
            sink.set_channel(None);
            self.changed.notify_all();
        }
    }

    /// Its pane was closed or restarted. Whatever the program still prints while it
    /// goes down is dropped: the scrollback file may belong to a new session by then.
    pub fn close(&self) {
        let mut sink = self.lock();
        sink.closed = true;
        sink.set_channel(None);
        self.changed.notify_all();
    }

    pub fn is_closed(&self) -> bool {
        self.lock().closed
    }

    /// What a pane has received and parsed since it attached. Ignored from a pane
    /// that another one has replaced.
    pub fn acknowledge(&self, is_own: impl FnOnce(&C) -> bool, received: u64, parsed: u64) {
        let mut sink = self.lock();
        if sink.channel.as_ref().is_some_and(is_own) {
            sink.received = sink.received.max(received);
            sink.parsed = sink.parsed.max(parsed);
            sink.last_answer = Instant::now();
            self.changed.notify_all();
        }
    }
}

impl<C: SinkChannel> Output<C> {
    /// Publish the absolute end offset of the chunk just persisted and send or
    /// group it — both under the sink's one lock, so a concurrent `attach` lands
    /// either wholly before or wholly after the pair and can never split a chunk
    /// across the replay/live boundary. `None` publishes nothing (the append failed,
    /// or there is no scrollback id): the previous offset stands, so a chunk that
    /// never reached the file is never claimed as replayed.
    pub fn publish(&self, scrollback_end: Option<u64>, chunk: &[u8]) {
        let mut sink = self.lock();
        if scrollback_end.is_some() {
            sink.scrollback_end = scrollback_end;
        }
        if sink.channel.is_none() {
            return;
        }
        let starts_group = sink.pending.is_empty();
        sink.pending.extend_from_slice(chunk);
        if sink.pending.len() >= MAX_GROUP_BYTES || sink.group_due_in().is_zero() {
            sink.flush();
        } else if starts_group {
            self.changed.notify_all();
        }
    }

    /// Sends each group when it is due. Runs on its own thread until `finish`,
    /// since the reader is blocked in a read when a flood stops.
    pub fn send_groups(&self) {
        let mut sink = self.lock();
        while !sink.ended {
            sink = if sink.pending.is_empty() {
                self.changed.wait(sink).unwrap_or_else(PoisonError::into_inner)
            } else {
                let due_in = sink.group_due_in();
                if due_in.is_zero() {
                    sink.flush();
                    sink
                } else {
                    self.changed.wait_timeout(sink, due_in).unwrap_or_else(PoisonError::into_inner).0
                }
            };
        }
    }

    /// Blocks the reader while the attached pane is too far behind, which slows the
    /// program down through its full PTY. Returns at once without a pane.
    pub fn wait_for_pane(&self) {
        let mut sink = self.lock();
        if sink.unparsed() < HIGH_WATERMARK {
            return;
        }
        sink.last_answer = Instant::now();
        while sink.unparsed() > LOW_WATERMARK {
            let (guard, wait) =
                self.changed.wait_timeout(sink, PROBE_INTERVAL).unwrap_or_else(PoisonError::into_inner);
            sink = guard;
            if sink.last_answer.elapsed() >= SILENCE_LIMIT {
                sink.parsed = sink.sent;
            } else if wait.timed_out() {
                sink.probe();
            }
        }
    }

    /// Send what is left and wait at most `limit` until the pane has it: a large
    /// message travels by another route than an event, so `pty-exit` could overtake it.
    pub fn finish(&self, limit: Duration) {
        let mut sink = self.lock();
        sink.flush();
        sink.ended = true;
        self.changed.notify_all();
        sink.probe();
        let _ = self.changed.wait_timeout_while(sink, limit, |sink| {
            sink.channel.is_some() && sink.received < sink.sent
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::thread;

    // Plain stand-in for the channel: `Vec<Vec<u8>>` collects messages exactly
    // where a real Channel would send them.
    impl SinkChannel for Vec<Vec<u8>> {
        fn deliver(&mut self, chunk: Vec<u8>) {
            self.push(chunk);
        }
    }

    type TestOutput = Output<Vec<Vec<u8>>>;

    fn test_output() -> TestOutput {
        Output::new(Vec::new(), None)
    }

    fn sent(output: &TestOutput) -> Vec<Vec<u8>> {
        output.lock().channel.clone().unwrap_or_default()
    }

    // Everything the channel gets, with the group still pending.
    fn delivered(output: &TestOutput) -> Vec<u8> {
        output.lock().flush();
        sent(output).concat()
    }

    // Longer than any test waits.
    const NO_LIMIT: Duration = Duration::from_secs(600);

    fn own(_: &Vec<Vec<u8>>) -> bool {
        true
    }

    // Runs `body` with the thread that sends groups, as a session does.
    fn with_group_thread(output: &Arc<TestOutput>, body: impl FnOnce()) {
        let groups = output.clone();
        let sender = thread::spawn(move || groups.send_groups());
        body();
        output.detach(own);
        output.finish(NO_LIMIT);
        wait_until(|| sender.is_finished());
    }

    fn pause_reader(output: &Arc<TestOutput>) -> thread::JoinHandle<()> {
        let probes = || sent(output).iter().filter(|message| message.is_empty()).count();
        let before = probes();
        fill_to_high_watermark(output);
        let reader = output.clone();
        let paused = thread::spawn(move || reader.wait_for_pane());
        // An empty message asks the pane for its totals, so the reader is paused.
        wait_until(|| probes() > before);
        paused
    }

    fn wait_until(done: impl Fn() -> bool) {
        let start = Instant::now();
        while !done() {
            assert!(start.elapsed() < Duration::from_secs(20), "timed out");
            thread::sleep(Duration::from_millis(1));
        }
    }

    const FLOOD_CHUNK: [u8; 4096] = [b'x'; 4096];

    fn fill_to_high_watermark(output: &TestOutput) {
        for _ in 0..HIGH_WATERMARK as usize / FLOOD_CHUNK.len() {
            output.publish(None, &FLOOD_CHUNK);
        }
    }

    // Every byte of the stream is accounted for exactly once: the replayed
    // prefix (everything at or below the reported mark) plus what the new channel
    // delivers (everything past it) is the whole stream, in order.
    fn assert_exact_partition(chunks: &[(&[u8], u64)], mark: Option<u64>, delivered: &[u8]) {
        let mark = mark.expect("a live session must report the offset published when it was swapped");
        let stream: Vec<u8> = chunks.iter().flat_map(|(bytes, _)| bytes.to_vec()).collect();
        assert!(chunks.iter().any(|(_, end)| *end == mark), "the mark must be the end of a chunk");
        assert_eq!(delivered, &stream[mark as usize..], "everything past the mark must be delivered live, in order");
    }

    #[test]
    fn attach_reports_the_end_published_with_the_last_chunk() {
        let output = test_output();
        output.publish(Some(5), b"AAAAA");
        assert_eq!(sent(&output), vec![b"AAAAA".to_vec()], "the chunk went to the channel attached at the time");

        assert_eq!(output.attach(Vec::new()), Some(5));
        assert_eq!(output.lock().scrollback_end, Some(5));
        assert!(delivered(&output).is_empty(), "the fresh channel starts empty");
    }

    // The reader appends a chunk to the scrollback BEFORE it publishes and
    // sends it. An attach landing in that window must not claim the chunk as
    // part of the replay: it is not published yet, so it is delivered live.
    #[test]
    fn attach_between_append_and_publish_leaves_the_chunk_to_the_new_channel() {
        let output = test_output();
        output.publish(Some(5), b"AAAAA");

        // The append for B has happened (it ends at 10) but nothing is published.
        assert_eq!(output.attach(Vec::new()), Some(5), "an unpublished chunk must not be in the reported prefix");

        output.publish(Some(10), b"BBBBB");
        assert_eq!(delivered(&output), b"BBBBB", "B is delivered live on the new channel");
    }

    #[test]
    fn every_chunk_is_replayed_or_delivered_but_never_both() {
        let chunks: Vec<(&[u8], u64)> = vec![(b"aaa", 3), (b"bbb", 6), (b"ccc", 9)];

        // Swap at each position, whatever is still pending in a group by then.
        for swap_after in 1..=chunks.len() {
            let output = test_output();
            let mut mark = None;
            for (i, (bytes, end)) in chunks.iter().enumerate() {
                output.publish(Some(*end), bytes);
                if i + 1 == swap_after {
                    mark = output.attach(Vec::new());
                }
            }
            assert_exact_partition(&chunks, mark, &delivered(&output));
        }

        // Swap racing a send: whichever side wins, the partition stays exact.
        for _ in 0..64 {
            let output = test_output();
            output.publish(Some(3), chunks[0].0);
            let mut mark = None;
            thread::scope(|scope| {
                scope.spawn(|| {
                    output.publish(Some(6), b"bbb");
                    output.publish(Some(9), b"ccc");
                });
                mark = output.attach(Vec::new());
            });
            assert_exact_partition(&chunks, mark, &delivered(&output));
        }
    }

    #[test]
    fn a_pending_group_is_left_to_the_replay_when_the_pane_changes() {
        let chunks: Vec<(&[u8], u64)> = vec![(b"aaa", 3), (b"bbb", 6), (b"ccc", 9)];
        for detach_first in [false, true] {
            let output = test_output();
            output.publish(Some(3), chunks[0].0);
            output.lock().last_sent = Some(Instant::now() + Duration::from_secs(60));
            output.publish(Some(6), chunks[1].0);
            assert_eq!(output.lock().pending, b"bbb", "the second chunk waits for its group");
            if detach_first {
                output.detach(own);
            }
            let mark = output.attach(Vec::new());
            assert_eq!(mark, Some(6));
            output.publish(Some(9), chunks[2].0);
            assert_exact_partition(&chunks, mark, &delivered(&output));
        }
    }

    #[test]
    fn output_produced_while_detached_is_left_to_the_next_replay() {
        let chunks: Vec<(&[u8], u64)> = vec![(b"aaa", 3), (b"bbb", 6), (b"ccc", 9)];
        let output = test_output();
        output.publish(Some(3), chunks[0].0);

        output.detach(own);
        output.publish(Some(6), chunks[1].0);
        assert!(output.lock().pending.is_empty());

        let mark = output.attach(Vec::new());
        assert_eq!(mark, Some(6));
        output.publish(Some(9), chunks[2].0);
        assert_exact_partition(&chunks, mark, &delivered(&output));
    }

    #[test]
    fn a_late_detach_leaves_the_channel_of_a_newer_pane_in_place() {
        let output = test_output();
        output.detach(|_| false);
        output.publish(Some(3), b"aaa");
        assert_eq!(delivered(&output), b"aaa");
    }

    #[test]
    fn output_goes_out_at_once_when_idle_and_grouped_under_load() {
        let output = Arc::new(test_output());
        with_group_thread(&output, || {
            output.publish(None, b"key");
            assert_eq!(sent(&output), vec![b"key".to_vec()], "no wait after a quiet moment");

            let start = Instant::now();
            for _ in 0..1000 {
                output.publish(None, b"0123456789");
            }
            wait_until(|| sent(&output).concat().len() == 3 + 10_000);
            let most = start.elapsed().as_millis() / GROUP_INTERVAL.as_millis() + 2;
            assert!(sent(&output).len() as u128 <= 1 + most, "{} messages", sent(&output).len());
        });
    }

    #[test]
    fn a_group_is_sent_early_once_it_is_large() {
        let output = test_output();
        output.publish(None, b"a");
        output.lock().last_sent = Some(Instant::now() + Duration::from_secs(60));
        output.publish(None, &vec![b'b'; MAX_GROUP_BYTES - 1]);
        assert_eq!(sent(&output).len(), 1);
        output.publish(None, b"c");
        assert_eq!(sent(&output).len(), 2);
    }

    #[test]
    fn reading_pauses_at_the_high_mark_and_goes_on_at_the_low_one() {
        let output = Arc::new(test_output());
        output.wait_for_pane();
        let paused = pause_reader(&output);
        output.acknowledge(own, HIGH_WATERMARK, HIGH_WATERMARK - LOW_WATERMARK - 1);
        thread::sleep(PROBE_INTERVAL);
        assert!(!paused.is_finished(), "still above the low mark");

        output.acknowledge(own, HIGH_WATERMARK, HIGH_WATERMARK - LOW_WATERMARK);
        wait_until(|| paused.is_finished());
    }

    #[test]
    fn a_pane_that_answers_without_progress_keeps_the_session_paused() {
        let output = Arc::new(test_output());
        let paused = pause_reader(&output);
        let start = Instant::now();
        while start.elapsed() < SILENCE_LIMIT * 2 {
            output.acknowledge(own, HIGH_WATERMARK, 0);
            thread::sleep(Duration::from_millis(5));
        }
        assert!(!paused.is_finished());
        output.detach(own);
        wait_until(|| paused.is_finished());
    }

    #[test]
    fn a_silent_window_does_not_stop_the_program_for_good() {
        let output = Arc::new(test_output());
        for _ in 0..2 {
            let paused = pause_reader(&output);
            wait_until(|| paused.is_finished());
        }
    }

    #[test]
    fn a_session_without_a_pane_is_never_paused() {
        let releases: [fn(&TestOutput); 2] = [
            |output| output.detach(own),
            |output| {
                output.attach(Vec::new());
            },
        ];
        for release in releases {
            let output = Arc::new(test_output());
            let paused = pause_reader(&output);
            release(&output);
            // Answers without progress, so that silence is not what releases it.
            wait_until(|| {
                output.acknowledge(own, 0, 0);
                paused.is_finished()
            });
            assert_eq!(output.lock().unparsed(), 0);
            output.detach(own);
            fill_to_high_watermark(&output);
            assert_eq!(output.lock().unparsed(), 0);
        }
    }

    #[test]
    fn a_replaced_pane_cannot_acknowledge_for_the_new_one() {
        let output = test_output();
        fill_to_high_watermark(&output);
        output.acknowledge(|_| false, HIGH_WATERMARK, HIGH_WATERMARK);
        assert_eq!(output.lock().unparsed(), HIGH_WATERMARK);
    }

    #[test]
    fn the_end_waits_until_the_pane_has_the_last_output() {
        let output = Arc::new(test_output());
        output.publish(None, b"first");
        output.lock().last_sent = Some(Instant::now() + Duration::from_secs(60));
        output.publish(None, b"last");
        let reader = output.clone();
        let finished = thread::spawn(move || reader.finish(NO_LIMIT));
        wait_until(|| output.lock().ended);
        assert_eq!(sent(&output), vec![b"first".to_vec(), b"last".to_vec(), Vec::new()]);
        output.acknowledge(own, 5, 5);
        thread::sleep(Duration::from_millis(50));
        assert!(!finished.is_finished());
        output.acknowledge(own, 9, 5);
        wait_until(|| finished.is_finished());
    }

    #[test]
    fn the_end_gives_up_on_a_pane_that_does_not_answer() {
        let output = Arc::new(test_output());
        output.publish(None, b"last");
        let reader = output.clone();
        let finished = thread::spawn(move || reader.finish(Duration::from_millis(50)));
        wait_until(|| finished.is_finished());
        assert_eq!(output.lock().received, 0);
    }

    #[test]
    fn the_end_does_not_wait_without_a_pane() {
        let output = Arc::new(test_output());
        output.publish(None, b"last");
        output.detach(own);
        let reader = output.clone();
        let finished = thread::spawn(move || reader.finish(NO_LIMIT));
        wait_until(|| finished.is_finished());
    }
}
