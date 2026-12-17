import { db } from '@/db'
import { plans, workspaces } from '@/db/schema'
import { eq } from 'drizzle-orm'

export type Feature =
  | 'pdf_export'
  | 'suggestions'
  | 'comments'
  | 'custom_domain'

export interface Entitlements {
  plan: 'free' | 'pro'
  maxDocs: number
  maxMembers: number
  maxConcurrent: number
  historyDays: number | null
  features: Record<Feature, boolean>
}

const DEFAULT_FREE: Entitlements = {
  plan: 'free',
  maxDocs: 5,
  maxMembers: 3,
  maxConcurrent: 2,
  historyDays: 7,
  features: {
    pdf_export: false,
    suggestions: false,
    comments: true,
    custom_domain: false,
  },
}

/**
 * Resuelve los entitlements efectivos del workspace.
 * Prioridad: granted_plan (beta) > plan pagado > free.
 * Todo es un dato: nunca se ramifica código por plan.
 */
export async function getEntitlements(workspaceId: number): Promise<Entitlements> {
  const [ws] = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1)

  if (!ws) return DEFAULT_FREE

  const now = new Date()
  const grantActive =
    ws.granted_plan &&
    (!ws.grant_expires_at || new Date(ws.grant_expires_at) > now)

  const effectivePlan: 'free' | 'pro' = grantActive
    ? 'pro'
    : ws.plan === 'pro'
      ? 'pro'
      : 'free'

  const [planRow] = await db
    .select()
    .from(plans)
    .where(eq(plans.name, effectivePlan))
    .limit(1)

  if (!planRow) return { ...DEFAULT_FREE, plan: effectivePlan }

  let limits: Partial<Entitlements> = {}
  try {
    limits = JSON.parse(planRow.limits)
  } catch {
    limits = {}
  }

  return {
    ...DEFAULT_FREE,
    ...limits,
    plan: effectivePlan,
    features: { ...DEFAULT_FREE.features, ...(limits.features ?? {}) },
  }
}

export function can(entitlements: Entitlements, feature: Feature): boolean {
  return !!entitlements.features?.[feature]
}

export function planLimitResponse(feature: string) {
  return Response.json(
    {
      error: 'plan_limit',
      feature,
      upgrade_url: '/billing/upgrade',
    },
    { status: 402 }
  )
}
