import type { LLM } from "./llm";
import { buildProfile, type CandidateInput } from "./profile";
import { PERSONA_BRIEFS, debateSystem, CHAIR_SYSTEM } from "./personas";
import { opinionSchema, debateTurnSchema, finalReportSchema } from "./validators";
import type {
  AgentOpinion,
  DebateTurn,
  FinalReport,
  PipelineResult,
  Profile,
  SSEEvent,
  Verdict,
  AgentId,
} from "./schemas";

export interface PipelineOpts {
  emit?: (e: SSEEvent) => void;
}

const DEBATE_ORDER: AgentId[] = ["skeptic", "technical", "hr_culture", "hiring_manager"];

function emit(opts: PipelineOpts, e: SSEEvent) {
  opts.emit?.(e);
}

export async function runPipeline(llm: LLM, input: CandidateInput, opts: PipelineOpts = {}): Promise<PipelineResult> {
  emit(opts, { type: "status", stage: "profile", message: "Reading resume + transcript…" });
  const profile = await buildProfile(llm, input);
  emit(opts, { type: "profile", profile });

  emit(opts, { type: "status", stage: "opinions", message: "Four panelists deliberating independently…" });
  const opinions = await runIndependentOpinions(llm, profile);
  for (const o of opinions) emit(opts, { type: "opinion", opinion: o });

  emit(opts, { type: "status", stage: "debate", message: "The council is arguing…" });
  const debate = await runDebate(llm, profile, opinions);
  for (const t of debate) emit(opts, { type: "debate", turn: t });

  emit(opts, { type: "status", stage: "decision", message: "The Chair weighs the evidence…" });
  const veto = computeVeto(opinions, debate);
  const report = await runChair(llm, input.id, profile, opinions, debate, veto);
  emit(opts, { type: "decision", report });

  emit(opts, { type: "status", stage: "done", message: "Verdict reached." });
  return { profile, opinions, debate, report };
}

async function runIndependentOpinions(llm: LLM, profile: Profile): Promise<AgentOpinion[]> {
  const tasks = (Object.keys(PERSONA_BRIEFS) as AgentId[]).map(async (agent) => {
    const brief = PERSONA_BRIEFS[agent];
    const opinion = await llm.completeJSON(
      { system: brief.system, user: `PROFILE: ${JSON.stringify(profile)}\n\nAnswer as ${brief.name} (agent "${agent}").` },
      opinionSchema,
    );
    return opinion as AgentOpinion;
  });
  return Promise.all(tasks);
}

async function runDebate(llm: LLM, profile: Profile, opinions: AgentOpinion[]): Promise<DebateTurn[]> {
  const opinionsBlob = JSON.stringify(opinions, null, 2);
  const turns: DebateTurn[] = [];
  for (const agent of DEBATE_ORDER) {
    const brief = PERSONA_BRIEFS[agent];
    const turn = (await llm.completeJSON(
      { system: debateSystem(brief), user: `PROFILE: ${JSON.stringify(profile)}\n\nALL PANEL OPINIONS:\n${opinionsBlob}\n\nReply to one panelist by name.` },
      debateTurnSchema,
    )) as DebateTurn;
    turns.push(turn);
  }
  const references = turns.some((t) => t.to_agent !== null && t.to_agent !== t.agent);
  if (!references) {
    emit({}, { type: "error", message: "Debate degraded: no panelist referenced another. Re-running." });
    throw new Error("Debate degraded: no panelist referenced another agent");
  }
  return turns;
}

/** Deterministic rule layer: a fatal contradiction that nobody rebutted vetoes the hire. */
function computeVeto(opinions: AgentOpinion[], debate: DebateTurn[]): boolean {
  const skeptic = opinions.find((o) => o.agent === "skeptic");
  if (!skeptic) return false;

  const crossSource = skeptic.evidence.some((e) => e.source === "resume") && skeptic.evidence.some((e) => e.source === "transcript");
  if (!crossSource) return false;

  const rebutted = debate.some((t) => t.to_agent === "skeptic");
  const skepticNegative = skeptic.score <= 3;

  return crossSource && skepticNegative && !rebutted;
}

async function runChair(
  llm: LLM,
  candidateId: string,
  profile: Profile,
  opinions: AgentOpinion[],
  debate: DebateTurn[],
  veto: boolean,
): Promise<FinalReport> {
  const ledger = opinions.map((o) => ({
    agent: o.agent,
    score: o.score,
    confidence: o.confidence,
    evidence: o.evidence,
  }));

  const user = [
    `CANDIDATE: ${candidateId} (${profile.role})`,
    `PROFILE: ${JSON.stringify(profile)}`,
    `EVIDENCE LEDGER: ${JSON.stringify(ledger)}`,
    `DEBATE: ${JSON.stringify(debate)}`,
    veto ? `RULE LAYER VETO ACTIVE: the Skeptic found a resume↔transcript contradiction that no panelist rebutted with counter-evidence. This caps the verdict at strong_no_hire regardless of other scores.` : "",
  ].join("\n\n");

  let report = (await llm.completeJSON(
    { system: CHAIR_SYSTEM, user },
    {
      parse: (v) => {
        const r = finalReportSchema.parse(v) as FinalReport;
        return { ...r, candidate_id: candidateId };
      },
      description: "FinalReport",
    },
  )) as FinalReport;

  if (veto) {
    report = {
      ...report,
      recommendation: "strong_no_hire",
      confidence: Math.min(0.95, Math.max(report.confidence, 0.9)),
      chair_rationale: `${report.chair_rationale}\n\n[Rule layer] A verified resume↔transcript contradiction was never rebutted with counter-evidence — this overrides the panel's overall impression.`,
    };
  }
  return report;
}

export { computeVeto };
export type { Verdict };