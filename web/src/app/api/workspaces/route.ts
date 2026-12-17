import { getCurrentUser } from '@/lib/current-user'
import { db } from '@/db'
import { workspaces, workspace_members } from '@/db/schema'
import { eq } from 'drizzle-orm'

function slugify(name: string) {
  const base = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return base || 'workspace'
}

export async function GET() {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'unauthorized' }, { status: 401 })

  const rows = await db
    .select({ workspace: workspaces, role: workspace_members.role })
    .from(workspace_members)
    .innerJoin(workspaces, eq(workspace_members.workspace_id, workspaces.id))
    .where(eq(workspace_members.user_id, user.id))

  return Response.json({ workspaces: rows })
}

export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'unauthorized' }, { status: 401 })

  let body: { name?: string }
  try {
    body = await req.json()
  } catch {
    return Response.json({ error: 'invalid_body' }, { status: 400 })
  }

  const name = (body.name ?? '').trim()
  if (!name) return Response.json({ error: 'name_required' }, { status: 400 })

  // Slug único (añade sufijo si ya existe)
  let slug = slugify(name)
  const existing = await db.select().from(workspaces).where(eq(workspaces.slug, slug)).limit(1)
  if (existing.length > 0) {
    slug = `${slug}-${Date.now().toString(36).slice(-4)}`
  }

  const [workspace] = await db
    .insert(workspaces)
    .values({ name, slug, owner_id: user.id, plan: 'free' })
    .returning()

  await db.insert(workspace_members).values({
    workspace_id: workspace.id,
    user_id: user.id,
    role: 'owner',
  })

  return Response.json({ workspace }, { status: 201 })
}
