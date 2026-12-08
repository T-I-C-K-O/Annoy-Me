import type { TaskState } from "@kairo/shared";

/** Jira statusCategory.key values. */
export type JiraCategory = "new" | "indeterminate" | "done" | string;

export function jiraState(statusName: string, category: JiraCategory, labels: string[], blockedLabel: string): TaskState {
  if (category === "done") return "done";
  const name = statusName.toLowerCase();
  if (labels.some((l) => l.toLowerCase() === blockedLabel.toLowerCase()) || name.includes("blocked")) return "blocked";
  if (name.includes("waiting") || name.includes("on hold")) return "waiting";
  if (category === "indeterminate") return "in_progress";
  return "open";
}

/** Atlassian Document Format body for a plain-text comment (one paragraph per line). */
export function adfDoc(text: string) {
  const lines = text.split(/\r?\n/);
  return {
    type: "doc",
    version: 1,
    content: lines.map((line) =>
      line.trim() === ""
        ? { type: "paragraph", content: [] as { type: "text"; text: string }[] }
        : { type: "paragraph", content: [{ type: "text" as const, text: line }] },
    ),
  };
}

export interface JiraTransition {
  id: string;
  name: string;
  to: { name: string; statusCategory?: { key: string } };
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Finds the transition that reaches a status by name (transition name or target status name). */
export function findTransition(transitions: JiraTransition[], status: string): JiraTransition | undefined {
  const wanted = norm(status);
  return (
    transitions.find((t) => norm(t.to.name) === wanted) ??
    transitions.find((t) => norm(t.name) === wanted) ??
    transitions.find((t) => norm(t.to.name).includes(wanted) || wanted.includes(norm(t.to.name)))
  );
}

/** The transition used for "complete": prefer a status literally named Done, else any done-category status. */
export function findDoneTransition(transitions: JiraTransition[]): JiraTransition | undefined {
  return (
    transitions.find((t) => norm(t.to.name) === "done") ??
    transitions.find((t) => t.to.statusCategory?.key === "done")
  );
}
