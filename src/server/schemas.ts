export type AgentId = "technical" | "hr_culture" | "hiring_manager" | "skeptic";

export type Verdict = "strong_hire" | "hire" | "lean_hire" | "no_hire" | "strong_no_hire";

export interface Evidence {
  quote: string;
  source: "resume" | "transcript";
  reasoning: string;
}

export interface AgentOpinion {
  agent: AgentId;
  score: number;
  confidence: number;
  verdict: Verdict;
  evidence: Evidence[];
  summary: string;
}

export interface DebateTurn {
  round: number;
  agent: AgentId;
  to_agent: AgentId | null;
  stance: "agree" | "disagree" | "revise" | null;
  revised_score?: number;
  content: string;
}

export interface Profile {
  candidate_id: string;
  role: string;
  skills: Fact[];
  experiences: Fact[];
  claims: Fact[];
  raw: { resume: string; transcript: string };
}

export interface Fact {
  text: string;
  quote: string;
  source: "resume" | "transcript";
}

export interface FinalReport {
  candidate_id: string;
  recommendation: Verdict;
  confidence: number;
  strengths: string[];
  concerns: string[];
  unresolved_disagreements: string[];
  agent_scores: Record<AgentId, [number, Verdict]>;
  chair_rationale: string;
}

export interface PipelineResult {
  profile: Profile;
  opinions: AgentOpinion[];
  debate: DebateTurn[];
  report: FinalReport;
}

export type SSEEvent =
  | { type: "status"; stage: string; message: string }
  | { type: "profile"; profile: Profile }
  | { type: "opinion"; opinion: AgentOpinion }
  | { type: "debate"; turn: DebateTurn }
  | { type: "decision"; report: FinalReport }
  | { type: "error"; message: string };

export interface PersonaMeta {
  id: AgentId;
  name: string;
  job: string;
  color: string;
  emoji: string;
}

export const PERSONAS: PersonaMeta[] = [
  { id: "technical", name: "Technical", job: "Skill & depth check", color: "#0a84ff", emoji: "⚙️" },
  { id: "hr_culture", name: "HR / Culture", job: "Communication & honesty", color: "#ff6b6b", emoji: "🤝" },
  { id: "hiring_manager", name: "Hiring Manager", job: "Is it worth hiring?", color: "#5e5ce6", emoji: "🧭" },
  { id: "skeptic", name: "Skeptic", job: "Contradictions & red flags", color: "#ff453a", emoji: "🔎" },
];