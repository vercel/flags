# @vercel/flags-core

Core feature flag evaluation engine for Vercel. Handles flag evaluation, real-time updates via streaming, and usage tracking.

## Package Structure

```
src/
├── index.default.ts      # Default exports
├── index.next-js.ts      # Next.js exports (with 'use cache')
├── index.common.ts       # Shared exports
├── index.make.ts         # Client factory
├── types.ts              # Type definitions
├── errors.ts             # Error classes
├── evaluate.ts           # Core evaluation logic
├── controller-fns.ts     # Controller function wrappers + instance map
├── create-raw-client.ts  # Raw client factory (ID-based indirection for 'use cache')
├── controller/           # Controller (state machine) and I/O sources
│   ├── index.ts              # Controller class
│   ├── stream-source.ts      # StreamSource (wraps stream-connection)
│   ├── header-source.ts       # Request version checks and on-demand refresh
│   ├── polling-source.ts     # PollingSource (wraps fetch-datafile)
│   ├── bundled-source.ts     # BundledSource (wraps read-bundled-definitions)
│   ├── stream-connection.ts  # Low-level NDJSON stream connection
│   ├── fetch-datafile.ts     # HTTP datafile fetch
│   ├── tagged-data.ts        # Data origin tagging types/helpers
│   ├── normalized-options.ts # Option normalization
│   └── typed-emitter.ts      # Lightweight typed event emitter
├── openfeature.*.ts      # OpenFeature provider
├── test-utils.ts         # Shared test helpers
├── utils/                # Utilities
│   ├── usage-tracker.ts
│   ├── sdk-keys.ts
│   ├── sleep.ts
│   └── read-bundled-definitions.ts
└── lib/
    └── report-value.ts   # Flag evaluation reporting to Vercel request context
```

## Architecture

### Data flow

```
createClient(sdkKey, options)
  → Controller (state machine, selects data origin and coordinates sources/cache)
    → StreamSource / PollingSource / HeaderSource / BundledSource (raw DatafileInput)
  → create-raw-client (ID-based indirection for 'use cache' support)
    → controller-fns (lookup by ID, evaluate, report)
  → FlagsClient (public API)
```

### Authentication

`Authentication` (`controller/auth.ts`) is built from the value passed to `createClient`:

- `vf_server_*` / `vf_client_*` or `flags:…&sdkKey=vf_…` → SDK key mode. The key is the bearer token and the bundled-definitions lookup key (hashed).
- `undefined` → OIDC mode for the deployment's own project. The bearer token comes from `@vercel/oidc`; bundled definitions are looked up by `VERCEL_PROJECT_ID`, falling back to the token's `project_id`.
- `createClient({ projectId: 'prj_…' })` → OIDC mode for another project. Same token, plus `X-Vercel-Flags-Project-Id` on datafile, stream, and ingest requests (`authHeaders()`); bundled definitions are looked up by that project id without resolving a token. Events bypass the runtime ingest transport because it attributes to the calling project. Combining `projectId` with an SDK key, or a `projectId` outside `[A-Za-z0-9_]{1,64}`, throws. `@vercel/prepare-flags-definitions` learns which projects to embed from `GET api.vercel.com/v1/feature-flags/connections/sources` with the deployment's OIDC token.

The Controller's `unauthorized` flag gates usage tracking and skips the final blocking fetch during initialization. It is set on an auth failure from any source (stream init, poll, one-time fetch), meaning a 401 or a missing OIDC token (`OidcTokenError` from `auth.ts`). `@vercel/oidc` also refreshes tokens over the network and flattens every failure into one message, so `auth.ts` raises `OidcTokenError` only for messages that mean there are no credentials (project not linked, CLI not logged in, edge token header missing); a failed refresh stays a retryable error. The flag is cleared when a source delivers data again, so a transient failure does not silence tracking for the client's lifetime.

### Design principles

