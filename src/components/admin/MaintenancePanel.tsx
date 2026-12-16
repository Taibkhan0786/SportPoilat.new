"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "./common";
import { api, toastError } from "@/components/spa/api";
import { toast } from "sonner";
import { Trash2, AlertTriangle, RefreshCw, Database, HardDrive, Loader2 } from "lucide-react";

type Stats = {
  stuckRenders: number;
  stuckPublishes: number;
  totalVideos: number;
  totalUsers: number;
  mediaAssets: number;
  renderJobs: number;
  cacheSizeMB: number;
};

export function MaintenancePanel() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmText, setConfirmText] = useState("");

  const load = useCallback(() => {
    setLoading(true);
    api.get<Stats>("/api/v1/admin/maintenance")
      .then(setStats)
      .catch((e) => toastError(e))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  async function run(action: "clear_cache" | "reset_stuck_jobs" | "reset_media" | "reset_all_data", successMsg?: string) {
    if (action === "reset_all_data" && confirmText !== "DELETE EVERYTHING") {
      toast.error('Type "DELETE EVERYTHING" in the confirm box to wipe all data.');
      return;
    }
    if (action !== "reset_all_data" && !window.confirm("This action cannot be undone. Continue?")) return;
    setBusy(action);
    try {
      const res = await api.post<{ message: string }>("/api/v1/admin/maintenance", {
        action,
        ...(action === "reset_all_data" ? { confirm: confirmText } : {}),
      });
      toast.success(res.message || successMsg || "Done");
      setConfirmText("");
      load();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  }

  if (loading || !stats) {
    return (
      <div className="flex items-center justify-center py-16">
        <Spinner className="h-6 w-6 text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Health snapshot */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Stuck renders" value={stats.stuckRenders} danger={stats.stuckRenders > 0} icon={<RefreshCw className="h-4 w-4" />} />
        <StatCard label="Stuck publishes" value={stats.stuckPublishes} danger={stats.stuckPublishes > 0} icon={<RefreshCw className="h-4 w-4" />} />
        <StatCard label="Media cache" value={`${stats.cacheSizeMB} MB`} icon={<HardDrive className="h-4 w-4" />} />
        <StatCard label="Total videos" value={stats.totalVideos} icon={<Database className="h-4 w-4" />} />
      </div>

      {/* Safe: reset stuck jobs */}
      <Card className="border-amber-500/30">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-amber-500">
            <RefreshCw className="h-4 w-4" /> Unstuck Jobs (safe)
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Force-fails every QUEUED/RUNNING render and UPLOADING/PROCESSING publish, then unblocks their videos back to READY.
            Use when the Studio render button stays disabled or a job has been &quot;running&quot; for more than 15 minutes.
            No data is deleted — users just retry.
          </p>
          <Button
            variant="default"
            disabled={busy !== null}
            onClick={() => void run("reset_stuck_jobs")}
          >
            {busy === "reset_stuck_jobs" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
            Unstuck {stats.stuckRenders + stats.stuckPublishes} job(s)
          </Button>
        </CardContent>
      </Card>

      {/* Clear cache */}
      <Card className="border-sky-500/30">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sky-500">
            <HardDrive className="h-4 w-4" /> Clear Media Cache
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Deletes all generated media files on disk (images / audio / videos / thumbs / tmp) — about {stats.cacheSizeMB} MB.
            Database rows are kept. Use when visuals/audio look corrupt or stale; everything regenerates on the next render.
          </p>
          <Button
            variant="outline"
            disabled={busy !== null}
            onClick={() => void run("clear_cache")}
          >
            {busy === "clear_cache" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
            Clear cache ({stats.cacheSizeMB} MB)
          </Button>
        </CardContent>
      </Card>

      {/* Reset media (destructive) */}
      <Card className="border-orange-500/30">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-orange-500">
            <AlertTriangle className="h-4 w-4" /> Reset All Media (destructive)
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Clears the disk cache AND deletes every MediaAsset, Voiceover, RenderJob and PublishingJob row.
            Videos + scripts + ideas are kept but reset to DRAFT so you regenerate voiceover + visuals from Studio.
            Use when media is broken across the board but scripts are good.
          </p>
          <Button
            variant="destructive"
            disabled={busy !== null}
            onClick={() => void run("reset_media")}
          >
            {busy === "reset_media" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
            Reset all media ({stats.mediaAssets} assets)
          </Button>
        </CardContent>
      </Card>

      {/* Reset all data (nuclear) */}
      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-4 w-4" /> Reset Entire Database (nuclear)
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Wipes <strong>everything</strong> — all users, videos, scripts, jobs, channels, analytics, notifications, audit log.
            Only plans, the admin account, and app settings are preserved. The container re-seeds on next boot.
            This is the &quot;start fresh&quot; button. Irreversible.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              placeholder='Type DELETE EVERYTHING'
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              className="sm:max-w-xs"
            />
            <Button
              variant="destructive"
              disabled={busy !== null || confirmText !== "DELETE EVERYTHING"}
              onClick={() => void run("reset_all_data")}
            >
              {busy === "reset_all_data" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
              Wipe all data
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function StatCard({ label, value, danger, icon }: { label: string; value: string | number; danger?: boolean; icon: React.ReactNode }) {
  return (
    <Card className={danger ? "border-destructive/40" : ""}>
      <CardContent className="p-3">
        <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {icon}
          {label}
        </div>
        <p className={`mt-1 text-lg font-bold ${danger ? "text-destructive" : ""}`}>{value}</p>
      </CardContent>
    </Card>
  );
}
