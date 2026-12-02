import { Suspense } from "react";
import { ResetPasswordForm } from "@/components/password-forms";

export const metadata = { title: "重設密碼 · AgentHub" };

export default function ResetPasswordPage() {
  return (
    <>
      <h1 className="h1">設定新密碼</h1>
      <p className="sub mb-6">設定後，所有裝置上的登入都會被登出。</p>
      <Suspense fallback={null}>
        <ResetPasswordForm />
      </Suspense>
    </>
  );
}
