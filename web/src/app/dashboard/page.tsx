import { auth } from '@/auth'
import { db } from '@/db'
import { workspaces, workspace_members, documents } from '@/db/schema'
import { desc, eq, inArray, sql } from 'drizzle-orm'
import { getEntitlements } from '@/lib/entitlements'
import DashboardClient, {
  type DashboardDoc,
  type DashboardWorkspace,
} from './dashboard-client'

export default async function DashboardPage() {
  const session = await auth()
  if (!session?.user) return null

  const userId = Number((session.user as any).id)

  const rows = await db
    .select({ workspace: workspaces, role: workspace_members.role })
    .from(workspace_members)
    .innerJoin(workspaces, eq(workspace_members.workspace_id, workspaces.id))
    .where(eq(workspace_members.user_id, userId))
    .orderBy(workspaces.id)

  const wsIds = rows.map((r) => r.workspace.id)

  let docs: DashboardDoc[] = []
  const docsCountByWs = new Map<number, number>()
  const membersCountByWs = new Map<number, number>()

  if (wsIds.length > 0) {
    const allDocs = await db
      .select({
        id: documents.id,
        workspace_id: documents.workspace_id,
        title: documents.title,
        updated_at: documents.updated_at,
        archived_at: documents.archived_at,
      })
      .from(documents)
      .where(inArray(documents.workspace_id, wsIds))
      .orderBy(desc(documents.updated_at))

    // El límite del plan cuenta todos los documentos del workspace (incluidos
    // archivados), igual que el enforcement de POST /api/documents.
    for (const d of allDocs) {
      docsCountByWs.set(d.workspace_id, (docsCountByWs.get(d.workspace_id) ?? 0) + 1)
    }

    // En el listado solo mostramos los documentos no archivados
    docs = allDocs
      .filter((d) => !d.archived_at)
      .map((d) => ({
        id: d.id,
        workspace_id: d.workspace_id,
        title: d.title,
        updated_at: d.updated_at.toISOString(),
      }))

    const memberCounts = await db
      .select({
        workspace_id: workspace_members.workspace_id,
        count: sql<number>`count(*)::int`,
      })
      .from(workspace_members)
      .where(inArray(workspace_members.workspace_id, wsIds))
      .groupBy(workspace_members.workspace_id)
    for (const m of memberCounts) {
      membersCountByWs.set(m.workspace_id, Number(m.count))
    }
  }

  const wsWithEntitlements: DashboardWorkspace[] = await Promise.all(
    rows.map(async (r) => ({
      id: r.workspace.id,
      name: r.workspace.name,
      slug: r.workspace.slug,
      plan: r.workspace.plan,
      role: r.role,
      entitlements: await getEntitlements(r.workspace.id),
      docsCount: docsCountByWs.get(r.workspace.id) ?? 0,
      membersCount: membersCountByWs.get(r.workspace.id) ?? 0,
    }))
  )

  return (
    <DashboardClient
      userName={(session.user as any).name || (session.user as any).email || 'Usuario'}
      initialWorkspaces={wsWithEntitlements}
      initialDocs={docs}
    />
  )
}
