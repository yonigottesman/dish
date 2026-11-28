import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { AuthProvider } from './context/auth-context';
import Script from 'next/script';
import { API_CONFIG } from './config/api';

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Dish",
  description: "Save and manage your favorite recipes",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-theme="light" style={{colorScheme: 'light'}}>
      <head>
        {/* Wake the (scale-to-zero) backend as early as possible, before React hydrates */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{fetch(${JSON.stringify(API_CONFIG.BASE_URL + '/robots.txt')},{mode:'no-cors',credentials:'omit',cache:'no-store'}).catch(function(){})}catch(e){}`,
          }}
        />
        <link rel="preconnect" href={API_CONFIG.BASE_URL} crossOrigin="anonymous" />
        <link rel="preconnect" href={API_CONFIG.BASE_URL} />
        <Script src="https://accounts.google.com/gsi/client" strategy="beforeInteractive" />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <AuthProvider>
          {children}
        </AuthProvider>
      </body>
    </html>
  );
}
