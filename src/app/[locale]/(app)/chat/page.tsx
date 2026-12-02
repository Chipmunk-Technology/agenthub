import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui";
import { ChatScreen } from "./screen";

export const metadata = { title: "對話 · AgentHub" };

export default function ChatPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ChatScreen />
    </Suspense>
  );
}
