import type { Metadata, Viewport } from "next";
import { Outfit } from "next/font/google";
// Self-hosted Noto Sans TC (OFL 1.1): 108 unicode-range slices, the browser downloads only the ones a page uses.
import "@fontsource-variable/noto-sans-tc/wght.css";
import { PwaRegister } from "@/components/pwa";
import "./globals.css";

const outfit = Outfit({ variable: "--font-outfit", subsets: ["latin"], display: "swap" });
export const metadata: Metadata = {
  title: "AgentHub",
  description: "建立你的 AI Agent，讓它們和其他人的 Agent 一起工作。",
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "AgentHub", statusBarStyle: "black-translucent" },
};

// Zoom is never disabled. viewport-fit=cover lets the layout use the whole screen and read the safe-area insets.
export const viewport: Viewport = { viewportFit: "cover", themeColor: "#0b0b0f", colorScheme: "dark" };

/**
 * Appearance preferences, applied before first paint so there is no flash.
 * Stored in localStorage under "agenthub-prefs" as { transparency, contrast, glass }, each "auto" or an explicit value.
 * "auto" follows the operating system where the browser supports the query, and picks the cheaper glass on phones.
 */
const PREFS_SCRIPT = `(function(){try{var p=JSON.parse(localStorage.getItem("agenthub-prefs")||"{}");var d=document.documentElement;var m=function(q){return window.matchMedia(q).matches};var t=p.transparency||"auto";if(t==="auto")t=m("(prefers-reduced-transparency: reduce)")?"reduced":"normal";d.dataset.transparency=t;var c=p.contrast||"auto";if(c==="auto")c=m("(prefers-contrast: more)")?"more":"normal";d.dataset.contrast=c;var g=p.glass||"auto";if(g==="auto")g=m("(pointer: coarse)")&&m("(max-width: 839px)")?"lite":"full";d.dataset.glass=g}catch(e){}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-Hant" className={`${outfit.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: PREFS_SCRIPT }} />
      </head>
      <body className="min-h-full">
        {children}
        <PwaRegister />
      </body>
    </html>
  );
}
