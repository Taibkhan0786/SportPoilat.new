"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge, EmptyState, SectionHeader, Spinner, formatDuration } from "./common";
import { GenerationProgress } from "./GenerationProgress";
import { useApp } from "./store";
import { api, toastError } from "./api";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  Wand2, Lightbulb, FileText, Mic, ImageIcon, Film, UploadCloud,
  ArrowRight, ArrowLeft, RefreshCw, Check, Loader2, Pencil, CalendarClock, Download, Play,
  Sparkles, PenLine, ShoppingBag, Clapperboard, Zap, Sparkle, Youtube, Instagram,
  Coins, AlertTriangle, Wrench, RotateCw,
} from "lucide-react";

type Idea = { id: string; topic: string; hook: string; angle: string; duration: number; score: number; sources: { title: string; url: string }[] };
type Scene = { sceneNumber: number; narration: string; visualPrompt: string; motion?: string; caption: string };
type ScriptT = { id: string; topic: string; hook: string; cta: string; scenes: Scene[]; warnings: string[]; duration: number };
type VoiceoverT = { id: string; audioUrl: string; duration: number; sceneAudio: { sceneNumber: number; url: string; duration: number }[] };
type AssetT = { id: string; sceneNumber: number | null; assetUrl: string; prompt?: string };
type VisualJobT = { id: string; status: string; progress: number; stage: string; totalScenes: number; createdCount: number; failedCount: number; error?: string | null };
type VideoT = {
  id: string; title: string; description?: string; hashtags?: string; tags?: string;
  status: string; progress: number; statusMessage?: string; videoUrl?: string; thumbnailUrl?: string;
  duration: number; scheduledAt?: string | null; youtubeUrl?: string; error?: string;
  scriptId?: string;
  scenes?: { sceneNumber: number; caption?: string }[];
};

/* ------------------------------------------------------------------ */
/* Studio session persistence — survives back / tab-switch / refresh. */
/* The render + visual jobs run on the backend (async worker), so even  */
/* after the UI unmounts they keep going. This snapshots the in-progress */
/* pipeline (mode/step/ids + ttv fields) to localStorage and rehydrates */
/* it on mount, re-fetching the live status from the API and restarting */
/* the poll so the user lands back on the exact step they left.        */
/* ------------------------------------------------------------------ */
const STUDIO_SESSION_KEY = "sp_studio_session_v1";
type StudioSession = {
  ts: number;
  mode: CreateMode;
  step: number;
  busy: string | null;
  videoId?: string;
  scriptId?: string;
  ideaId?: string;
  topic?: string;
  language?: string;
  tone?: string;
  voice?: string;
  style?: string;
  duration?: number;
  ttv?: { text: string; title: string; model: string; voice: string; duration: number; style: string };
};
function loadStudioSession(): StudioSession | null {
  try {
    const raw = localStorage.getItem(STUDIO_SESSION_KEY);
    return raw ? (JSON.parse(raw) as StudioSession) : null;
  } catch {
    return null;
  }
}
function saveStudioSession(s: StudioSession) {
  try { localStorage.setItem(STUDIO_SESSION_KEY, JSON.stringify(s)); } catch { /* private mode */ }
}
function clearStudioSession() {
  try { localStorage.removeItem(STUDIO_SESSION_KEY); } catch { /* private mode */ }
}

const STEPS = [
  { id: 0, label: "Brief", icon: Wand2 },
  { id: 1, label: "Idea", icon: Lightbulb },
  { id: 2, label: "Script", icon: FileText },
  { id: 3, label: "Voice", icon: Mic },
  { id: 4, label: "Visuals", icon: ImageIcon },
  { id: 5, label: "Render", icon: Film },
  { id: 6, label: "Publish", icon: UploadCloud },
];

type CreateMode = "ai" | "custom" | "ad" | "itv" | "ttv";

/** Video model selector options (mirrors src/lib/ai/models.ts). */
const VIDEO_MODELS: { id: string; label: string; group: string; hint: string }[] = [
  { id: "auto", label: "Auto — best available (recommended)", group: "Auto", hint: "Free → paid fallback chain" },
  { id: "zai-cogvideox", label: "z-ai CogVideoX — free", group: "Free", hint: "No key needed" },
  { id: "fal-ai/kling-video/v2.1/standard/image-to-video", label: "Kling 2.1 Standard", group: "fal.ai", hint: "Best value (~$0.25/clip)" },
  { id: "fal-ai/kling-video/v2.1/pro/image-to-video", label: "Kling 2.1 Pro", group: "fal.ai", hint: "Top quality (~$0.55/clip)" },
  { id: "fal-ai/minimax/hailuo-02/standard/image-to-video", label: "Hailuo 02 Standard", group: "fal.ai", hint: "Fast & expressive" },
  { id: "fal-ai/veo3/image-to-video", label: "Google Veo 3 (via fal)", group: "fal.ai", hint: "Flow-style cinematic" },
  { id: "fal-ai/luma-dream-machine/image-to-video", label: "Luma Dream Machine", group: "fal.ai", hint: "Cinematic, smooth camera" },
  { id: "stability-ai/stable-video-diffusion", label: "Stable Video Diffusion", group: "Replicate", hint: "Fast, smooth motion" },
  { id: "lightricks/ltx-video", label: "LTX Video", group: "Replicate", hint: "High quality, efficient" },
  { id: "chenxwh/cogvideox", label: "CogVideoX (Replicate)", group: "Replicate", hint: "Open-source, expressive" },
  { id: "camenduru/liveportrait", label: "LivePortrait", group: "Replicate", hint: "Face animation (portraits)" },
  { id: "veo", label: "Google Veo (Gemini pool)", group: "Google Veo", hint: "Cinematic, Google-quality" },
];
const MODEL_GROUPS = ["Auto", "Free", "fal.ai", "Replicate", "Google Veo"];

const VOICE_OPTIONS = [
  { id: "g-kore", label: "Google Kore — firm & confident", google: true },
  { id: "g-puck", label: "Google Puck — upbeat & energetic", google: true },
  { id: "g-charon", label: "Google Charon — deep & informative", google: true },
  { id: "g-leda", label: "Google Leda — youthful & warm", google: true },
  { id: "g-zephyr", label: "Google Zephyr — bright & airy", google: true },
  { id: "g-fenrir", label: "Google Fenrir — excitable & bold", google: true },
  { id: "g-aoede", label: "Google Aoede — breezy & light", google: true },
  { id: "g-orus", label: "Google Orus — authoritative", google: true },
  { id: "tongtong", label: "Tongtong — warm", google: false },
  { id: "chuichui", label: "Chuichui — lively", google: false },
  { id: "xiaochen", label: "Xiaochen — professional", google: false },
  { id: "jam", label: "Jam — British", google: false },
  { id: "kazi", label: "Kazi — clear", google: false },
  { id: "douji", label: "Douji — smooth", google: false },
  { id: "luodo", label: "Luodo — expressive", google: false },
];

const AD_TEMPLATES = [
  { id: "ugc_ad", label: "UGC Ad", desc: "Authentic creator-style ad that converts" },
  { id: "product_showcase", label: "Product Showcase", desc: "Premium brand-style feature reel" },
  { id: "cinematic_reel", label: "Cinematic Reel", desc: "Dramatic storytelling with bold cuts" },
  { id: "testimonial", label: "Testimonial", desc: "First-person success story" },
  { id: "fashion", label: "Fashion Lookbook", desc: "Style-forward outfit reel" },
  { id: "food", label: "Food Promo", desc: "Mouth-watering sensory promo" },
  { id: "tech", label: "Tech Unboxing", desc: "Spec-driven tech review energy" },
];

