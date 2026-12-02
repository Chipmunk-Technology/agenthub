"use client";

import { Paperclip, Square, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/i18n/client";
import type { VoiceSettings } from "@/server/files";

/** Reads a message aloud with the browser's speech synthesis, using the agent's VOICE.md settings. */
export function SpeakButton({ text, voice }: { text: string; voice?: VoiceSettings }) {
  const t = useT();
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
      title={speaking ? t("chatExtras.stopSpeaking") : t("chatExtras.speak")}
      aria-label={speaking ? t("chatExtras.stopSpeaking") : t("chatExtras.speak")}
      className="icon-btn"
    >
      {speaking ? <Square size={13} /> : <Volume2 size={13} />}
    </button>
  );
}

/** The attach button of the message composer. Shows how many files are selected. */
export function FilePicker() {
  const t = useT();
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
      title={t("chatExtras.attachHint")}
      className="relative flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted hover:bg-page"
    >
      <Paperclip size={17} />
      <span className="sr-only">{t("chatExtras.attach")}</span>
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
