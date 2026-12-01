"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Keeps the page current: the server pushes an event when anything the user can see changes
 * (a message, a presence change, a task update), and the current route re-renders with fresh data.
 * shortcut: every event refreshes the whole route; switch to targeted updates when conversations get long enough for that to feel slow.
 */
export function Live() {
  const router = useRouter();
  useEffect(() => {
    const source = new EventSource("/api/events");
    let timer: ReturnType<typeof setTimeout> | undefined;
    source.onmessage = () => {
      clearTimeout(timer);
      timer = setTimeout(() => router.refresh(), 150);
    };
    return () => {
      clearTimeout(timer);
      source.close();
    };
  }, [router]);
  return null;
}

/** Scrolls its container to the newest message whenever the message count changes. */
export function ScrollToEnd({ count }: { count: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "end" });
  }, [count]);
  return <div ref={ref} />;
}
