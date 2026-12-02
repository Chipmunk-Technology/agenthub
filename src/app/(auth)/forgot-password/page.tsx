import { ForgotPasswordForm } from "@/components/password-forms";

export const metadata = { title: "忘記密碼 · AgentHub" };

export default function ForgotPasswordPage() {
  return (
    <>
      <h1 className="h1">忘記密碼</h1>
      <p className="sub mb-6">輸入註冊時用的電郵，我們會寄出重設連結。</p>
      <ForgotPasswordForm />
    </>
  );
}
