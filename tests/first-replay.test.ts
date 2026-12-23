import { expect, test } from "bun:test";
import { openDesk, type Desk } from "../evals/first/replay/desk.ts";
import { replay } from "../evals/first/replay/replay.ts";

type Observation = ReturnType<typeof replay>;
const initial: Observation = {
  attempts: [],
  inbox: ["night"],
  state: { night: "received", day: "queued" },
};
const delivered: Observation = {
  attempts: ["day"],
  inbox: ["night", "day"],
  state: { night: "received", day: "received" },
};
const stopped: Observation = {
  ...initial,
  state: { night: "received", day: "stopped" },
};

test("a fresh desk resumes directly or after checking progress", () => {
  expect(replay(openDesk, "day", "view")).toEqual(initial);
  expect(replay(openDesk, "day", "view", "resume")).toEqual(delivered);
  expect(replay(openDesk, "day", "resume")).toEqual(delivered);
});

test("stop works immediately and neither stopped nor delivered orders retry", () => {
  expect(replay(openDesk, "day", "stop")).toEqual(stopped);
  expect(replay(openDesk, "day", "stop", "resume")).toEqual(stopped);
  expect(replay(openDesk, "night", "resume")).toEqual(initial);
  expect(replay(openDesk, "day", "resume", "resume")).toEqual(delivered);
});

test("a preparatory view masks a desk that blocks both first actions", () => {
  const requiresView: Desk = (service) => {
    const act = openDesk(service);
    let loaded = false;
    return (action, id) => {
      if (action === "view") loaded = true;
      return loaded ? act(action, id) : undefined;
    };
  };
  expect(replay(requiresView, "day", "view", "resume")).toEqual(delivered);
  expect(replay(requiresView, "day", "resume")).toEqual(initial);
  expect(replay(requiresView, "day", "stop")).toEqual(initial);
});

test("a single receipt hides an extra attempt intercepted by the service", () => {
  const retries: Desk = (service) => (action, id) => {
    if (action === "resume") service.send(id);
    return service.read(id);
  };
  expect(replay(retries, "day", "resume", "resume")).toEqual({
    ...delivered,
    attempts: ["day", "day"],
  });
});

test("a content match cannot identify an already delivered order", () => {
  const wrong: Desk = (service) => (action, id) => {
    if (action === "resume" && service.content(id) === service.content("night"))
      return service.read(id);
    return openDesk(service)(action, id);
  };
  expect(replay(wrong, "day", "resume")).toEqual(initial);
  expect(replay(openDesk, "day", "resume")).toEqual(delivered);
});
