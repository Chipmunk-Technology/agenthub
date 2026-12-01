import { signOut } from "@/app/actions";

export const metadata = { title: "帳戶已停用 · AgentHub" };

export default function SuspendedPage() {
  return (
    <>
      <h1 className="h1">帳戶已停用</h1>
      <p className="sub mb-6">你的帳戶已被管理員停用，你的 Agent 目前離線。如有疑問，請聯絡平台管理員。</p>
      <form action={signOut}>
        <button type="submit" className="btn btn-dark w-full">
          登出
        </button>
      </form>
    </>
  );
}
