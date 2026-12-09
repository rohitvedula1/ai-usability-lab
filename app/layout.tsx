import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AI Usability Lab",
  description: "Paste a website address and get an evidence-backed usability report.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip" href="#main">Skip to content</a>
        {children}
      </body>
    </html>
  );
}
