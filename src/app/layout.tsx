import type { Metadata } from 'next'
import { Geist_Mono } from 'next/font/google'
import { ThemeProvider } from 'next-themes'
import { OpenPanelComponent } from '@openpanel/nextjs'
import Snowfall from '@/components/Snowfall'
import 'normalize.css/normalize.css'
import 'inter-ui/inter.css'
import 'inter-ui/inter-variable.css'
import 'simple-icons-font/font/simple-icons.min.css'
import 'atropos/scss'
import './globals.scss'

const geistMono = Geist_Mono({
  variable: '--font-mono',
  subsets: ['latin'],
})

export const metadata: Metadata = {
  metadataBase: new URL('https://mrwillcom.com'),
  title: 'Mr. Will',
  description: 'A full-stack developer and a photographer.',
  other: {
    'fediverse:creator': '@mrwillcom@gts.mrwillcom.com',
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="me" href="https://portfolios.here/mr-will" />
      </head>
      <body className={geistMono.variable}>
        <OpenPanelComponent
          clientId={process.env.OPENPANEL_CLIENT_ID!}
          trackScreenViews
          trackOutgoingLinks
          trackAttributes
          filter={(() => {
            return localStorage.getItem('umami.disabled') !== '1'
          }).toString()}
        />
        <ThemeProvider>
          <Snowfall />
          {children}
        </ThemeProvider>
      </body>
    </html>
  )
}
