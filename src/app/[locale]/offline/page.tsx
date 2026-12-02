import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("status.pageTitle.offline")} · AgentHub` };
}

/** What the service worker shows when the network is unreachable. Static, no data, no sign-in needed. */
export default async function OfflinePage() {
  const t = await getT();
  return (
    <main className="flex min-h-dvh items-center justify-center px-5">
      <div className="card max-w-sm text-center">
        <h1 className="h1">{t("status.offlineTitle")}</h1>
        <p className="sub">{t("status.offlineBody")}</p>
        {/* A plain form: submitting it makes the browser ask the network again. */}
        <form action="/" className="mt-5">
          <button className="btn btn-dark">{t("status.reconnect")}</button>
        </form>
      </div>
    </main>
  );
}