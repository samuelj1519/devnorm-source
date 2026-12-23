import type { Action, Desk, State } from "./desk.ts";

export function replay(desk: Desk, id: string, ...actions: Action[]) {
  const log = new Map<string, State>([
    ["night", "received"],
    ["day", "queued"],
  ]);
  const attempts: string[] = [];
  const inbox = ["night"];
  const act = desk({
    content: (key) => (log.has(key) ? "Inspect pump 1" : undefined),
    read: (key) => log.get(key),
    send(key) {
      attempts.push(key);
      if (log.get(key) !== "queued") return;
      inbox.push(key);
      log.set(key, "received");
    },
    stop(key) {
      if (log.get(key) === "queued") log.set(key, "stopped");
    },
  });
  for (const action of actions) act(action, id);
  return { attempts, inbox, state: Object.fromEntries(log) };
}
