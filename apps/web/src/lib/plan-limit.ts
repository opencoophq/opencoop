/**
 * The API answers 403 { code: 'PLAN_LIMIT', feature, limit?, message } when an
 * Essentials or trial coop hits a Professional-only limit. api() turns that
 * answer into a window event; PlanLimitDialog (mounted in the dashboard layout)
 * listens for it and shows a translated message with an upgrade button.
 */
export const PLAN_LIMIT_EVENT = 'plan-limit';

export const PLAN_LIMIT_FEATURES = ['shareClasses', 'bankImport', 'branding'] as const;
export type PlanLimitFeature = (typeof PLAN_LIMIT_FEATURES)[number];

export interface PlanLimitInfo {
  feature: PlanLimitFeature;
  limit?: number;
}

/** Returns the limit info when `body` is a PLAN_LIMIT error body, else null. */
export function parsePlanLimitError(body: unknown): PlanLimitInfo | null {
  if (!body || typeof body !== 'object') return null;
  const record = body as Record<string, unknown>;
  if (record.code !== 'PLAN_LIMIT') return null;
  const feature = PLAN_LIMIT_FEATURES.find((f) => f === record.feature);
  if (!feature) return null;
  const limit =
    typeof record.limit === 'number' && Number.isFinite(record.limit) ? record.limit : undefined;
  return limit === undefined ? { feature } : { feature, limit };
}

/** True for an Error thrown by api() for a PLAN_LIMIT answer. */
export function isPlanLimitError(error: unknown): boolean {
  return error instanceof Error && (error as Error & { code?: string }).code === 'PLAN_LIMIT';
}
