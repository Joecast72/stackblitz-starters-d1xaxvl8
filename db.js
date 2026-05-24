// index.js
const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

const CPIC_BASE = "https://api.cpicpgx.org/v1";


// -------------------------------------------------------
// Helper: turn "*1/*3" into { CYP3A5: { "*1": 1, "*3": 1 } }
// -------------------------------------------------------
function buildDiplotypeLookup(gene, diplotype) {
  const alleles = diplotype
    .split("/")
    .map(a => a.trim())
    .filter(Boolean);

  const counts = {};
  for (const allele of alleles) {
    counts[allele] = (counts[allele] || 0) + 1;
  }

  return { [gene]: counts };
}


// -------------------------------------------------------
//  STATIC FILES  (THIS MUST COME FIRST!)
//  Serves everything inside /public
// -------------------------------------------------------
app.use(express.static(path.join(__dirname, "public")));


// -------------------------------------------------------
//  API ROUTES
//  GET /api/tacrolimus-cds?diplotype=*1/*1
// -------------------------------------------------------
app.get("/api/tacrolimus-cds", async (req, res) => {
  const gene = "CYP3A5";
  const diplotype = req.query.diplotype || "*1/*1";

  // Build CPIC lookup payload
  const diplotypeLookup = buildDiplotypeLookup(gene, diplotype);

  // CPIC API URL
  const url =
    `${CPIC_BASE}/rpc/recommendation_lookup` +
    `?diplotypelookup=${encodeURIComponent(JSON.stringify(diplotypeLookup))}` +
    `&drugname=eq.tacrolimus`;

  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json" }
    });

    let data = null;
    let errorBody = null;

    if (!response.ok) {
      errorBody = await response.text();
    } else {
      data = await response.json();
    }

    res.json({
      ok: response.ok,
      status: response.status,
      url,
      gene,
      diplotype,
      diplotypeLookup,
      count: Array.isArray(data) ? data.length : 0,
      cpic: data,
      error: errorBody
    });

  } catch (err) {
    console.error("Error contacting CPIC:", err);
    res.status(500).json({
      ok: false,
      status: 500,
      message: "Failed to reach CPIC API",
      details: String(err)
    });
  }
});


// -------------------------------------------------------
//  FALLBACK ROUTE
//  Any non-API request loads the UI
// -------------------------------------------------------
app.get(/^\/(?!api).*/, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});


// -------------------------------------------------------
//  START SERVER  (THIS MUST BE LAST)
// -------------------------------------------------------
app.listen(PORT, () => {
  console.log(`ACHOO PGx Tacrolimus CDS server running on port ${PORT}`);
  console.log(`UI available at preview URL 🟢`);
});
