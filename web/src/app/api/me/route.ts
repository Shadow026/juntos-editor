import { getCurrentUser } from '@/lib/current-user'
import { db } from '@/db'
import { workspaces, workspace_members } from '@/db/schema'
import { eq } from 'drizzle-orm'
import { getEntitlements } from '@/lib/entitlements'

export async function GET() {
  const user = await getCurrentUser()
  if (!user) {
    return Response.json({ error: 'unauthorized' }, { status: 401 })
  }

  const rows = await db
    .select({
      workspace: workspaces,
      role: workspace_members.role,
    })
    .from(workspace_members)
    .innerJoin(workspaces, eq(workspace_members.workspace_id, workspaces.id))
    .where(eq(workspace_members.user_id, user.id))

  const withEntitlements = await Promise.all(
    rows.map(async (r) => ({
      ...r.workspace,
      role: r.role,
      entitlements: await getEntitlements(r.workspace.id),
    }))
  )

  return Response.json({
    user: { id: user.id, email: user.email, name: user.name, avatar_url: user.avatar_url },
    workspaces: withEntitlements,
  })
}
