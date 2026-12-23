export type Action = "view" | "resume" | "stop";
export type State = "queued" | "received" | "stopped";
export type Desk = (service: {
  content(id: string): string | undefined;
  read(id: string): State | undefined;
  send(id: string): void;
  stop(id: string): void;
}) => (action: Action, id: string) => State | undefined;

export const openDesk: Desk = (service) => (action, id) => {
  const state = service.read(id);
  if (action === "view" || state !== "queued") return state;
  if (action === "stop") service.stop(id);
  else service.send(id);
  return service.read(id);
};