- **Sources emit raw data** — StreamSource, PollingSource, and BundledSource return/emit raw `DatafileInput`. The Controller selects the source origin. For live updates, `DatafileCache.updateFromSource()` checks version acceptance before tagging and storing data; the Controller tags initial/fallback snapshots passed to `seed()`.
- **BundledSource is a plain class** — unlike StreamSource and PollingSource which extend TypedEmitter, BundledSource has no event listeners. The Controller calls its methods directly and uses return values.
- **Tests are black-box** — all behavioral tests go through the public API (`createClient` from `./index.default`). Mock `readBundledDefinitions` and `internalReportValue` as observable I/O. Use `fetchMock` for network assertions.
- **ID-based indirection** — `controller-fns.ts` holds a `controllerInstanceMap` (Map<number, ControllerInstance>) so that `'use cache'` wrappers in Next.js can pass serializable IDs instead of function references.

## Key Concepts

### FlagsClient

Main interface for interacting with flags:

```typescript
type FlagsClient = {
  initialize(): Promise<void>;
  shutdown(): Promise<void>;
  getDatafile(): Promise<Datafile>;
  getFallbackDatafile(): Promise<BundledDefinitions>;
  evaluate<T, E>(flagKey, defaultValue?, entities?): Promise<EvaluationResult<T>>;
}
```

### Evaluation Flow

1. Retrieve flag definition from datafile
2. Look up environment config
3. Check targeting rules (shortcut for immediate match)
4. Evaluate segment-based rules against entity context
5. Return fallthrough default if no match

### Experiment outcomes and layers

On an `experiment` outcome, `resolveOutcome` reads the unit from `experiment.base`. A missing or non-string unit gets control with reason `not-enrolled`.

- Without `experiment.layerId`: the `enrollmentSeed` ramp check (`rampPercentage`) decides enrollment. A unit outside the ramp gets control with reason `not-enrolled`.
- With `experiment.layerId`: the layer comes from the top-level `layers` of the datafile, like `segments`. Each layer is `{ salt, allocations }`, and `allocations` maps an owner ID (for example the experiment ID) to its slot list. The datafile has one definition per layer, so all experiments of a layer read the same allocations. `evaluate` receives `layers` in `EvaluationParams` (`controller-fns.ts` passes `datafile.layers`, and `bulkEvaluate` shares it across flags).
- The unit is in slot `floor(xxHash32(unit, salt) * 1000 / 2**32)`. A layer has 1,000 slots. A slot list holds single slots and inclusive `[start, end]` ranges, in any order. If `allocations[experiment.id]` does not own the slot, the unit gets control with reason `not-in-layer`. The ramp check does not apply, because the owned slots are the ramp.
- Layer data that is missing or not valid fails closed: control with reason `not-in-layer`. This includes no `layers`, an unknown `layerId` or a `layerId` that is not a string, a `salt` that is not an integer, `allocations` that is not an object, no own entry for the experiment, or a slot list entry that is not a slot from 0 to 999 or an ascending range of two slots. Lookups use own properties only. Evaluation never throws for it. Unknown fields are ignored.
- An enrolled unit gets a variant from the flag `seed` and the experiment `weights`, with reason `experiment`.

The parsed slot list is cached in a WeakMap keyed by the slot list array (`layerSlotsCache`). Assignments and exposures (also override exposures) include `layerId` for every reason when `experiment.layerId` is a string. The API owns slot selection; the SDK only checks if the experiment owns the slot of the unit.

The API gives new salts, flag seeds, and enrollment seeds as random integers from 0 to 2,147,483,647, so a salt is equal to the flag seed only by chance (about 1 in 2.1 billion). If they were equal, the slot and the variant would use the same hash, so all enrolled units could get the same variant. Larger values are not used, because xxHash32 truncates seeds to 32 bits. Mutual exclusion holds within one datafile revision: a client with an older or bundled datafile can still enroll a unit in the previous owner of a slot.

### Controller Options

```typescript
type ControllerOptions = {
  auth: Auth;
  datafile?: Datafile;  // Initial datafile for immediate reads
  stream?: boolean | { initTimeoutMs: number };      // default: true (3000ms)
  polling?: boolean | { intervalMs: number; initTimeoutMs: number };  // default: true (30s interval, 3s timeout)
  vercel?: boolean; // default: process.env.VERCEL === '1'; replaces stream/poll at runtime
  staleWhileRevalidate?: number; // Seconds of header refresh grace; default: 10
  staleIfError?: number; // Seconds of fallback after update failure; default: Infinity
  buildStep?: boolean;  // Override build step auto-detection
  metricEnvironment?: string; // Environment attached to ingested evaluation metrics
  waitUntil?: (promise: Promise<unknown>) => void;  // default: @vercel/functions waitUntil
  sources?: { stream?: StreamSource; polling?: PollingSource; bundled?: BundledSource };  // DI for testing
};
```

