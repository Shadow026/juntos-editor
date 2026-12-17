import { auth } from '@/auth'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

export async function middleware(req: NextRequest) {
  const session = await auth()
  const isLoggedIn = !!session?.user
  const pathname = req.nextUrl.pathname

  // Rutas públicas que no requieren auth
  const publicRoutes = ['/', '/auth/signin', '/api/auth', '/api/health', '/share']
  // ws-token con enlace público: el propio endpoint valida el token de share
  const isShareWsToken = /^\/api\/documents\/\d+\/ws-token$/.test(pathname)
  const isPublicRoute =
    publicRoutes.some((route) => pathname.startsWith(route)) || isShareWsToken

  // Si no está logueado y intenta acceder a una ruta protegida, redirigir al login
  if (!isLoggedIn && !isPublicRoute) {
    return NextResponse.redirect(new URL('/auth/signin', req.url))
  }

  // Si está logueado y está en el login, redirigir al dashboard
  if (isLoggedIn && pathname === '/auth/signin') {
    return NextResponse.redirect(new URL('/dashboard', req.url))
  }

  return NextResponse.next()
}

export const config = {
  matcher: ['/((?!api/health|_next/static|_next/image|favicon.ico).*)'],
}
