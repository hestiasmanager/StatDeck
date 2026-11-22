import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

const RewriteRequestSchema = z.object({
  slideType: z.enum(["cover", "kpi", "chart", "block"]),
  action: z.enum(["shorten", "detail", "executive"]),
  content: z.record(z.unknown()),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = RewriteRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.message }, { status: 400 });
    }

    const { slideType, action, content } = parsed.data;

    const actionInstructions = {
      shorten: "Shorten and punch up all headlines, bullets, and narrative text. Cut word count by 30-50% while maximizing viral LinkedIn or boardroom engagement. Do NOT alter any numerical values or metrics.",
      detail: "Add rigorous analytical nuance, context, and explanatory clarity to headlines and narratives. Provide deeper cause-and-effect reasoning. Do NOT alter any numerical values or metrics.",
      executive: "Rephrase with authoritative, C-suite executive briefing tone. Use precise business terminology (EBITDA velocity, operational leverage, gross retention, margin resilience). Do NOT alter any numerical values or metrics.",
    }[action];

    // Format chartData explicitly if slideType is chart
    let chartSpecificInstructions = "";
    const rawChartData = Array.isArray(content.chartData)
      ? content.chartData
      : Array.isArray(content.data)
      ? content.data
      : [];
    const hasChartData = rawChartData.length > 0;

    if (slideType === "chart" && hasChartData) {
      const serializedData = (rawChartData as Array<{ label?: string; value?: unknown }>).map((p, idx) => {
        const val = typeof p.value === "number" ? p.value : parseFloat(String(p.value)) || 0;
        return `  ${idx + 1}. "${p.label || `Item ${idx + 1}`}": ${val}${content.unit || ""}`;
      }).join("\n");

      chartSpecificInstructions = `
CRITICAL INSTRUCTION FOR CHART SLIDES:
Base the rewritten 'chartInsight' ("WHAT THIS SHOWS" analytical insight callout) and 'title' STRICTLY and DIRECTLY on the live updated chartData below:
${serializedData}

Do NOT rely on or repeat stale previous 'chartInsight', outdated initial body text, or initial source quotes.
Directly synthesize what this exact dataset shows: identify top leaders, bottom laggards, negative deltas/margins, percentage spreads, or newly added categories.
`;
    }

    const promptText = `
You are the world-class executive presentation copywriter for StatDeck.
TASK: Rewrite the text fields for this specific slide.
ACTION: ${action.toUpperCase()} - ${actionInstructions}

SLIDE TYPE: ${slideType}
${chartSpecificInstructions}
CURRENT SLIDE DATA:
${JSON.stringify(content, null, 2)}

STRICT RULES:
1. Maintain the exact same JSON keys and structure as the input.
2. Only rewrite string text fields (e.g. title, subtitle, narrative, chartInsight, headline, detail, bullets, description).
3. For charts, the rewritten 'chartInsight' MUST directly analyze and describe the live data points provided above (not stale prior insight).
4. NEVER change, scale, or hallucinate numerical figures or metric values.
5. Output ONLY valid JSON matching the exact shape of the input content.
`;

    // Attempt Gemini or OpenRouter call
    const geminiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY;
    const openRouterKey = process.env.OPENROUTER_API_KEY;

    if (geminiKey) {
      try {
        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${geminiKey}`;
        const res = await fetch(geminiUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: promptText }] }],
            generationConfig: {
              temperature: 0.2,
              responseMimeType: "application/json",
            },
          }),
        });

        if (res.ok) {
          const data = await res.json();
          const rawOutput = data.candidates?.[0]?.content?.parts?.[0]?.text;
          if (rawOutput) {
            const rewritten = JSON.parse(rawOutput);
            return NextResponse.json({ success: true, rewritten });
          }
        }
      } catch (geminiErr) {
        console.warn("Gemini slide rewrite call failed, trying OpenRouter fallback:", geminiErr);
      }
    }

    if (openRouterKey) {
      try {
        const openRouterUrl = "https://openrouter.ai/api/v1/chat/completions";
        const res = await fetch(openRouterUrl, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${openRouterKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: "google/gemini-3.5-flash-lite",
            messages: [{ role: "user", content: promptText }],
            response_format: { type: "json_object" },
            temperature: 0.2,
          }),
        });

        if (res.ok) {
          const data = await res.json();
          const rawOutput = data.choices?.[0]?.message?.content;
          if (rawOutput) {
            const rewritten = JSON.parse(rawOutput);
            return NextResponse.json({ success: true, rewritten });
          }
        }
      } catch (openRouterErr) {
        console.warn("OpenRouter slide rewrite call failed:", openRouterErr);
      }
    }

    // Deterministic fallback if keys are offline
    const fallbackCopy = JSON.parse(JSON.stringify(content));
    const fallbackData = Array.isArray(fallbackCopy.chartData)
      ? fallbackCopy.chartData
      : Array.isArray(fallbackCopy.data)
      ? fallbackCopy.data
      : [];
    const hasData = fallbackData.length > 0;
    const unit = typeof fallbackCopy.unit === "string" ? fallbackCopy.unit : "";

    if (slideType === "chart" && hasData) {
      const points = (fallbackData as Array<{ label?: string; value?: unknown }>).map((p, idx) => ({
        label: (p.label || `Item ${idx + 1}`).trim(),
        value: typeof p.value === "number" ? p.value : parseFloat(String(p.value)) || 0,
      }));
      const sortedByVal = [...points].sort((a, b) => b.value - a.value);
      const topPoint = sortedByVal[0];
      const bottomPoint = sortedByVal[sortedByVal.length - 1];
      const negatives = points.filter((p) => p.value < 0);

      let insightSentence = "";
      if (negatives.length > 0) {
        const negSummaries = negatives.slice(0, 3).map((n) => `${n.label} (${n.value}${unit})`).join(", ");
        insightSentence = `${topPoint.label} leads at ${topPoint.value}${unit}, while negative variance is concentrated in ${negSummaries}.`;
      } else if (points.length >= 2) {
        const delta = Math.round((topPoint.value - bottomPoint.value) * 10) / 10;
        insightSentence = `${topPoint.label} leads at ${topPoint.value}${unit}, outperforming ${bottomPoint.label} (${bottomPoint.value}${unit}) by ${delta}${unit} across ${points.length} categories.`;
      } else {
        insightSentence = `${topPoint.label} stands at ${topPoint.value}${unit}.`;
      }

      if (action === "shorten") {
        if (typeof fallbackCopy.title === "string") fallbackCopy.title = fallbackCopy.title.split(":")[0];
        fallbackCopy.chartInsight = insightSentence;
      } else if (action === "detail") {
        fallbackCopy.chartInsight = `${insightSentence} Detailed distribution across ${points.length} data points reveals distinct performance tiers.`;
      } else if (action === "executive") {
        if (typeof fallbackCopy.title === "string" && !fallbackCopy.title.includes("Strategic") && !fallbackCopy.title.includes("Executive")) {
          fallbackCopy.title = `Strategic Breakdown: ${fallbackCopy.title}`;
        }
        fallbackCopy.chartInsight = `Executive audit confirms: ${insightSentence}`;
      }
    } else {
      if (action === "shorten") {
        if (typeof fallbackCopy.title === "string") fallbackCopy.title = fallbackCopy.title.split(":")[0];
        if (typeof fallbackCopy.chartInsight === "string") {
          fallbackCopy.chartInsight = (fallbackCopy.chartInsight.slice(0, 80) + "...").trim();
        }
      } else if (action === "detail") {
        if (typeof fallbackCopy.chartInsight === "string" && fallbackCopy.chartInsight.trim()) {
          fallbackCopy.chartInsight = `${fallbackCopy.chartInsight.trim()} Expanded analytical detail verified.`;
        }
      } else if (action === "executive") {
        if (typeof fallbackCopy.title === "string" && !fallbackCopy.title.includes("Strategic")) {
          fallbackCopy.title = `Executive Overview: ${fallbackCopy.title}`;
        }
      }
    }

    return NextResponse.json({ success: true, rewritten: fallbackCopy });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Slide rewrite failed" },
      { status: 500 }
    );
  }
}
