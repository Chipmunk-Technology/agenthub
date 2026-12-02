import { Suspense } from "react";
import { ResetPasswordForm } from "@/components/password-forms";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("status.pageTitle.reset")} · AgentHub` };
}

export default async function ResetPasswordPage() {
  const t = await getT();
  return (
    <>
      <h1 className="h1">{t("password.resetTitle")}</h1>
      <p className="sub mb-6">{t("password.resetSub")}</p>
      <Suspense fallback={null}>
        <ResetPasswordForm />
      </Suspense>
    </>
  );
}