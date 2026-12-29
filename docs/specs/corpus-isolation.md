# Moving the encyclopedia index out of the hub process (design)

Status: design only. The runner that makes it possible is implemented and tested
(`office/src/server/childJob.ts`), the move itself is not done.

## Why the index is the risky piece

Measured in `office/src/lib/judicial/assistantCorpus.ts` (its own comments):

- compressed corpus file: 18.7 MB
- decompressed text: 117 MB
- index: 4.1 million entries
- peak RSS: about 433 MB
- build time: 5.2 seconds of blocking work on a fast machine, minutes on the
  office PC while it is busy

It already refuses to build when free memory is under 900 MB, and the embedded
build warms it in the background after boot (`warmCorpus()`), not inside a
request. That guard reduces the risk but does not remove it: between the memory
check and the build the machine can lose that memory, and the hub dies with the
whole index in its heap.

## Why worker threads are not the answer

`piscina` and friends use `worker_threads`: same process, same memory limit, same
native module table. They protect the hub from an exception in a worker, not
from running out of memory or from a native crash. Only a separate process does
that, which is what `childJob.ts` provides.

## Why the index cannot simply move to a child

The hub answers questions from the index synchronously, in the request path.
If the index lives in a child, every lookup becomes an IPC round trip. Two
shapes are possible:

1. **Query-over-IPC (recommended).** The child owns the index and answers
   `{type:'query', terms, limits}` requests on stdin/stdout, one line each.
   - Cost: one round trip per question (single-digit milliseconds on a local
     pipe). Acceptable, because questions are per user action, not per sync.
   - Failure mode: child dies, hub logs it, the assistant answers "الموسوعة
     غير متاحة الآن، بيعاد تحميلها" and the hub stays up. That is exactly the
     requirement.
   - Touches: a new `corpusChild` entry point built to its own bundle, a
     hub-side client with lazy spawn and one restart, and the call sites that
     currently call the corpus search function directly.

2. **Build-in-child, load-in-parent.** The child decompresses and parses, then
   hands the built index back. Rejected: the transfer itself costs the same
   hundreds of megabytes inside the hub, so the memory risk stays.

## What the first patch would contain

1. `office/src/lib/judicial/corpusChild.ts`: entry point that reads one query
   per line on stdin and writes one answer per line, reusing the existing
   corpus module unchanged.
2. A second `esbuild` output in `office/package.json` build script
   (`dist/corpus-child.cjs`), so the child exists in the packaged app.
3. `office/src/server/corpusClient.ts`: `askCorpus(query)` built on
   `runChildJob`, with lazy spawn, a 10 second timeout, and one automatic
   restart after a death.
4. Replace the direct corpus calls behind one function so only one place
   changes, and keep a flag (`LEGALAI_CORPUS_INPROCESS=1`) to fall back to the
   current behaviour during testing.

## What is already proven (patch 0002)

`childJob.ts` plus its test show, with real processes, that: a child that
returns a result is read correctly; a child that refuses returns an error
string, not an exception; a child killed with SIGKILL (the OOM case) produces a
failed result with the exit code and the hub keeps serving requests; and a hung
child is killed at the timeout. That is the mechanism this design needs.
