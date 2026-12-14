import ZAI from "z-ai-web-dev-sdk";
import fs from "fs";

async function main() {
  const zai = await ZAI.create();
  // 1) generate a scene image
  console.log("generating source image...");
  const imgRes = await zai.images.generations.create({
    prompt: "A 22-year-old Indian street food chef with short black hair, white kurta and red apron, chopping vegetables at a busy Mumbai stall, cinematic lighting, vertical 9:16",
    size: "768x1344",
  });
  const b64 = imgRes.data[0].base64;
  const imgPath = "public/uploads/images/test_scene.jpg";
  fs.writeFileSync(imgPath, Buffer.from(b64, "base64"));
  console.log("image saved:", imgPath, fs.statSync(imgPath).size, "bytes");

  // 2) image-to-video
  const dataUri = "data:image/jpeg;base64," + fs.readFileSync(imgPath).toString("base64");
  const t0 = Date.now();
  const task = await zai.video.generations.create({
    prompt: "The chef chops vegetables with quick precise movements, steam rises from the pot beside him, camera slowly pushes in on his hands. Ultra realistic cinematic motion, no morphing.",
    image_url: dataUri,
    quality: "speed",
    with_audio: false,
    size: "720x1280",
    fps: 30,
    duration: 5,
  });
  console.log("task:", task.id, task.task_status);
  let url = "";
  for (let i = 1; i <= 48; i++) {
    await new Promise(r => setTimeout(r, 5000));
    const r = await zai.async.result.query(task.id);
    if (i % 4 === 0 || r.task_status !== "PROCESSING") console.log(`poll ${i}: ${r.task_status} (${((Date.now()-t0)/1000).toFixed(0)}s)`);
    if (r.task_status === "SUCCESS") {
      url = r.video_result?.[0]?.url || r.video_url || r.url || (r as {video?: string}).video || "";
      break;
    }
    if (r.task_status === "FAIL") { console.error("task FAILED:", JSON.stringify(r).slice(0,300)); process.exit(1); }
  }
  if (!url) { console.error("timeout"); process.exit(1); }
  console.log("video url:", url.slice(0, 120));
  const resp = await fetch(url);
  const buf = Buffer.from(await resp.arrayBuffer());
  fs.mkdirSync("public/uploads/tmp", { recursive: true });
  fs.writeFileSync("public/uploads/tmp/zai_test_clip.mp4", buf);
  console.log("clip saved:", buf.length, "bytes in", ((Date.now()-t0)/1000).toFixed(0), "s total");
}
main().catch(e => { console.error("FAIL:", e.message); process.exit(1); });
