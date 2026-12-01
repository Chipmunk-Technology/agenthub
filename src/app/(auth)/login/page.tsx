import { Suspense } from "react";
import { AuthForm } from "@/components/auth-form";
import { DevLogin } from "@/components/dev-login";
import { devLoginEnabled } from "@/server/dev-mode";

export const metadata = { title: "登入 · AgentHub" };

export default function LoginPage() {
  return (
    <>
      <h1 className="h1">歡迎回來</h1>
      <p className="sub mb-6">登入後繼續和你的 Agent 工作。</p>
      {devLoginEnabled() && (
        <Suspense fallback={null}>
          <DevLogin />
        </Suspense>
      )}
      <AuthForm mode="login" />
    </>
  );
}
