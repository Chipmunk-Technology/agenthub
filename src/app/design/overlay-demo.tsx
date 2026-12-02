"use client";

import { useState } from "react";
import { ConfirmDialog, Overlay } from "@/components/overlay";

/** Buttons that open each overlay, for the style guide and its tests. */
export function OverlayDemo() {
  const [sheet, setSheet] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState("尚未操作");
  return (
    <div className="card space-y-3">
      <div className="flex flex-wrap gap-3">
        <button className="btn btn-ghost" onClick={() => setSheet(true)}>
          開啟浮層
        </button>
        <button className="btn btn-ghost" onClick={() => setConfirm(true)}>
          開啟確認視窗
        </button>
      </div>
      <p className="text-sm text-muted" role="status">
        結果：{result}
      </p>
      <Overlay open={sheet} onOpenChange={setSheet} title="範例浮層" description="手機上是底部面板，寬一點的視窗是置中的對話視窗。">
        <label className="label" htmlFor="demo-field">
          範例欄位
        </label>
        <input id="demo-field" className="input" />
      </Overlay>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        message="刪除這個範例？這個操作不能還原。"
        onConfirm={() => {
          setResult("已確認");
          setConfirm(false);
        }}
      />
    </div>
  );
}
