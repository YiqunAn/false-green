# One overnight run, one test worth reviewing

**The client has 850 ms. Would you allow a retry that uses exactly 850 ms?**
The contract allows it. The original four checks for this profile all missed
a change from `<=` to `<`. In [ten consecutive log entries](overnight-1223-010600/policy-09036.jsonl),
you can see the first proposed test fail to expose that change and the second
one catch it.

## Replay in one command

From the repository root, use Node 24.13.1 or newer. The check runs offline,
reads the compressed log directly and requires no installed packages or model.

```sh
node scripts/verify-evidence.js
```

Append `--trace policy-09036` to print the ten events below the result.
Try `--trace policy-00005` for a case still awaiting review.

The [verifier](../scripts/verify-evidence.js) checks the SHA-256 hashes, event order,
session boundaries, two clocks, hourly activity, call pairs and report totals.
It [replays](../scripts/replay-shift.js) each proposal against the sample policy,
an independent calculation and the selected fault. It renders the archived
summary again and compares the HTML byte for byte.

## Trace the repair

For [policy-09036](overnight-1223-010600/policy-09036.jsonl), the Analyst chose
the deadline fault through Tirion and local Ollama at event **65101**.
The Engineer used the same model directly. At attempt one, a 500 ms base delay
hits a 250 ms cap. The server gives no hint. The request needs another 100 ms.

| Event | Elapsed + wait + reserve | Original | Independent check | Strict deadline | Outcome |
| --- | --- | --- | --- | --- | --- |
| 65104 | 250 + 250 + 100 = 600 ms | Wait 250 | Wait 250 | Wait 250 | Fault survived |
| 65107 | 500 + 250 + 100 = 850 ms | Wait 250 | Wait 250 | Stop | Fault detected |

The first input exposed a different fault, the missing cap. The checker
returned the observed values to the Engineer. Changing only elapsed time to
500 ms forced an exact fit. The second test caught both faults. Event **65108**
records the result for review. The [policy](../src/shift-policy.js) and
[agent instructions](../src/shift-crew.js) explain the two decisions.

## Read the whole shift

The first and last timestamps are **2026-12-22 17:06:14.215 UTC** and
**2026-12-22 23:08:14.774 UTC**. This is one session of **6 h 2 min**.
The event timestamps span 21,720,559 ms and the process clock reports
21,720,558 ms. The short pilots and the separate recovery demo are excluded.

| Artifact | What to look for |
| --- | --- |
| [Original morning report](overnight-1223-010600/index.html) | Download or open locally in a browser. Expand any example for its task ID. |
| [Session summary](overnight-1223-010600/shift.json) | 20,647 simulated policy profiles, 21,995 proposals checked, 19,886 verified tests including 645 verified on the second try. |
| [Complete event log](overnight-1223-010600/shift.jsonl.gz) | All 148,575 JSON lines in sequence, including failures, compressed losslessly. |
| [Local timing audit](overnight-1223-010600/audit.json) | Activity by hour. The last bucket spans the final two minutes. The longest gap between successful model replies was 7.233 seconds. |
| [SHA-256 manifest](overnight-1223-010600/SHA256SUMS) | Digests of the five archived files. |

**What remains open.** Of 732 unresolved profiles, 459 had a wrong expected
result and 273 still failed to expose the selected fault. Of 42,642 model calls,
1,721 used the Tirion route. All 29 failed calls were on that route. Each left
one profile in error, counted separately from the 732. The logs record an
invalid or unavailable reply, with no more specific diagnosis.

Each verified test concerns a deliberate change to the bundled fixture.
Review the proposed input and expected result before adopting it. Model
rationales can contain arithmetic mistakes. The replay checks the returned
values. Local timestamps and hashes establish internal consistency only.
They cannot independently attest to model identity or absence of human input.

## Optional raw file

To use the original HTML report's **Event log** link, decompress the archive
beside it. This optional command preserves the gzip file and refuses to
overwrite an existing log. Run it from the repository root after verification.

```sh
node -e "const fs=require('node:fs'),p='evidence/overnight-1223-010600/shift.jsonl';fs.writeFileSync(p,require('node:zlib').gunzipSync(fs.readFileSync(p+'.gz'),{maxOutputLength:40680814}),{flag:'wx'})"
```

The uncompressed log is 40,680,814 bytes. Its SHA-256 is
`d7feef1dae5650510863cde6b8fd1855681bfc941ec2ec8675f6229f9e564f76`.
