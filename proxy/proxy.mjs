#!/usr/bin/env node
/**
 * zai-obsidian-proxy v3 — Optimized for speed
 * - Strips system message entirely (no THOUGHT/LANGUAGE/ANSWER overhead)
 * - Truncates input to last 500 chars of context only
 * - Doesn't set max_output_tokens
 * - Wraps response in ANSWER format for plugin compatibility
 */
import http from "node:http";
import fs from "node:fs";

const UP_HOST = "127.0.0.1";
const UP_PORT = 12359;
const UP_PATH = "/v1/responses";
const VA_KEY = "anything-non-empty";
const PORT = parseInt(process.argv[2] || "11435", 10);
const LOG = "/tmp/zai-obsidian-proxy-detailed.log";

const MODEL_MAP = {
  "glm-4.5-air": "GLM-4.5-Air",
  "glm-4.7": "GLM-4.7",
  "glm-5": "GLM-5",
  "glm-5.1": "GLM-5.1",
  "glm-5-turbo": "GLM-5-Turbo",
};

function resolveModel(n) {
  if (!n) return "GLM-4.5-Air";
  return MODEL_MAP[(n || "").toLowerCase()] || n;
}

function toResponsesApi(body) {
  // Extract just the user's text context from the messages
  let userText = "";
  for (const m of (body.messages || [])) {
    if (m.role === "user") {
      const c = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
      userText = c;
    }
  }

  // Strip <mask/> and surrounding template - just get the text to continue
  const cleanText = userText
    .replace(/{{prefix}}/g, "")
    .replace(/{{suffix}}/g, "")
    .replace(/<mask\/>/g, "");

  // Take only the last 500 chars to minimize input tokens
  const context = cleanText.slice(-500);

  // Ultra-minimal prompt
  const prompt = `Continue this text naturally. Reply with ONLY the next few words or sentence. No explanations.

${context}`;

  const req = {
    model: resolveModel(body.model),
    input: [{ role: "user", content: prompt }],
    store: false,
    reasoning: { effort: "none" },
  };
  if (body.temperature != null) req.temperature = Math.min(body.temperature, 0.5);
  return req;
}

function upstreamPost(bodyStr) {
  return new Promise((resolve, reject) => {
    const buf = Buffer.from(bodyStr, "utf8");
    const req = http.request({
      hostname: UP_HOST, port: UP_PORT, path: UP_PATH, method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(buf),
        "Authorization": `Bearer ${VA_KEY}`,
      },
      timeout: 120000,
    }, (res) => {
      const parts = [];
      res.on("data", c => parts.push(c));
      res.on("end", () => {
        try { resolve(JSON.parse(Buffer.concat(parts).toString("utf8"))); }
        catch (e) { reject(new Error("Bad upstream JSON")); }
      });
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("Timeout 120s")); });
    req.write(buf);
    req.end();
  });
}

function toChat(resp) {
  let content = "";
  for (const b of (resp.output || [])) {
    if (b.type === "message") for (const c of (b.content || [])) {
      if (c.type === "output_text" && c.text) content += c.text;
    }
  }
  // Wrap for plugin's CoT regex extraction
  const wrapped = `THOUGHT: n/a\nLANGUAGE: English\nANSWER: ${content}`;
  return {
    id: resp.id || "chatcmpl-proxy",
    object: "chat.completion",
    created: resp.created_at || Math.floor(Date.now() / 1000),
    model: "glm-4.5-air",
    choices: [{ index: 0, message: { role: "assistant", content: wrapped }, finish_reason: "stop" }],
    usage: resp.usage || {},
  };
}

function log(msg) {
  const ts = new Date().toISOString();
  fs.appendFileSync(LOG, `[${ts}] ${msg}\n`);
}

process.on("uncaughtException", e => log(`[ERR] ${e.message}`));

fs.writeFileSync(LOG, ""); // clear log

http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "*");
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end('{"status":"ok"}'); return;
  }
  if (req.method === "POST" && req.url === "/v1/chat/completions") {
    let raw = "";
    for await (const c of req) raw += c;
    let body;
    try { body = JSON.parse(raw); } catch {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end('{"error":{"message":"Invalid JSON"}}'); return;
    }
    try {
      const upBody = toResponsesApi(body);
      const inputLen = JSON.stringify(upBody.input).length;
      log(`[→] input=${inputLen}chars`);
      const t0 = Date.now();
      const up = await upstreamPost(JSON.stringify(upBody));
      const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
      const chat = toChat(up);
      const answer = chat.choices[0].message.content.match(/ANSWER: (.*)/)?.[1] || "";
      log(`[←] ${elapsed}s answer="${answer.slice(0, 80)}" tokens=${JSON.stringify(chat.usage)}`);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(chat));
    } catch (err) {
      log(`[!] ${err.message}`);
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: err.message } }));
    }
    return;
  }
  res.writeHead(404); res.end("not found");
}).listen(PORT, "127.0.0.1", () => log(`zai-obsidian-proxy v3 :${PORT}`));
