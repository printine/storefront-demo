import type { ModelUpgradePlan } from "../server/model-version-upgrade";

export const MAX_MODEL_UPDATE_BATCH = 100;
export type ModelUpdateStatus = { productId: string; currentVersion: number; latestVersion: number | null;
  checkedAt: number | null; error: string | null; needsCheck: boolean; state: "unknown" | "current" | "available" | "error" };
export type ModelUpdateMap = Record<string, ModelUpdateStatus>;
export type ModelUpdateReview = { productId: string; title: string; sourceId: string | null;
  plan: ModelUpgradePlan | null; error: string | null };
export type ModelUpgradeItem = { productId: string; sourceId: string; currentVersion: number; latestVersion: number; fingerprint: string };
export type ModelUpgradeOutcome = { productId: string; title: string; outcome: "updated" | "unchanged" | "failed"; error: string | null };
