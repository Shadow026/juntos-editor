import { db } from './db'
import { plans, users, workspaces, workspace_members } from './db/schema'
import { eq } from 'drizzle-orm'

async function main() {
  // 1. Insertar plan Free
  await db.insert(plans).values({
    name: 'free',
    limits: JSON.stringify({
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
    }),
  })

  // 2. Insertar usuario de ejemplo (email temporal)
  const [user] = await db.insert(users).values({
    email: 'usuario@ejemplo.com',
    name: 'Usuario Ejemplo',
    avatar_url: null,
  }).returning()

  // 3. Insertar workspace de ejemplo
  const [workspace] = await db.insert(workspaces).values({
    name: 'Mi Workspace',
    slug: 'mi-workspace',
    owner_id: user.id,
    plan: 'free',
  }).returning()

  // 4. Agregar el usuario como owner del workspace
  await db.insert(workspace_members).values({
    workspace_id: workspace.id,
    user_id: user.id,
    role: 'owner',
  })

  console.log('✅ Seed completado')
  console.log('Usuario:', user.email)
  console.log('Workspace:', workspace.slug)

  // Verificar que el plan free existe
  const [freePlan] = await db.select().from(plans).where(eq(plans.name, 'free'))
  console.log('Plan Free:', freePlan?.name)
}

main().catch((err) => {
  console.error('❌ Error en seed:', err)
  process.exit(1)
})
