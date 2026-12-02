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
};

export default function RootLayout({ children }) {
  return (
    <html lang="ru">
      <body style={{ margin: 0 }}>{children}</body>
    </html>
  );
}
