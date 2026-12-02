"use client";

import { useEffect, useState } from "react";
import { sendTestNotification, subscribePush, unsubscribePush } from "@/app/actions";
import { useT } from "@/i18n/client";

/**
 * Turning push notifications on or off for this device. The browser asks for permission only after the user taps the button,
 * and on iPhone only an installed (home screen) web app can receive push at all.
 */

type State = "loading" | "unavailable" | "needs-install" | "denied" | "off" | "on";

function urlBase64ToBytes(base64: string) {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

async function currentState(): Promise<State> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    // iPhone Safari outside the home screen app does not expose PushManager at all.
    return /iPad|iPhone|iPod/.test(navigator.userAgent) ? "needs-install" : "unavailable";
  }
  // The worker is registered in production builds only, so on a development server there is nothing to subscribe through.
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return "unavailable";
  if (Notification.permission === "denied") return "denied";
  return (await registration.pushManager.getSubscription()) ? "on" : "off";
}

export function PushSettings({ publicKey }: { publicKey: string | null }) {
  const t = useT();
  const [state, setState] = useState<State>("loading");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void currentState().then((s) => live && setState(s));
    return () => {
      live = false;
    };
  }, []);

  async function enable() {
    setMessage(null);
    const permission = await Notification.requestPermission();
    if (permission !== "granted") return setState(permission === "denied" ? "denied" : "off");
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToBytes(publicKey!),
      });
      const result = await subscribePush(subscription.toJSON());
      if (result.error) {
        await subscription.unsubscribe();
        setMessage(result.error);
        return;
      }
      setState("on");
    } catch {
      setMessage(t("push.failed"));
    }
  }

  async function disable() {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) {
      await unsubscribePush(subscription.endpoint);
      await subscription.unsubscribe();
    }
    setState("off");
  }

  return (
    <div className="card max-w-xl space-y-3">
      <h2 className="font-semibold">{t("push.title")}</h2>
      <p className="text-sm text-muted">{t("push.body")}</p>
      {!publicKey && <p className="text-sm text-muted">{t("push.notConfigured")}</p>}
      {publicKey && state === "loading" && <p className="text-sm text-muted">{t("push.checking")}</p>}
      {publicKey && state === "unavailable" && <p className="text-sm text-muted">{t("push.unavailable")}</p>}
      {publicKey && state === "needs-install" && (
        <p className="text-sm text-muted">{t("push.needsInstall")}</p>
      )}
      {publicKey && state === "denied" && <p className="text-sm text-muted">{t("push.denied")}</p>}
      {publicKey && state === "off" && (
        <button className="btn btn-dark" onClick={enable}>
          {t("push.enable")}
        </button>
      )}
      {publicKey && state === "on" && (
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-ghost" onClick={() => void sendTestNotification()}>
            {t("push.test")}
          </button>
          <button className="btn btn-ghost" onClick={disable}>
            {t("push.disable")}
          </button>
        </div>
      )}
      {message && (
        <p role="alert" className="text-sm text-danger">
          {message}
        </p>
      )}
    </div>
  );
}
