import { auth } from '@/auth'
import { db } from '@/db'
import { workspaces, workspace_members, documents } from '@/db/schema'
import { eq } from 'drizzle-orm'
import { getEntitlements } from '@/lib/entitlements'
import DashboardClient from './dashboard-client'

export default async function DashboardPage() {
  const session = await auth()
  if (!session?.user) return null

  const userId = Number((session.user as any).id)

  const rows = await db
    .select({ workspace: workspaces, role: workspace_members.role })
    .from(workspace_members)
    .innerJoin(workspaces, eq(workspace_members.workspace_id, workspaces.id))
    .where(eq(workspace_members.user_id, userId))

  const wsWithEntitlements = await Promise.all(
    rows.map(async (r) => ({
      ...r.workspace,
      role: r.role,
      entitlements: await getEntitlements(r.workspace.id),
    }))
  )

  let docs: any[] = []
  if (wsWithEntitlements.length > 0) {
    docs = await db
      .select()
      .from(documents)
      .where(eq(documents.workspace_id, wsWithEntitlements[0].id))
  }

  return (
    <DashboardClient
      userName={(session.user as any).name || (session.user as any).email || 'Usuario'}
      initialWorkspaces={wsWithEntitlements}
      initialDocs={docs}
    />
  )
}
