'use client'

import { signIn } from 'next-auth/react'
import Link from 'next/link'

export default function SignInPage() {
  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', maxWidth: '400px', margin: '80px auto', padding: '0 20px' }}>
      <h1>Iniciar sesión</h1>
      <p style={{ color: '#666', marginBottom: '24px' }}>
        Conecta tu cuenta de GitHub para acceder al editor colaborativo.
      </p>
      <button
        onClick={() => signIn('github')}
        style={{
          width: '100%',
          padding: '12px',
          background: '#24292f',
          color: 'white',
          border: 'none',
          borderRadius: '6px',
          fontSize: '16px',
          fontWeight: '600',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '8px',
        }}
      >
        <span>🐙</span> Continuar con GitHub
      </button>
      <p style={{ marginTop: '24px', fontSize: '14px', color: '#666' }}>
        ¿Nuevo usuario? Crea una cuenta en{' '}
        <a href="https://github.com" style={{ color: '#2563eb' }}>
          GitHub
        </a>
        .
      </p>
      <p style={{ fontSize: '14px', color: '#666' }}>
        <Link href="/" style={{ color: '#2563eb' }}>
          ← Volver al inicio
        </Link>
      </p>
    </div>
  )
}