function fmtDur(total: number) {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}m ${s ? `${s}s` : ""}`.trim() : `${total}s`;
}

export function Studio() {
  const { profile, subscription, user, setView } = useApp();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState<CreateMode>("ai");

  // brief (AI pipeline)
  const [topic, setTopic] = useState("");
  const [language, setLanguage] = useState(profile?.language || "English");
  const [duration, setDuration] = useState(profile?.duration || 45);
  const [tone, setTone] = useState(profile?.scriptStyle || "educational");
  const [voice, setVoice] = useState(profile?.voiceId || "g-kore");
  const [style, setStyle] = useState(profile?.visualStyle || "cinematic");
  const [useResearch, setUseResearch] = useState(true);

  // custom script
  const [scriptTitle, setScriptTitle] = useState("");
  const [scriptText, setScriptText] = useState("");

  // image → ad
  const [adImage, setAdImage] = useState<File | null>(null);
  const [adImagePreview, setAdImagePreview] = useState<string | null>(null);
  const [adTemplate, setAdTemplate] = useState("ugc_ad");
  const [adProduct, setAdProduct] = useState("");
  const [adNotes, setAdNotes] = useState("");
  const [adDuration, setAdDuration] = useState(30);
  const sceneUploadRef = useRef<HTMLInputElement | null>(null);
  const [uploadingScene, setUploadingScene] = useState<number | null>(null);

  // image-to-video (influencer-style)
  const [itvImage, setItvImage] = useState<string | null>(null); // data URI
  const [itvPrompt, setItvPrompt] = useState("");
  const [itvNarration, setItvNarration] = useState("");
  const [itvDuration, setItvDuration] = useState(10);
  const [itvCaptions, setItvCaptions] = useState(true);
  const itvFileRef = useRef<HTMLInputElement | null>(null);

  // text-to-video (one-shot): paste script -> pick a video model -> finished video
  const [ttvText, setTtvText] = useState("");
  const [ttvTitle, setTtvTitle] = useState("");
  const [ttvModel, setTtvModel] = useState("auto");
  const [ttvDuration, setTtvDuration] = useState(45);
  const [ttvVoice, setTtvVoice] = useState(profile?.voiceId || "g-kore");
  const [ttvStyle, setTtvStyle] = useState(profile?.visualStyle || "cinematic");
  const [ttvPreparing, setTtvPreparing] = useState(false);

  // render motion mode: "fast" = cinematic zoom-pan (~30-60s) | "cinematic" = real AI video motion (slow)
  const [motionMode, setMotionMode] = useState<"fast" | "cinematic">("fast");
  // burn captions (subtitles) into the video — toggle on/off
  const [captions, setCaptions] = useState(true);
  // visual style for scene images
  const [renderStyle, setRenderStyle] = useState("cinematic");
  // output aspect ratio — sent to the render route so the pipeline can scale
  // the final MP4 to the requested dimensions (9:16 / 16:9 / 1:1 / 4:5)
  const [aspectRatio, setAspectRatio] = useState<"9:16" | "16:9" | "1:1" | "4:5">("9:16");
  // multi-platform publish selection (Step 6)
  const [pubYouTube, setPubYouTube] = useState(true);
  const [pubInstagram, setPubInstagram] = useState(false);

  // pipeline artifacts
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [idea, setIdea] = useState<Idea | null>(null);
  const [script, setScript] = useState<ScriptT | null>(null);
  const [voiceover, setVoiceover] = useState<VoiceoverT | null>(null);
  const [assets, setAssets] = useState<AssetT[]>([]);
  const [visualJob, setVisualJob] = useState<VisualJobT | null>(null);
  const [video, setVideo] = useState<VideoT | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // resume bookkeeping — ensures the session is rehydrated exactly once and the
  // save effect doesn't overwrite it with empty state before rehydration finishes.
  const resumedRef = useRef(false);
  const readyRef = useRef(false);
  const [resumedFrom, setResumedFrom] = useState<string | null>(null);

  /** Restart the render poll for a video (used by resume + the one-shot flows). */
  const startVideoPoll = useCallback((id: string) => {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      try {
        const cur = await api.get<{ video: VideoT }>(`/api/v1/videos/${id}`);
        setVideo(cur.video);
        // DRAFT exits the poll too: a DRAFT video has no live render job (it was
        // healed/reset) — keep the UI unblocked so the user can re-render.
        if (!["RENDERING", "QUALITY_CHECK"].includes(cur.video.status)) {
          if (pollRef.current) clearInterval(pollRef.current);
          pollRef.current = null;
          setBusy(null);
          if (["READY", "APPROVED", "PENDING_APPROVAL"].includes(cur.video.status)) setStep(6);
        }
      } catch {
        /* transient poll error — keep polling */
      }
    }, 3000);
  }, []);

  /** Restart the visual-generation poll for a script (used by resume). */
  const startVisualPoll = useCallback((scriptId: string) => {
    if (pollRef.current) clearInterval(pollRef.current);
    let polls = 0;
    pollRef.current = setInterval(async () => {
      try {
        const s = await api.get<{ job: VisualJobT | null; assets: AssetT[]; assetCount: number }>(
          `/api/v1/visuals/status?scriptId=${scriptId}`
        );
        setVisualJob(s.job);
        if (s.assets.length) setAssets(s.assets);
        polls++;
        if (s.job && (s.job.status === "DONE" || s.job.status === "FAILED")) {
          if (pollRef.current) clearInterval(pollRef.current);
          pollRef.current = null;
          setBusy(null);
          if (s.job.status === "DONE") setStep(5);
        } else if (polls > 360) {
          if (pollRef.current) clearInterval(pollRef.current);
          pollRef.current = null;
          setBusy(null);
        }
      } catch {
        /* keep polling */
      }
    }, 2500);
  }, []);

  // render credit estimate (Step 5) — fetched when the user lands on the Render
  // step or when the voiceover duration changes. Display-only; the actual
  // charge happens on POST /api/v1/videos/[id]/render.
  const [usageCredits, setUsageCredits] = useState<number | null>(null);
  const [estimate, setEstimate] = useState<{ duration: number; creditsRequired: number; formula: string } | null>(null);
  const [estimateLoading, setEstimateLoading] = useState(false);

  // Total expected render duration in seconds. Prefers the actual voiceover
  // duration (most accurate), then the script target, then the brief duration.
  const renderDuration = Math.max(
    5,
    Math.round(voiceover?.duration ?? script?.duration ?? duration ?? 30)
  );

  const watermark = subscription?.plan?.watermark ?? true;

  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  // ---- Resume an in-progress generation on mount (back / tab-switch / refresh) ----
  // The render + visual jobs keep running on the backend while the UI is gone;
  // this rehydrates the live status from the API and restarts the poll so the
  // user lands back on the exact step they left.
  useEffect(() => {
    if (resumedRef.current) return;
    resumedRef.current = true;
    const sess = loadStudioSession();
    if (!sess) {
      readyRef.current = true;
      return;
    }
    // restore lightweight form fields immediately (synchronous)
    if (sess.mode) setMode(sess.mode);
    if (sess.topic) setTopic(sess.topic);
    if (sess.language) setLanguage(sess.language);
    if (sess.tone) setTone(sess.tone);
    if (sess.voice) setVoice(sess.voice);
    if (sess.style) setStyle(sess.style);
    if (sess.duration) setDuration(sess.duration);
    if (sess.ttv) {
      setTtvText(sess.ttv.text);
      setTtvTitle(sess.ttv.title);
      setTtvModel(sess.ttv.model);
      setTtvVoice(sess.ttv.voice);
      setTtvDuration(sess.ttv.duration);
      setTtvStyle(sess.ttv.style);
    }
    (async () => {
      try {
        // 1) active video render — the most important resume case
        if (sess.videoId) {
          try {
            const r = await api.get<{ video: VideoT }>(`/api/v1/videos/${sess.videoId}`);
            const v = r.video;
            setVideo(v);
            // RENDERING / QUALITY_CHECK → resume the render poll. DRAFT falls
            // through to script resume: a DRAFT video has no live render job,
            // so polling it would spin forever (e.g. after admin media reset).
            if (["RENDERING", "QUALITY_CHECK"].includes(v.status)) {
              setStep(5);
              setBusy("render");
              setResumedFrom(v.title || "your video");
              startVideoPoll(sess.videoId);
              return;
            }
            if (["READY", "APPROVED", "PENDING_APPROVAL"].includes(v.status)) {
              setStep(6);
              setResumedFrom(v.title || "your video");
              if (v.scriptId) {
                try {
                  const s = await api.get<{ script: ScriptT }>(`/api/v1/scripts/${v.scriptId}`);
                  setScript(s.script);
                } catch { /* script gone */ }
              }
              return;
            }
            // DRAFT mid-pipeline → fall through to script resume
            if (v.scriptId) sess.scriptId = v.scriptId;
          } catch { /* video deleted — fall through */ }
        }
        // 2) visual job running / script staged
        if (sess.scriptId) {
          try {
            const s = await api.get<{ script: ScriptT }>(`/api/v1/scripts/${sess.scriptId}`);
            setScript(s.script);
            const vs = await api.get<{ job: VisualJobT | null; assets: AssetT[]; assetCount: number }>(
              `/api/v1/visuals/status?scriptId=${sess.scriptId}`
            );
            setAssets(vs.assets);
            setVisualJob(vs.job);
            const running = vs.job && ["RUNNING", "QUEUED", "STARTED", "PENDING"].includes(vs.job.status);
            if (running) {
              setStep(4);
              setBusy("visuals");
              setResumedFrom(s.script.topic || "your script");
              startVisualPoll(sess.scriptId);
              return;
            }
            if (vs.assets.length > 0) {
              setStep(5);
              setResumedFrom(s.script.topic || "your script");
              return;
            }
            setStep(3);
            setResumedFrom(s.script.topic || "your script");
            return;
          } catch { /* script deleted — fall through */ }
        }
        // 3) idea only
        if (sess.ideaId) {
          try {
            const d = await api.get<{ idea: Idea }>(`/api/v1/ideas/${sess.ideaId}`);
            setIdea(d.idea);
            setStep(2);
            setResumedFrom(d.idea.topic || "your idea");
            return;
          } catch { /* idea deleted */ }
        }
        // 4) nothing concrete to fetch — just restore the step/mode
        if (sess.step && sess.step > 0) setStep(sess.step);
      } finally {
        readyRef.current = true;
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Persist the in-progress session (after resume finishes) ----
  useEffect(() => {
    if (!readyRef.current) return; // don't clobber the session before rehydration
    if (!video && !script && !idea && step <= 0 && !ttvText) return; // nothing worth resuming
    saveStudioSession({
      ts: Date.now(),
      mode,
      step,
      busy,
      videoId: video?.id,
      scriptId: script?.id,
      ideaId: idea?.id,
      topic,
      language,
      tone,
      voice,
      style,
      duration,
      ttv: { text: ttvText, title: ttvTitle, model: ttvModel, voice: ttvVoice, duration: ttvDuration, style: ttvStyle },
    });
  }, [mode, step, busy, video, script, idea, topic, language, tone, voice, style, duration, ttvText, ttvTitle, ttvModel, ttvVoice, ttvDuration, ttvStyle]);

  // ---- Restart the poll when the tab regains focus ----
  // Pick up a topic handed off from the Channels dashboard ("Use this idea" —
  // channel analysis). Read once on mount, then clear the slot so a later
  // navigation to Studio doesn't re-overwrite an in-progress brief.
  useEffect(() => {
    try {
      const raw = localStorage.getItem("sp_studio_topic");
      if (!raw) return;
      const parsed = JSON.parse(raw) as { topic?: string; hook?: string; angle?: string; duration?: number };
      if (parsed.topic) {
        setTopic(parsed.topic);
        if (parsed.duration) setDuration(parsed.duration);
        setMode("ai");
        setStep(0);
        toast.success(`Loaded "${parsed.topic.slice(0, 40)}${parsed.topic.length > 40 ? "…" : ""}" — click Generate to script it`);
      }
      localStorage.removeItem("sp_studio_topic");
    } catch { /* private mode / bad JSON */ }
  }, []);

  // Browsers throttle setInterval in background tabs, so a render poll can stall
  // while the user is away. On focus, if the video is still rendering but no poll
  // is running, restart it so progress keeps updating live.
  useEffect(() => {
    const onFocus = () => {
      // DRAFT is not a rendering state — no live job exists; don't restart the poll.
      if (video && ["RENDERING", "QUALITY_CHECK"].includes(video.status) && !pollRef.current) {
        startVideoPoll(video.id);
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") onFocus();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [video, startVideoPoll]);

  useEffect(() => {
    if (!adImage) {
      setAdImagePreview(null);
      return;
    }
    const url = URL.createObjectURL(adImage);
    setAdImagePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [adImage]);

  // Fetch the user's current credit balance + the render cost estimate for the
  // current voiceover duration when the user reaches the Render step. Re-fetches
  // whenever the duration changes (e.g. after regenerating the voiceover).
  // Admins skip the fetch — they render for free (unlimited).
  useEffect(() => {
    if (step !== 5) return;
    if (user?.role === "ADMIN") {
      setUsageCredits(null);
      setEstimate(null);
      return;
    }
    let cancelled = false;
    setEstimateLoading(true);
    Promise.all([
      api.get<{ credits: { balance: number } }>("/api/v1/usage"),
      api.get<{ duration: number; creditsRequired: number; formula: string }>(
        `/api/v1/usage/render-estimate?duration=${renderDuration}`
      ),
    ])
      .then(([u, e]) => {
        if (cancelled) return;
        setUsageCredits(u.credits.balance);
        setEstimate(e);
      })
      .catch(() => {
        if (cancelled) return;
        setUsageCredits(null);
        setEstimate(null);
      })
      .finally(() => {
        if (!cancelled) setEstimateLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [step, renderDuration, user?.role]);

  /** Discard the current in-progress generation and start fresh. */
  function resetStudio() {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = null;
    setVideo(null);
    setScript(null);
    setIdea(null);
    setVoiceover(null);
    setAssets([]);
    setVisualJob(null);
    setStep(0);
    setBusy(null);
    setMode("ai");
    setResumedFrom(null);
    setTtvPreparing(false);
    setTtvText("");
    setTtvTitle("");
    clearStudioSession();
    toast("Started a new video");
  }

  const generateIdeas = useCallback(async () => {
    setBusy("ideas");
    try {
      const d = await api.post<{ ideas: Idea[] }>("/api/v1/ideas/generate", {
        topic: topic || undefined, language, count: 3, research: useResearch,
      });
      setIdeas(d.ideas);
      setStep(1);
      toast.success(`${d.ideas.length} ideas generated`);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  }, [topic, language, useResearch]);

  async function pickIdea(i: Idea) {
    setIdea(i);
    setBusy("script");
    try {
      const d = await api.post<{ script: ScriptT }>("/api/v1/scripts/generate", {
        ideaId: i.id, language, tone, duration: i.duration || duration,
      });
      setScript(d.script);
      setStep(2);
      toast.success("Script ready — review and edit below");
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  }

  /** MY OWN SCRIPT → structured pipeline script */
  async function submitCustomScript() {
    if (scriptText.trim().length < 30) {
      toast.error("Paste at least a few sentences of your script");
      return;
    }
    setBusy("custom-script");
    try {
      const d = await api.post<{ script: ScriptT }>("/api/v1/scripts/custom", {
        title: scriptTitle.trim() || undefined,
        scriptText: scriptText.trim(),
        language,
        tone,
      });
      setScript(d.script);
      setStep(2);
      toast.success(`Your script structured into ${d.script.scenes.length} scenes`);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  }

  /** IMAGE → PROFESSIONAL AD VIDEO */
  async function submitImageAd() {
    if (!adImage) {
      toast.error("Upload your product/person image first");
      return;
    }
    if (adProduct.trim().length < 2) {
      toast.error("Enter the product or brand name");
      return;
    }
    setBusy("ad");
    try {
      const form = new FormData();
      form.append("image", adImage);
      form.append("template", adTemplate);
      form.append("productName", adProduct.trim());
      form.append("notes", adNotes.trim());
      form.append("language", language);
      form.append("voice", voice);
      form.append("duration", String(adDuration));
      const d = await api.post<{ video: VideoT }>("/api/v1/videos/image-ad", form);
      setVideo(d.video);
      toast.success("Ad created — rendering started");
      // queue the render immediately
      await api.post(`/api/v1/videos/${d.video.id}/render`);
      setStep(5);
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = setInterval(async () => {
        try {
          const cur = await api.get<{ video: VideoT }>(`/api/v1/videos/${d.video.id}`);
          setVideo(cur.video);
          if (!["RENDERING", "DRAFT", "QUALITY_CHECK"].includes(cur.video.status)) {
            if (pollRef.current) clearInterval(pollRef.current);
            setBusy(null);
            setStep(6);
          }
        } catch {
          /* keep polling */
        }
      }, 3000);
    } catch (e) {
      toastError(e);
      setBusy(null);
    }
  }

  /** upload the user's own image for one scene (replaces the generated visual) */
  async function uploadSceneImage(sceneNumber: number, file: File) {
    if (!script) return;
    setUploadingScene(sceneNumber);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("scriptId", script.id);
      form.append("sceneNumber", String(sceneNumber));
      await api.post("/api/v1/assets/upload", form);
      const s = await api.get<{ assets: AssetT[] }>(`/api/v1/visuals/status?scriptId=${script.id}`);
      if (s.assets?.length) setAssets(s.assets);
      toast.success(`Scene ${sceneNumber} now uses your image`);
    } catch (e) {
      toastError(e);
    } finally {
      setUploadingScene(null);
      if (sceneUploadRef.current) sceneUploadRef.current.value = "";
    }
  }

  async function approveScript() {
    if (!script) return;
    setBusy("approve-script");
    try {
      await api.patch(`/api/v1/scripts/${script.id}`, { status: "APPROVED" });
      setStep(3);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  }

  async function regenerateScript() {
    if (!script) return;
    setBusy("regen-script");
    try {
      const d = await api.post<{ script: ScriptT }>(`/api/v1/scripts/${script.id}/regenerate`, {});
      setScript(d.script);
      toast.success("New script version generated");
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  }

  async function generateVoice() {
    if (!script) return;
    setBusy("voice");
    try {
      const d = await api.post<{ voiceover: VoiceoverT }>("/api/v1/voice/generate", { scriptId: script.id, voice });
      setVoiceover(d.voiceover);
      setStep(4);
      toast.success(`Voiceover ready (${Math.round(d.voiceover.duration)}s)`);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  }

  async function generateVisuals() {
    if (!script) return;
    setBusy("visuals");
    setVisualJob(null);
    try {
      // async job — image generation runs in the background; we poll for progress
      const d = await api.post<{ jobId: string; totalScenes: number }>("/api/v1/visuals/generate", {
        scriptId: script.id, style,
      });
      toast.success(`Visual generation started (${d.totalScenes} scenes)`);
      let polls = 0;
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = setInterval(async () => {
        try {
          const s = await api.get<{ job: VisualJobT | null; assets: AssetT[]; assetCount: number }>(
            `/api/v1/visuals/status?scriptId=${script.id}`
          );
          setVisualJob(s.job);
          if (s.assets.length) setAssets(s.assets);
          polls++;
          if (s.job && (s.job.status === "DONE" || s.job.status === "FAILED")) {
            if (pollRef.current) clearInterval(pollRef.current);
            pollRef.current = null;
            setBusy(null);
            if (s.job.status === "DONE") {
              const failed = s.job.failedCount ? ` · ${s.job.failedCount} failed (retriable)` : "";
              toast.success(`${s.job.createdCount} scene visuals ready${failed}`);
            } else {
              toast.error(s.job.error || "Visual generation failed");
            }
          } else if (polls > 360) {
            // hard stop after ~15 min (long videos generate many scenes)
            if (pollRef.current) clearInterval(pollRef.current);
            pollRef.current = null;
            setBusy(null);
            toast.error("Visual generation timed out — try again");
          }
        } catch {
          /* transient poll errors — keep polling */
        }
      }, 2500);
    } catch (e) {
      toastError(e);
      setBusy(null);
    }
  }

  /** TEXT → VIDEO (one-shot): paste text + pick model → finished video in one click. */
  async function runTextToVideo() {
    if (ttvText.trim().length < 30) {
      toast.error("Paste at least a few sentences of your text/script");
      return;
    }
    setBusy("ttv");
    setTtvPreparing(true);
    setVideo(null);
    try {
      const d = await api.post<{ video: VideoT }>("/api/v1/videos/text-to-video", {
        scriptText: ttvText.trim(),
        title: ttvTitle.trim() || undefined,
        language,
        tone,
        voice: ttvVoice,
        duration: ttvDuration,
        model: ttvModel,
        style: ttvStyle,
      });
      const v = d.video;
      setVideo(v);
      setTtvPreparing(false);
      // queue the render with the user-selected model
      await api.post(`/api/v1/videos/${v.id}/render`, {
        model: ttvModel,
        motionMode: ttvModel === "auto" ? "fast" : "cinematic",
        captions,
        style: ttvStyle,
        aspectRatio,
      });
      toast.success("Text → Video started — generating now");
      setStep(5);
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = setInterval(async () => {
        try {
          const cur = await api.get<{ video: VideoT }>(`/api/v1/videos/${v.id}`);
          setVideo(cur.video);
          if (!["RENDERING", "DRAFT", "QUALITY_CHECK"].includes(cur.video.status)) {
            if (pollRef.current) clearInterval(pollRef.current);
            setBusy(null);
            setStep(6);
          }
        } catch {
          /* keep polling */
        }
      }, 3000);
    } catch (e) {
      toastError(e);
      setTtvPreparing(false);
      setBusy(null);
    }
  }

  async function runImageToVideo() {
    if (!itvImage) { toast.error("Upload an image first"); return; }
    setBusy("itv");
    setVideo(null);
    try {
      const d = await api.post<{ videoId: string; videoUrl: string; thumbnailUrl: string; duration: number; engine: string }>("/api/v1/videos/image-to-video", {
        image: itvImage,
        prompt: itvPrompt || undefined,
        narration: itvNarration || undefined,
        voice,
        duration: itvDuration,
        captions: itvCaptions,
        title: itvPrompt?.slice(0, 60) || "Image to Video",
      });
      toast.success(`AI motion video ready (${d.engine}) — ${Math.round(d.duration)}s`);
      // poll for the final video
      let cur = await api.get<{ video: VideoT }>(`/api/v1/videos/${d.videoId}`);
      setVideo(cur.video);
      setStep(5);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  }

  async function createAndRender() {
    if (!script) return;
    setBusy("render");
    try {
      const channels = await api.get<{ channels: { id: string; channelTitle: string }[] }>("/api/v1/channels");
      const v = await api.post<{ video: VideoT }>("/api/v1/videos", {
        scriptId: script.id,
        channelId: channels.channels[0]?.id,
      });
      setVideo(v.video);
      await api.post(`/api/v1/videos/${v.video.id}/render`, { motionMode, captions, style: renderStyle, aspectRatio });
      // poll progress
      pollRef.current = setInterval(async () => {
        const cur = await api.get<{ video: VideoT }>(`/api/v1/videos/${v.video.id}`);
        setVideo(cur.video);
        if (!["RENDERING", "DRAFT", "QUALITY_CHECK"].includes(cur.video.status)) {
          if (pollRef.current) clearInterval(pollRef.current);
          setBusy(null);
          setStep(6);
        }
      }, 3000);
    } catch (e) {
      toastError(e);
      setBusy(null);
    }
  }

  async function approveVideo() {
    if (!video) return;
    setBusy("approve-video");
    try {
      await api.patch(`/api/v1/videos/${video.id}`, { status: "APPROVED" });
      setVideo({ ...video, status: "APPROVED" });
      toast.success("Video approved — ready to publish");
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  }

  async function publishNow() {
    if (!video) return;
    // Derive platform from checkboxes: both | youtube | instagram
    const platform: "youtube" | "instagram" | "both" =
      pubYouTube && pubInstagram ? "both" : pubInstagram ? "instagram" : "youtube";
    if (!pubYouTube && !pubInstagram) {
      toast.error("Pick at least one publishing destination");
      return;
    }
    setBusy("publish");
    try {
      await api.post("/api/v1/publishing/upload", { videoId: video.id, platform });
      const label = platform === "both" ? "YouTube + Instagram" : platform === "instagram" ? "Instagram" : "YouTube";
      toast.success(`Upload queued — the worker will publish to ${label} shortly`);
      setBusy(null);
    } catch (e) {
      toastError(e);
      setBusy(null);
    }
  }

  async function scheduleVideo() {
    if (!video) return;
    const platform: "youtube" | "instagram" | "both" =
      pubYouTube && pubInstagram ? "both" : pubInstagram ? "instagram" : "youtube";
    if (!pubYouTube && !pubInstagram) {
      toast.error("Pick at least one publishing destination");
      return;
    }
    const when = new Date(Date.now() + 3600000);
    setBusy("schedule");
    try {
      await api.post("/api/v1/publishing/upload", { videoId: video.id, scheduledAt: when.toISOString(), platform });
      toast.success(`Scheduled for ${when.toLocaleString()}`);
      setBusy(null);
    } catch (e) {
      toastError(e);
      setBusy(null);
    }
  }

  function downloadVideo() {
    if (!video) return;
    window.open(`/api/v1/videos/${video.id}/download`, "_blank");
  }

  function startAnother() {
    setMode("ai");
    setTopic("");
    setScriptTitle("");
    setScriptText("");
    setAdImage(null);
    setAdProduct("");
    setAdNotes("");
    setIdeas([]);
    setIdea(null);
    setScript(null);
    setVoiceover(null);
    setAssets([]);
    setVisualJob(null);
    setVideo(null);
    setStep(0);
  }

  const canNext = (s: number) => {
    if (s === 0) return ideas.length > 0;
    if (s === 1) return Boolean(script);
    if (s === 2) return Boolean(script);
    if (s === 3) return Boolean(voiceover);
    if (s === 4) return assets.length > 0;
    if (s === 5) return video && video.status === "PENDING_APPROVAL";
    return false;
  };

  const scenesEstimate = Math.max(3, Math.min(40, Math.round(duration / 8)));

  return (
    <div>
      <SectionHeader
        title="AI Studio"
        description="From brief to publish-ready video — AI pipeline, your own script, or one-image ads."
      />

      {/* Resume banner — shown when an in-progress generation was rehydrated */}
      {resumedFrom && step > 0 && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
          <span className="flex min-w-0 items-center gap-2">
            <RefreshCw className="h-4 w-4 shrink-0 text-primary" />
            <span className="truncate">
              Resumed in-progress: <strong className="text-primary">{resumedFrom}</strong>
            </span>
          </span>
          <button
            type="button"
            onClick={resetStudio}
            className="shrink-0 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
          >
            Start new
          </button>
        </div>
      )}

      {/* Stepper */}
      <div className="mb-6 flex items-center gap-1 overflow-x-auto pb-2">
        {STEPS.map((s, idx) => (
          <div key={s.id} className="flex items-center">
            <button
              onClick={() => canNext(s.id) && setStep(s.id)}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors",
                step === s.id
                  ? "border-primary bg-primary/15 font-medium text-primary"
                  : s.id < step
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                    : "border-border text-muted-foreground"
              )}
            >
              {s.id < step ? <Check className="h-3.5 w-3.5" /> : <s.icon className="h-3.5 w-3.5" />}
              {s.label}
            </button>
            {idx < STEPS.length - 1 && <div className="mx-1 h-px w-4 shrink-0 bg-border" />}
          </div>
        ))}
      </div>

      {/* STEP 0: brief */}
      {step === 0 && (
        <div className="space-y-4">
          {/* creation mode picker */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[
              { id: "ttv", icon: Zap, title: "Text → Video (One-Shot)", desc: "Paste any text → finished video in one click", badge: "NEW" },
              { id: "ai", icon: Sparkles, title: "AI Pipeline", desc: "Ideas → script → voice → visuals → render" },
              { id: "custom", icon: PenLine, title: "My Own Script", desc: "Paste your script — we structure & produce it" },
              { id: "ad", icon: ShoppingBag, title: "Image → Ad Video", desc: "One photo → professional UGC-style ad" },
              { id: "itv", icon: Clapperboard, title: "Image → Video (AI Motion)", desc: "Upload photo → real AI animated video" },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMode(m.id as CreateMode)}
                className={cn(
                  "relative rounded-xl border p-4 text-left transition-colors",
                  mode === m.id ? "border-primary bg-primary/10" : "border-border/60 hover:border-primary/40"
                )}
              >
                {(m as { badge?: string }).badge && (
                  <span className="absolute right-2 top-2 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-400">
                    {(m as { badge?: string }).badge}
                  </span>
                )}
                <m.icon className={cn("mb-2 h-5 w-5", mode === m.id ? "text-primary" : "text-muted-foreground")} />
                <p className="text-sm font-semibold">{m.title}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{m.desc}</p>
              </button>
            ))}
          </div>

          {mode === "ai" && (
            <Card className="border-border/60">
              <CardContent className="p-6">
                <div className="grid gap-5 lg:grid-cols-2">
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="topic">Topic or brief (optional)</Label>
                      <Textarea
                        id="topic" value={topic} onChange={(e) => setTopic(e.target.value)}
                        placeholder="e.g. The engineering behind NASA's newest Mars mission"
                        className="min-h-24"
                      />
                      <p className="text-xs text-muted-foreground">Leave empty to generate trend-aware ideas from your niche ({profile?.niche || "set in onboarding"}).</p>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label>Language</Label>
                        <Select value={language} onValueChange={setLanguage}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {["English", "Hindi", "Spanish", "Portuguese", "German", "French", "Arabic", "Indonesian"].map((l) => (
                              <SelectItem key={l} value={l}>{l}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label>Script tone</Label>
                        <Select value={tone} onValueChange={setTone}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="educational">Educational</SelectItem>
                            <SelectItem value="storytelling">Storytelling</SelectItem>
                            <SelectItem value="commentary">Commentary</SelectItem>
                            <SelectItem value="entertainment">Entertainment</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label>Duration: {fmtDur(duration)}</Label>
                        <Input type="range" min={15} max={300} step={5} value={duration} onChange={(e) => setDuration(parseInt(e.target.value))} className="p-0" />
                        <div className="flex flex-wrap gap-1">
                          {[30, 60, 120, 180, 300].map((d) => (
                            <button
                              key={d}
                              type="button"
                              onClick={() => setDuration(d)}
                              className={`rounded-md border px-2 py-0.5 text-xs transition-colors ${duration === d ? "border-primary bg-primary/10 text-primary" : "border-border/60 hover:bg-accent/50"}`}
                            >
                              {fmtDur(d)}
                            </button>
                          ))}
                        </div>
                        <p className="text-xs text-muted-foreground">≈ {scenesEstimate} scenes · long videos up to 5 min</p>
                      </div>
                      <div className="space-y-2">
                        <Label>Voice</Label>
                        <Select value={voice} onValueChange={setVoice}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {VOICE_OPTIONS.map((v) => (
                              <SelectItem key={v.id} value={v.id}>
                                <span className="flex items-center gap-1.5">
                                  {v.google && <span className="rounded bg-primary/15 px-1 text-[10px] font-semibold text-primary">G</span>}
                                  {v.label}
                                </span>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label>Aspect ratio</Label>
                      <div className="grid grid-cols-4 gap-2">
                        {([
                          { id: "9:16", label: "9:16", hint: "Reels / Shorts" },
                          { id: "16:9", label: "16:9", hint: "YouTube long" },
                          { id: "1:1", label: "1:1", hint: "IG feed" },
                          { id: "4:5", label: "4:5", hint: "IG portrait" },
                        ] as const).map((ar) => (
                          <button
                            key={ar.id} type="button" onClick={() => setAspectRatio(ar.id)}
                            className={cn(
                              "flex flex-col items-center rounded-lg border p-2 text-xs transition-colors",
                              aspectRatio === ar.id ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-accent/50"
                            )}
                          >
                            <span className="text-sm font-semibold">{ar.label}</span>
                            <span className="mt-0.5 text-[10px]">{ar.hint}</span>
                          </button>
                        ))}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Output frame size for the final render. Vertical 9:16 is the default for Shorts/Reels.
                      </p>
                    </div>
                    <div className="space-y-2">
                      <Label>Visual style</Label>
                      <div className="grid grid-cols-4 gap-2">
                        {["cinematic", "cartoon", "realistic", "minimalist"].map((s) => (
                          <button
                            key={s} type="button" onClick={() => setStyle(s)}
                            className={cn(
                              "rounded-lg border p-2 text-xs capitalize transition-colors",
                              style === s ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"
                            )}
                          >
                            {s}
                          </button>
                        ))}
                      </div>
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 text-sm">
                      <input type="checkbox" checked={useResearch} onChange={(e) => setUseResearch(e.target.checked)} className="h-4 w-4 accent-[var(--primary)]" />
                      Ground ideas in web research (adds source references)
                    </label>
                    <Button onClick={generateIdeas} disabled={busy === "ideas"} className="w-full sm:w-auto">
                      {busy === "ideas" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Lightbulb className="mr-2 h-4 w-4" />}
                      Generate ideas {busy === "ideas" ? "(researching…)" : ""}
                    </Button>
                  </div>
                  <div className="rounded-xl border border-dashed border-border/60 bg-card/40 p-6 text-sm text-muted-foreground">
                    <Wand2 className="mb-3 h-6 w-6 text-primary" />
                    <p className="font-medium text-foreground">How the pipeline works</p>
                    <ol className="mt-3 space-y-2">
                      <li>1. <b className="text-foreground">Idea</b> — AI researches your niche and proposes topics with hooks.</li>
                      <li>2. <b className="text-foreground">Script</b> — scene-level narration, visual prompts, motion and captions. Long videos are written in parallel chapters.</li>
                      <li>3. <b className="text-foreground">Voice</b> — Google Gemini voices or free neural TTS, per scene + master track.</li>
                      <li>4. <b className="text-foreground">Visuals</b> — a vertical AI image per scene (or upload your own).</li>
                      <li>5. <b className="text-foreground">Render</b> — real 1080×1920 MP4 with synced audio, captions and Flow-style AI motion.</li>
                      <li>6. <b className="text-foreground">Publish</b> — approve, then upload or schedule to YouTube.</li>
                    </ol>
                    {watermark && (
                      <p className="mt-4 rounded-lg bg-amber-500/10 p-2.5 text-xs text-amber-400">
                        Free trial plan: rendered videos carry a small watermark. Upgrade to remove it.
                      </p>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {mode === "custom" && (
            <Card className="border-border/60">
              <CardContent className="p-6">
                <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="script-title">Video title (optional)</Label>
                      <Input id="script-title" value={scriptTitle} onChange={(e) => setScriptTitle(e.target.value)} placeholder="e.g. My morning routine that changed everything" />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="script-text">Your script</Label>
                      <Textarea
                        id="script-text" value={scriptText} onChange={(e) => setScriptText(e.target.value)}
                        placeholder={"Paste or write your full script here…\n\nSeparate scenes with blank lines, or just paste flowing text — we split it into scenes automatically while keeping your words."}
                        className="min-h-64 font-mono text-sm"
                      />
                      <p className="text-xs text-muted-foreground">
                        {scriptText.trim() ? `${scriptText.trim().split(/\s+/).length} words ≈ ${Math.max(1, Math.round(scriptText.trim().split(/\s+/).length / 2.5))}s of narration` : "Your narration is used exactly as written — only split into scenes."}
                      </p>
                    </div>
                    <Button onClick={submitCustomScript} disabled={busy === "custom-script"} className="w-full sm:w-auto">
                      {busy === "custom-script" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PenLine className="mr-2 h-4 w-4" />}
                      Structure my script & continue
                    </Button>
                  </div>
                  <div className="rounded-xl border border-dashed border-border/60 bg-card/40 p-6 text-sm text-muted-foreground">
                    <PenLine className="mb-3 h-6 w-6 text-primary" />
                    <p className="font-medium text-foreground">What happens next</p>
                    <ol className="mt-3 space-y-2">
                      <li>1. Your text is split into scene-sized narration chunks (your wording is kept).</li>
                      <li>2. Each scene gets an AI visual prompt + cinematic motion direction.</li>
                      <li>3. Continue through Voice → Visuals → Render as usual.</li>
                    </ol>
                    <p className="mt-4 text-xs">Tip: works great for storytelling, listicles, dialogue scripts and course content. Hindi &amp; Roman Urdu/Hindi supported.</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {mode === "ttv" && (
            <Card className="border-border/60">
              <CardContent className="p-6">
                {ttvPreparing ? (
                  <div className="rounded-xl border border-primary/30 bg-gradient-to-br from-primary/5 via-card to-card p-6 text-center">
                    <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" />
                    <h3 className="mt-3 text-sm font-semibold">Building your video</h3>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Structuring script → generating voiceover → painting scene visuals. This takes 1-3 minutes; the final render starts right after.
                    </p>
                  </div>
                ) : (
                  <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Label htmlFor="ttv-title">Video title (optional)</Label>
                        <Input id="ttv-title" value={ttvTitle} onChange={(e) => setTtvTitle(e.target.value)} placeholder="e.g. 5 productivity rules that actually work" />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="ttv-text">Your text / script</Label>
                        <Textarea
                          id="ttv-text" value={ttvText} onChange={(e) => setTtvText(e.target.value)}
                          placeholder={"Paste any text — a blog post, a tweet thread, a rough script, or just a topic. We split it into scenes, narrate it, paint a visual per scene and render a finished vertical video in one click.\n\nNo step-by-step needed — just paste and Generate."}
                          className="min-h-48 font-mono text-sm"
                        />
                        <p className="text-xs text-muted-foreground">
                          {ttvText.trim() ? `${ttvText.trim().split(/\s+/).length} words ≈ ${Math.max(1, Math.round(ttvText.trim().split(/\s+/).length / 2.5))}s of narration` : "Anything goes — narration, a topic, bullet points. We do the rest."}
                        </p>
                      </div>
                      <Button onClick={runTextToVideo} disabled={busy === "ttv" || ttvText.trim().length < 30} className="w-full sm:w-auto">
                        {busy === "ttv" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Zap className="mr-2 h-4 w-4" />}
                        {busy === "ttv" ? "Generating video…" : "Generate video (one click)"}
                      </Button>
                    </div>
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Label>AI video model</Label>
                        <Select value={ttvModel} onValueChange={setTtvModel}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {VIDEO_MODELS.map((m) => (
                              <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground">{VIDEO_MODELS.find((m) => m.id === ttvModel)?.hint ?? ""}</p>
                      </div>
                      <div className="space-y-2">
                        <Label>Voice</Label>
                        <Select value={ttvVoice} onValueChange={setTtvVoice}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {VOICE_OPTIONS.map((v) => (
                              <SelectItem key={v.id} value={v.id}>
                                <span className="flex items-center gap-1.5">
                                  {v.google && <span className="rounded bg-primary/15 px-1 text-[10px] font-semibold text-primary">G</span>}
                                  {v.label}
                                </span>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label>Duration: {fmtDur(ttvDuration)}</Label>
                        <Input type="range" min={15} max={300} step={5} value={ttvDuration} onChange={(e) => setTtvDuration(parseInt(e.target.value))} className="p-0" />
                      </div>
                      <div className="space-y-2">
                        <Label>Visual style</Label>
                        <div className="grid grid-cols-4 gap-2">
                          {["cinematic", "cartoon", "realistic", "minimalist"].map((s) => (
                            <button key={s} type="button" onClick={() => setTtvStyle(s)}
                              className={cn("rounded-lg border p-2 text-xs capitalize transition-colors", ttvStyle === s ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-accent/50")}>{s}</button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {mode === "itv" && (
            <Card className="border-border/60">
              <CardContent className="p-6">
                <div className="grid gap-5 lg:grid-cols-[1fr_1.2fr]">
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label>Upload image</Label>
                      <div
                        onClick={() => itvFileRef.current?.click()}
                        className="flex aspect-[9/16] cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-border/60 p-6 text-center transition-colors hover:border-primary/50 hover:bg-accent/30"
                      >
                        {itvImage ? (
                          <img src={itvImage} alt="upload" className="h-full w-full rounded-lg object-cover" />
                        ) : (
                          <>
                            <UploadCloud className="mb-2 h-8 w-8 text-muted-foreground" />
                            <p className="text-sm font-medium">Click to upload</p>
                            <p className="mt-1 text-xs text-muted-foreground">PNG / JPG / WEBP — vertical 9:16 works best</p>
                          </>
                        )}
                        <input
                          ref={itvFileRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            const reader = new FileReader();
                            reader.onload = () => setItvImage(reader.result as string);
                            reader.readAsDataURL(f);
                          }}
                        />
                      </div>
                      {itvImage && (
                        <Button variant="ghost" size="sm" onClick={() => setItvImage(null)}>Remove image</Button>
                      )}
                    </div>
                  </div>
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label>Motion prompt (what should happen)</Label>
                      <Textarea
                        value={itvPrompt}
                        onChange={(e) => setItvPrompt(e.target.value)}
                        placeholder="e.g. the woman smiles and waves at the camera, gentle breeze in her hair, slow cinematic push-in, natural breathing"
                        rows={3}
                      />
                      <p className="text-xs text-muted-foreground">Describe the motion you want — the AI animates the still image into a real video.</p>
                    </div>
                    <div className="space-y-2">
                      <Label>Narration (optional — for voiceover + captions)</Label>
                      <Textarea
                        value={itvNarration}
                        onChange={(e) => setItvNarration(e.target.value)}
                        placeholder="e.g. Hey guys, today I want to share my morning routine…"
                        rows={2}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-2">
                        <Label>Duration: {itvDuration}s</Label>
                        <Input type="range" min={5} max={30} step={5} value={itvDuration} onChange={(e) => setItvDuration(parseInt(e.target.value))} className="p-0" />
                      </div>
                      <div className="space-y-2">
                        <Label>Voice</Label>
                        <Select value={voice} onValueChange={setVoice}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {VOICE_OPTIONS.slice(0, 5).map((v) => (
                              <SelectItem key={v.id} value={v.id}>{v.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={itvCaptions} onChange={(e) => setItvCaptions(e.target.checked)} className="h-4 w-4 rounded border-border" />
                      Burn subtitles (captions from narration)
                    </label>
                    <Button onClick={runImageToVideo} disabled={busy === "itv" || !itvImage} className="w-full">
                      {busy === "itv" ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Generating AI motion video…</> : <><Clapperboard className="mr-2 h-4 w-4" /> Generate AI motion video</>}
                    </Button>
                    <p className="text-xs text-muted-foreground">Uses real AI image-to-video (z-ai CogVideoX / fal.ai / Veo). Takes 2-5 minutes per video.</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {mode === "ad" && (
            <Card className="border-border/60">
              <CardContent className="p-6">
                <div className="grid gap-5 lg:grid-cols-[1fr_1.2fr]">
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label>Your image (product, person or scene)</Label>
                      <label
                        htmlFor="ad-image"
                        className={cn(
                          "flex aspect-[4/5] cursor-pointer items-center justify-center overflow-hidden rounded-xl border-2 border-dashed transition-colors",
                          adImagePreview ? "border-primary/50" : "border-border/60 hover:border-primary/40"
                        )}
                      >
                        {adImagePreview ? (
                          <img src={adImagePreview} alt="Uploaded ad image preview" className="h-full w-full object-cover" />
                        ) : (
                          <div className="p-6 text-center text-sm text-muted-foreground">
                            <UploadCloud className="mx-auto mb-2 h-8 w-8 text-primary" />
                            Click to upload (JPEG / PNG / WebP, max 8 MB)
                          </div>
                        )}
                      </label>
                      <input
                        id="ad-image" type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
                        onChange={(e) => setAdImage(e.target.files?.[0] ?? null)}
                      />
                    </div>
                  </div>
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="ad-product">Product / brand / subject name</Label>
                      <Input id="ad-product" value={adProduct} onChange={(e) => setAdProduct(e.target.value)} placeholder="e.g. GlowUp Serum" />
                    </div>
                    <div className="space-y-2">
                      <Label>Ad template</Label>
                      <div className="grid grid-cols-2 gap-2">
                        {AD_TEMPLATES.map((t) => (
                          <button
                            key={t.id} type="button" onClick={() => setAdTemplate(t.id)}
                            className={cn(
                              "rounded-lg border p-2.5 text-left transition-colors",
                              adTemplate === t.id ? "border-primary bg-primary/10" : "border-border/60 hover:border-primary/40"
                            )}
                          >
                            <p className="text-xs font-semibold">{t.label}</p>
                            <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{t.desc}</p>
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label>Language</Label>
                        <Select value={language} onValueChange={setLanguage}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {["English", "Hindi", "Spanish", "Portuguese", "German", "French", "Arabic", "Indonesian"].map((l) => (
                              <SelectItem key={l} value={l}>{l}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label>Ad length</Label>
                        <Select value={String(adDuration)} onValueChange={(v) => setAdDuration(parseInt(v, 10))}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {[15, 30, 45, 60, 90].map((d) => (
                              <SelectItem key={d} value={String(d)}>{fmtDur(d)}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label>Voice (Google voices recommended)</Label>
                      <Select value={voice} onValueChange={setVoice}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {VOICE_OPTIONS.map((v) => (
                            <SelectItem key={v.id} value={v.id}>
                              <span className="flex items-center gap-1.5">
                                {v.google && <span className="rounded bg-primary/15 px-1 text-[10px] font-semibold text-primary">G</span>}
                                {v.label}
                              </span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="ad-notes">Extra direction (optional)</Label>
                      <Textarea id="ad-notes" value={adNotes} onChange={(e) => setAdNotes(e.target.value)} placeholder="e.g. focus on the 24k gold flakes, target women 20-35, mention 50% launch discount" className="min-h-16" />
                    </div>
                    <Button onClick={submitImageAd} disabled={busy === "ad"} className="w-full sm:w-auto">
                      {busy === "ad" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Clapperboard className="mr-2 h-4 w-4" />}
                      {busy === "ad" ? "Creating your ad…" : "Create professional ad video"}
                    </Button>
                    <p className="text-xs text-muted-foreground">
                      One click: AI writes the ad script → Google voice narrates → your image is animated scene-by-scene → 1080×1920 render.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* STEP 1: ideas */}
      {step === 1 && (
        <div className="space-y-4">
          {ideas.map((i) => (
            <Card key={i.id} className="border-border/60 transition-colors hover:border-primary/40">
              <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold">{i.topic}</h3>
                    <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-xs font-semibold text-primary">{i.score}</span>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">&ldquo;{i.hook}&rdquo;</p>
                  <p className="mt-0.5 text-sm text-muted-foreground">{i.angle}</p>
                  {i.sources?.length > 0 && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      <Lightbulb className="mr-1 inline h-3 w-3" />
                      {i.sources.length} research sources attached
                    </p>
                  )}
                </div>
                <Button onClick={() => pickIdea(i)} disabled={busy === "script"}>
                  {busy === "script" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileText className="mr-2 h-4 w-4" />}
                  Write script
                </Button>
              </CardContent>
            </Card>
          ))}
          <div className="flex gap-2">
            <Button variant="outline" onClick={generateIdeas} disabled={busy === "ideas"}>
              <RefreshCw className="mr-2 h-4 w-4" /> Regenerate ideas
            </Button>
            <Button variant="ghost" onClick={() => setStep(0)}><ArrowLeft className="mr-2 h-4 w-4" /> Back to brief</Button>
          </div>
        </div>
      )}

      {/* STEP 2: script */}
      {step === 2 && script && (
        <div className="space-y-4">
          <Card className="border-border/60">
            <CardContent className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-semibold">{script.topic}</h3>
                  <p className="mt-0.5 text-sm text-muted-foreground">{script.scenes.length} scenes · ~{formatDuration(script.duration)} · {script.warnings.length === 0 ? "quality OK" : "check warnings"}</p>
                </div>
                {script.id && script.topic && !scriptText && (
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={regenerateScript} disabled={busy === "regen-script"}>
                      {busy === "regen-script" ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-2 h-3.5 w-3.5" />}
                      Regenerate
                    </Button>
                  </div>
                )}
              </div>
              {script.warnings.length > 0 && (
                <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-400">
                  <b>Quality warnings:</b> {script.warnings.join(" ")}
                </div>
              )}
            </CardContent>
          </Card>
          <div className="max-h-[60vh] space-y-4 overflow-y-auto pr-1">
            {script.scenes.map((s, idx) => (
              <Card key={s.sceneNumber} className="border-border/60">
                <CardContent className="p-5">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-sm font-semibold text-primary">Scene {s.sceneNumber}</span>
                    <span className="text-xs text-muted-foreground">{s.narration.split(/\s+/).length} words</span>
                  </div>
                  <div className="grid gap-3 lg:grid-cols-2">
                    <div className="space-y-2">
                      <Label>Narration</Label>
                      <Textarea
                        value={s.narration}
                        onChange={(e) => {
                          const scenes = [...script.scenes];
                          scenes[idx] = { ...s, narration: e.target.value };
                          setScript({ ...script, scenes });
                        }}
                        className="min-h-20"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Caption</Label>
                      <Input
                        value={s.caption}
                        onChange={(e) => {
                          const scenes = [...script.scenes];
                          scenes[idx] = { ...s, caption: e.target.value };
                          setScript({ ...script, scenes });
                        }}
                      />
                      <Label>Visual prompt</Label>
                      <Textarea
                        value={s.visualPrompt}
                        onChange={(e) => {
                          const scenes = [...script.scenes];
                          scenes[idx] = { ...s, visualPrompt: e.target.value };
                          setScript({ ...script, scenes });
                        }}
                        className="min-h-14 text-xs"
                      />
                      <Label>Motion direction (Flow-style camera + subject move)</Label>
                      <Input
                        value={s.motion ?? ""}
                        onChange={(e) => {
                          const scenes = [...script.scenes];
                          scenes[idx] = { ...s, motion: e.target.value };
                          setScript({ ...script, scenes });
                        }}
                        placeholder="e.g. subject turns to camera and smiles, slow push-in"
                        className="text-xs"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
          <div className="flex justify-between">
            <Button variant="ghost" onClick={() => setStep(mode === "custom" ? 0 : 1)}>
              <ArrowLeft className="mr-2 h-4 w-4" /> {mode === "custom" ? "Brief" : "Ideas"}
            </Button>
            <Button onClick={approveScript} disabled={busy === "approve-script"}>
              {busy === "approve-script" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
              Approve & continue to voice
            </Button>
          </div>
        </div>
      )}

      {/* STEP 3: voice */}
      {step === 3 && (
        <Card className="border-border/60">
          <CardContent className="p-6">
            {voiceover ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-semibold">Voiceover ready</h3>
                    <p className="text-sm text-muted-foreground">{Math.round(voiceover.duration)}s total · {voiceover.sceneAudio.length} scene tracks</p>
                  </div>
                  <Button onClick={() => setStep(4)}>Continue to visuals <ArrowRight className="ml-2 h-4 w-4" /></Button>
                </div>
                <audio controls src={voiceover.audioUrl} className="w-full" />
                <div className="grid max-h-60 gap-2 overflow-y-auto sm:grid-cols-2">
                  {voiceover.sceneAudio.map((s) => (
                    <div key={s.sceneNumber} className="flex items-center gap-2 rounded-lg border border-border/50 p-2.5">
                      <Mic className="h-4 w-4 shrink-0 text-primary" />
                      <span className="text-sm">Scene {s.sceneNumber}</span>
                      <span className="ml-auto text-xs text-muted-foreground">{s.duration.toFixed(1)}s</span>
                    </div>
                  ))}
                </div>
                <Button variant="outline" onClick={generateVoice} disabled={busy === "voice"}>
                  {busy === "voice" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                  Regenerate voiceover
                </Button>
              </div>
            ) : (
              <div className="space-y-4 text-center sm:text-left">
                <Mic className="mx-auto h-8 w-8 text-primary sm:mx-0" />
                <h3 className="font-semibold">Generate the narration</h3>
                <p className="text-sm text-muted-foreground">One audio track per scene plus a combined master — voice &ldquo;{voice}&rdquo;. Google voices use Gemini TTS with your pooled accounts.</p>
                <Button onClick={generateVoice} disabled={busy === "voice"}>
                  {busy === "voice" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Mic className="mr-2 h-4 w-4" />}
                  {busy === "voice" ? "Generating voice…" : "Generate voiceover"}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* STEP 4: visuals */}
      {step === 4 && (
        <Card className="border-border/60">
          <CardContent className="p-6">
            {busy === "visuals" && (
              <div className="mb-5 space-y-2 rounded-lg border border-border/60 bg-muted/30 p-4">
                <div className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-2 font-medium">
                    <Loader2 className="h-4 w-4 animate-spin text-primary" />
                    {visualJob?.stage || "Generating visuals…"}
                  </span>
                  <span className="text-muted-foreground">{visualJob?.progress ?? 0}%</span>
                </div>
                <Progress value={visualJob?.progress ?? 0} />
                <p className="text-xs text-muted-foreground">
                  AI images render in the background — safe to wait here. {visualJob?.createdCount ?? 0}/{visualJob?.totalScenes ?? "…"} scenes done.
                </p>
              </div>
            )}
            {assets.length > 0 ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-semibold">{assets.length} scene visuals ready</h3>
                    <p className="text-sm text-muted-foreground">Style: {style} · vertical 768×1344 · upload your own image to replace any scene</p>
                  </div>
                  <Button onClick={() => setStep(5)}>Continue to render <ArrowRight className="ml-2 h-4 w-4" /></Button>
                </div>
                <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
                  {assets.sort((a, b) => (a.sceneNumber ?? 0) - (b.sceneNumber ?? 0)).map((a) => (
                    <div key={a.id} className="overflow-hidden rounded-lg border border-border/60">
                      {/* user uploads / generated scene images are served from /uploads */}
                      <img src={a.assetUrl} alt={`Scene ${a.sceneNumber}`} className="aspect-[768/1344] w-full object-cover" />
                      <div className="flex items-center justify-between p-1.5">
                        <span className="text-xs text-muted-foreground">Scene {a.sceneNumber}</span>
                        <button
                          type="button"
                          aria-label={`Upload your own image for scene ${a.sceneNumber}`}
                          onClick={() => {
                            if (!sceneUploadRef.current) return;
                            sceneUploadRef.current.dataset.scene = String(a.sceneNumber ?? 0);
                            sceneUploadRef.current.click();
                          }}
                          className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-primary"
                        >
                          {uploadingScene === a.sceneNumber ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UploadCloud className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <input
                  ref={sceneUploadRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    const sn = parseInt(sceneUploadRef.current?.dataset.scene ?? "0", 10);
                    if (f && sn) void uploadSceneImage(sn, f);
                  }}
                />
                <Button variant="outline" onClick={generateVisuals} disabled={busy === "visuals"}>
                  {busy === "visuals" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                  (Re)generate missing scenes
                </Button>
              </div>
            ) : (
              <div className="space-y-4 text-center sm:text-left">
                <ImageIcon className="mx-auto h-8 w-8 text-primary sm:mx-0" />
                <h3 className="font-semibold">Paint the scenes</h3>
                <p className="text-sm text-muted-foreground">One vertical AI image per scene, directed by each scene&apos;s visual prompt. You can also upload your own image per scene after generating.</p>
                <Button onClick={generateVisuals} disabled={busy === "visuals"}>
                  {busy === "visuals" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ImageIcon className="mr-2 h-4 w-4" />}
                  {busy === "visuals" ? "Generating visuals…" : "Generate visuals"}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* STEP 5: render */}
      {step === 5 && (
        <Card className="border-border/60">
          <CardContent className="p-6">
            {video ? (
              <div className="space-y-4">
                {["RENDERING", "DRAFT", "QUALITY_CHECK"].includes(video.status) && (
                  <GenerationProgress
                    video={video}
                    modelLabel={ttvModel !== "auto" ? VIDEO_MODELS.find((m) => m.id === ttvModel)?.label : undefined}
                  />
                )}
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">{video.title}</h3>
                  <StatusBadge status={video.status} />
                </div>
                <div>
                  <div className="mb-1.5 flex justify-between text-sm text-muted-foreground">
                    <span>{video.statusMessage ?? "Rendering…"}</span>
                    <span>{video.progress}%</span>
                  </div>
                  <Progress value={video.progress} />
                </div>
                {video.status === "PENDING_APPROVAL" && (
                  <Button onClick={() => setStep(6)}>Review video <ArrowRight className="ml-2 h-4 w-4" /></Button>
                )}
                {video.status === "FAILED" && (
                  <div className="space-y-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                      <div className="text-sm">
                        <p className="font-medium text-destructive">Render failed</p>
                        <p className="mt-1 text-muted-foreground">{video.error || video.statusMessage || "An error occurred during rendering."}</p>
                        {/missing|deleted|repair|clear cache|reset media/i.test(video.error || "") && (
                          <p className="mt-1.5 text-xs text-muted-foreground">
                            This usually happens after &quot;Clear Cache&quot; or &quot;Reset All Media&quot; deleted the scene files.
                            Click <b>Repair</b> to rebuild the visuals + voice, then render again.
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy === "repair"}
                        onClick={async () => {
                          setBusy("repair");
                          try {
                            const d = await api.post<{ message: string }>(`/api/v1/videos/${video.id}/repair-assets`, {});
                            toast.success(d.message || "Assets rebuilt — you can render now");
                            const cur = await api.get<{ video: VideoT }>(`/api/v1/videos/${video.id}`);
                            setVideo(cur.video);
                          } catch (e) {
                            toastError(e);
                          } finally {
                            setBusy(null);
                          }
                        }}
                      >
                        {busy === "repair" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Wrench className="mr-1.5 h-3.5 w-3.5" />}
                        Repair visuals &amp; voice
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy === "render"}
                        onClick={async () => {
                          setBusy("render");
                          try {
                            await api.post(`/api/v1/videos/${video.id}/render`, {
                              motionMode, captions, style: renderStyle, aspectRatio,
                            });
                            toast.success("Render re-queued");
                            if (pollRef.current) clearInterval(pollRef.current);
                            pollRef.current = setInterval(async () => {
                              try {
                                const cur = await api.get<{ video: VideoT }>(`/api/v1/videos/${video.id}`);
                                setVideo(cur.video);
                                if (!["RENDERING", "DRAFT", "QUALITY_CHECK"].includes(cur.video.status)) {
                                  if (pollRef.current) clearInterval(pollRef.current);
                                  setBusy(null);
                                  setStep(6);
                                }
                              } catch { /* keep polling */ }
                            }, 3000);
                          } catch (e) {
                            toastError(e);
                            setBusy(null);
                          }
                        }}
                      >
                        {busy === "render" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RotateCw className="mr-1.5 h-3.5 w-3.5" />}
                        Retry render
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4 text-center sm:text-left">
                <Film className="mx-auto h-8 w-8 text-primary sm:mx-0" />
                <h3 className="font-semibold">Assemble & render</h3>
                <p className="text-sm text-muted-foreground">
                  Combines scene images + narration into a 1080×1920 MP4 with caption overlays and quality checks.
                  This runs on the background worker (not in your browser).
                </p>
                {/* motion mode selector */}
                <div className="grid gap-2 sm:grid-cols-2 sm:text-left">
                  <button
                    type="button"
                    onClick={() => setMotionMode("fast")}
                    className={cn(
                      "flex items-start gap-3 rounded-lg border p-3 text-left transition-colors",
                      motionMode === "fast" ? "border-primary bg-primary/5" : "border-border/60 hover:bg-accent/50"
                    )}
                  >
                    <Zap className={cn("mt-0.5 h-5 w-5", motionMode === "fast" ? "text-primary" : "text-muted-foreground")} />
                    <div>
                      <div className="text-sm font-medium">Fast (recommended)</div>
                      <div className="text-xs text-muted-foreground">Cinematic zoom-pan motion. Renders in ~30-60s.</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMotionMode("cinematic")}
                    className={cn(
                      "flex items-start gap-3 rounded-lg border p-3 text-left transition-colors",
                      motionMode === "cinematic" ? "border-primary bg-primary/5" : "border-border/60 hover:bg-accent/50"
                    )}
                  >
                    <Sparkle className={cn("mt-0.5 h-5 w-5", motionMode === "cinematic" ? "text-primary" : "text-muted-foreground")} />
                    <div>
                      <div className="text-sm font-medium">Cinematic AI motion</div>
                      <div className="text-xs text-muted-foreground">Real AI video per scene (Flow/Veo quality). Slow — several minutes.</div>
                    </div>
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={captions}
                      onChange={(e) => setCaptions(e.target.checked)}
                      className="h-4 w-4 rounded border-border"
                    />
                    Burn subtitles (captions)
                  </label>
                  <div className="flex items-center gap-2 text-sm">
                    <span className="text-muted-foreground">Style:</span>
                    <Select value={renderStyle} onValueChange={setRenderStyle}>
                      <SelectTrigger className="h-8 w-32"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="cinematic">Cinematic</SelectItem>
                        <SelectItem value="realistic">Realistic</SelectItem>
                        <SelectItem value="3d">3D CGI</SelectItem>
                        <SelectItem value="2d">2D Vector</SelectItem>
                        <SelectItem value="anime">Anime</SelectItem>
                        <SelectItem value="cartoon">Cartoon</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                {/* credit estimate — display only; the charge happens on the render API */}
                <div className="rounded-lg border border-border/60 bg-card/40 p-3.5 text-sm">
                  {user?.role === "ADMIN" ? (
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <Coins className="h-4 w-4 text-primary" />
                      <span>Admin account — renders are free (unlimited).</span>
                    </div>
                  ) : estimateLoading ? (
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Estimating render cost…</span>
                    </div>
                  ) : estimate ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
                        <span className="text-muted-foreground">
                          Duration: <span className="font-medium text-foreground">{fmtDur(estimate.duration)}</span>
                        </span>
                        <span className="text-muted-foreground">
                          Credits required:{" "}
                          <span className="font-medium text-foreground">{estimate.creditsRequired}</span>
                        </span>
                        <span className="text-muted-foreground">
                          Available:{" "}
                          <span
                            className={cn(
                              "font-medium",
                              (usageCredits ?? 0) < estimate.creditsRequired ? "text-destructive" : "text-foreground"
                            )}
                          >
                            {usageCredits ?? "—"}
                          </span>
                        </span>
                        <span className="text-muted-foreground">
                          Remaining after:{" "}
                          <span
                            className={cn(
                              "font-medium",
                              usageCredits !== null && usageCredits - estimate.creditsRequired < 0
                                ? "text-destructive"
                                : "text-foreground"
                            )}
                          >
                            {usageCredits !== null ? Math.max(0, usageCredits - estimate.creditsRequired) : "—"}
                          </span>
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">Formula: {estimate.formula}</p>
                      {usageCredits !== null && usageCredits < estimate.creditsRequired && (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive">
                          <div className="flex items-center gap-2 text-sm">
                            <AlertTriangle className="h-4 w-4 shrink-0" />
                            <span>Insufficient credits — top up to render this video.</span>
                          </div>
                          <Button size="sm" variant="outline" onClick={() => setView("billing")}>
                            <ShoppingBag className="mr-1.5 h-3.5 w-3.5" /> Buy credits
                          </Button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <AlertTriangle className="h-4 w-4" />
                      <span>Couldn&apos;t load credit estimate. You can still start the render.</span>
                    </div>
                  )}
                </div>
                <Button onClick={createAndRender} disabled={busy === "render"}>
                  {busy === "render" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Film className="mr-2 h-4 w-4" />}
                  {busy === "render" ? "Queueing render…" : motionMode === "cinematic" ? "Start cinematic render" : "Start fast render"}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* STEP 6: publish */}
      {step === 6 && video && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="border-border/60">
            <CardContent className="p-5">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">Preview</h3>
                <StatusBadge status={video.status} />
              </div>
              {video.videoUrl ? (
                <div className="mt-4 space-y-3">
                  <div className="relative mx-auto max-w-56 overflow-hidden rounded-xl bg-black">
                    <video
                      src={video.videoUrl}
                      poster={video.thumbnailUrl ?? undefined}
                      controls
                      className="aspect-[9/16] w-full"
                      aria-label={`Preview of ${video.title}`}
                    />
                  </div>
                  <p className="text-center text-xs text-muted-foreground">
                    {formatDuration(video.duration)} · 1080×1920 · H.264 {watermark ? "· watermarked (free plan)" : ""}
                  </p>
                </div>
              ) : (
                <EmptyState title="Not rendered yet" className="mt-4" />
              )}
            </CardContent>
          </Card>
          <Card className="border-border/60">
            <CardContent className="space-y-4 p-5">
              <div>
                <Label>Title</Label>
                <Input value={video.title} onChange={(e) => setVideo({ ...video, title: e.target.value })} className="mt-1.5" />
              </div>
              <div>
                <Label>Description</Label>
                <Textarea value={video.description ?? ""} onChange={(e) => setVideo({ ...video, description: e.target.value })} className="mt-1.5 min-h-20" />
              </div>
              <div>
                <Label>Hashtags</Label>
                <Input value={video.hashtags ?? ""} onChange={(e) => setVideo({ ...video, hashtags: e.target.value })} className="mt-1.5" />
              </div>
              <Button
                variant="outline"
                onClick={async () => {
                  try {
                    await api.patch(`/api/v1/videos/${video.id}`, { title: video.title, description: video.description, hashtags: video.hashtags });
                    toast.success("Metadata saved");
                  } catch (e) { toastError(e); }
                }}
              >
                <Pencil className="mr-2 h-4 w-4" /> Save metadata
              </Button>
              <div className="rounded-lg border border-border/60 p-4">
                <p className="mb-3 text-sm font-medium">Publishing</p>
                <div className="mb-3 space-y-2">
                  <p className="text-xs text-muted-foreground">Publish destinations</p>
                  <div className="flex flex-wrap gap-3">
                    <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/60 px-3 py-1.5 text-sm transition-colors hover:bg-accent/50">
                      <Checkbox checked={pubYouTube} onCheckedChange={(v) => setPubYouTube(v === true)} />
                      <Youtube className="h-4 w-4 text-red-500" />
                      <span>YouTube</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/60 px-3 py-1.5 text-sm transition-colors hover:bg-accent/50">
                      <Checkbox checked={pubInstagram} onCheckedChange={(v) => setPubInstagram(v === true)} />
                      <Instagram className="h-4 w-4 text-pink-500" />
                      <span>Instagram</span>
                    </label>
                  </div>
                  {!pubYouTube && !pubInstagram && (
                    <p className="text-xs text-amber-500">Pick at least one destination before publishing.</p>
                  )}
                </div>
                {video.status === "PENDING_APPROVAL" && (
                  <Button onClick={approveVideo} disabled={busy === "approve-video"} className="w-full">
                    {busy === "approve-video" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
                    Approve video
                  </Button>
                )}
                {video.status === "APPROVED" && (
                  <div className="grid gap-2 sm:grid-cols-3">
                    <Button onClick={publishNow} disabled={busy === "publish" || (!pubYouTube && !pubInstagram)}>
                      {busy === "publish" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <UploadCloud className="mr-2 h-4 w-4" />} Upload now
                    </Button>
                    <Button variant="outline" onClick={scheduleVideo} disabled={busy === "schedule" || (!pubYouTube && !pubInstagram)}>
                      <CalendarClock className="mr-2 h-4 w-4" /> +1 hour
                    </Button>
                    <Button variant="outline" onClick={downloadVideo}><Download className="mr-2 h-4 w-4" /> Download</Button>
                  </div>
                )}
                {video.status === "SCHEDULED" && (
                  <p className="text-sm text-muted-foreground">Scheduled for {video.scheduledAt ? new Date(video.scheduledAt).toLocaleString() : "—"}</p>
                )}
                {video.status === "PUBLISHED" && video.youtubeUrl && (
                  <div className="flex items-center gap-2">
                    <Check className="h-4 w-4 text-emerald-500" />
                    <a href={video.youtubeUrl} target="_blank" rel="noreferrer" className="text-sm text-primary hover:underline">{video.youtubeUrl}</a>
                  </div>
                )}
              </div>
              <Button variant="ghost" onClick={startAnother} className="w-full">
                <Wand2 className="mr-2 h-4 w-4" /> Start another video
              </Button>
            </CardContent>
          </Card>
        </div>
      )}

      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-w-sm" aria-describedby={undefined}>
          <DialogHeader><DialogTitle>Preview</DialogTitle></DialogHeader>
          {video?.videoUrl && <video src={video.videoUrl} controls className="aspect-[9/16] w-full rounded-lg" />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
