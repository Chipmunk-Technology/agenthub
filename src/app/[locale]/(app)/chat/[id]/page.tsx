import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui";
import { ChatScreen } from "../screen";

export const metadata = { title: "對話 · AgentHub" };

export default function ConversationPage({ params }: PageProps<"/[locale]/chat/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Conversation params={params} />
    </Suspense>
  );
}

async function Conversation({ params }: Pick<PageProps<"/[locale]/chat/[id]">, "params">) {
  const { id } = await params;
  return <ChatScreen conversationId={id} />;
}
