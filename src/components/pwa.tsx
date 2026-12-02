"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useT } from "@/i18n/client";

/**
 * Installing AgentHub on a phone or computer. <PwaRegister /> sits in the root layout: it registers the service worker
 * (production only, so development hot reload is not disturbed) and catches the browser's install offer.
 * <InstallApp /> shows the right thing for the platform. iOS has no install prompt: the user adds it from Safari's
 * share menu, and only an installed web app can receive push notifications there.
 */

type InstallEvent = Event & { prompt: () => Promise<void> };

let offer: InstallEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

export function PwaRegister() {
  useEffect(() => {
    const onOffer = (event: Event) => {
      event.preventDefault();
      offer = event as InstallEvent;
      notify();
    };
    const onInstalled = () => {
      offer = null;
      notify();
    };
    window.addEventListener("beforeinstallprompt", onOffer);
    window.addEventListener("appinstalled", onInstalled);
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      // updateViaCache "none": a new worker is picked up on the next visit, never held back by the HTTP cache.
      void navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
    }
    return () => {
      window.removeEventListener("beforeinstallprompt", onOffer);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);
  return null;
}

type Mode = "installed" | "prompt" | "ios" | "none";

function mode(): Mode {
  const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (standalone) return "installed";
  if (offer) return "prompt";
  if (/iPad|iPhone|iPod/.test(navigator.userAgent)) return "ios";
  return "none";
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

export function InstallApp() {
  const t = useT();
  const current = useSyncExternalStore(subscribe, mode, () => "none" as Mode);

  if (current === "none") return null;
  return (
    <div className="card max-w-xl space-y-3">
      <h2 className="font-semibold">{t("install.title")}</h2>
      {current === "installed" && <p className="text-sm text-muted">{t("install.installed")}</p>}
      {current === "prompt" && (
        <>
          <p className="text-sm text-muted">{t("install.prompt")}</p>
          <button className="btn btn-dark" onClick={() => void offer?.prompt()}>
            {t("install.install")}
          </button>
        </>
      )}
      {current === "ios" && (
        <p className="text-sm text-muted">{t("install.ios")}</p>
      )}
    </div>
  );
}
