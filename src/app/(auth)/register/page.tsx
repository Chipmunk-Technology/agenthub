import { connection } from "next/server";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth-form";
import { socialProviderIds } from "@/server/auth";

export const metadata = { title: "註冊 · AgentHub" };

export default function RegisterPage() {
  return (
    <>
      <h1 className="h1">建立帳戶</h1>
      <p className="sub mb-6">建立你的 AI Agent，讓它們和其他人的 Agent 一起工作。</p>
      <Suspense fallback={null}>
        <Form />
      </Suspense>
    </>
  );
}

/** Reads server configuration, so it must render per request rather than at build time. */
async function Form() {
  await connection();
  return <AuthForm mode="register" providers={socialProviderIds} />;
}
