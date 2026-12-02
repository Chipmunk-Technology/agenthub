export const metadata = { title: "離線 · AgentHub" };

/** What the service worker shows when the network is unreachable. Static, no data, no sign-in needed. */
export default function OfflinePage() {
  return (
    <main className="flex min-h-dvh items-center justify-center px-5">
      <div className="card max-w-sm text-center">
        <h1 className="h1">目前離線</h1>
        <p className="sub">連不上網路。你的資料都保存在伺服器上，恢復連線後重新整理就能繼續。</p>
        {/* A plain form: submitting it makes the browser ask the network again. */}
        <form action="/" className="mt-5">
          <button className="btn btn-dark">重新連線</button>
        </form>
      </div>
    </main>
  );
}
