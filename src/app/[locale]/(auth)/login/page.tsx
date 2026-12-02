import { connection } from "next/server";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth-form";
import { DevLogin } from "@/components/dev-login";
import { getT } from "@/i18n/server";
import { socialProviderIds } from "@/server/auth";
import { devLoginEnabled } from "@/server/dev-mode";
import { mailEnabled } from "@/server/mail";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("status.pageTitle.login")} · AgentHub` };
}

export default async function LoginPage() {
  const t = await getT();
  return (
    <>
      <h1 className="h1">{t("auth.loginTitle")}</h1>
      <p className="sub mb-6">{t("auth.loginSub")}</p>
      {devLoginEnabled() && (
        <Suspense fallback={null}>
          <DevLogin />
        </Suspense>
      )}
      <Suspense fallback={null}>
        <Form />
      </Suspense>
    </>
  );
}

/** Reads server configuration, so it must render per request rather than at build time. */
async function Form() {
  await connection();
  return <AuthForm mode="login" providers={socialProviderIds} canReset={mailEnabled()} />;
}