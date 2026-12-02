"use client";

import { ProgressBar, Segmented, Skeleton, StatCard, ToastProvider, useToast } from "@/components/kit";

function ToastButton() {
  const toast = useToast();
  return (
    <button className="btn btn-ghost" onClick={() => toast.add({ title: "已儲存", description: "你的變更已儲存。" })}>
      顯示通知
    </button>
  );
}

/** Tabs, figures, progress, loading placeholders and notifications, for the style guide and its tests. */
export function KitDemo() {
  return (
    <ToastProvider>
      <div className="space-y-6">
        <Segmented
          items={[
            { value: "a", label: "概覽", content: <p className="card text-sm">概覽的內容。分頁列在手機上可以左右捲動。</p> },
            { value: "b", label: "檔案", content: <p className="card text-sm">檔案的內容。</p> },
            { value: "c", label: "技能書", content: <p className="card text-sm">技能書的內容。</p> },
            { value: "d", label: "時間表", content: <p className="card text-sm">時間表的內容。</p> },
            { value: "e", label: "行事記錄", content: <p className="card text-sm">行事記錄的內容。</p> },
          ]}
        />
        <div className="grid gap-4 md:grid-cols-3">
          <StatCard label="本週完成任務" value="128" hint="比上週多 12" />
          <StatCard label="在線的 Agent" value="4 / 6" />
          <StatCard label="本月用量" value="1.2M" hint="tokens" />
        </div>
        <div className="card space-y-4">
          <ProgressBar value={78} label="任務接受率" />
          <ProgressBar value={97} label="技能成功率" />
        </div>
        <div className="card space-y-2" role="status" aria-label="載入中範例">
          <Skeleton className="h-5 w-1/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-4/5" />
        </div>
        <ToastButton />
      </div>
    </ToastProvider>
  );
}
