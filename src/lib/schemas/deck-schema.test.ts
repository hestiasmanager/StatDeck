import { DeckSchema, normalizeExtractionDeck } from "./deck-schema";
import { SAMPLE_PRESETS } from "../ai/presets";
import { resolveRowCells } from "../../components/blocks/comparison-table";

// Simple assertion test runner for standalone validation
export function testDeckSchemaValidation() {
  console.log("Running DeckSchema validation tests...");

  for (const [key, preset] of Object.entries(SAMPLE_PRESETS)) {
    const parseResult = DeckSchema.safeParse(preset);
    if (!parseResult.success) {
      console.error(`Validation failed for preset: ${key}`, parseResult.error.format());
      throw new Error(`Preset ${key} is invalid according to DeckSchema`);
    }
    console.log(`[PASS] Preset '${key}' validated successfully.`);
  }

  // Test invalid schema catching (e.g. title too short)
  const invalidDeck = {
    meta: { title: "No" }, // title too short (<3)
    kpis: [],
    charts: [],
    blocks: [],
  };

  const failResult = DeckSchema.safeParse(invalidDeck);
  if (failResult.success) {
    throw new Error("Invalid deck unexpectedly passed validation!");
  }
  console.log("[PASS] Invalid deck correctly rejected by DeckSchema directly.");

  // Test pure qualitative deck with empty kpis: []
  const qualitativeDeck = {
    meta: {
      title: "Production Incident SOP & Runbook",
      subtitle: "Standard operating procedure for handling critical P0 infrastructure alerts.",
    },
    kpis: [], // pure qualitative document - no filler badges!
    charts: [],
    blocks: [
      {
        id: "step-block-1",
        type: "numbered_steps" as const,
        title: "Triage Protocol",
        steps: [
          { step: 1, title: "Acknowledge PagerDuty Alert", description: "Acknowledge within 5 minutes of page." },
          { step: 2, title: "Open War Room", description: "Spin up incident Slack channel and video bridge." },
        ],
      },
    ],
  };

  const qualResult = DeckSchema.safeParse(qualitativeDeck);
  if (!qualResult.success) {
    throw new Error(`Pure qualitative deck failed validation: ${qualResult.error.message}`);
  }
  console.log("[PASS] Qualitative deck with kpis: [] validated successfully.");

  // Test that normalizer preserves empty kpis: [] without injecting filler badges
  const normalizedQual = normalizeExtractionDeck(qualitativeDeck);
  if (normalizedQual.kpis.length !== 0) {
    throw new Error(`Expected 0 KPIs in normalized qualitative deck, got ${normalizedQual.kpis.length}`);
  }
  console.log("[PASS] normalizeExtractionDeck preserves kpis: [] for qualitative documents.");

  // Test resilient normalizer on messy LLM payload with nulls and out-of-bound arrays
  const messyLlmPayload = {
    meta: {
      title: "Messy Financial Analysis",
      subtitle: null, // should get safe default
      date: null, // should be stripped to undefined
      category: null,
      sourceCitations: ["Source 1", "Source 2", "Source 3", "Source 4", "Source 5", "Source 6"], // > 4 items
    },
    executiveSummary: null,
    kpis: [
      { value: "$10M", label: "Revenue", delta: null, description: null },
      { value: "45%", label: "Gross Margin", delta: "+5%", deltaType: "positive" },
      { value: "120", label: "Clients", delta: null },
      { value: "99%", label: "Uptime" },
      { value: "$2M", label: "Extra KPI 5" }, // 5th KPI, should be clamped to 4
      { value: "15", label: "Extra KPI 6" },
    ],
    charts: [
      {
        type: "pie", // non-standard -> should normalize to "donut"
        title: "Cost Breakdown",
        data: [
          { label: "Engineering", value: 45 },
          { label: "Sales", value: 30 },
          { label: "Marketing", value: 15 },
          { label: "Operations", value: 10 },
        ],
      },
    ],
    blocks: [
      {
        type: "key_takeaways",
        title: null,
        bullets: [
          { headline: "Bullet 1", detail: "Detail 1" },
          { headline: "Bullet 2", detail: "Detail 2" },
          { headline: "Bullet 3", detail: "Detail 3" },
          { headline: "Bullet 4", detail: "Detail 4" },
          { headline: "Bullet 5", detail: "Detail 5" },
          { headline: "Bullet 6", detail: "Detail 6" }, // > 5 bullets -> clamped to 5
        ],
      },
    ],
  };

  const normalized = normalizeExtractionDeck(messyLlmPayload);
  const normalizedParse = DeckSchema.safeParse(normalized);

  if (!normalizedParse.success) {
    const issues = normalizedParse.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`normalizeExtractionDeck failed to produce valid DeckAST: ${issues}`);
  }

  // Assertions on normalized fields
  if (normalized.kpis.length !== 4) {
    throw new Error(`Expected 4 clamped KPIs, got ${normalized.kpis.length}`);
  }
  if (normalized.charts[0].type !== "donut") {
    throw new Error(`Expected 'pie' to normalize to 'donut', got ${normalized.charts[0].type}`);
  }
  if (normalized.meta.sourceCitations.length !== 4) {
    throw new Error(`Expected 4 clamped source citations, got ${normalized.meta.sourceCitations.length}`);
  }
  if (typeof normalized.meta.subtitle !== "string" || normalized.meta.subtitle.length === 0) {
    throw new Error("Expected non-empty subtitle fallback");
  }
  if (normalized.meta.date !== undefined) {
    throw new Error("Expected null date to be stripped to undefined");
  }
  console.log("[PASS] normalizeExtractionDeck successfully resilient to nulls, enum mapping, and array clamping.");

  // Test comparison table pipe cell splitting
  const pipeComparisonPayload = {
    meta: { title: "Regional Revenue Matrix" },
    kpis: [{ value: "$141.6K", label: "Total Revenue" }],
    charts: [],
    blocks: [
      {
        type: "comparison_table",
        headers: ["Region", "Q1 | Q2 | Q3"], // piped header
        rows: [
          { feature: "North America", colA: "$42,500 | $48,100 | $51,000" },
          { feature: "Europe", colA: "$31,200 | $34,800 | $38,000" },
        ],
      },
    ],
  };

  const pipeNormalized = normalizeExtractionDeck(pipeComparisonPayload);
  const compBlock = pipeNormalized.blocks[0];
  if (compBlock.type !== "comparison_table") {
    throw new Error("Expected comparison_table block");
  }
  if (compBlock.headers.length !== 4) {
    throw new Error(`Expected 4 split headers, got ${compBlock.headers.length} (${compBlock.headers.join(", ")})`);
  }
  // Check row.cells flat array
  if (!Array.isArray(compBlock.rows[0].cells) || compBlock.rows[0].cells.length !== 4) {
    throw new Error(`Expected row.cells to be array of 4, got ${JSON.stringify(compBlock.rows[0].cells)}`);
  }
  if (
    compBlock.rows[0].cells[0] !== "North America" ||
    compBlock.rows[0].cells[1] !== "$42,500" ||
    compBlock.rows[0].cells[2] !== "$48,100" ||
    compBlock.rows[0].cells[3] !== "$51,000"
  ) {
    throw new Error(`Unexpected row.cells content: ${JSON.stringify(compBlock.rows[0].cells)}`);
  }

  const row1Cells = resolveRowCells(compBlock.rows[0], compBlock.headers.length);
  if (row1Cells.length !== 4) {
    throw new Error(`Expected 4 resolved row cells, got ${row1Cells.length}`);
  }
  if (row1Cells[0] !== "North America" || row1Cells[1] !== "$42,500" || row1Cells[2] !== "$48,100" || row1Cells[3] !== "$51,000") {
    throw new Error(`Unexpected resolved cell contents: ${JSON.stringify(row1Cells)}`);
  }
  console.log("[PASS] comparison_table flat cells array and 1-to-1 column mapping verified.");

  // Test explicit cells format:
  const explicitCellsPayload = {
    meta: { title: "Direct Matrix" },
    kpis: [{ value: "100%", label: "Target" }],
    charts: [],
    blocks: [
      {
        type: "comparison_table",
        headers: ["Region", "Product", "Q1 Rev"],
        rows: [
          { cells: ["West", "Enterprise Suite", "$90,900"] },
          { cells: ["East", "Pro Plan", "$54,500"] },
        ],
      },
    ],
  };
  const normExplicit = normalizeExtractionDeck(explicitCellsPayload);
  const explicitTable = normExplicit.blocks[0];
  if (explicitTable.type !== "comparison_table") throw new Error("Expected comparison_table");
  if (explicitTable.headers[0] !== "Region" || explicitTable.headers[1] !== "Product" || explicitTable.headers[2] !== "Q1 Rev") {
    throw new Error("Headers shifted or mutated unexpectedly");
  }
  if (
    explicitTable.rows[0].cells[0] !== "West" ||
    explicitTable.rows[0].cells[1] !== "Enterprise Suite" ||
    explicitTable.rows[0].cells[2] !== "$90,900"
  ) {
    throw new Error(`Column 1-to-1 mapping failed: ${JSON.stringify(explicitTable.rows[0].cells)}`);
  }
  console.log("[PASS] Explicit cells 1-to-1 mapping without column shift verified.");

  // Test edge cases: 130+ char title, negative numbers in chart, 15 rows, duplicated slides with slideOrder
  const stressDeck = {
    id: "proj-stress-test-12345", // non-UUID id
    meta: {
      title: "Quarterly Comprehensive Strategic Performance Review & Financial Retrospective Across Enterprise Geographic Divisions and Global Business Units (130+ chars)",
      subtitle: "Detailed retrospective highlighting margin pressures, EBITDA leverage, and supply chain contraction across fiscal year operating cycles.",
      category: "Enterprise Financial Operations",
      sourceCitations: ["SEC Form 10-K Filings", "Internal Financial Ledger Q4", "Audited Financial Statements"],
    },
    kpis: [
      { id: "kpi-1", label: "Gross Annual Recurring Revenue Velocity", value: "$48.2M", delta: "+24.5% YoY", deltaType: "positive" as const },
      { id: "kpi-2", label: "Net Operating Margin Loss", value: "-$12.4M", delta: "-8.2%", deltaType: "negative" as const },
      { id: "kpi-3", label: "Net Revenue Retention", value: "114%", delta: "+2%", deltaType: "positive" as const },
      { id: "kpi-4", label: "Customer Acquisition Cost Ratio", value: "3.2x", delta: "Optimal", deltaType: "neutral" as const },
      { id: "kpi-5", label: "Duplicated 5th KPI metric", value: "$8.1M", delta: "+1.2%", deltaType: "positive" as const },
    ],
    charts: [
      {
        id: "chart-1",
        type: "bar" as const,
        title: "Net Segment Profitability with Negative Operating Margins and Expanded 15-Row Series",
        unit: "$K",
        data: [
          { label: "Segment Alpha", value: 120000 },
          { label: "Segment Beta", value: -45000 }, // Negative value
          { label: "Segment Gamma", value: -100 },   // Negative value
          { label: "Segment Delta", value: 85000 },
          { label: "Segment Epsilon", value: 42000 },
          { label: "Segment Zeta", value: -18000 },
          { label: "Segment Eta", value: 31000 },
          { label: "Segment Theta", value: 95000 },
          { label: "Segment Iota", value: -64000 },
          { label: "Segment Kappa", value: 11000 },
          { label: "Segment Lambda", value: 73000 },
          { label: "Segment Mu", value: 54000 },
          { label: "Segment Nu", value: -22000 }, // 13th row (> 12)
          { label: "Segment Xi", value: 68000 },  // 14th row
          { label: "Segment Omicron", value: 89000 }, // 15th row
        ],
        chartInsight: "Operating margins demonstrated sharp negative variance in Beta (-$45K) and Iota (-$64K).",
      },
      // 7 charts (> 6)
      { id: "chart-2", type: "horizontal_bar" as const, title: "Chart 2", data: [{ label: "A", value: 10 }, { label: "B", value: 20 }] },
      { id: "chart-3", type: "donut" as const, title: "Chart 3", data: [{ label: "A", value: 30 }, { label: "B", value: 70 }] },
      { id: "chart-4", type: "line" as const, title: "Chart 4", data: [{ label: "A", value: 15 }, { label: "B", value: 25 }] },
      { id: "chart-5", type: "area" as const, title: "Chart 5", data: [{ label: "A", value: 40 }, { label: "B", value: 60 }] },
      { id: "chart-6", type: "bar" as const, title: "Chart 6", data: [{ label: "A", value: 5 }, { label: "B", value: 95 }] },
      { id: "chart-7", type: "bar" as const, title: "Chart 7", data: [{ label: "A", value: 50 }, { label: "B", value: 50 }] },
    ],
    blocks: [
      {
        id: "block-1",
        type: "key_takeaways" as const,
        title: "Single Bullet Core Metrics Summary from Filmstrip Duplicate",
        bullets: [
          {
            headline: "Single KPI Duplicated Takeaway Headline Exceeding Fifty Characters Easily",
            detail: "Metric details and observations.",
          },
        ],
      },
    ],
    slideOrder: ["cover", "kpis", "chart-1", "chart-2", "chart-3", "chart-4", "chart-5", "chart-6", "chart-7", "block-1", "outro"],
  };

  const stressResult = DeckSchema.safeParse(stressDeck);
  if (!stressResult.success) {
    const issues = stressResult.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Stress testing deck unexpectedly failed validation: ${issues}`);
  }
  console.log("[PASS] Stress deck with 130+ char title, negative values, 15 rows, 7 charts, 5 KPIs, 1-bullet takeaways, and slideOrder validated successfully.");

  console.log("All DeckSchema tests passed!");
}

if (process.argv[1]?.endsWith("deck-schema.test.ts")) {
  testDeckSchemaValidation();
}
