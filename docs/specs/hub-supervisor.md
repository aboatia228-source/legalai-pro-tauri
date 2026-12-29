# Hub supervisor: keep the office server alive (design, not implemented)

Status: design only. Nobody has written or compiled Rust for this yet.
Owner of the implementation: whoever has the Rust toolchain and the build pipeline.

## The gap, measured in the code

`tauri/src-tauri/src/main.rs`:

- `struct HubProcess(Mutex<Option<Child>>)` holds the hub process (line 32).
- `start_hub()` spawns the hub with `Command::new(node).arg(server)`, pipes stdout
  and stderr into `hub.log`, and returns `(Child, Receiver<()>)`.
- When the hub's stdout closes, the reader thread writes one crash line:
  `hub stdout closed (process ended or died)`.
- Nothing else touches the child. There is no `try_wait` loop, no respawn, no
  health probe.

So today: if the hub dies while the office app is open, the service stays down
until the user closes and reopens the app. Everything the phones do fails in
that window.

## What to build

1. A monitor thread started immediately after `start_hub()` succeeds.
   - Every second: `child.try_wait()`.
   - `Ok(Some(status))` means the hub ended. Log the status to `hub.log` and,
     if shutdown has not been requested, restart.
   - `Ok(None)` means still running, keep waiting.
   - `Err(_)`: log once and stop monitoring this child (do not spin).

2. Restart policy, so a crash loop cannot burn the machine:
   - Delays: 250 ms, 1 s, 2 s, then 2 s for each further attempt.
   - Cap: 5 attempts inside 5 minutes. Past the cap, stop restarting and raise
     the existing in-app notification that opens «الربط والمزامنة», with the
     last crash line from `crash.log`.
   - A restart that stays up for 60 seconds resets the counter.

3. Shutdown flag, so closing the app does not resurrect the hub.
   - Add an `AtomicBool` (or reuse a Tauri managed state) named
     `hub_shutdown_requested`.
   - Set it before the existing kill path (line ~208 `child.kill(); child.wait()`)
     and in the app's exit handler.
   - The monitor checks it before every restart and exits the thread when set.

4. Every attempt is written to `hub.log` in the same format the app already
   reads, so the diagnostics screen shows the history:
   `hub exited (code=1); restart attempt 2/5 in 1000ms`.

5. Health, not just process liveness (optional second step).
   - The hub already answers `GET /api/health` with `{ok:true}` for any device.
   - Probe `http://127.0.0.1:<port>/api/health` with a 2 second timeout after
     each successful restart. If three probes in a row fail while the process
     is still alive, log it and restart anyway: a hung event loop looks alive
     to `try_wait`.

## What this does not fix

Restarting is a backstop, not a fix. A restart mid-write can leave a half
written record, so the hub's writes must stay idempotent and the clients must
retry on a lost acknowledgement (that is the socket.io work, not this).

## How to test it (the build agent should do all of these)

1. Kill the hub process from Task Manager while the app is open: it must come
   back within about 2 seconds and the phones must reconnect on their own.
2. Kill it 6 times in a row: the counter must stop at 5 and the notification
   must appear, not a silent loop.
3. Close the app while the hub is running: it must NOT restart.
4. Corrupt `dist/server.cjs` so the hub cannot boot: the retries must stop at
   the cap and the reason must be visible in `hub.log`, not a spinning process.
