// index.js
const express = require("express");
const path = require("path");

// Ensure fetch exists (StackBlitz / Node envs vary)
const fetch =
  global.fetch ||
  ((...args) =>
    import("node-fetch").then(({ default: fetchFn }) => fetchFn(...args)));

const app = express();
const PORT = process.env.PORT || 3000;

const CPIC_BASE = "https://api.cpicpgx.org/v1";
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";

// Allow JSON bodies (for future POST routes)
app.use(express.json({ limit: "1mb" }));

// -------------------------------------------------------
// Helper: turn "*1/*3" into { CYP3A5: { "*1": 1, "*3": 1 } }
// -------------------------------------------------------
function buildDiplotypeLookup(gene, diplotype) {
  const alleles = diplotype
    .split("/")
    .map((a) => a.trim())
    .filter(Boolean);

  const counts = {};
  for (const allele of alleles) {
    counts[allele] = (counts[allele] || 0) + 1;
  }

  return { [gene]: counts };
}

// -------------------------------------------------------
// Helper: call CPIC recommendation_lookup
// -------------------------------------------------------
async function callCpicTacrolimus({ gene = "CYP3A5", diplotype = "*1/*1" }) {
  const diplotypeLookup = buildDiplotypeLookup(gene, diplotype);

  const url =
    `${CPIC_BASE}/rpc/recommendation_lookup` +
    `?diplotypelookup=${encodeURIComponent(JSON.stringify(diplotypeLookup))}` +
    `&drugname=eq.tacrolimus`;

  const response = await fetch(url, { headers: { Accept: "application/json" } });

  let data = null;
  let errorBody = null;

  if (!response.ok) {
    errorBody = await response.text();
  } else {
    data = await response.json();
  }

  return {
    ok: response.ok,
    status: response.status,
    url,
    gene,
    diplotype,
    diplotypeLookup,
    count: Array.isArray(data) ? data.length : 0,
    cpic: data,
    error: errorBody,
  };
}

// -------------------------------------------------------
// Helper: call OpenAI for a short clinician-friendly summary
// (If no key, returns a safe fallback.)
// -------------------------------------------------------
async function llmSummarizeTacrolimus(cpicPayload) {
  if (!OPENAI_API_KEY) {
    return {
      ok: false,
      note: "OPENAI_API_KEY not set. Returning CPIC payload without LLM summary.",
      summary: null,
    };
  }

  // Keep the prompt compact to reduce cost + latency
  const system = `You are a clinical pharmacogenomics assistant. 
Summarize CPIC-based tacrolimus guidance for CYP3A5 in plain clinical language.
Do NOT invent dosing numbers if not present. 
Always include: phenotype (if inferable), recommendation category, and a short rationale.
Add a safety note: PGx-guided dosing does not replace tacrolimus trough monitoring.`;

  const user = `Here is the CPIC API response JSON for tacrolimus & CYP3A5.
Return JSON ONLY with keys: summary, key_points (array), safety_note.
JSON:
${JSON.stringify(cpicPayload, null, 2)}`;

  const resp = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${OPENAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4.1-mini",
      temperature: 0.2,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  });

  if (!resp.ok) {
    const t = await resp.text();
    return { ok: false, note: "OpenAI call failed", summary: null, details: t };
  }

  const data = await resp.json();
  const content = data?.choices?.[0]?.message?.content || "";

  // Content should be JSON; parse defensively
  try {
    const parsed = JSON.parse(content);
    return { ok: true, ...parsed };
  } catch {
    return {
      ok: true,
      summary: content,
      key_points: [],
      safety_note:
        "PGx-guided dosing does not replace tacrolimus trough monitoring.",
      note: "Model returned non-JSON; delivered as text.",
    };
  }
}

// -------------------------------------------------------
//  STATIC FILES (must come before routes)
// -------------------------------------------------------
app.use(express.static(path.join(__dirname, "public")));

// -------------------------------------------------------
//  API: Raw CPIC JSON
//  GET /api/tacrolimus-cds?diplotype=*1/*1
// -------------------------------------------------------
app.get("/api/tacrolimus-cds", async (req, res) => {
  const gene = "CYP3A5";
  const diplotype = req.query.diplotype || "*1/*1";

  try {
    const payload = await callCpicTacrolimus({ gene, diplotype });
    res.json(payload);
  } catch (err) {
    console.error("Error contacting CPIC:", err);
    res.status(500).json({
      ok: false,
      status: 500,
      message: "Failed to reach CPIC API",
      details: String(err),
    });
  }
});

// -------------------------------------------------------
//  API: CPIC + LLM summary
//  GET /api/tacrolimus-cds-llm?diplotype=*1/*1
// -------------------------------------------------------
app.get("/api/tacrolimus-cds-llm", async (req, res) => {
  const gene = "CYP3A5";
  const diplotype = req.query.diplotype || "*1/*1";

  try {
    const payload = await callCpicTacrolimus({ gene, diplotype });

    // If CPIC failed, don't LLM it—return payload + message
    if (!payload.ok) {
      return res.json({
        ...payload,
        llm: {
          ok: false,
          summary: null,
          key_points: [],
          safety_note:
            "PGx-guided dosing does not replace tacrolimus trough monitoring.",
          note: "CPIC call failed; no LLM summary generated.",
        },
      });
    }

    const llm = await llmSummarizeTacrolimus(payload);

    res.json({
      ...payload,
      llm,
    });
  } catch (err) {
    console.error("Error in LLM endpoint:", err);
    res.status(500).json({
      ok: false,
      status: 500,
      message: "Failed to generate LLM summary",
      details: String(err),
    });
  }
});

// -------------------------------------------------------
//  FALLBACK: load UI for non-API
// -------------------------------------------------------
app.get(/^\/(?!api).*/, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// -------------------------------------------------------
//  START SERVER (guard against hot reload EADDRINUSE)
// -------------------------------------------------------
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`ACHOO PGx Tacrolimus CDS server running on port ${PORT}`);
    console.log(`UI available at preview URL 🟢`);
  });
}

module.exports = app;