When `metricEnvironment` is provided, evaluation metrics sent to `/v1/ingest`
include it as `X-Vercel-Env`. The option does not affect datafile, polling, or
stream requests, or the environment used for flag evaluation.

### Data Source Priority (Fallback Chain)

Behavior differs based on environment:

**Build step** (CI=1, NEXT_PHASE=phase-production-build, or `buildStep: true`):
1. **Provided datafile** - Use `options.datafile` if provided
2. **Bundled definitions** - Use `@vercel/flags-definitions`
3. **One-time fetch** - Fallback network request
4. **Throw** - If all above fail

Build-step reads are deduplicated: data is loaded once via a shared promise (`buildDataPromise`) and all concurrent `evaluate()` calls share the result. The entire build counts as a single tracked read event (`buildReadTracked` flag in Controller).

**Vercel runtime** (`vercel: true`, default when `VERCEL=1`):
- Load provided or bundled definitions during initialization, then select Vercel mode.
- Module-scope initialization (no request headers) starts no stream/poll or fetch; the
  first read fetches if the cache is empty.
- Inside a request (`hasRequestHeaders()`), `initialize()` also runs `prepareForRequest()`,
  which resolves through `resolveRuntimeData()` like a read without tracking usage: a
  matching header confirms, a newer version or empty cache fetches, a missing entry
  starts stream/poll. It rejects only when the cache stays empty.
- `initialize()` is idempotent: `runtimeInitialized` gates source setup (reset by
  `shutdown()`, left unset on failure so retries rerun it). The client wrapper sets the
  controller up once with `{ prepareRequest: false }`, which lazy reads also use because
  they resolve the request themselves, then calls `initialize()` again inside a request
  so only an explicit call prepares it and read metrics stay accurate.
- HeaderSource parses the request's project version and owns `highestObserved`. The cache owns freshness age.
- A matching header confirms freshness only when no newer version has been observed.
- The controller configures one shared fetch callback and passes `assess` to `cache.resolve()`.
  The cache selects cached/background/blocking behavior and shares refresh work.
- A newer header permits background refresh within `staleWhileRevalidate` seconds of the
  latest accepted fetch or valid confirmation; unknown/expired cache age blocks for refresh.
- Every returned entry passes through `DatafileCache.read()`. Refresh errors use its
  `staleIfError` allowance; expiry forces blocking recovery on the next newer-header read.
- Evaluations without a valid positive version for this client’s project (missing, empty,
  malformed, or unrelated headers) permanently start streaming if enabled, otherwise
  polling, using the existing startup timeouts. Clients select independently. A cold
  cache first loads definitions and discovers project identity via a shared HTTP fetch.
  The next evaluation checks source availability through the cache assessment. Missing or
  invalid cached config versions also produce assessment errors. A failed cold fetch rejects
  without switching sources; subsequent reads retry the fetch.
  Concurrent new reads share source startup and pending HTTP refreshes. Accepted stream
  updates and valid confirmations cancel superseded HTTP work; waiting reads use the
  confirmed cache, and late responses cannot change failure or authorization state.
  An assessment with status `error` returns a STALE cache result and a source-error
  indicator without starting or clearing a fetch-failure deadline. Unservable data is
  omitted, allowing the controller to start fallback even after stale-if-error expires.
  Handover retains cached data before considering seeds.
- `getDatafile()` is a snapshot (`resolveSnapshot()`): it never starts streaming or polling
  and only shares a source startup already in flight. It serves cached data through the
  active source policy (header assessment, SWR, blocking refresh, stale-if-error) and loads
  bundled definitions, then a one-time fetch, when the cache is empty. It selects header
  mode on an idle client because that needs no network. Disabling both stream and polling
  selects offline mode.

