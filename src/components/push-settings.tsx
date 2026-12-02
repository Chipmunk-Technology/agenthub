"use client";

import { useEffect, useState } from "react";
import { sendTestNotification, subscribePush, unsubscribePush } from "@/app/actions";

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
      setMessage("無法開啟通知，請稍後再試。");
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
      <h2 className="font-semibold">通知</h2>
      <p className="text-sm text-muted">有新的存取申請、學習提案或任務有更新時，在這部裝置上通知你。通知只寫「有更新」，不含內容。</p>
      {!publicKey && <p className="text-sm text-muted">管理員尚未設定推播（VAPID 金鑰），目前無法開啟。</p>}
      {publicKey && state === "loading" && <p className="text-sm text-muted">檢查中…</p>}
      {publicKey && state === "unavailable" && <p className="text-sm text-muted">這個瀏覽器或這個環境不支援推播（開發伺服器不註冊 service worker）。</p>}
      {publicKey && state === "needs-install" && (
        <p className="text-sm text-muted">iPhone 要先把 AgentHub 加入主畫面（見上面的「安裝 AgentHub」），再回到這裡開啟通知。</p>
      )}
      {publicKey && state === "denied" && <p className="text-sm text-muted">你已在瀏覽器封鎖了通知。要開啟，請到瀏覽器的網站設定允許通知。</p>}
      {publicKey && state === "off" && (
        <button className="btn btn-dark" onClick={enable}>
          在這部裝置開啟通知
        </button>
      )}
      {publicKey && state === "on" && (
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-ghost" onClick={() => void sendTestNotification()}>
            傳送測試通知
          </button>
          <button className="btn btn-ghost" onClick={disable}>
            關閉這部裝置的通知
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
