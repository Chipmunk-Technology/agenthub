import { connection } from "next/server";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth-form";
import { getT } from "@/i18n/server";
import { socialProviderIds } from "@/server/auth";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("status.pageTitle.register")} · AgentHub` };
}

export default async function RegisterPage() {
  const t = await getT();
  return (
    <>
      <h1 className="h1">{t("auth.registerTitle")}</h1>
      <p className="sub mb-6">{t("auth.registerSub")}</p>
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