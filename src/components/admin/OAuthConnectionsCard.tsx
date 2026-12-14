"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { api, toastError } from "@/components/spa/api";
import { toast } from "sonner";
import { Instagram, Youtube, ShieldCheck, Trash2, Loader2, ExternalLink } from "lucide-react";

type InstagramCfg = {
  configured: boolean;
  source?: string | null;
  // These are BOOLEAN flags (whether the value is set), NOT the actual values —
  // the API never returns secrets for security. Use them for display only.
  appId?: boolean;
  appSecret?: boolean;
  redirectUri?: string | null; // non-secret, returned as-is
  apiVersion?: string | null; // non-secret, returned as-is
};

type YoutubeCfg = {
  configured: boolean;
  source?: string | null;
  clientId?: boolean;
  clientSecret?: boolean;
  redirectUri?: string | null;
};

type OAuthConfig = {
  instagram?: InstagramCfg;
  youtube?: YoutubeCfg;
};

const INSTAGRAM_REDIRECT_DEFAULT = "http://localhost:3000/api/v1/instagram/callback";
const INSTAGRAM_API_VERSION_DEFAULT = "v22.0";
const YOUTUBE_REDIRECT_DEFAULT = "http://localhost:3000/api/v1/youtube/callback";

/** Instagram (Meta Graph API) + YouTube (Google) OAuth client credential configuration. */
export function OAuthConnectionsCard() {
  const [cfg, setCfg] = useState<OAuthConfig | null>(null);

  // Instagram form state
  const [igAppId, setIgAppId] = useState("");
  const [igAppSecret, setIgAppSecret] = useState("");
  const [igRedirectUri, setIgRedirectUri] = useState("");
  const [igApiVersion, setIgApiVersion] = useState("");

  // YouTube form state
  const [ytClientId, setYtClientId] = useState("");
  const [ytClientSecret, setYtClientSecret] = useState("");
  const [ytRedirectUri, setYtRedirectUri] = useState("");

  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api.get<OAuthConfig>("/api/v1/admin/ai/config").then((c) => {
      setCfg(c);
      // Pre-fill ONLY the non-secret stored values (redirectUri, apiVersion).
      // appId/appSecret are boolean flags in the API response (secrets are
      // never returned), so we leave the secret inputs blank.
      const ig = c.instagram;
      if (ig) {
        setIgAppId("");
        setIgAppSecret("");
        setIgRedirectUri(ig.redirectUri ?? "");
        setIgApiVersion(ig.apiVersion ?? "");
      }
      const yt = c.youtube;
      if (yt) {
        setYtClientId("");
        setYtClientSecret("");
        setYtRedirectUri(yt.redirectUri ?? "");
      }
    }).catch(() => {});
  }, []);
  useEffect(() => load(), [load]);

  async function saveInstagram() {
    setBusy(true);
    try {
      await api.post("/api/v1/admin/ai/config", {
        instagramAppId: igAppId.trim(),
        instagramAppSecret: igAppSecret.trim(),
        instagramRedirectUri: igRedirectUri.trim() || INSTAGRAM_REDIRECT_DEFAULT,
        instagramApiVersion: igApiVersion.trim() || INSTAGRAM_API_VERSION_DEFAULT,
      });
      setIgAppSecret("");
      load();
      toast.success("Instagram OAuth credentials saved (encrypted).");
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  }

  async function clearInstagram() {
    setBusy(true);
    try {
      await api.del("/api/v1/admin/ai/config?key=instagram");
      setIgAppId("");
      setIgAppSecret("");
      setIgRedirectUri("");
      setIgApiVersion("");
      load();
      toast.success("Instagram OAuth credentials cleared");
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  }

  async function saveYoutube() {
    setBusy(true);
    try {
      await api.post("/api/v1/admin/ai/config", {
        youtubeClientId: ytClientId.trim(),
        youtubeClientSecret: ytClientSecret.trim(),
        youtubeRedirectUri: ytRedirectUri.trim() || YOUTUBE_REDIRECT_DEFAULT,
      });
      setYtClientSecret("");
      load();
      toast.success("YouTube OAuth credentials saved (encrypted).");
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  }

  async function clearYoutube() {
    setBusy(true);
    try {
      await api.del("/api/v1/admin/ai/config?key=youtube");
      setYtClientId("");
      setYtClientSecret("");
      setYtRedirectUri("");
      load();
      toast.success("YouTube OAuth credentials cleared");
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  }

  const igConfigured = Boolean(cfg?.instagram?.configured);
  const igSource = cfg?.instagram?.source ?? null;
  const ytConfigured = Boolean(cfg?.youtube?.configured);

  return (
    <>
      {/* Instagram OAuth (Meta Graph API) */}
      <Card className="border-border/60">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center justify-between text-base">
            <span className="flex items-center gap-2"><Instagram className="h-4 w-4 text-pink-500" /> Instagram OAuth (Meta Graph API)</span>
            <Badge variant="outline" className={cnBadge(igConfigured)}>
              {igConfigured ? (igSource ? `configured · ${igSource}` : "configured") : "not configured"}
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-xs text-muted-foreground">
          <p>
            Configure the Meta app credentials used for Instagram Business/Creator account connections
            (publishing Reels &amp; Stories, reading insights). The redirect URI must match the one set in
            your Meta app dashboard.
          </p>
          <div className="space-y-2 rounded-lg border border-border/60 bg-accent/20 p-3">
            <div className="flex items-center justify-between">
              <Label className="text-[11px] font-medium text-foreground">
                App ID{" "}
                {igConfigured && <span className="text-emerald-400">(saved)</span>}
              </Label>
              <a className="text-[11px] text-primary underline underline-offset-2 inline-flex items-center gap-1" href="https://developers.facebook.com/apps" target="_blank" rel="noreferrer">
                Get credentials <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <Input type="password" value={igAppId} onChange={(e) => setIgAppId(e.target.value)} placeholder="Meta App ID" autoComplete="off" />
          </div>

          <div className="space-y-2 rounded-lg border border-border/60 bg-accent/20 p-3">
            <Label className="text-[11px] font-medium text-foreground">App Secret</Label>
            <Input type="password" value={igAppSecret} onChange={(e) => setIgAppSecret(e.target.value)} placeholder={igConfigured ? "•••••••• (enter a new value to replace)" : "Meta App Secret"} autoComplete="off" />
          </div>

          <div className="grid gap-2 sm:grid-cols-[1fr_140px]">
            <div className="space-y-2 rounded-lg border border-border/60 bg-accent/20 p-3">
              <Label className="text-[11px] font-medium text-foreground">Redirect URI</Label>
              <Input value={igRedirectUri} onChange={(e) => setIgRedirectUri(e.target.value)} placeholder={INSTAGRAM_REDIRECT_DEFAULT} autoComplete="off" />
            </div>
            <div className="space-y-2 rounded-lg border border-border/60 bg-accent/20 p-3">
              <Label className="text-[11px] font-medium text-foreground">Graph API Version</Label>
              <Input value={igApiVersion} onChange={(e) => setIgApiVersion(e.target.value)} placeholder={INSTAGRAM_API_VERSION_DEFAULT} autoComplete="off" />
            </div>
          </div>

          <p className="text-[11px] leading-snug">
            Create a Meta app, add Instagram Graph API, set the redirect URI to your callback URL.
            Required permissions: <span className="font-medium text-foreground">instagram_basic</span>,{" "}
            <span className="font-medium text-foreground">instagram_content_publish</span>,{" "}
            <span className="font-medium text-foreground">pages_show_list</span>.
          </p>

          <div className="flex gap-2">
            <Button size="sm" onClick={() => void saveInstagram()} disabled={busy || (!igConfigured && (!igAppId.trim() || !igAppSecret.trim()))}>
              {busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="mr-1 h-3.5 w-3.5" />} Save
            </Button>
            {igConfigured && (
              <Button size="sm" variant="outline" className="text-destructive" onClick={() => void clearInstagram()} disabled={busy}>
                <Trash2 className="mr-1 h-3.5 w-3.5" /> Clear
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* YouTube OAuth (Google) */}
      <Card className="border-border/60">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center justify-between text-base">
            <span className="flex items-center gap-2"><Youtube className="h-4 w-4 text-red-500" /> YouTube OAuth (Google)</span>
            <Badge variant="outline" className={cnBadge(ytConfigured)}>
              {ytConfigured ? "configured" : "not configured"}
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-xs text-muted-foreground">
          <p>
            Configure the Google OAuth 2.0 client credentials used to authorize uploads to your YouTube
            channel (Shorts publishing). The redirect URI must match the authorized redirect URI in your
            Google Cloud Console credential.
          </p>
          <div className="space-y-2 rounded-lg border border-border/60 bg-accent/20 p-3">
            <div className="flex items-center justify-between">
              <Label className="text-[11px] font-medium text-foreground">
                Client ID{" "}
                {ytConfigured && <span className="text-emerald-400">(saved)</span>}
              </Label>
              <a className="text-[11px] text-primary underline underline-offset-2 inline-flex items-center gap-1" href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer">
                Get credentials <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <Input type="password" value={ytClientId} onChange={(e) => setYtClientId(e.target.value)} placeholder="Google OAuth Client ID" autoComplete="off" />
          </div>

          <div className="space-y-2 rounded-lg border border-border/60 bg-accent/20 p-3">
            <Label className="text-[11px] font-medium text-foreground">Client Secret</Label>
            <Input type="password" value={ytClientSecret} onChange={(e) => setYtClientSecret(e.target.value)} placeholder={ytConfigured ? "•••••••• (enter a new value to replace)" : "Google OAuth Client Secret"} autoComplete="off" />
          </div>

          <div className="space-y-2 rounded-lg border border-border/60 bg-accent/20 p-3">
            <Label className="text-[11px] font-medium text-foreground">Redirect URI</Label>
            <Input value={ytRedirectUri} onChange={(e) => setYtRedirectUri(e.target.value)} placeholder={YOUTUBE_REDIRECT_DEFAULT} autoComplete="off" />
          </div>

          <p className="text-[11px] leading-snug">
            Create OAuth 2.0 credentials in Google Cloud Console. Required scope:{" "}
            <span className="font-medium text-foreground">youtube.upload</span>.
          </p>

          <div className="flex gap-2">
            <Button size="sm" onClick={() => void saveYoutube()} disabled={busy || (!ytConfigured && (!ytClientId.trim() || !ytClientSecret.trim()))}>
              {busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="mr-1 h-3.5 w-3.5" />} Save
            </Button>
            {ytConfigured && (
              <Button size="sm" variant="outline" className="text-destructive" onClick={() => void clearYoutube()} disabled={busy}>
                <Trash2 className="mr-1 h-3.5 w-3.5" /> Clear
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </>
  );
}

function cnBadge(ok: boolean): string {
  return ok
    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
    : "border-amber-500/40 bg-amber-500/10 text-amber-400";
}
