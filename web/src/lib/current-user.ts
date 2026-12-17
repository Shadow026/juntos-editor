import { auth } from '@/auth'
import { db } from '@/db'
import { users } from '@/db/schema'
import { eq } from 'drizzle-orm'

/**
 * Devuelve el usuario de la base de datos correspondiente a la sesión actual.
 * Primero intenta por el ID guardado en el token (más fiable que el email,
 * que puede ser privado en GitHub) y si no, cae al email.
 */
export async function getCurrentUser() {
  const session = await auth()

  const id = Number((session?.user as any)?.id)
  if (Number.isFinite(id) && id > 0) {
    const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1)
    if (user) return user
  }

  const email = (session?.user as any)?.email
  if (!email) return null

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, email))
    .limit(1)

  return user ?? null
}
