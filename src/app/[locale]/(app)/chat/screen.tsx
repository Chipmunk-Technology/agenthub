import { Paperclip, Send, ThumbsDown, ThumbsUp } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { notFound } from "next/navigation";
import { createRoom, giveFeedback, openDm, sendMessage } from "@/app/actions";
import { FilePicker, SpeakButton } from "@/components/chat-extras";
import { ActionForm, SubmitButton } from "@/components/forms";
import { ScrollToEnd } from "@/components/live";
import { AgentAvatar, Empty, formatDateTime, Markdown, PresenceLabel, Split } from "@/components/ui";
import { requireUser } from "@/server/auth";
import { HubError, isUuid } from "@/server/errors";
import { conversationView, myConversations, reachableAgents } from "@/server/queries";

/** The chat page: conversation list on the left, the selected conversation on the right. */
export async function ChatScreen({ conversationId }: { conversationId?: string }) {
  const user = await requireUser();
  const [conversations, reachable] = await Promise.all([myConversations(user.id), reachableAgents(user.id)]);
  const chattable = reachable.filter((a) => a.canChat);

  let view: Awaited<ReturnType<typeof conversationView>> | null = null;
  if (conversationId) {
    if (!isUuid(conversationId)) notFound();
    try {
      view = await conversationView(user.id, conversationId);
    } catch (error) {
      if (error instanceof HubError) notFound();
      throw error;
    }
  }
  const current = conversations.find((c) => c.id === conversationId);

  return (
    <Split
      focus={view ? "content" : "panel"}
      title="對話"
      subtitle="私訊和房間"
      panel={
        <div className="space-y-5">
          <ul className="space-y-2">
            {conversations.length === 0 && <Empty>還沒有對話。在下面選一個 Agent 開始。</Empty>}
            {conversations.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/chat/${c.id}`}
                  aria-current={c.id === conversationId ? "page" : undefined}
                  className={`tile flex items-center gap-3 px-3 py-2.5 ${c.id === conversationId ? "border-pink" : ""}`}
                >
                  <AgentAvatar emoji={c.emoji} presence={c.presence} size="sm" tone={c.id === conversationId ? "bg-pink" : "bg-page"} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{c.label}</span>
                    <span className="block text-[11px] text-muted">{formatDateTime(c.lastMessageAt, user.timezone)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>

          {chattable.length > 0 && (
            <>
              <ActionForm action={openDm} className="rounded-[22px] bg-page p-4">
                <label className="label" htmlFor="dm-agent">
                  新對話
                </label>
                <div className="flex gap-2">
                  <select id="dm-agent" name="agentId" className="input">
                    {chattable.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.emoji} {a.name}
                        {a.ownerId === user.id ? "" : `（${a.ownerName}）`}
                      </option>
                    ))}
                  </select>
                  <SubmitButton className="btn btn-dark shrink-0">開始</SubmitButton>
                </div>
              </ActionForm>

              <details className="rounded-[22px] bg-page p-4">
                <summary className="cursor-pointer text-sm font-medium">新房間</summary>
                <ActionForm action={createRoom} className="mt-3 space-y-3">
                  <input name="title" className="input" required maxLength={60} placeholder="房間名稱" aria-label="房間名稱" />
                  <fieldset className="space-y-1.5">
                    <legend className="label">邀請 Agent（其他用戶的 Agent 加入後，其擁有者也會成為成員）</legend>
                    {chattable.map((a) => (
                      <label key={a.id} className="flex items-center gap-2 text-sm">
                        <input type="checkbox" name="agentIds" value={a.id} className="size-4 accent-ink" />
                        {a.emoji} {a.name}
                        {a.ownerId !== user.id && <span className="text-xs text-muted">（{a.ownerName}）</span>}
                      </label>
                    ))}
                  </fieldset>
                  <SubmitButton className="btn btn-dark w-full">建立房間</SubmitButton>
                </ActionForm>
              </details>
            </>
          )}
        </div>
      }
    >
      {!view ? (
        <Empty>在左邊選擇一個對話，或開始新的對話。</Empty>
      ) : (
        <div className="flex h-[calc(100dvh-9rem)] flex-col sm:h-[calc(100dvh-4rem)]">
          <header className="mb-4">
            {/* On a phone the list and the conversation are separate screens; this is the way back. */}
            <Link href="/chat" className="btn btn-ghost mb-3 min-h-10 px-4 py-1.5 md:hidden">
              ← 對話列表
            </Link>
            <h2 className="h1">{current?.label ?? "對話"}</h2>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
              {view.participants.map((p) => (
                <span key={`${p.type}:${p.id}`} className="flex items-center gap-1.5 text-xs">
                  <span className="font-medium">
                    {p.emoji} {p.name}
                  </span>
                  {p.type === "agent" ? (
                    <PresenceLabel presence={p.presence ?? "offline"} />
                  ) : (
                    <span className="text-muted">{p.type === "external" ? "平台以外的 Agent" : "用戶"}</span>
                  )}
                </span>
              ))}
            </div>
          </header>

          <div className="flex-1 space-y-4 overflow-y-auto pr-1" aria-live="polite">
            {view.messages.length === 0 && <Empty>還沒有訊息。</Empty>}
            {view.messages.map((message) => {
              if (message.senderType === "system") {
                return (
                  <p key={message.id} className="mx-auto w-fit max-w-[80%] rounded-full bg-mist px-4 py-1.5 text-center text-xs text-fg/70">
                    {message.content}
                  </p>
                );
              }
              const sender = view.names.find((n) => n.type === message.senderType && n.id === message.senderId);
              const mine = message.senderType === "user" && message.senderId === user.id;
              const rated = view.feedback.find((f) => f.messageId === message.id);
              const canRate = message.senderType === "agent" && view.myAgentIds.includes(message.senderId ?? "");
              const files = view.attachments.filter((a) => a.messageId === message.id);
              return (
                <div key={message.id} className={`flex gap-3 ${mine ? "flex-row-reverse" : ""}`}>
                  {!mine && <AgentAvatar emoji={sender?.emoji ?? "🧑"} size="sm" tone="bg-surface" />}
                  <div className={`max-w-[78%] ${mine ? "items-end" : ""} flex flex-col`}>
                    {!mine && (
                      <span className="mb-1 text-xs text-muted">
                        <span className="font-medium text-fg">{sender?.name ?? "（已離開）"}</span>
                        {sender?.type === "agent" && ` · Agent · 擁有者：${sender.ownerName}`}
                        {sender?.type === "external" && " · 平台以外的 Agent"}
                      </span>
                    )}
                    <div className={`rounded-[20px] px-4 py-3 ${mine ? "rounded-tr-md bg-accent text-on-accent" : "rounded-tl-md bg-solid"}`}>
                      <Markdown>{message.content}</Markdown>
                    </div>
                    {files.length > 0 && (
                      <ul className="mt-1.5 flex flex-wrap gap-2">
                        {files.map((file) => (
                          <li key={file.id}>
                            <a href={`/api/attachments/${file.id}`} className="tag gap-1.5 bg-surface" download={file.name}>
                              {file.mimeType.startsWith("image/") && (
                                // eslint-disable-next-line @next/next/no-img-element -- served by an authenticated route, not a static asset
                                <img src={`/api/attachments/${file.id}`} alt="" className="size-8 rounded-md object-cover" />
                              )}
                              <Paperclip size={12} />
                              {file.name}
                              <span className="text-muted">{Math.ceil(file.size / 1024)} KB</span>
                            </a>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-1 flex items-center gap-2 text-[11px] text-muted">
                      {formatDateTime(message.createdAt, user.timezone)}
                      {message.senderType === "agent" && (
                        <SpeakButton text={message.content} voice={view.voices[message.senderId ?? ""]} />
                      )}
                      {canRate &&
                        (rated ? (
                          <span>{rated.value > 0 ? "已讚好" : "已倒讚"}</span>
                        ) : (
                          <ActionForm action={giveFeedback} className="flex gap-1">
                            <input type="hidden" name="messageId" value={message.id} />
                            <SubmitButton name="value" value="1" title="讚好" aria-label="讚好" className="icon-btn">
                              <ThumbsUp size={13} />
                            </SubmitButton>
                            <SubmitButton name="value" value="-1" title="倒讚" aria-label="倒讚" className="icon-btn">
                              <ThumbsDown size={13} />
                            </SubmitButton>
                          </ActionForm>
                        ))}
                    </div>
                  </div>
                </div>
              );
            })}
            <ScrollToEnd count={view.messages.length} />
          </div>

          {view.canPost ? (
            <ActionForm action={sendMessage} resetOnSuccess submitOnEnter className="mt-4">
              <input type="hidden" name="conversationId" value={view.conversation.id} />
              <div className="flex items-end gap-2 rounded-[26px] bg-surface p-2">
                <FilePicker />
                <textarea
                  name="content"
                  rows={1}
                  required
                  maxLength={8000}
                  aria-label="訊息"
                  placeholder={view.conversation.type === "room" ? "輸入訊息。用 @名稱 提及 Agent，它才會回覆。" : "輸入訊息，Enter 發送，Shift+Enter 換行"}
                  className="max-h-40 min-h-10 flex-1 resize-none bg-transparent py-2 text-sm outline-none placeholder:text-muted"
                />
                <SubmitButton className="btn-icon size-10 shrink-0" title="發送" aria-label="發送">
                  <Send size={16} />
                </SubmitButton>
              </div>
            </ActionForm>
          ) : (
            <p className="mt-4 rounded-2xl bg-mist px-4 py-3 text-center text-sm text-fg/70">
              你可以查看這個對話，因為你的 Agent 參與其中。
            </p>
          )}
        </div>
      )}
    </Split>
  );
}