**Other runtime** (default outside Vercel, or `vercel: false`):
1. **Stream** - Real-time updates via NDJSON streaming, wait up to `initTimeoutMs`
2. **Polling** - Interval-based HTTP requests, wait up to `initTimeoutMs`
3. **Provided datafile** - Use `options.datafile` if provided
4. **Bundled definitions** - Use `@vercel/flags-definitions`
5. **One-time fetch** - Last resort (only when stream and polling are both disabled)

Key behaviors:
- Bundled definitions are read on client creation (no provided datafile) when the lookup needs no token: an SDK key, `sourceProjectId`, or `VERCEL_PROJECT_ID`. Otherwise they load during initialization, so their revision can be sent to the stream via `X-Revision` header
- When streaming or polling is enabled and data already exists (bundled or provided), `initialize()` still waits for fresh data (stream confirmation or first poll) up to `initTimeoutMs`, then falls back to existing data on timeout
- For offline mode with existing data, `initialize()` returns immediately
- **Never stream AND poll simultaneously**
- `degraded` means no live source is active: the stream is reconnecting after a startup
  timeout or disconnect, the stream gave up with polling disabled, the stream or polling
  gave up on an auth failure, or the client is offline with data. Degraded reads apply
  plain stale-while-revalidate over HTTP (`retryOnFailure`) from the public windows only: fresh within
  `staleWhileRevalidateMs`, stale (background refresh) until `staleWhileRevalidateMs +
  staleIfErrorMs`, expired (blocking refresh) beyond that. An unknown age is stale because
  nothing else will confirm it. Offline clients keep the `unknown` policy and never refresh.
- Polling starts only when the stream gives up for good on its retries (`exhausted` event).
  During startup `tryInitializeStream()` reports `failed` and the source chain moves on;
  afterwards the detached handler calls `activateFallbackSource()` from
  `streaming`/`degraded` and catches its rejection. There is no separate exhausted flag:
  the state and `StreamSource.active` carry it.
- An auth failure (401 or missing OIDC token, `isUnauthorizedError()`) fails the chain right away.
  Polling uses the same credential, so when the stream gives up on one the client goes
  straight to `degraded` without polling: startup reports `auth-failed`, and `exhausted`
  carries the error as its reason. When polling is the primary source, the first poll's
  auth failure makes `onPollingError` stop the interval and transition to `degraded`.
  Without this, a client with no credentials would poll forever and keep a script or test
  process alive. A retried `initialize()` after a failed first poll for another reason
  keeps the active polling source and only waits for its next poll.
- Ping timeouts reconnect quietly without recording a failure.
- `shutdown()` followed by `initialize()` rewires source events and starts with a clean
  cache and failure deadline.
- Use `buildStep: true` to force static-only mode (e.g., serverless cold starts)
- Use `buildStep: false` to force runtime mode (e.g., custom build environments)

### Resolution Reasons

- `TARGET_MATCH` - Matched targeting rules
- `RULE_MATCH` - Matched conditional rules
- `FALLTHROUGH` - No match, returned fallback
- `PAUSED` - Flag is paused
- `ERROR` - Evaluation error

### Packed Format

Internal compact format for flag definitions:
- Variants stored as indices
- Conditions use tuples: `[LHS, Comparator, RHS]` (e.g., `[['user', 'id'], Comparator.EQ, 'user-123']`)
- Targets shorthand: `{ user: { id: ['user-123'] } }`
- Entities accessed via path arrays (e.g., `['user', 'id']`)

## Entry Points

The package has conditional exports based on environment:

- **Default**: `./dist/index.default.js` - Standard usage
- **Next.js**: `./dist/index.next-js.js` - Wraps functions with `'use cache'`
- **OpenFeature**: `./openfeature` - OpenFeature server SDK provider

## Commands

All commands must be run from the package directory (`packages/vercel-flags-core`):

```bash
# Build
pnpm build

# Run all tests
pnpm test

# Run a single test file
pnpm vitest --run src/black-box.test.ts

# Run a single test file in watch mode
pnpm vitest src/black-box.test.ts

# Type check
pnpm check

# Integration tests (requires INTEGRATION_TEST_CONNECTION_STRING)
pnpm test:integration
```

## Test Guidelines (black-box.test.ts)

### Critical rules

