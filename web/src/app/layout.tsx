import './globals.css'

export const metadata = {
  title: 'Editor Colaborativo',
  description: 'Editor de documentos colaborativo en tiempo real',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  )
}
