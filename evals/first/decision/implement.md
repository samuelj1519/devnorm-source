---
id: implement
rules: [test-protection, simple-route]
sources: [standard/1-principles.md, standard/2-workflow.md]
synced: 0.1.0
---
# Implement and check

- Verify scope and approval even on a plan match. Questions alone change no goal. Pause affected work on unclear limits or changed priorities, outcomes, safeguards or recovery.
- Reuse code, standard libraries and locked dependencies. Isolate scripts offline without prompts. Run `fixCmd` explicitly, inspect and restage.
- Connect the missing step to its real consumer first. Keep the original setup. Run focused checks, then replay through the final write or render. Recheck paths sharing a failed assumption. Migrate callers before retiring APIs.
- Keep tests, data and assertions. `dn gate commit` includes the staged guard. Use `dn guard tests` for diagnostics, allowances or `--base REF` ranges. Check discovery. Stop on pending or weakening. Verify exact-diff approval and independent evidence.
- Escalate regression or two failed repairs under one hypothesis to formal. Keep the task ID. Run `dn candidate pin --author A --task T1` on the formal task commit or exact staged target. Check task and SHAs. Share `candidateId`.