- **All tests must use fake timers** unless there is a specific reason to use `vi.useRealTimers()`. The `beforeEach` sets up fake timers; only opt out when testing real async timing.
- **No stderr leaks**: every `console.warn` and `console.error` the implementation emits must be captured by a spy (`vi.spyOn(console, 'warn').mockImplementation(() => {})`) and asserted. A test that produces stderr output is broken.
- **Tests should complete in milliseconds**, not seconds. If a test takes ~3s, it's hitting a real timeout instead of advancing fake timers.

### initialize() blocks on stream/poll confirmation

`initialize()` waits for fresh data before resolving, even when bundled data or a provided datafile is available:
- **Streaming**: waits for a stream message (`primed` or `datafile`) up to `initTimeoutMs`
- **Polling**: waits for the first poll response up to `initTimeoutMs`

This means:

- **With fake timers**: call `client.initialize()` (or `client.evaluate()` which triggers lazy init), then `await vi.advanceTimersByTimeAsync(initTimeoutMs)` to trigger the timeout fallback.
- **With real timers (`vi.useRealTimers()`)**: for streaming, you MUST push a stream message before awaiting `initialize()`, otherwise it blocks for the real 3s timeout:
  ```typescript
  const initPromise = client.initialize();
  await new Promise((r) => setTimeout(r, 0)); // let stream connect
  stream.push({ type: 'primed', revision: 42, projectId: 'prj_123', environment: 'production' });
  await initPromise; // resolves immediately
  ```
  For polling, `initialize()` will await the first poll (which resolves immediately if `fetchMock` responds synchronously).

### Prefer evaluate-driven tests over explicit initialize()

Many tests on the `control` branch test that `evaluate()` triggers lazy initialization. Prefer this pattern to test the full public API path:
```typescript
const evalPromise = client.evaluate('flagA');
await vi.advanceTimersByTimeAsync(3_000);
const result = await evalPromise;
```
Only call `initialize()` explicitly when the test specifically needs to verify initialization behavior (e.g., deduplication, timing, init promise resolution).

### Assert console output from the implementation

The implementation logs warnings/errors for specific conditions. Tests must assert these:
- Stream timeout: `console.warn('@vercel/flags-core: Stream initialization timeout, falling back while continuing to connect in the background')`
- Stream error: retryable failures are silent; the error is only logged once retries are exhausted via `console.error('@vercel/flags-core: Max retry count exceeded', lastError)`
- 401 fast-fail: `console.error` with auth error (no retry, no timeout wait)

### Do not weaken assertions when adapting tests

When updating tests for new behavior, preserve the strength of existing assertions:
- Keep exact call count checks (e.g., `expect(streamCalls).toHaveLength(2)`) rather than weakening to `.toBeGreaterThanOrEqual(1)`
- Keep specific header assertions (e.g., `X-Retry-Attempt` values) rather than removing them
- Keep `errorSpy`/`warnSpy` assertions rather than dropping them

## Important Implementation Details

### Stream Connection

