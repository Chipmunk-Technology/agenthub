"use client";

import { Paperclip, Square, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { VoiceSettings } from "@/server/files";

/** Reads a message aloud with the browser's speech synthesis, using the agent's VOICE.md settings. */
export function SpeakButton({ text, voice }: { text: string; voice?: VoiceSettings }) {
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => () => window.speechSynthesis?.cancel(), []);

  const toggle = () => {
    const synth = window.speechSynthesis;
    if (!synth) return;
    synth.cancel();
    if (speaking) return setSpeaking(false);
    // Markdown symbols would be read out literally.
    const utterance = new SpeechSynthesisUtterance(text.replace(/[*_#`>|]/g, " "));
    if (voice?.lang) utterance.lang = voice.lang;
    if (voice?.rate) utterance.rate = voice.rate;
    if (voice?.pitch !== undefined) utterance.pitch = voice.pitch;
    utterance.onend = utterance.onerror = () => setSpeaking(false);
    synth.speak(utterance);
    setSpeaking(true);
  };

  return (
    <button
      type="button"
      onClick={toggle}
      title={speaking ? "停止朗讀" : "朗讀"}
      aria-label={speaking ? "停止朗讀" : "朗讀"}
      className="cursor-pointer rounded-full p-1 hover:bg-surface"
    >
      {speaking ? <Square size={13} /> : <Volume2 size={13} />}
    </button>
  );
}

/** The attach button of the message composer. Shows how many files are selected. */
export function FilePicker() {
  const [count, setCount] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const form = input.current?.form;
    const clear = () => setCount(0);
    form?.addEventListener("reset", clear);
    return () => form?.removeEventListener("reset", clear);
  }, []);
  return (
    <label
      title="附加檔案（最多 3 個，每個 2 MB）"
      className="relative flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted hover:bg-page"
    >
      <Paperclip size={17} />
      <span className="sr-only">附加檔案</span>
      <input
        ref={input}
        type="file"
        name="files"
        multiple
        className="sr-only"
        onChange={(event) => setCount(event.target.files?.length ?? 0)}
      />
      {count > 0 && (
        <span className="absolute -right-0.5 -top-0.5 flex size-4 items-center justify-center rounded-full bg-pink text-[10px] font-semibold text-fg">
          {count}
        </span>
      )}
    </label>
  );
}
