"use client";

import { useState } from "react";

export default function DownloadPage() {
  const [downloading, setDownloading] = useState(false);

  async function download() {
    setDownloading(true);
    try {
      const res = await fetch("/shortspilot-ai-pro-v8-combined.zip");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "shortspilot-ai-pro-v8-combined.zip";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      window.location.href = "/shortspilot-ai-pro-v8-combined.zip";
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div style={{
      minHeight: "100vh",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      background: "linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%)",
      color: "white",
      fontFamily: "system-ui, -apple-system, sans-serif",
      padding: "2rem",
    }}>
      <div style={{ textAlign: "center", maxWidth: "600px" }}>
        <h1 style={{ fontSize: "2.5rem", marginBottom: "1rem", fontWeight: 700 }}>
          ShortsPilot AI v8
        </h1>
        <p style={{ fontSize: "1.1rem", opacity: 0.8, marginBottom: "2rem" }}>
          Combined Edition — ShortsPilot + ReelMate AI<br />
          Instagram + YouTube + AI Workflows + Replicate
        </p>

        <button
          onClick={download}
          disabled={downloading}
          style={{
            background: downloading ? "#555" : "linear-gradient(135deg, #e94560, #0f3460)",
            color: "white",
            border: "none",
            padding: "1rem 3rem",
            fontSize: "1.2rem",
            fontWeight: 600,
            borderRadius: "12px",
            cursor: downloading ? "wait" : "pointer",
            boxShadow: "0 4px 20px rgba(233, 69, 96, 0.4)",
          }}
        >
          {downloading ? "Downloading..." : "Download ZIP (4.1 MB)"}
        </button>

        <div style={{ marginTop: "3rem", textAlign: "left", background: "rgba(255,255,255,0.05)", padding: "1.5rem", borderRadius: "12px" }}>
          <h3 style={{ marginBottom: "1rem", fontSize: "1.1rem" }}>After download — Setup steps:</h3>
          <ol style={{ paddingLeft: "1.5rem", lineHeight: 2, opacity: 0.9 }}>
            <li><code style={{ background: "rgba(255,255,255,0.1)", padding: "2px 8px", borderRadius: 4 }}>unzip shortspilot-ai-pro-v8-combined.zip</code></li>
            <li><code style={{ background: "rgba(255,255,255,0.1)", padding: "2px 8px", borderRadius: 4 }}>cd shortspilot-ai-pro-v8-combined</code></li>
            <li><code style={{ background: "rgba(255,255,255,0.1)", padding: "2px 8px", borderRadius: 4 }}>bun install</code></li>
            <li><code style={{ background: "rgba(255,255,255,0.1)", padding: "2px 8px", borderRadius: 4 }}>bun run db:push</code></li>
            <li><code style={{ background: "rgba(255,255,255,0.1)", padding: "2px 8px", borderRadius: 4 }}>bun x tsx prisma/seed.ts</code></li>
            <li><code style={{ background: "rgba(255,255,255,0.1)", padding: "2px 8px", borderRadius: 4 }}>bun run dev</code></li>
            <li>Open <code style={{ background: "rgba(255,255,255,0.1)", padding: "2px 8px", borderRadius: 4 }}>http://localhost:3000</code></li>
          </ol>
          <p style={{ marginTop: "1rem", opacity: 0.7, fontSize: "0.9rem" }}>
            Login: <strong>admin@shortspilot.ai</strong> / <strong>admin12345</strong>
          </p>
          <p style={{ marginTop: "0.5rem", opacity: 0.7, fontSize: "0.9rem" }}>
            Requires: <strong>Bun</strong> + <strong>FFmpeg</strong> installed
          </p>
        </div>

        <p style={{ marginTop: "2rem", opacity: 0.5, fontSize: "0.85rem" }}>
          If download doesn&apos;t start,{" "}
          <a href="/shortspilot-ai-pro-v8-combined.zip" style={{ color: "#e94560", textDecoration: "underline" }}>
            click here for direct link
          </a>
        </p>
      </div>
    </div>
  );
}
