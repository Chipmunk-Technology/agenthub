import { Suspense } from "react";
import { SecuritySettings } from "@/components/security-settings";
import { PageSkeleton, Split } from "@/components/ui";
import { getT } from "@/i18n/server";
import { requireUser } from "@/server/auth";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("status.pageTitle.security")} · AgentHub` };
}

export default function SecurityPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Security />
    </Suspense>
  );
}

async function Security() {
  const user = await requireUser();
  const t = await getT();
  return (
    <Split title={t("security.title")} subtitle={t("security.subtitle")} panel={null}>
      <SecuritySettings email={user.email} twoFactorEnabled={user.twoFactorEnabled} />
    </Split>
  );
}