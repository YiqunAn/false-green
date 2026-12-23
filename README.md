# False Green

A green test suite can miss a boundary bug. False Green changes one operator
in memory to check whether the tests notice. Two agents propose a missing test.
The runner checks it against both versions before recommending it for review.

[Watch the demo](https://yiqunan.github.io/false-green/) ·
[Explore the morning report](https://yiqunan.github.io/false-green/report.html#policy-09036) ·
[Run log](runs/README.md) ·
[Tirion development timeline](evidence/tirion-timeline.json)

[SonarQube Cloud on main](https://sonarcloud.io/project/overview?id=YiqunAn_false-green)
checks the current checkout. The [recorded runner at 630a5bf](https://github.com/YiqunAn/false-green/tree/630a5bf)
preserves the exact source fingerprint from the overnight run. After that
run, the first SonarQube analysis prompted stricter file selection for the
replay CLI and simpler handling of fenced local replies. Use a fresh ID
when starting from updated source. The published event bytes are unchanged.

## What changed overnight

At **19:47 UTC**, the first proposal for `policy-09036` looked reasonable.
It would have caught an uncapped delay. But the Analyst, routed through Tirion,
had chosen a different question. Would a retry be refused if it fit the
deadline exactly? The verifier rejected the case and returned both outputs to
the Omega Engineer. It changed just one input.

| Time already used | Wait | Request reserve | Budget | Correct policy | Strict deadline |
| ---: | ---: | ---: | ---: | --- | --- |
| 250 ms | 250 ms | 100 ms | 850 ms | Wait 250 ms | Wait 250 ms |
| **500 ms** | 250 ms | 100 ms | 850 ms | **Wait 250 ms** | **Stop** |

The second row gives a maintainer a small regression test. Its evidence is
in events 65099–65108 of `overnight-1223-010600`. The run lasted **6 h 02 m**
in one session on 22 December 2026, 17:06:14–23:08:14 UTC.
Of 20,647 simulated policies, 19,886 produced verified tests (645 after
revision), 732 remained unresolved and 29 had a failed Analyst call.
The runner never merged or edited a test. These are synthetic fault scenarios.

After the run, Tirion drafted [a regression test](test/exact-fit.test.js)
from event 65107. The initial draft missed the negative control. The
reviewed revision tests the fixture, independent oracle and strict deadline.
Try it with `node --test test/exact-fit.test.js`.

### Explore every task

Run `node briefing/build.mjs` and open `briefing/False-Green.html` in a
modern browser. This post-run viewer embeds the complete log for offline
review. Select **Verified after revision**, **Unresolved** or **Errors**,
then choose **Raw events** to inspect the decisions behind a count.
The [original morning report](evidence/overnight-1223-010600/index.html)
is preserved separately, byte for byte.

## Try it without a model

Use a fresh checkout with **Node 24.13.1 or newer**. The first two commands
need no packages, API keys or network. Check the archive and inspect the
original model replies before installing anything.

```sh
node scripts/verify-evidence.js
node scripts/verify-evidence.js --trace policy-09036
```

For the full suite, install the locked dependencies. The last command kills
and resumes a real child process in a separate offline scan.

```sh
npm ci --ignore-scripts --omit=optional
npm test
node scripts/pull-plug.js
```

## Scope and example

The original operator scan supports the bundled, trusted `samples/retry.js` and `samples/delay.js`.
Do not load untrusted JavaScript into this demo. Child processes provide timeouts and output limits only.

`retryEligible(attempt, retryLimit)` permits positive attempts up to and including
`retryLimit`. Changing `<=` to `<` survives the bundled retry cases. Input `[3,3]`
should return `true`. The strict-boundary mutant returns `false`. That missing
boundary case explains the idea without depending on a particular model answer.

In a local pilot, the original tests caught three of four mutations. With the
verified proposal the tests caught all four. This score covers those four changes
only. The model may suggest a different test on your machine.

## Local overnight team

The separate `shift.js` runner tests how both functions interact with a
server's Retry-After hint, the client's deadline and a reserve for the
request itself. A local backoff cap can never shorten the server's hint.
The return value is a positive wait in milliseconds or −1 to stop.

Each task selects a different profile from a finite matrix of 38,400
configurations. Four initial cases screen out changes the suite already
detects. The runner shortlists the two least exercised surviving changes,
including ties. An Omega Analyst picks one risk from this shortlist and
records a rationale for review. The Omega Engineer receives that target,
the contract, a boundary hint and a table of raw delays, capped delays and
remaining time for each valid attempt. It proposes the input and expected
result. The runner evaluates them against the fixture,
an independent integer calculation and the selected fault. The engineer
gets one revision with the observed outputs if the proposal misses.
The team records unresolved cases for a maintainer. All faults are deliberate
changes in a sample, so the counts do not estimate defects in production.

Use Node 24.13.1 or later and install the locked dependencies as shown below.
This entry point expects Ollama on `127.0.0.1:15671` with cloud features
disabled and the local `qwen3.5:9b` manifest pinned in
[`shift-provider.js`](src/shift-provider.js). The digest is checked before
starting. Configure `OLLAMA_NO_CLOUD=1` and `OLLAMA_HOST=127.0.0.1:15671`
before starting the service. No account or API key is required by this runner.

```sh
node src/shift.js --id local-check --pilot 4
node scripts/replay-shift.js runs/local-check
```

For a local Tirion handoff, set `FALSE_GREEN_TIRION` to the absolute path of
the executable and `FALSE_GREEN_TIRION_HOME` to a dedicated absolute settings
directory. In its `config/user-settings.toml`, set the Ollama profile's
`base_url` to `http://127.0.0.1:15671/api` with authentication source `none`.
Here is the minimal local configuration used with Tirion 0.6.0.998.

```toml
[provider_profiles.ollama]
authentication = { primary = { source = "none" } }
base_url = "http://127.0.0.1:15671/api"
num_ctx = 16384

[model_profiles.local]
provider_profile = "ollama"
base_model = "qwen3.5:9b"

[roles]
build = "local"
```

Append `--tirion` to the pilot with a fresh ID. On every twelfth profile
starting with the first, the Analyst requests its plan through Tirion in
offline ask mode. Other calls use the same local model via Ollama's structured
JSON endpoint. Every request records the route and its actual outcome.
There is no hosted fallback. Only proceed after inspecting the pilot.

### Pull the plug on a live worker

With the same local setup, run a **separate** four-task pilot.

```sh
node scripts/recover-shift.js --tirion
```

The [harness](scripts/recover-shift.js) starts the same shift worker under
a fresh ID. It kills only its own child during the second Engineer request
and checks that the new process reuses the first task and the second
Analyst reply. An in-flight request without a recorded answer stays
unresolved. The test fails if any request is duplicated. Without Tirion,
omit the flag to try the direct Ollama route.

[Recorded output](evidence/recovery.txt) · [Pilot event stream](evidence/recovery.jsonl).
Look for the cache hit at event 15 referencing event 11 and a manual
review at event 16. No time from this pilot counts toward the shift.

### Start a new shift

```sh
node src/shift.js --id my-shift --overnight --tirion
node scripts/replay-shift.js runs/my-shift
```

The timed run targets 6 hours and 2 minutes in one session and finishes
the task in progress. It stops early on exhaustion, repeated provider errors,
a long stall, or a clock discontinuity. A restart with identical inputs,
flags and ID reuses committed work and cached answers. An interrupted call
with an unknown outcome is set aside for review. A new session restarts the
timer. Never combine durations from different sessions.

Open `runs/<id>/index.html` for the current session's morning report.
`shift.json` contains its counters. `shift.jsonl` contains the progress,
handoffs, proposal checks and outcomes from every session, backed by a
local SQLite journal. The replay command independently re-evaluates each
recorded proposal without calling a model and prints representative tests.
It does not certify elapsed time or the origin of the model answers.

## Reproduce the original operator scan

Use Node **24.13.1 or newer** (Node 24 ESM JavaScript) and its bundled npm.
Run the following commands from the repository root.

```sh
npm ci --ignore-scripts --omit=optional
npm test
node src/cli.js --id offline-demo
```

Installation needs access to the npm registry. The tests and offline scan run
locally without model credentials. Open `runs/offline-demo/index.html` in a
browser to filter results, compare operators and inspect the event log.

For optional live suggestions, separately install Tirion, make it available on
`PATH`, and configure its `openai_codex` provider with **ChatGPT OAuth** first.
The adapter checks explicit OAuth status and rejects API-key environment routes.
Live mode uses the subscription and counts against its usage limits. The adapter
has no API-key fallback. Confirm available allowance before starting a live run.

```sh
node src/cli.js --id live-demo --live --max-calls 2
node src/cli.js --id live-demo --report-only
```

The second command regenerates exports from an existing run database without
calling the model. Use separate IDs for offline and live scans. Live mode sends the bundled mutation and contract to the model.

## How the crew works

Omega is the workflow runtime. The live Analyst explains a surviving mutation.
The Engineer proposes one case. Neither agent edits files or uses tools.
Parsing, mutation discovery, original/mutant execution, validation, persistence,
and HTML reporting are deterministic. A proposal is verified only if the original
passes and the new case detects the previously surviving mutant. Suggestions
stay in a review queue. The runner leaves the original source and tests unchanged.

## Recovery and audit

Each `runs/<id>/` holds `ledger.sqlite`, `events.jsonl`, `summary.json`,
`tests.json`, and `index.html`. SQLite is the source of truth for the mutation scan.
Mutation IDs bind source, operator position, contract, and cases. Run fingerprints
also bind implementation inputs and the lockfile. Night runs fingerprint source,
samples, and package metadata. Resume with the same ID, inputs, and flags.
Completed steps are reused. Uncertain pending model calls are **not replayed**.
Failed or previously attempted calls also cannot silently duplicate a request.

```sh
node scripts/pull-plug.js
node src/night.js --id pilot-12 --shards 12
```

The recovery script kills an offline runner after a checkpoint, restarts it and
checks that each mutation finished once. The pilot runs a mutation scan followed
by 12 batches of 200,000 distinct input triples. Append `--live` for two agents
during the initial scan. The subsequent Omega Explorer and Reviewer tools are
deterministic. They compare the two sample functions with independent integer
and number calculations. Each batch is replayed before SQLite commits it.
The separate files `night.sqlite`, `night.json` and `night.jsonl` hold the
sweep checkpoints, current counters and timestamped session progress.

For a deliberate timed sweep, replace `--shards 12` with `--hours N` (1–12) and
choose a fresh ID. An interrupted session retains completed batches and restarts
its active-time target. Check the session timestamps and active time separately
from cumulative work. A short pilot cannot establish overnight operation.

The repository excludes `runs/` and `.work/` to keep unreviewed evidence local.
An event log can establish consistency and timing but cannot independently
certify operator absence or the underlying model.

## AI disclosure

Tirion was the primary implementation and test author for the original mutation
scanner, workflow, recovery and report. OpenAI Codex assisted with the concept,
prompts, setup, integration, tests and Playwright QA, and added the local policy
runner, local model adapter, replay checks, session report and related tests.
Omega orchestrates the agent and tool steps. The original `--live` adapter uses
Tirion through a ChatGPT subscription. The separate overnight team uses a local
model. The [development timeline](evidence/tirion-timeline.json) is a
sanitized list of 14 earlier Tirion CLI jobs with timestamps and exit codes.
It omits prompts and session IDs. The [runtime evidence](evidence/README.md)
separately accounts for which agent calls went through Tirion overnight.
Codex also assisted with the recovery harness, post-run viewer and video.
The English narration uses the offline Piper LJSpeech voice.
