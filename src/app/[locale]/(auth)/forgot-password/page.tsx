import { ForgotPasswordForm } from "@/components/password-forms";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("status.pageTitle.forgot")} · AgentHub` };
}

export default async function ForgotPasswordPage() {
  const t = await getT();
  return (
    <>
      <h1 className="h1">{t("password.forgotTitle")}</h1>
      <p className="sub mb-6">{t("password.forgotSub")}</p>
      <ForgotPasswordForm />
    </>
  );
}