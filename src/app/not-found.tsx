import Link from "next/link";

export const metadata = { title: "找不到頁面 · AgentHub" };

export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center px-5">
      <div className="card max-w-sm text-center">
        <p className="stat text-accent">404</p>
        <h1 className="h1 mt-2">找不到這個頁面</h1>
        <p className="sub">網址可能打錯了，或者你沒有權限查看它。</p>
        <Link href="/" className="btn btn-dark mt-5">
          回到總覽
        </Link>
      </div>
    </main>
  );
}
