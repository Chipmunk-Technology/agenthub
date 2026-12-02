import { Logo } from "@/components/sidebar";

export default function AuthLayout({ children }: LayoutProps<"/[locale]">) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-5 py-10">
      <div className="w-full max-w-[400px]">
        <div className="mb-6 flex items-center justify-center gap-3">
          <span className="flex size-12 items-center justify-center rounded-full bg-solid">
            <Logo />
          </span>
          <span className="text-2xl font-semibold tracking-tight">AgentHub</span>
        </div>
        <div className="card rounded-[32px] p-8">{children}</div>
      </div>
    </main>
  );
}
