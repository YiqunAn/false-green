# False Green · Run log

**overnight-1223-010600** · One session on 22 December 2026 (UTC), 17:06:14.215 to 23:08:14.774 · **6 hours 2 minutes**.

[Raw events · 148,575 JSON lines](https://raw.githubusercontent.com/YiqunAn/false-green/main/runs/overnight-1223-010600/shift.jsonl) · [Identical log, gzip](../evidence/overnight-1223-010600/shift.jsonl.gz) · [Interactive report](https://yiqunan.github.io/false-green/report.html#policy-09036)

Start at [events 65099–65108](../evidence/overnight-1223-010600/policy-09036.jsonl). Compare the two proposals for the 850 ms deadline. [Replay every check offline](../evidence/README.md) with Node 24.13.1 or newer.

    node scripts/verify-evidence.js --trace policy-09036

## Activity by ten-minute interval

Each row starts at the first recorded event in the interval. Call counts use request start times. Outcomes use completion times. The last interval covers the final two minutes.

| UTC | First event | Last event | Calls | Verified | Unresolved | Errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 17:06:14.215 | 1 | 4106 | 1179 | 552 | 18 | 0 |
| 17:16:14.282 | 4107 | 8312 | 1208 | 551 | 30 | 0 |
| 17:26:14.540 | 8313 | 12500 | 1201 | 568 | 17 | 0 |
| 17:36:14.289 | 12501 | 16674 | 1198 | 554 | 26 | 0 |
| 17:46:17.210 | 16675 | 19997 | 952 | 454 | 10 | 2 |
| 17:56:14.278 | 19998 | 23361 | 965 | 458 | 12 | 0 |
| 18:06:14.525 | 23362 | 26927 | 1023 | 480 | 16 | 0 |
| 18:16:14.223 | 26928 | 30955 | 1156 | 543 | 19 | 0 |
| 18:26:14.234 | 30956 | 35213 | 1223 | 568 | 21 | 0 |
| 18:36:14.431 | 35214 | 39438 | 1213 | 559 | 24 | 2 |
| 18:46:14.518 | 39439 | 43552 | 1181 | 551 | 20 | 1 |
| 18:56:14.589 | 43553 | 47795 | 1218 | 569 | 19 | 1 |
| 19:06:14.367 | 47796 | 52008 | 1210 | 549 | 32 | 0 |
| 19:16:14.262 | 52009 | 56181 | 1200 | 550 | 25 | 0 |
| 19:26:14.432 | 56182 | 60437 | 1222 | 567 | 22 | 0 |
| 19:36:14.237 | 60438 | 64678 | 1218 | 562 | 25 | 0 |
| 19:46:14.390 | 64679 | 68802 | 1183 | 560 | 15 | 1 |
| 19:56:14.430 | 68803 | 72789 | 1144 | 531 | 22 | 1 |
| 20:06:14.361 | 72790 | 77010 | 1211 | 562 | 23 | 3 |
| 20:16:14.380 | 77011 | 81290 | 1229 | 567 | 25 | 1 |
| 20:26:14.579 | 81291 | 85400 | 1180 | 551 | 18 | 1 |
| 20:36:14.394 | 85401 | 89553 | 1192 | 557 | 19 | 1 |
| 20:46:14.474 | 89554 | 93825 | 1226 | 577 | 17 | 0 |
| 20:56:14.217 | 93826 | 98022 | 1204 | 569 | 16 | 0 |
| 21:06:14.464 | 98023 | 102085 | 1165 | 547 | 19 | 1 |
| 21:16:14.507 | 102086 | 106075 | 1146 | 534 | 18 | 2 |
| 21:26:14.309 | 106076 | 110275 | 1203 | 578 | 11 | 2 |
| 21:36:14.286 | 110276 | 114511 | 1215 | 570 | 20 | 0 |
| 21:46:14.294 | 114512 | 118577 | 1167 | 546 | 19 | 1 |
| 21:56:14.466 | 118578 | 122793 | 1211 | 556 | 26 | 0 |
| 22:06:14.561 | 122794 | 126997 | 1208 | 557 | 23 | 1 |
| 22:16:14.451 | 126998 | 131079 | 1171 | 550 | 17 | 1 |
| 22:26:14.234 | 131080 | 135257 | 1199 | 557 | 21 | 4 |
| 22:36:14.459 | 135258 | 139412 | 1193 | 552 | 24 | 0 |
| 22:46:14.299 | 139413 | 143507 | 1175 | 551 | 18 | 1 |
| 22:56:14.476 | 143508 | 147721 | 1209 | 561 | 24 | 2 |
| 23:06:14.297 | 147722 | 148575 | 244 | 118 | 1 | 0 |

The runner checked 21,995 proposals for 20,647 simulated policy profiles. Among 19,886 verified tests, 645 needed a revision. 732 cases remained unresolved and 29 calls failed. The original event file is unchanged. The table above was generated after completion.

The [separate recovery pilot](../evidence/recovery.jsonl) interrupts a four-task job. Its two sessions contribute no time to this run.
