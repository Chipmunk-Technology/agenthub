import { Suspense } from "react";
import { SecuritySettings } from "@/components/security-settings";
import { PageSkeleton, Split } from "@/components/ui";
import { requireUser } from "@/server/auth";

export const metadata = { title: "帳戶安全 · AgentHub" };

export default function SecurityPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Security />
    </Suspense>
  );
}

async function Security() {
  const user = await requireUser();
  return (
    <Split title="帳戶安全" subtitle="電郵、密碼、兩步驟驗證、通行密鑰和登入的裝置" panel={null}>
      <SecuritySettings email={user.email} twoFactorEnabled={user.twoFactorEnabled} />
    </Split>
  );
}
