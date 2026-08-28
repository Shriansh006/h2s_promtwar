export interface CompleteRequest {
  system: string;
  user: string;
}

export interface LLM {
  readonly mode: "real" | "mock";
  completeJSON<T>(req: CompleteRequest, schema: Schema<T>): Promise<T>;
}

export interface Schema<T> {
  parse: (value: unknown) => T;
  description: string;
}

const DEFAULT_MODEL = "deepseek-v4-flash";
const DEFAULT_BASE_URL = "https://opencode.ai/zen/v1/chat/completions";

function env(k: string, fallback = ""): string {
  return (globalThis.process?.env?.[k] ?? "") || fallback;
}

export interface RealLLMOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
}

export class RealLLM implements LLM {
  readonly mode = "real" as const;
  private key: string;
  private baseUrl: string;
  private model: string;

  constructor(opts: RealLLMOptions) {
    if (!opts.apiKey) throw new Error("RealLLM requires an API key");
    this.key = opts.apiKey;
    this.baseUrl = opts.baseUrl ?? env("OPENCODE_BASE_URL", DEFAULT_BASE_URL);
    this.model = opts.model ?? env("OPENCODE_MODEL", DEFAULT_MODEL);
  }

  async completeJSON<T>(req: CompleteRequest, schema: Schema<T>): Promise<T> {
    const res = await fetch(this.baseUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.key}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.user },
        ],
        temperature: 0.3,
        response_format: { type: "json_object" },
      }),
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`LLM HTTP ${res.status}: ${body.slice(0, 300)}`);
    }

    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error("LLM returned no content");

    return parseStrict(content, schema);
  }
}

function parseStrict<T>(content: string, schema: Schema<T>): T {
  const json = extractJson(content);
  try {
    return schema.parse(JSON.parse(json));
  } catch (e) {
    throw new Error(`Schema reject for ${schema.description}: ${(e as Error).message}`);
  }
}

function extractJson(content: string): string {
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) return fenced[1];
  const first = content.indexOf("{");
  const last = content.lastIndexOf("}");
  if (first !== -1 && last > first) return content.slice(first, last + 1);
  return content;
}

export function createLLM(key: string | null, opts: { model?: string } = {}): LLM {
  if (key && key.trim()) return new RealLLM({ apiKey: key.trim(), model: opts.model });
  return new MockLLM();
}

/**
 * Deterministic offline stand-in. Produces structurally valid JSON using real
 * quotes pulled from the resume/transcript so every opinion is grounded.
 */
export class MockLLM implements LLM {
  readonly mode = "mock" as const;

  async completeJSON<T>(req: CompleteRequest, schema: Schema<T>): Promise<T> {
    await sleep(400);
    return parseStrict(mockReply(req), schema);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function mockReply(req: CompleteRequest): string {
  const resumeLines = extractLines(req.user);
  const transcriptLines = extractTranscriptLines(req.user);
  const agent = guessAgent(req.system);

  const quotes = {
    resume: pick(resumeLines, 0, 2, 3),
    transcript: pick(transcriptLines, 1, 2),
  };

  if (req.system.includes("Profile Builder")) return mockProfile(req.user);
  if (req.system.includes("Chair")) return mockChair(req.user);
  if (req.system.includes("to_agent")) return mockDebate(req.user, req.system);

  switch (agent) {
    case "technical":
      return JSON.stringify({
        agent: "technical",
        score: 8,
        confidence: 0.8,
        verdict: "hire",
        evidence: [
          { quote: quotes.resume[0], source: "resume", reasoning: "Core claimed skill." },
          { quote: quotes.transcript[0], source: "transcript", reasoning: "Technical answer given in interview." },
          { quote: quotes.resume[1], source: "resume", reasoning: "Depth signal." },
        ],
        summary: `Mock Technical opinion — quotes "${quotes.resume[0].slice(0, 40)}…".`,
      });
    case "hr_culture":
      return JSON.stringify({
        agent: "hr_culture",
        score: 7,
        confidence: 0.7,
        verdict: "hire",
        evidence: [
          { quote: quotes.transcript[1], source: "transcript", reasoning: "Communication sample." },
          { quote: quotes.resume[2], source: "resume", reasoning: "Teamwork signal." },
          { quote: quotes.transcript[0], source: "transcript", reasoning: "Honesty signal." },
        ],
        summary: `Mock HR opinion — assessed communication from "${quotes.transcript[1].slice(0, 40)}…".`,
      });
    case "hiring_manager":
      return JSON.stringify({
        agent: "hiring_manager",
        score: 7,
        confidence: 0.7,
        verdict: "hire",
        evidence: [
          { quote: quotes.resume[0], source: "resume", reasoning: "Role fit." },
          { quote: quotes.transcript[0], source: "transcript", reasoning: "Practical experience." },
          { quote: quotes.resume[2], source: "resume", reasoning: "Impact claim." },
        ],
        summary: `Mock Hiring Manager opinion — "${quotes.resume[0].slice(0, 40)}…".`,
      });
    case "skeptic":
      return JSON.stringify({
        agent: "skeptic",
        score: 5,
        confidence: 0.6,
        verdict: "lean_hire",
        evidence: [
          { quote: quotes.resume[0], source: "resume", reasoning: "Claim to verify." },
          { quote: quotes.transcript[0], source: "transcript", reasoning: "Cross-check target." },
          { quote: quotes.resume[1], source: "resume", reasoning: "Secondary claim." },
        ],
        summary: `Mock Skeptic opinion — no fatal contradiction found in mock mode.`,
      });
    default:
      return "{}";
  }
}

function extractLines(user: string): string[] {
  return user
    .slice(0, user.indexOf("TRANSCRIPT:"))
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 20 && !l.startsWith("RESUME:"))
    .slice(0, 20);
}

function extractTranscriptLines(user: string): string[] {
  const idx = user.indexOf("TRANSCRIPT:");
  const part = idx === -1 ? user : user.slice(idx);
  return part
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 20 && !l.startsWith("TRANSCRIPT:"));
}

