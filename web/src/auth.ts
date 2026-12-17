import NextAuth from 'next-auth'
import GitHub from 'next-auth/providers/github'
import { db } from '@/db'
import { users } from '@/db/schema'
import { eq } from 'drizzle-orm'

async function resolveGithubEmail(
  profile: any,
  user: any,
  accessToken?: string | null
): Promise<string> {
  if (profile?.email) return profile.email
  if (user?.email) return user.email

  // El email de GitHub puede ser privado: pedirlo a la API con el token
  if (accessToken) {
    try {
      const res = await fetch('https://api.github.com/user/emails', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/vnd.github+json',
        },
      })
      if (res.ok) {
        const emails = (await res.json()) as Array<{
          email: string
          primary: boolean
          verified: boolean
        }>
        const chosen =
          emails.find((e) => e.primary && e.verified) ||
          emails.find((e) => e.verified) ||
          emails[0]
        if (chosen?.email) return chosen.email
      }
    } catch {
      // seguimos con el fallback
    }
  }

  return `github-${profile?.id ?? 'unknown'}@users.noreply.github.com`
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    GitHub({
      clientId: process.env.GITHUB_ID!,
      clientSecret: process.env.GITHUB_SECRET!,
    }),
  ],
  pages: {
    signIn: '/auth/signin',
  },
  callbacks: {
    async signIn({ account, profile }) {
      return account?.provider === 'github' && !!profile
    },
    async jwt({ token, account, profile, user }) {
      // Solo en el primer login (cuando llega `account`): sincronizar con BD
      if (account && profile) {
        const gh = profile as any
        const githubId = Number(gh.id)
        const email = await resolveGithubEmail(gh, user, account.access_token)

        let dbUser = await db
          .select()
          .from(users)
          .where(eq(users.github_id, githubId))
          .limit(1)

        if (dbUser.length === 0) {
          dbUser = await db.select().from(users).where(eq(users.email, email)).limit(1)
        }

        let dbId: number
        if (dbUser.length === 0) {
          const [created] = await db
            .insert(users)
            .values({
              email,
              github_id: githubId,
              name: gh.name || gh.login || user?.name || null,
              avatar_url: gh.avatar_url || user?.image || null,
            })
            .returning()
          dbId = created.id
        } else {
          dbId = dbUser[0].id
          await db
            .update(users)
            .set({
              github_id: githubId,
              name: gh.name || gh.login || dbUser[0].name,
              avatar_url: gh.avatar_url || dbUser[0].avatar_url,
            })
            .where(eq(users.id, dbId))
        }

        token.sub = String(dbId)
        token.email = email
        token.name = gh.name || gh.login
        token.avatar = gh.avatar_url
        token.githubId = githubId
      }
      return token
    },
    async session({ session, token }) {
      if (session.user) {
        ;(session.user as any).id = token.sub ? Number(token.sub) : null
        ;(session.user as any).githubId = token.githubId
        ;(session.user as any).email = token.email
        ;(session.user as any).name = token.name
        ;(session.user as any).avatar = token.avatar
      }
      return session
    },
  },
})
