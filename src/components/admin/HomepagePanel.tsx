"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "./common";
import { api, toastError } from "@/components/spa/api";
import { toast } from "sonner";
import { Plus, Trash2, Loader2, RotateCcw, Save, Star } from "lucide-react";

type Review = { id: string; name: string; role: string; avatar?: string; rating: number; text: string };
type Content = {
  badge: string; headline: string; headlineAccent: string; subtitle: string;
  primaryCta: string; secondaryCta: string; trialNote: string;
  reviewsHeading: string; reviewsSubheading: string; reviews: Review[];
};

const EMPTY: Content = {
  badge: "", headline: "", headlineAccent: "", subtitle: "",
  primaryCta: "", secondaryCta: "", trialNote: "",
  reviewsHeading: "", reviewsSubheading: "", reviews: [],
};

export function HomepagePanel() {
  const [content, setContent] = useState<Content>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    api.get<{ content: Content }>("/api/v1/admin/content")
      .then((d) => setContent(d.content))
      .catch(toastError)
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  function set<K extends keyof Content>(key: K, value: Content[K]) {
    setContent((c) => ({ ...c, [key]: value }));
  }

  function updateReview(id: string, patch: Partial<Review>) {
    setContent((c) => ({ ...c, reviews: c.reviews.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
  }
  function addReview() {
    const id = `r${Date.now()}`;
    setContent((c) => ({ ...c, reviews: [...c.reviews, { id, name: "", role: "", avatar: "⭐", rating: 5, text: "" }] }));
  }
  function removeReview(id: string) {
    setContent((c) => ({ ...c, reviews: c.reviews.filter((r) => r.id !== id) }));
  }

  async function save() {
    setSaving(true);
    try {
      await api.put("/api/v1/admin/content", content);
      toast.success("Homepage content saved — live on the landing page");
    } catch (e) {
      toastError(e);
    } finally {
      setSaving(false);
    }
  }

  async function reset() {
    if (!window.confirm("Reset all homepage content to the built-in defaults? Your edits will be lost.")) return;
    setSaving(true);
    try {
      await api.post("/api/v1/admin/content/reset", {});
      toast.success("Reset to defaults");
      load();
    } catch (e) {
      toastError(e);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <Spinner className="h-6 w-6 text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Hero section */}
      <Card>
        <CardHeader>
          <CardTitle>Hero section</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Field label="Badge text" value={content.badge} onChange={(v) => set("badge", v)} placeholder="AI marketing assistant · 5 platforms" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Headline (start)" value={content.headline} onChange={(v) => set("headline", v)} placeholder="One brief to every" />
            <Field label="Headline accent (gradient word)" value={content.headlineAccent} onChange={(v) => set("headlineAccent", v)} placeholder="social platform" />
          </div>
          <Field label="Subtitle" value={content.subtitle} onChange={(v) => set("subtitle", v)} textarea placeholder="Your full AI marketing assistant…" />
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Primary button" value={content.primaryCta} onChange={(v) => set("primaryCta", v)} placeholder="Start creating free" />
            <Field label="Secondary button" value={content.secondaryCta} onChange={(v) => set("secondaryCta", v)} placeholder="Sign in" />
            <Field label="Trial note" value={content.trialNote} onChange={(v) => set("trialNote", v)} placeholder="Free trial: 3 Shorts · No credit card required" />
          </div>
        </CardContent>
      </Card>

      {/* Reviews section */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between">
            <span>Reviews / testimonials</span>
            <Button size="sm" variant="outline" onClick={addReview}><Plus className="mr-1 h-4 w-4" /> Add review</Button>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Section heading" value={content.reviewsHeading} onChange={(v) => set("reviewsHeading", v)} placeholder="Loved by creators and brands" />
            <Field label="Section subheading" value={content.reviewsSubheading} onChange={(v) => set("reviewsSubheading", v)} placeholder="Real results from marketers…" />
          </div>
          {content.reviews.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">No reviews yet — click &quot;Add review&quot;.</p>
          )}
          {content.reviews.map((r, i) => (
            <div key={r.id} className="space-y-3 rounded-lg border border-border/60 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">Review #{i + 1}</span>
                <Button size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground hover:text-destructive" onClick={() => removeReview(r.id)} title="Remove">
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-[1fr_1fr_80px_100px]">
                <Field label="Name" value={r.name} onChange={(v) => updateReview(r.id, { name: v })} placeholder="Jane Doe" />
                <Field label="Role / title" value={r.role} onChange={(v) => updateReview(r.id, { role: v })} placeholder="YouTube creator · 100K subs" />
                <Field label="Avatar (emoji)" value={r.avatar || ""} onChange={(v) => updateReview(r.id, { avatar: v })} placeholder="🚀" />
                <div className="space-y-1.5">
                  <Label className="text-xs">Rating</Label>
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button key={n} type="button" onClick={() => updateReview(r.id, { rating: n })} className="p-0.5">
                        <Star className={`h-5 w-5 ${n <= r.rating ? "fill-amber-400 text-amber-400" : "text-muted-foreground/40"}`} />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <Field label="Quote" value={r.text} onChange={(v) => updateReview(r.id, { text: v })} textarea placeholder="What they said…" />
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Save bar */}
      <div className="sticky bottom-4 z-10 flex items-center justify-end gap-2 rounded-xl border border-border/60 bg-background/95 p-3 backdrop-blur">
        <Button variant="outline" onClick={reset} disabled={saving}>
          <RotateCcw className="mr-1.5 h-4 w-4" /> Reset to defaults
        </Button>
        <Button onClick={save} disabled={saving}>
          {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Save className="mr-1.5 h-4 w-4" />}
          Save & publish
        </Button>
      </div>
    </div>
  );
}

function Field({ label, value, onChange, placeholder, textarea }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; textarea?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}</Label>
      {textarea ? (
        <textarea
          className="flex min-h-[72px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <Input value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}
