#!/usr/bin/env node
/**
 * zai-obsidian-proxy v4 — Dual backend: Z.ai (coding plan) + Groq (free/fast)
 * 
 * Model routing:
 *   glm-*     → Z.ai via VibeAround Responses API (slow, uses coding plan)
 *   groq-*    → Groq chat/completions API directly (fast, free tier)
 * 
 * Set GROQ_API_KEY env var or put it in /Users/dts/.local/share/zai-obsidian-proxy/.groq-key
 */
import http from "node:http";
import fs from "node:fs";

const VA_HOST = "127.0.0.1";
const VA_PORT = 12359;
const VA_PATH = "/v1/responses";
const VA_KEY = "anything-non-empty";
const PORT = parseInt(process.argv[2] || "11435", 10);
const LOG = "/tmp/zai-obsidian-proxy-detailed.log";
const KEY_FILE = "/Users/dts/.local/share/zai-obsidian-proxy/.groq-key";

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_KEY = process.env.GROQ_API_KEY || (fs.existsSync(KEY_FILE) ? fs.readFileSync(KEY_FILE, "utf8").trim() : "");

const VA_MODELS = {
  "glm-4.5-air": "GLM-4.5-Air",
  "glm-4.7": "GLM-4.7",
  "glm-5": "GLM-5",
  "glm-5.1": "GLM-5.1",
};

function resolveVAModel(n) {
  return VA_MODELS[(n || "").toLowerCase()] || "GLM-4.5-Air";
}

function isGroqModel(model) {
  return (model || "").toLowerCase().startsWith("groq-");
}

// --- Z.ai backend via VibeAround ---
function toResponsesApi(body) {
  let userText = "";
  for (const m of (body.messages || [])) {
    if (m.role === "user") {
      userText = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
    }
  }
  const context = userText.replace(/{{prefix}}/g, "").replace(/{{suffix}}/g, "").replace(/<mask\/>/g, "").slice(-500);
  const prompt = `Continue this text naturally. Reply with ONLY the next few words or sentence. No explanations.\n\n${context}`;
  return {
    model: resolveVAModel(body.model),
    input: [{ role: "user", content: prompt }],
    store: false,
    reasoning: { effort: "none" },
  };
}

function vaPost(bodyStr) {
  return new Promise((resolve, reject) => {
    const buf = Buffer.from(bodyStr, "utf8");
    const req = http.request({
      hostname: VA_HOST, port: VA_PORT, path: VA_PATH, method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(buf), "Authorization": `Bearer ${VA_KEY}` },
      timeout: 120000,
    }, (res) => {
      const parts = [];
      res.on("data", c => parts.push(c));
      res.on("end", () => { try { resolve(JSON.parse(Buffer.concat(parts).toString("utf8"))); } catch { reject(new Error("Bad VA JSON")); } });
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("VA timeout")); });
    req.write(buf);
    req.end();
  });
}

function vaToChat(resp) {
  let content = "";
  for (const b of (resp.output || [])) {
    if (b.type === "message") for (const c of (b.content || [])) {
      if (c.type === "output_text" && c.text) content += c.text;
    }
  }
  return `THOUGHT: n/a\nLANGUAGE: English\nANSWER: ${content}`;
}

// --- Groq backend (direct) ---
function groqToChat(resp) {
  const content = resp.choices?.[0]?.message?.content || "";
  return `THOUGHT: n/a\nLANGUAGE: English\nANSWER: ${content}`;
}

function groqPost(body) {
  // Groq is OpenAI-compatible, just forward the messages directly
  const groqBody = {
    model: body.model,
    messages: body.messages || [],
    temperature: body.temperature ?? 0.3,
    max_tokens: body.max_tokens ?? 150,
  };
  return new Promise((resolve, reject) => {
    const buf = Buffer.from(JSON.stringify(groqBody), "utf8");
    const url = new URL(GROQ_URL);
    const req = https.request({
      hostname: url.hostname, port: 443, path: url.pathname, method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${GROQ_KEY}`, "Content-Length": Buffer.byteLength(buf) },
      timeout: 15000,
    }, (res) => {
      const parts = [];
      res.on("data", c => parts.push(c));
      res.on("end", () => { try { resolve(JSON.parse(Buffer.concat(parts).toString("utf8"))); } catch { reject(new Error("Bad Groq JSON")); } });
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("Groq timeout")); });
    req.write(buf);
    req.end();
  });
}

// We need https for Groq
import https from "node:https";

function log(msg) {
  const ts = new Date().toISOString();
  fs.appendFileSync(LOG, `[${ts}] ${msg}\n`);
}

process.on("uncaughtException", e => log(`[ERR] ${e.message}`));
fs.writeFileSync(LOG, "");

http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "*");
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", groq: GROQ_KEY ? "configured" : "no key" })); return;
  }
  if (req.method === "POST" && req.url === "/v1/chat/completions") {
    let raw = "";
    for await (const c of req) raw += c;
    let body;
    try { body = JSON.parse(raw); } catch { res.writeHead(400); res.end('{"error":{"message":"Invalid JSON"}}'); return; }
    
    const model = body.model || "glm-4.5-air";
    const useGroq = isGroqModel(model);
    
    try {
      let wrappedContent;
      let usage;
      const t0 = Date.now();

      if (useGroq && GROQ_KEY) {
        log(`[→] Groq model=${model}`);
        const groqResp = await groqPost(body);
        wrappedContent = groqToChat(groqResp);
        usage = groqResp.usage || {};
      } else {
        log(`[→] Z.ai model=${resolveVAModel(model)}`);
        const upBody = toResponsesApi(body);
        const vaResp = await vaPost(JSON.stringify(upBody));
        wrappedContent = vaToChat(vaResp);
        usage = vaResp.usage || {};
      }

      const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
      const answer = wrappedContent.match(/ANSWER: (.*)/)?.[1] || "";
      log(`[←] ${elapsed}s "${answer.slice(0, 80)}"`);

      const chatResp = {
        id: "chatcmpl-proxy",
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model: body.model || "glm-4.5-air",
        choices: [{ index: 0, message: { role: "assistant", content: wrappedContent }, finish_reason: "stop" }],
        usage,
      };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(chatResp));
    } catch (err) {
      log(`[!] ${err.message}`);
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: err.message } }));
    }
    return;
  }
  res.writeHead(404); res.end("not found");
}).listen(PORT, "127.0.0.1", () => log(`zai-obsidian-proxy v4 :${PORT}`));
