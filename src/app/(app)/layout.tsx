import { LogOut } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { signOut } from "@/app/actions";
import { Live } from "@/components/live";
import { Sidebar } from "@/components/sidebar";
import { getUser } from "@/server/auth";

/** Shell for signed-in pages: navigation rail, live updates, page content. */
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="min-h-dvh pb-24 sm:pb-0 sm:pl-[92px] lg:pl-[240px]">
      <Suspense fallback={null}>
        <Sidebar
          footer={
            <Suspense fallback={null}>
              <UserBadge />
            </Suspense>
          }
        />
      </Suspense>
      <Live />
      <main>{children}</main>
    </div>
  );
}

async function UserBadge() {
  const user = await getUser();
  if (!user) return null;
  return (
    <>
      <Link
        href="/settings"
        title={user.name}
        className="flex size-9 items-center justify-center rounded-full bg-pink text-sm font-semibold text-fg"
      >
        {user.name.slice(0, 1).toUpperCase()}
      </Link>
      <form action={signOut}>
        <button type="submit" title="登出" aria-label="登出" className="rail-item cursor-pointer">
          <LogOut size={19} strokeWidth={1.8} />
        </button>
      </form>
    </>
  );
}
