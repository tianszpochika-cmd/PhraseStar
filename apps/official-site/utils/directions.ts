import type { SiteIconName } from "~/utils/site-icons";

/** The six learning directions. The first three can be practised today; the rest are samples only. */
export const directions = [
  { id: "daily-words", key: "words", icon: "layers", tone: "violet", ready: true },
  { id: "clear-grammar", key: "grammar", icon: "braces", tone: "green", ready: true },
  { id: "reading", key: "reading", icon: "book-open", tone: "blue", ready: true },
  { id: "listening", key: "listening", icon: "headphones", tone: "amber", ready: false },
  { id: "speaking", key: "speaking", icon: "messages-square", tone: "rose", ready: false },
  { id: "writing", key: "writing", icon: "pen-line", tone: "plum", ready: false },
] as const satisfies readonly { id: string; key: string; icon: SiteIconName; tone: string; ready: boolean }[];

export type Direction = (typeof directions)[number];
export type ReadyDirection = Extract<Direction, { ready: true }>;
export type SampleDirection = Extract<Direction, { ready: false }>;
export const readyDirections = directions.filter((item): item is ReadyDirection => item.ready);
export const sampleDirections = directions.filter((item): item is SampleDirection => !item.ready);

export const dailyMinutes = [5, 15, 30, 45] as const;
export type DailyMinutes = (typeof dailyMinutes)[number];
export function parseDailyMinutes(value: unknown): DailyMinutes | null {
  return typeof value === "string" ? dailyMinutes.find((minutes) => String(minutes) === value) ?? null : null;
}
