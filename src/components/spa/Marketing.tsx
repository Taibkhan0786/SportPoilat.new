"use client";

import { useEffect, useState } from "react";
import { api, toastError } from "./api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Megaphone, Send, Sparkles, Check, Loader2 } from "lucide-react";
import { toast } from "sonner";

type CampaignPost = {
  id: string;
  platform: string;
  caption: string;
  hashtags: string;
  status: string;
  externalUrl?: string | null;
};
type Campaign = {
  id: string;
  title: string;
  brief: string;
  status: string;
  platforms: string;
  createdAt: string;
  posts: CampaignPost[];
};

const PLATFORMS = ["youtube", "instagram", "facebook", "linkedin", "whatsapp"] as const;

export function Marketing() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [selected, setSelected] = useState<string[]>([...PLATFORMS]);
  const [tone, setTone] = useState("educational");
  const [language, setLanguage] = useState("English");
  const [busy, setBusy] = useState(false);

  const load = () =>
    api
      .get<{ campaigns: Campaign[] }>("/api/v1/marketing/campaign")
      .then((d) => setCampaigns(d.campaigns))
      .catch(toastError);
  useEffect(() => {
    load();
  }, []);

  const toggle = (p: string) =>
    setSelected((s) => (s.includes(p) ? s.filter((x) => x !== p) : [...s, p]));

  const create = async () => {
    if (!title.trim() || !brief.trim()) {
      toast.error("Title and brief are required");
      return;
    }
    if (selected.length === 0) {
      toast.error("Select at least one platform");
      return;
    }
    setBusy(true);
    try {
      await api.post("/api/v1/marketing/campaign", { title, brief, platforms: selected, tone, language });
      toast.success("Campaign generated — review the captions, then publish.");
      setTitle("");
      setBrief("");
      load();
    } catch (e) {
      toastError(e);
    }
    setBusy(false);
  };

  const publish = async (id: string) => {
    try {
      const r = await api.post<{ published: number; failed: number }>(`/api/v1/marketing/campaign/${id}`);
      toast.success(`Published to ${r.published} platform(s)${r.failed ? `, ${r.failed} failed` : ""}.`);
      load();
    } catch (e) {
      toastError(e);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Marketing Assistant</h1>
        <p className="text-sm text-muted-foreground">
          One brief → AI writes platform-tailored captions → publish everywhere in a single click.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Megaphone className="h-5 w-5" /> New campaign
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Input placeholder="Campaign title" value={title} onChange={(e) => setTitle(e.target.value)} />
          <Textarea
            placeholder="Your marketing brief — e.g. 'Launch our new AI video editor with a 30% intro discount, target small creators'"
            rows={4}
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
          />
          <div>
            <p className="mb-2 text-sm font-medium">Platforms</p>
            <div className="flex flex-wrap gap-2">
              {PLATFORMS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => toggle(p)}
                  className={`rounded-full border px-3 py-1 text-sm capitalize ${
                    selected.includes(p) ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background"
                  }`}
                >
                  {selected.includes(p) && <Check className="mr-1 inline h-3 w-3" />}
                  {p}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input placeholder="Tone (educational)" value={tone} onChange={(e) => setTone(e.target.value)} />
            <Input placeholder="Language" value={language} onChange={(e) => setLanguage(e.target.value)} />
          </div>
          <Button onClick={create} disabled={busy} className="gap-2">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Generate campaign
          </Button>
        </CardContent>
      </Card>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold">Your campaigns</h2>
        {campaigns.length === 0 && <p className="text-sm text-muted-foreground">No campaigns yet — create one above.</p>}
        {campaigns.map((c) => (
          <Card key={c.id}>
            <CardContent className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{c.title}</p>
                  <p className="text-xs text-muted-foreground">{c.brief.slice(0, 120)}</p>
                </div>
                <Badge variant={c.status === "PUBLISHED" ? "default" : c.status === "FAILED" ? "destructive" : "outline"}>
                  {c.status}
                </Badge>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {c.posts.map((p) => (
                  <div key={p.id} className="rounded-md border p-3 text-sm">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="font-medium capitalize">{p.platform}</span>
                      <Badge variant={p.status === "PUBLISHED" ? "default" : p.status === "FAILED" ? "destructive" : "outline"}>
                        {p.status}
                      </Badge>
                    </div>
                    <p className="line-clamp-3 text-xs text-muted-foreground">{p.caption}</p>
                    {p.hashtags && <p className="mt-1 text-xs text-primary">{p.hashtags}</p>}
                    {p.externalUrl && (
                      <a href={p.externalUrl} target="_blank" rel="noreferrer" className="text-xs text-primary underline">
                        View post
                      </a>
                    )}
                  </div>
                ))}
              </div>
              {c.status === "READY" && (
                <Button size="sm" onClick={() => publish(c.id)} className="gap-2">
                  <Send className="h-4 w-4" /> Publish to all platforms
                </Button>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
