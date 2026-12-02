import { signOut } from "@/app/actions";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("status.pageTitle.suspended")} · AgentHub` };
}

export default async function SuspendedPage() {
  const t = await getT();
  return (
    <>
      <h1 className="h1">{t("auth.suspendedTitle")}</h1>
      <p className="sub mb-6">{t("auth.suspendedBody")}</p>
      <form action={signOut}>
        <button type="submit" className="btn btn-dark w-full">
          {t("common.logout")}
        </button>
      </form>
    </>
  );
}