import { randomUUID } from "node:crypto";

export interface FeedbackDraft {
  formatVersion: 1;
  id: string;
  revision: number;
  type: "defect" | "practice";
  kitVersion: string | null;
  dnVersion: string;
  context: string;
  expected: string;
  observed: string;
  scope: string;
  proposal: string;
  evidence: string;
  cost: string;
  unknowns: string;
}

export function draftFeedback(
  dnVersion: string,
  kitVersion: string | null,
  type: "defect" | "practice" = "practice",
): { ok: true; draft: FeedbackDraft } {
  const draft: FeedbackDraft = {
    formatVersion: 1,
    id: randomUUID(),
    revision: 1,
    type,
    kitVersion,
    dnVersion,
    context: "",
    expected: "",
    observed: "",
    scope: "",
    proposal: "",
    evidence: "",
    cost: "",
    unknowns: "",
  };
  return { ok: true, draft };
}

export function feedbackMarkdown(d: FeedbackDraft) {
  return [
    "# DevNorm Feedback · local draft",
    "",
    "Replace prompts with synthetic examples. Remove private details. Share only an explicitly approved copy. Report security issues privately.",
    "",
    ...Object.entries(d).map(
      ([k, v]) =>
        "- " +
        k +
        " · " +
        (v === null
          ? "unknown"
          : v === ""
            ? "<fill or mark unknown>"
            : String(v)),
    ),
    "",
  ].join("\n");
}
