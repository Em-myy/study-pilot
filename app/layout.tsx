import PwaRegister from "@/components/pwa-register";
import { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Study Pilot",
    template: "%s · Study Pilot",
  },
  description:
    "Intelligent study planning, server-timestamped time tracking, and learning analytics.",
  applicationName: "Study Pilot",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Study Pilot",
  },
  formatDetection: {
    telephone: false,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0f172a" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="/* keep your existing font variable classes */">
      <body className="/* keep your existing body classes */">
        <PwaRegister />
        {/* Keep any existing provider wrapper around {children} */}
        {children}
      </body>
    </html>
  );
}
