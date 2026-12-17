/**
 * Workflow node type metadata.
 *
 * Each node type the workflow engine supports is described here so the visual
 * designer UI can render a config form without hard-coding anything. The
 * `configSchema` field is a minimal field list (name + type + label + default
 * + optional `enum`) — the UI builds inputs from it; the engine reads the
 * matching key from `node.config` at execution time.
 */

export type NodeCategory = "Triggers" | "Actions";

export type ConfigFieldType = "string" | "number" | "boolean" | "select" | "textarea";

export type ConfigField = {
  name: string;
  label: string;
  type: ConfigFieldType;
  required?: boolean;
  default?: unknown;
  placeholder?: string;
  help?: string;
  /** for select fields */
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
};

export type NodeTypeMeta = {
  type: string;
  label: string;
  category: NodeCategory;
  description: string;
  /** default config applied when the node is dropped on the canvas */
  defaultConfig?: Record<string, unknown>;
  configSchema: ConfigField[];
};

export const NODE_TYPES: NodeTypeMeta[] = [
  // ── Triggers ─────────────────────────────────────────────────────────────
  {
    type: "trigger.schedule",
    label: "Schedule",
    category: "Triggers",
    description: "Run this workflow on a recurring schedule (cron-style HH:MM).",
    defaultConfig: { cron: "0 9 * * *" },
    configSchema: [
      {
        name: "cron",
        label: "Cron expression",
        type: "string",
        required: true,
        default: "0 9 * * *",
        placeholder: "0 9 * * *  (every day at 09:00)",
        help: "Standard 5-field cron. The scheduler currently matches minute + hour fields.",
      },
    ],
  },
  {
    type: "trigger.manual",
    label: "Manual",
    category: "Triggers",
    description: "Run this workflow on demand from the UI or API.",
    defaultConfig: {},
    configSchema: [],
  },
  {
    type: "trigger.idea_generated",
    label: "Idea Generated",
    category: "Triggers",
    description: "Fires when a new content idea is created (event-driven).",
    defaultConfig: {},
    configSchema: [],
  },

  // ── Actions ──────────────────────────────────────────────────────────────
  {
    type: "action.generate_idea",
    label: "Generate Ideas",
    category: "Actions",
    description: "Use the LLM to brainstorm content ideas for a niche.",
    defaultConfig: { niche: "", count: 3, language: "English", research: true },
    configSchema: [
      { name: "niche", label: "Niche", type: "string", required: true, placeholder: "tech, fitness, personal finance…" },
      { name: "count", label: "How many ideas", type: "number", default: 3, min: 1, max: 10 },
      { name: "language", label: "Language", type: "string", default: "English" },
      { name: "research", label: "Web research", type: "boolean", default: true },
    ],
  },
  {
    type: "action.generate_script",
    label: "Generate Script",
    category: "Actions",
    description: "Write a structured scene script for the chosen idea/topic — or paste your own script.",
    defaultConfig: { source: "generate", tone: "educational", duration: 45 },
    configSchema: [
      {
        name: "source",
        label: "Script source",
        type: "select",
        default: "generate",
        options: [
          { value: "generate", label: "AI — generate script (default)" },
          { value: "custom", label: "Custom — use my own script" },
        ],
      },
      { name: "customScript", label: "Your script (custom mode)", type: "textarea", placeholder: "Write/paste your narration here. Separate scenes with a blank line — each block becomes one scene.", help: "Only used when source = Custom. Blank lines split scenes." },
      { name: "topic", label: "Topic (optional — uses selected idea if blank)", type: "string", placeholder: "leave blank to use the AI-decided idea" },
      {
        name: "tone",
        label: "Tone",
        type: "select",
        default: "educational",
        options: [
          { value: "educational", label: "Educational" },
          { value: "commentary", label: "Commentary" },
          { value: "storytelling", label: "Storytelling" },
          { value: "entertainment", label: "Entertainment" },
        ],
      },
      { name: "duration", label: "Duration (seconds)", type: "number", default: 45, min: 15, max: 600 },
    ],
  },
  {
    type: "action.generate_voice",
    label: "Generate Voiceover",
    category: "Actions",
    description: "Synthesize per-scene narration audio.",
    defaultConfig: { voice: "tongtong", speed: 1 },
    configSchema: [
      { name: "voice", label: "Voice id", type: "string", default: "tongtong" },
      { name: "speed", label: "Speed", type: "number", default: 1, min: 0.5, max: 2 },
    ],
  },
  {
    type: "action.generate_visuals",
    label: "Generate Visuals",
    category: "Actions",
    description: "Generate a vertical image for every scene.",
    defaultConfig: { style: "cinematic" },
    configSchema: [
      {
        name: "style",
        label: "Style",
        type: "select",
        default: "cinematic",
        options: [
          { value: "cinematic", label: "Cinematic" },
          { value: "realistic", label: "Realistic" },
          { value: "cartoon", label: "Cartoon" },
          { value: "anime", label: "Anime" },
          { value: "2d", label: "2D vector" },
          { value: "3d", label: "3D CGI" },
          { value: "minimalist", label: "Minimalist" },
        ],
      },
    ],
  },
  {
    type: "action.render_video",
    label: "Render Video",
    category: "Actions",
    description: "Assemble scenes + audio + visuals into the final MP4 (creates a Video + RenderJob).",
    defaultConfig: { motionMode: "fast" },
    configSchema: [
      {
        name: "motionMode",
        label: "Motion mode",
        type: "select",
        default: "fast",
        options: [
          { value: "fast", label: "Fast (cinematic zoom-pan)" },
          { value: "cinematic", label: "Cinematic (AI motion)" },
        ],
      },
    ],
  },
  {
    type: "action.publish_youtube",
    label: "Publish to YouTube",
    category: "Actions",
    description: "Publish the rendered Short to the user's connected YouTube channel — now or at a scheduled time.",
    defaultConfig: { publishMode: "immediate" },
    configSchema: [
      {
        name: "publishMode",
        label: "When to publish",
        type: "select",
        default: "immediate",
        options: [
          { value: "immediate", label: "Immediately after render (default)" },
          { value: "scheduled", label: "Scheduled — publish at a set time" },
        ],
      },
      {
        name: "scheduledTime",
        label: "Publish time (scheduled mode)",
        type: "string",
        default: "09:00",
        placeholder: "09:00  (or full date: 2026-12-20T15:30)",
        help: "Scheduled mode: HH:MM = today (or tomorrow if passed). A full date-time also works.",
      },
    ],
  },
  {
    type: "action.publish_instagram",
    label: "Publish to Instagram",
    category: "Actions",
    description: "Publish the rendered Short as an Instagram Reel — now or at a scheduled time.",
    defaultConfig: { publishMode: "immediate" },
    configSchema: [
      {
        name: "publishMode",
        label: "When to publish",
        type: "select",
        default: "immediate",
        options: [
          { value: "immediate", label: "Immediately after render (default)" },
          { value: "scheduled", label: "Scheduled — publish at a set time" },
        ],
      },
      {
        name: "scheduledTime",
        label: "Publish time (scheduled mode)",
        type: "string",
        default: "09:00",
        placeholder: "09:00  (or full date: 2026-12-20T15:30)",
        help: "Scheduled mode: HH:MM = today (or tomorrow if passed). A full date-time also works.",
      },
    ],
  },
  {
    type: "action.ai_decide",
    label: "AI Decide",
    category: "Actions",
    description: "Let the LLM inspect the workflow context and pick the best idea (or next step).",
    defaultConfig: { prompt: "Pick the best idea based on hook strength and trend alignment." },
    configSchema: [
      { name: "prompt", label: "Decision prompt", type: "textarea", default: "Pick the best idea based on hook strength and trend alignment." },
    ],
  },
];

/** Quick lookup of a node meta by its type string. */
export const NODE_TYPE_MAP: Record<string, NodeTypeMeta> = Object.fromEntries(
  NODE_TYPES.map((n) => [n.type, n])
);

/** Return only the trigger node types (for the UI palette). */
export const TRIGGER_TYPES = NODE_TYPES.filter((n) => n.category === "Triggers");

/** Return only the action node types. */
export const ACTION_TYPES = NODE_TYPES.filter((n) => n.category === "Actions");