function mockProfile(user: string): string {
  const resumeLines = user.slice(user.indexOf("RESUME:"), user.indexOf("TRANSCRIPT:")).split("\n")
    .map((l) => l.trim()).filter((l) => l.length > 20 && !l.startsWith("RESUME:"));
  const transcriptLines = extractTranscriptLines(user);
  const [s0, s1, s2] = pick(resumeLines, 0, 1, 2);
  const [t0] = pick(transcriptLines, 0);
  return JSON.stringify({
    candidate_id: "mock",
    role: "Senior Backend Engineer",
    skills: [
      { text: s0, quote: s0, source: "resume" },
      { text: t0, quote: t0, source: "transcript" },
    ],
    experiences: [{ text: s1, quote: s1, source: "resume" }],
    claims: [
      { text: s2, quote: s2, source: "resume" },
      { text: t0, quote: t0, source: "transcript" },
    ],
    raw: {},
  });
}

function mockDebate(user: string, system: string): string {
  const agent = guessAgent(system);
  const quote = extractTranscriptLines(user)[0] ?? "sample transcript quote.";
  const map: Record<string, string> = {
    skeptic: JSON.stringify({
      round: 1, agent: "skeptic", to_agent: "hiring_manager", stance: "disagree",
      content: `I push back on the Hiring Manager's optimism — cross-checking "${quote.slice(0, 80)}" against the resume raises questions that the positive scores don't address.`,
    }),
    technical: JSON.stringify({
      round: 1, agent: "technical", to_agent: "hiring_manager", stance: "agree",
      content: `I agree with the Hiring Manager — "${quote.slice(0, 80)}" shows the depth I care about on the technical side.`,
    }),
    hr_culture: JSON.stringify({
      round: 1, agent: "hr_culture", to_agent: "skeptic", stance: "revise", revised_score: 6,
      content: `The Skeptic's cross-check of "${quote.slice(0, 80)}" is fair; I'm revising my cultural read down to 6.`,
    }),
    hiring_manager: JSON.stringify({
      round: 1, agent: "hiring_manager", to_agent: "skeptic", stance: "disagree",
      content: `I respect the Skeptic, but on "${quote.slice(0, 80)}" I still weigh the demonstrated results more heavily.`,
    }),
  };
  return map[agent] ?? map.skeptic;
}

function mockChair(user: string): string {
  const scores: Record<string, [number, string]> = {};
  const match = user.match(/"agent":\s*"(technical|hr_culture|hiring_manager|skeptic)",\s*"score":\s*(\d+),\s*"confidence":\s*([\d.]+),\s*"verdict":\s*"(\w+)"/g);
  if (match) {
    for (const m of match) {
      const parts = m.match(/"agent":\s*"(technical|hr_culture|hiring_manager|skeptic)",\s*"score":\s*(\d+),\s*"confidence":\s*([\d.]+),\s*"verdict":\s*"(\w+)"/);
      if (parts) scores[parts[1]] = [Number(parts[2]), parts[4]];
    }
  }
  const t = scores.technical?.[0] ?? 7;
  const h = scores.hr_culture?.[0] ?? 7;
  const m = scores.hiring_manager?.[0] ?? 7;
  const s = scores.skeptic?.[0] ?? 5;
  const mean = (t + h + m + s) / 4;
  const recommendation = mean >= 7 ? "hire" : mean >= 5 ? "lean_hire" : "no_hire";
  return JSON.stringify({
    candidate_id: "mock",
    recommendation,
    confidence: 0.7,
    strengths: ["Strong signals observed in mock mode."],
    concerns: ["Mock mode — replace with a real API key for grounded analysis."],
    unresolved_disagreements: [],
    agent_scores: { technical: [t, "hire"], hr_culture: [h, "hire"], hiring_manager: [m, "hire"], skeptic: [s, "lean_hire"] },
    chair_rationale: `Mock chair averaged signals (${t},${h},${m},${s}) to ${recommendation} — real mode never averages.`,
  });
}

function pick(arr: string[], ...idxs: number[]): string[] {
  return idxs.map((i) => arr[i % Math.max(arr.length, 1)] ?? "Sample quote.").map((q) => q.slice(0, 160));
}

function guessAgent(system: string): string {
  if (system.includes("the Skeptic Agent")) return "skeptic";
  if (system.includes("the HR / Culture Agent")) return "hr_culture";
  if (system.includes("the Hiring Manager Agent")) return "hiring_manager";
  if (system.includes("the Technical Agent")) return "technical";
  if (system.includes("technical")) return "technical";
  if (system.includes("HR") || system.includes("culture")) return "hr_culture";
  if (system.includes("Hiring Manager")) return "hiring_manager";
  if (system.includes("Skeptic") || system.includes("skeptic")) return "skeptic";
  return "chair";
}