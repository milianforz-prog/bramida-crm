export const metadata = {
  title: "Whale Monitor — OKX",
  description: "OKX whale tape + read-only account monitor",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Whales",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: "/icon.svg",
    apple: "/icon.svg",
  },
};

export const viewport = {
  themeColor: "#0c1210",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }) {
  return (
    <html lang="ru">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=Manrope:wght@500;600;700;800&display=swap"
          rel="stylesheet"
        />
        <link rel="stylesheet" href="/styles.css?v=1.10" />
      </head>
      <body style={{ margin: 0 }}>{children}</body>
    </html>
  );
}
