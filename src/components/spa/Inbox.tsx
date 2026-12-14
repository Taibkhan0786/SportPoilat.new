"use client";

import { useEffect, useState } from "react";
import { api, toastError } from "./api";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Send, Sparkles, Loader2 } from "lucide-react";
import { toast } from "sonner";

type Message = {
  id: string;
  direction: string;
  text: string;
  aiGenerated: boolean;
  sentAt: string;
};
type Conversation = {
  id: string;
  platform: string;
  threadId: string;
  senderName?: string | null;
  senderHandle?: string | null;
  status: string;
  lastMessageAt: string;
  messages?: Message[];
};

export function Inbox() {
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [active, setActive] = useState<Conversation | null>(null);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () =>
    api
      .get<{ conversations: Conversation[] }>("/api/v1/inbox")
      .then((d) => setConvs(d.conversations))
      .catch(toastError);
  useEffect(() => {
    load();
  }, []);

  const open = async (c: Conversation) => {
    try {
      const d = await api.get<{ conversation: Conversation }>(`/api/v1/inbox/${c.id}`);
      setActive(d.conversation);
    } catch (e) {
      toastError(e);
    }
  };

  const send = async (ai: boolean) => {
    if (!active) return;
    if (!ai && !reply.trim()) {
      toast.error("Write a reply first");
      return;
    }
    setBusy(true);
    try {
      const r = await api.post<{ text: string }>(`/api/v1/inbox/${active.id}`, ai ? { ai: true } : { text: reply });
      toast.success("Reply sent");
      if (ai) setReply(r.text);
      else setReply("");
      open(active);
      load();
    } catch (e) {
      toastError(e);
    }
    setBusy(false);
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Inbox</h1>
        <p className="text-sm text-muted-foreground">
          DMs &amp; comments from YouTube, Instagram, Facebook, LinkedIn &amp; WhatsApp — with AI auto-replies.
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardContent className="space-y-2 p-3">
            {convs.length === 0 && (
              <p className="p-4 text-sm text-muted-foreground">
                No conversations yet. Connect platforms and configure webhooks to populate this inbox.
              </p>
            )}
            {convs.map((c) => (
              <button
                key={c.id}
                onClick={() => open(c)}
                className={`w-full rounded-md border p-3 text-left text-sm ${
                  active?.id === c.id ? "border-primary" : "border-border"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium capitalize">{c.platform}</span>
                  <Badge variant={c.status === "REPLIED" ? "outline" : "default"}>{c.status}</Badge>
                </div>
                <p className="text-xs text-muted-foreground">{c.senderName ?? c.senderHandle ?? "unknown"}</p>
              </button>
            ))}
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardContent className="space-y-3 p-4">
            {!active && (
              <p className="p-8 text-center text-sm text-muted-foreground">Select a conversation to view messages.</p>
            )}
            {active && (
              <>
                <div className="max-h-96 space-y-2 overflow-y-auto">
                  {(active.messages ?? []).map((m) => (
                    <div
                      key={m.id}
                      className={`flex ${m.direction === "outbound" ? "justify-end" : "justify-start"}`}
                    >
                      <div
                        className={`max-w-[80%] rounded-lg px-3 py-2 text-sm ${
                          m.direction === "outbound" ? "bg-primary text-primary-foreground" : "bg-muted"
                        }`}
                      >
                        {m.aiGenerated && <span className="mr-1 text-xs opacity-70">AI:</span>}
                        {m.text}
                      </div>
                    </div>
                  ))}
                </div>
                <Textarea placeholder="Type a reply…" rows={2} value={reply} onChange={(e) => setReply(e.target.value)} />
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => send(false)} disabled={busy} className="gap-2">
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => send(true)} disabled={busy} className="gap-2">
                    <Sparkles className="h-4 w-4" /> AI draft &amp; send
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
