import { Link } from "@/i18n/navigation";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("status.pageTitle.notFound")} · AgentHub` };
}

export default async function NotFound() {
  const t = await getT();
  return (
    <main className="flex min-h-dvh items-center justify-center px-5">
      <div className="card max-w-sm text-center">
        <p className="stat text-accent">404</p>
        <h1 className="h1 mt-2">{t("status.notFoundTitle")}</h1>
        <p className="sub">{t("status.notFoundBody")}</p>
        <Link href="/" className="btn btn-dark mt-5">
          {t("common.backHome")}
        </Link>
      </div>
    </main>
  );
}