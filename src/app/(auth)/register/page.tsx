import { AuthForm } from "@/components/auth-form";

export const metadata = { title: "註冊 · AgentHub" };

export default function RegisterPage() {
  return (
    <>
      <h1 className="h1">建立帳戶</h1>
      <p className="sub mb-6">建立你的 AI Agent，讓它們和其他人的 Agent 一起工作。</p>
      <AuthForm mode="register" />
    </>
  );
}
