use std::io::Write;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{mpsc, Arc};
use std::thread;

/// Input that a program does not read stays in memory, so it needs a limit.
const MAX_QUEUED_BYTES: usize = 16 * 1024 * 1024;

/// A session's input, written in order by a thread of its own: a program that
/// does not read blocks that thread and never the caller. The thread ends when
/// the queue is dropped, or when a write fails, which a blocked write does once
/// the program is gone.
pub struct InputQueue {
    sender: mpsc::Sender<String>,
    queued: Arc<AtomicUsize>,
}

impl InputQueue {
    pub fn start(mut writer: Box<dyn Write + Send>) -> Self {
        let (sender, receiver) = mpsc::channel::<String>();
        let queued = Arc::new(AtomicUsize::new(0));
        let written = queued.clone();
        thread::spawn(move || {
            for data in receiver {
                if writer.write_all(data.as_bytes()).and_then(|()| writer.flush()).is_err() {
                    break;
                }
                written.fetch_sub(data.len(), Ordering::Relaxed);
            }
        });
        Self { sender, queued }
    }

    /// Takes all of `data` or none of it. One paste over the limit still goes
    /// through when nothing else waits.
    pub fn push(&self, data: String) -> Result<(), String> {
        let len = data.len();
        let waiting = self.queued.fetch_add(len, Ordering::Relaxed);
        let result = if waiting > 0 && waiting + len > MAX_QUEUED_BYTES {
            Err("the program is not reading its input".to_string())
        } else {
            self.sender.send(data).map_err(|_| "the program no longer takes input".to_string())
        };
        if result.is_err() {
            self.queued.fetch_sub(len, Ordering::Relaxed);
        }
        result
    }
}

/// Ends a write that is still blocked after the program is gone: Linux leaves it
/// asleep for good, and it would keep its thread and the PTY. Only for a PTY that
/// nobody reads any more, as its descriptors share the non-blocking mode.
#[cfg(unix)]
pub struct BlockedWrite(Option<std::os::fd::OwnedFd>);

#[cfg(unix)]
impl BlockedWrite {
    pub fn of(master: &dyn portable_pty::MasterPty) -> Self {
        // SAFETY: `master` keeps the descriptor open during the call.
        let fd = master.as_raw_fd().map(|fd| unsafe { std::os::fd::BorrowedFd::borrow_raw(fd) });
        Self(fd.and_then(|fd| fd.try_clone_to_owned().ok()))
    }

    pub fn release(self) {
        use std::os::fd::AsRawFd;
        if let Some(fd) = self.0 {
            // SAFETY: the descriptor is owned, so it is open.
            unsafe {
                let flags = libc::fcntl(fd.as_raw_fd(), libc::F_GETFL);
                libc::fcntl(fd.as_raw_fd(), libc::F_SETFL, flags | libc::O_NONBLOCK);
                // Stopping and resuming the PTY wakes the write, which then sees the mode.
                libc::tcflow(fd.as_raw_fd(), libc::TCOOFF);
                libc::tcflow(fd.as_raw_fd(), libc::TCOON);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io;
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    /// Each write waits for a `()` from the test, and fails once the test drops its end.
    struct GatedWriter {
        gate: mpsc::Receiver<()>,
        written: Arc<Mutex<Vec<u8>>>,
    }

    impl Write for GatedWriter {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            self.gate.recv().map_err(|_| io::ErrorKind::BrokenPipe)?;
            self.written.lock().unwrap().extend_from_slice(buf);
            Ok(buf.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    fn gated() -> (InputQueue, mpsc::Sender<()>, Arc<Mutex<Vec<u8>>>) {
        let (open, gate) = mpsc::channel();
        let written = Arc::new(Mutex::new(Vec::new()));
        (InputQueue::start(Box::new(GatedWriter { gate, written: written.clone() })), open, written)
    }

    fn wait_until(done: impl Fn() -> bool) {
        let start = Instant::now();
        while !done() {
            assert!(start.elapsed() < Duration::from_secs(20), "timed out");
            thread::sleep(Duration::from_millis(2));
        }
    }

    #[test]
    fn input_keeps_its_order_behind_a_program_that_is_slow_to_read() {
        let (queue, open, written) = gated();
        let parts: Vec<String> = (0..50).map(|i| format!("{i},")).collect();
        for part in &parts {
            queue.push(part.clone()).unwrap();
        }
        assert!(written.lock().unwrap().is_empty());
        for _ in &parts {
            open.send(()).unwrap();
        }
        wait_until(|| queue.queued.load(Ordering::Relaxed) == 0);
        assert_eq!(*written.lock().unwrap(), parts.concat().into_bytes());
    }

    #[test]
    fn input_over_the_limit_is_refused_whole_until_the_program_reads() {
        let (queue, open, written) = gated();
        queue.push("a".repeat(MAX_QUEUED_BYTES + 1)).unwrap();
        assert!(queue.push("b".into()).unwrap_err().contains("not reading"));
        open.send(()).unwrap();
        wait_until(|| queue.queued.load(Ordering::Relaxed) == 0);
        queue.push("c".into()).unwrap();
        open.send(()).unwrap();
        wait_until(|| queue.queued.load(Ordering::Relaxed) == 0);
        let written = written.lock().unwrap();
        assert_eq!((written.len(), written.last()), (MAX_QUEUED_BYTES + 2, Some(&b'c')));
    }

    #[test]
    fn input_is_refused_once_a_write_has_failed() {
        let (queue, open, _) = gated();
        queue.push("a".into()).unwrap();
        drop(open);
        wait_until(|| queue.push("b".into()).is_err());
        assert!(queue.push("b".into()).unwrap_err().contains("no longer takes input"));
    }
}
