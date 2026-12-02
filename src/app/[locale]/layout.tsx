import type { Metadata, Viewport } from "next";
import { Outfit } from "next/font/google";
import { notFound } from "next/navigation";
// Self-hosted Noto Sans TC (OFL 1.1): 108 unicode-range slices, the browser downloads only the ones a page uses.
import "@fontsource-variable/noto-sans-tc/wght.css";
import { PwaRegister } from "@/components/pwa";
import { I18nProvider } from "@/i18n/client";
import { hasLocale, locales } from "@/i18n/config";
import { messagesFor } from "@/i18n/messages";
import { getLocale, getT } from "@/i18n/server";
import "../globals.css";

const outfit = Outfit({ variable: "--font-outfit", subsets: ["latin"], display: "swap" });

/** One cached copy of every page per language: the [locale] segment is a root parameter. */
export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: "AgentHub",
    description: t("meta.description"),
    icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
    appleWebApp: { capable: true, title: "AgentHub", statusBarStyle: "black-translucent" },
  };
}

// Zoom is never disabled. viewport-fit=cover lets the layout use the whole screen and read the safe-area insets.
export const viewport: Viewport = { viewportFit: "cover", themeColor: "#0b0b0f", colorScheme: "dark" };

/**
 * Appearance preferences, applied before first paint so there is no flash.
 * Stored in localStorage under "agenthub-prefs" as { transparency, contrast, glass }, each "auto" or an explicit value.
 * "auto" follows the operating system where the browser supports the query, and picks the cheaper glass on phones.
 */
const PREFS_SCRIPT = `(function(){try{var p=JSON.parse(localStorage.getItem("agenthub-prefs")||"{}");var d=document.documentElement;var m=function(q){return window.matchMedia(q).matches};var t=p.transparency||"auto";if(t==="auto")t=m("(prefers-reduced-transparency: reduce)")?"reduced":"normal";d.dataset.transparency=t;var c=p.contrast||"auto";if(c==="auto")c=m("(prefers-contrast: more)")?"more":"normal";d.dataset.contrast=c;var g=p.glass||"auto";if(g==="auto")g=m("(pointer: coarse)")&&m("(max-width: 839px)")?"lite":"full";d.dataset.glass=g}catch(e){}})();`;

export default async function RootLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale: requested } = await params;
  if (!hasLocale(requested)) notFound();
  const locale = await getLocale();
  return (
    <html lang={locale} className={`${outfit.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: PREFS_SCRIPT }} />
      </head>
      <body className="min-h-full">
        <I18nProvider locale={locale} messages={messagesFor(locale)}>
          {children}
          <PwaRegister />
        </I18nProvider>
      </body>
    </html>
  );
}
