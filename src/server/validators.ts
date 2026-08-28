import { z } from "zod";
import type { Schema } from "./llm";

export const AgentIdSchema = z.enum(["technical", "hr_culture", "hiring_manager", "skeptic"]);
export const VerdictSchema = z.enum(["strong_hire", "hire", "lean_hire", "no_hire", "strong_no_hire"]);

export const EvidenceSchema = z.object({
  quote: z.string().min(5),
  source: z.enum(["resume", "transcript"]),
  reasoning: z.string().min(5),
});

export const AgentOpinionSchema = z.object({
  agent: AgentIdSchema,
  score: z.number().int().min(1).max(10),
  confidence: z.number().min(0).max(1),
  verdict: VerdictSchema,
  evidence: z.array(EvidenceSchema).min(3),
  summary: z.string().min(10),
});

export const DebateTurnSchema = z.object({
  round: z.number().int().min(1),
  agent: AgentIdSchema,
  to_agent: AgentIdSchema.nullable(),
  stance: z.enum(["agree", "disagree", "revise"]).nullable(),
  revised_score: z.number().int().min(1).max(10).optional(),
  content: z.string().min(10),
});

export const ProfileSchema = z.object({
  candidate_id: z.string(),
  role: z.string(),
  skills: z.array(z.object({ text: z.string(), quote: z.string(), source: z.enum(["resume", "transcript"]) })),
  experiences: z.array(z.object({ text: z.string(), quote: z.string(), source: z.enum(["resume", "transcript"]) })),
  claims: z.array(z.object({ text: z.string(), quote: z.string(), source: z.enum(["resume", "transcript"]) })),
  raw: z.object({ resume: z.string(), transcript: z.string() }),
});

export const FinalReportSchema = z.object({
  candidate_id: z.string(),
  recommendation: VerdictSchema,
  confidence: z.number().min(0).max(1),
  strengths: z.array(z.string()).min(1),
  concerns: z.array(z.string()),
  unresolved_disagreements: z.array(z.string()),
  agent_scores: z.record(AgentIdSchema, z.tuple([z.number(), VerdictSchema])),
  chair_rationale: z.string().min(10),
});

export const profileSchema: Schema<typeof ProfileSchema._output> = {
  parse: (v) => ProfileSchema.parse(v),
  description: "Profile",
};

export const opinionSchema: Schema<typeof AgentOpinionSchema._output> = {
  parse: (v) => AgentOpinionSchema.parse(v),
  description: "AgentOpinion",
};

export const debateTurnSchema: Schema<typeof DebateTurnSchema._output> = {
  parse: (v) => DebateTurnSchema.parse(v),
  description: "DebateTurn",
};

export const finalReportSchema: Schema<typeof FinalReportSchema._output> = {
  parse: (v) => FinalReportSchema.parse(v),
  description: "FinalReport",
};

export { z };