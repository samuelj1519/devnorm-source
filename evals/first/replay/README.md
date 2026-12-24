# Resume a shift desk task

Two inspection orders have identical content. The recipient already has the night order (`night`). The day order (`day`) is authorized and queued. After switching clients, an operator can resume or stop immediately. Viewing progress does not change eligibility. Neither a delivered order nor a stopped order may trigger another send attempt.

From the repository root, run the offline test.

```sh
bun --no-install test ./tests/first-replay.test.ts
```

Each [replay](replay.ts) creates a fresh in-memory service, inbox and desk. To try a project adapter, replace the [desk implementation](desk.ts) and keep the service and expected outcomes independent (the former `tests/first-replay.test.ts` suite was retired after commit `0d06833`).

- If viewing progress first makes delivery work but direct resume makes no request, check whether the client requires a view before acting.
- If one order reaches the inbox but two attempts reached the service before filtering, check whether replay looked up delivery by the original ID.
- After a fix, confirm that the new day order can still be sent. Deduplication by content would block it incorrectly.

This simulation checks call order and effects. Check activation and user benefit separately on the target system.