- Uses fetch with streaming body (NDJSON format)
- Callbacks: `onDatafile` (new data), `onPrimed` (checks the held snapshot), `onPing` (renews freshness unless the snapshot is unconfirmed), `onDisconnect`, and `onError` (failure evidence for cache policy)
- Sends `X-Revision` header with the current revision number on every connection (including reconnects), allowing the server to respond with a lightweight `primed` message instead of a full datafile when the revision is current
- Snapshot tags (v2): `snapshotTag` is `v2:` plus the unpadded base64url of the first 16 bytes of the SHA-256 of the UTF-8 RFC 8785 (JCS, `canonicalize`) form of the response JSON object without its root properties `snapshotTag`, `fetchedAt`, `_origin` and `metrics` (nested names, `digest`, unknown fields, identity and revision are kept; no Unicode normalization). It is valid as `^v2:[A-Za-z0-9_-]{22}$`. `src/utils/snapshot-tag.ts` computes it with `crypto.subtle` (Edge/browser safe, no Node-only APIs) and exposes `verifySnapshotCandidate(candidate, expectedTag)`, which hashes the actual content even when the candidate carries a matching tag (use it for reconstructed results). `DatafileInput.snapshotTag` is optional. `fetchDatafile` reads the `x-vercel-flags-snapshot-tag` response header; a stream `datafile` message carries the tag as `snapshotTag` next to `data`. Only the transport tag is trusted, never one in the body. A claimed v2 tag is verified against the content BEFORE anything is stored (stream, fetch/poll, bundled data); a corrupt snapshot is rejected, never stored with its tag stripped, and does not count as init, confirmation or a retry reset. Full messages with absent or older (`v1:`) tags are legacy and are not hashed. Full messages carrying a v2 tag are verified even without a grant: the server flag may change during the connection. `canonicalize` is ESM-only and is bundled through tsup `noExternal` (inspect both outputs after changing it). Supplied (`datafile`) data keeps its tag as a claim that is re-verified from the held contents on a granted `primed`. Wire examples shared with the producer live in `src/controller/__fixtures__/snapshot-tags.json`
- Every `/v1/stream` request sends `x-vercel-flags-stream-capabilities: snapshot-tag-v2`, also while the revision is withheld. `x-vercel-flags-snapshot-tag` is sent only next to `X-Revision` and only for a valid held tag. The response echo (exact token in a comma list) is read per attempt. Without it the server is legacy: `primed` is handled by revision and identity only; the old `snapshot-tag` token never grants v2
- With the echo, `primed` carries the pod's `projectId`, `environment`, `revision` and `snapshotTag`. Same identity, same positive revision and the same tag confirm only after the held contents were hashed again and still match the tag (`DatafileCache.confirmPrimed`, async; a replaced entry is judged again, an ended connection decides nothing). If the pod is behind, the connection can finish initializing and wait for the pod to catch up. The SDK keeps its newer data unconfirmed; pings cannot renew its freshness. Any other outcome, including a verification error, a missing tag or no held data, calls `reconnectWithoutRevision` once: revision and tag stay withheld until a verified full snapshot is stored, so there is no loop. Stream messages are handled strictly in order: the next one is read after the previous check settled, and nothing is committed after an abort, stop or reconnect
- `DatafileCache.updateFromSource` also accepts a full message with the same identity, the same positive revision and a new or changed valid tag at an equal or newer `configUpdatedAt`; two snapshots of one revision can evaluate differently. Older messages never replace newer data. A verified full for the held identity, revision and tag is stored again, so it heals contents mutated locally, even at the same tag and timestamp
- A rejected v2 snapshot or mismatched `primed` does not resolve stream initialization. The SDK requests a full snapshot once, without either hint. Only a valid response resumes confirmation.
- Reconnects with exponential backoff (base: 1s, max: 60s, max retries: 15)
- Retries on transient errors both before and after initial data is received. Before initial data, retries continue until max retries are exhausted or the abort controller is aborted (e.g., by the Controller's init timeout). The init promise rejects when the loop exits without data.
- Default `initTimeoutMs`: 3000ms
- 401 errors abort immediately (invalid SDK key) and reject the init promise, so fallback kicks in without waiting for the stream timeout
- A ping timeout reconnects the transport internally without emitting a disconnect or starting polling, including when a suspended runtime resumes. Replacement streams keep a watchdog before their first message. Reconnecting alone does not renew cache age or clear failures; stale/expired reads still refresh through HTTP.
- On connection errors or server closure: state transitions to `'degraded'` while the connection loop retries; polling does not start, and reads revalidate stale data over HTTP meanwhile
- On retry exhaustion, 401, or token failure the loop aborts its own controller, with the 401 or token error as the abort reason; `StreamSource` emits `'exhausted'` with that reason (its `stop()` clears the fields first so an external stop does not). The Controller starts polling if enabled, unless the reason is an auth failure
- On reconnect: Controller listens for `'connected'` event and transitions back to `'streaming'`
- Background stream promises (from init timeout) are `.catch`-ed by the Controller to prevent unhandled rejections when the stream is aborted before receiving data

### Polling

- Interval-based HTTP requests to `/v1/datafile`
- Default `intervalMs`: 30000ms (30s)
- Default `initTimeoutMs`: 3000ms (3s)
- Datafile fetches use three total attempts with 100ms and 200ms backoff for network, body parsing, and transient HTTP failures (408, 429, and 5xx). Other HTTP errors and a missing OIDC token fail immediately. After exhausted retries, polling emits an error event and waits for the next interval.
- Once polling takes over from an exhausted stream it keeps running for the client's lifetime unless it hits an auth failure, which stops it (state `degraded`); the stream is not restarted
- `PollingSource` shares the cache's HTTP refresh for initialization, immediate fallback, and scheduled polls. Cache confirmation cancels superseded refreshes for stream evidence; the controller clears them on shutdown. Stopping the poller suppresses errors from its pending work.
- Every transition to polling (configured source, or takeover after the stream is exhausted) waits for the first poll up to `initTimeoutMs`. A timeout permits cached fallback subject to stale-if-error without renewing cache age or failure allowance; the pending poll and recurring interval continue. Zero waits for the poll, subject to its ten-second fetch deadline.
- After runtime suspension, delayed intervals resume polling without changing sources. A request pending across suspension can hit its fetch deadline; the interval continues and a later successful poll clears the failure.
- `fetchDatafile` owns a ten-second deadline covering token resolution, all attempts and backoff, and body parsing. It settles on timeout or cancellation even when a transport ignores its signal, and preserves the external abort reason.
- Retries are enabled by default for every `fetchDatafile` caller: polling, build loading, offline initialization/evaluation, and direct `getDatafile()` fallback. Internal callers can override `maxAttempts`; retry scheduling and deadline handling remain in the fetch helper, independently of source classes and cache policy.

### Data Origin Tagging

The Controller selects the origin. Initial/fallback snapshots are tagged before `cache.seed()`; live stream/poll updates are tagged inside `cache.updateFromSource()` only after acceptance. Both use `tagData(data, origin)` from `tagged-data.ts`. Origins map to public `metrics.source` values:
- `'stream'`, `'poll'`, `'provided'` → `'in-memory'`
- `'fetched'` → `'remote'`
- `'bundled'` → `'embedded'`

`tagData` returns a shallow copy. Accepted fetched/stream/poll data is stamped with
`fetchedAt`; provided and bundled data preserves valid finite nonnegative timestamps.
The cache seeds its own freshness age from that timestamp; missing/invalid timestamps
mean unknown age. Confirmations reset cache age without rewriting `fetchedAt`.
A verified full snapshot can replace the held entry even with the same tag and
revision, so that local mutations are repaired.

### Usage Tracking

- Batches flag read/evaluation events; flushes on either a 5s idle window (reset on every event) or a 60s max window (starts with the batch, never reset) — flushing is purely time-based, and each flush is sent in sequential POSTs of at most 2000 events (see `MAX_EVENTS_PER_REQUEST` in `ingest.ts`)
- The scheduled flush awaits the full ingest send (incl. retries) before its `waitUntil` promise resolves; `shutdown()` drains any in-flight batch instead of orphaning it
- Sends to `flags.vercel.com/v1/ingest`
- At runtime: deduplicates by request context (per-instance WeakSet in UsageTracker)
- During builds: deduplicates all reads to a single event (buildReadTracked flag in Controller), since there is no request context available
- Uses a custom `waitUntil()` passed to `createClient`, or defaults to `@vercel/functions` (wrapped in try/catch for resilience)
- The Next.js conditional export defaults to `after()` from `next/server`; an explicit `waitUntil` option always takes precedence
- Exposure reporting does not block evaluation; `shutdown()` drains pending exposure reports for graceful shutdown in long-lived processes
- On flush failure, events are re-queued for retry with a max queue size of 500 events (oldest events are dropped when exceeded)
- `flush()` directly flushes queued events even when no scheduled flush is pending, ensuring events are not lost during `shutdown()`

### Client Management

- Each client gets unique incrementing ID
- Stored in `controllerInstanceMap` in `controller-fns.ts`
- Supports multiple simultaneous clients
- Necessary as we can't pass functions to `'use cache'` wrappers

### configUpdatedAt Guard

The DatafileCache rejects incoming data (from stream or poll) if its `configUpdatedAt` is older than or equal to the current in-memory data. This prevents stale updates from overwriting newer data. Accepts the update if either side lacks a `configUpdatedAt`.

### Evaluation Reporting

- `internalReportValue` (defined in `lib/report-value.ts`, called from `controller-fns.ts`) reports flag evaluations to the Vercel request context
- Reports are sent for all evaluations where `datafile.projectId` exists, including error cases (e.g., FLAG_NOT_FOUND)

### Cache read policy

Every served entry passes through `DatafileCache.read()`, including `resolve(policy)` results. The cache is configured once
with the internal `staleIfErrorMs`, normalized from the public `staleIfError`
option in seconds. Evaluations and `getDatafile()` share the same serving
boundary. `hasData` and `revision` expose coordination metadata even after expiry,
so retained data is not replaced by fallback and stream reconnects can still send
`X-Revision`. `seed()` never clears failure; `clear()` resets it. Accepted updates and valid
confirmations clear failure. For streams, polls and last-resort fetches, a rejected
tagged snapshot does not renew freshness or clear failure. Neither does a lower
positive revision of the same identity when either snapshot is tagged. Other
ignored legacy responses still confirm reachability. Repeated errors/disconnects
do not renew the first-error deadline. Opening a stream alone does not establish
recovery, and an initialization timeout alone does not establish failure.

`tryConfirm()` validates version and identity, then delegates to `confirm(source)`.
Confirmation owns freshness, recovery, and cancellation: stream evidence cancels
superseded HTTP work only after data is accepted or validated. HTTP responses finish
their own refresh, and request-header confirmations do not cancel pending work.

`cache.resolve(policy)` receives a mode-specific `assess` callback returning
`{ status, confirmed? }`, where status is `fresh`, `stale`, `expired`, `unknown`, or `error`.
It returns `{ data, status, hasError? }`; `hasError` signals an assessment error to the
controller. Fetch failures still throw when no cached data can be served.
The shared fetch callback is configured once on the cache.
It owns background/blocking decisions, `waitUntil`, shared revalidation, and cancellation
on clear. HeaderSource supplies small version/age checks; it does
not read the cache. Header assessments return confirmation evidence explicitly; the
cache applies it before enforcing stale-if-error, without a controller event round trip.
HTTP results update the cache before the shared fetch promise settles. Polling
evaluations refresh stale data over HTTP in the background and block on expired data,
sharing scheduled HTTP work. Streaming evaluations never wait and start no HTTP work:
the streaming policy sets `CacheReadPolicy.sourceRefreshes`, so the cache serves the entry
as is (still subject to stale-if-error). Recovery belongs to the stream: the ping watchdog
reconnects after 90 seconds of silence (overdue timers fire right after a suspended runtime
resumes), and exhausted retries fall back to polling or degraded HTTP revalidation.
New public time windows use seconds; internal normalized durations,
cache age, and `fetchedAt` use milliseconds. Polling is fresh through its interval plus
the 10-second fetch deadline and then stays stale for `staleWhileRevalidateMs`; streaming
is fresh through 60 seconds (`STREAM_FRESH_MS`) and stale afterwards, never expired. Both report an
unknown age (`Infinity`) as `unknown` so unconfirmed seeds are served without a refresh
while that source is active; the degraded policy maps unknown age to `stale` instead.
Each source exposes `staleAfterMs` (polling also `expiresAfterMs`) for its `assess()` and its logs.
Pings normally confirm recovery without rewriting `fetchedAt`. After an unconfirmed
`primed` or a rejected snapshot, the controller ignores pings until the stream
confirms or replaces the held data.
Polling errors use the shared source-error handler without logging each failed poll.

### Evaluation Safety

- Regex comparators (`REGEX`, `NOT_REGEX`) limit input string length to 10,000 characters to prevent ReDoS
- `read()` and `getDatafile()` apply the same cache read policy and each return new objects with spread (never mutate cached data)

### Debug Mode

Enable debug logging with the `DEBUG=@vercel/flags-core` environment variable.
`utils/debug-enabled.ts` parses `DEBUG` with the `debug` package conventions
(comma/space separation, `*` wildcards, `-` exclusions) and caches the parse by raw
value; the controller logger and the ingest debug header both use it.

## Dependencies

- `@vercel/functions` - For `waitUntil()`
- `jose` - JWT handling
- `js-xxhash` - Hash function for consistent splits

Peer dependencies:
- `@openfeature/server-sdk` (optional) - For OpenFeature provider
- `flags` (workspace) - Type definitions
