# A checkout timeout, from request to verification

A customer sees a timeout and asks for a retry button. The service could have accepted the payment before the connection dropped. Start with the original order ID and a test provider that records each attempt.

Use a trusted `dn` from the [source preview](README.md#try-it-from-source) or the [installation guide](https://github.com/samuelj1519/devnorm#quick-start). Use a disposable test project and synthetic orders. Never send a real charge.

## Decide which facts matter

A typo that leaves the flow, guarantees and contracts unchanged can take the direct route.

```sh
dn route --task "Correct the payment timeout message" --direct --brief
```

Expect `class=direct` and `taskRoutePersisted=false`. Check the displayed message. If the proposed copy tells customers to retry an uncertain payment, reassess the behavior before treating it as a text change.

## Specify an independent check

Reopen checkout directly after the timeout. Visiting the order status page first could refresh state and hide a duplicate attempt. Compare the interface with the provider's receipt and attempt count.

| Provider state | Expected checkout behavior | Independent observation |
| --- | --- | --- |
| Accepted, response lost | Show the original result | Exactly one charge for the order |
| Rejected with no charge | Offer an authorized retry | One new attempt after explicit confirmation |
| Unknown | Keep the order pending and query its status | No new payment while the result remains uncertain |

Write down the starting state, the forbidden outcomes and how to stop the experiment in `plan.md`. Use the [task template](templates/task.md) if helpful.

## Register and resume

Registration writes to the project ledger. Use a task branch in an [initialized project](templates/adoption.md) with a local `main` branch. Verify the target, authority and unused ID first.

```sh
dn route --task "Retry checkout after a timeout" --core-product \
  --task-id T1 --plan-file plan.md --target-ref refs/heads/main
```

Expect `class=formal`, `prior_review=true` and `taskRoutePersisted=true`. Save the task ID, revision and plan digest. If registration is interrupted, inspect the original task before trying again.

```sh
dn handoff --task T1 --brief
```

Follow `resume.action` and read the current cards. An independent reviewer should check the plan against all three provider states before implementation. Test the exact candidate, then verify the target that received it. A successful push alone says nothing about duplicate charges.

For the complete review and delivery commands, see the [formal walkthrough](https://github.com/samuelj1519/devnorm#formal-example-with-local-delivery).
