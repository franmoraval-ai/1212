import type {Metadata, Viewport} from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import "mapbox-gl/dist/mapbox-gl.css";
import { Toaster } from "@/components/ui/toaster"
import { SupabaseProvider } from "@/supabase";
import { RegisterServiceWorker } from "@/components/pwa/register-service-worker";
import { SupervisionSync } from "@/components/offline/supervision-sync";
import { OfflineSync } from "@/components/offline/offline-sync";

const inter = Inter({ subsets: ['latin'] });

export const metadata: Metadata = {
  title: 'Los Halcones del Oriente | Mando y Control',
  description: 'Sistema Operativo de Seguridad Táctica - Nivel 4',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Los Halcones',
  },
  icons: {
    icon: '/icons/icon-192.png',
    apple: '/icons/icon-192.png',
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: '#b91c1c',
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className="dark" suppressHydrationWarning>
      <body className={`${inter.className} font-body antialiased bg-background text-foreground`}>
        <SupabaseProvider>
          <RegisterServiceWorker />
          <OfflineSync />
          <SupervisionSync />
          {children}
          <Toaster />
        </SupabaseProvider>
      </body>
    </html>
  );
}
