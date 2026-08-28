import { describe, expect, test } from "bun:test";
import { MockLLM } from "./llm";
import { buildProfile } from "./profile";
import { runPipeline } from "./pipeline";
import type { SSEEvent } from "./schemas";

const resume = `Backend Engineer, FinScale (2021-present)
- Cut p95 latency 40% by moving hot endpoints to an async pipeline.
- Led migration of a monolith to 12 microservices.

SKILLS
Python, Go, PostgreSQL, Redis, Docker, FastAPI`;

const transcript = `Interviewer: Walk me through the retry system.
Aisha: We used idempotency keys with Redis for the hot path and Postgres as source of truth.
Interviewer: Weaknesses?
Aisha: Honestly, I'm not strong on Kubernetes yet.`;

const input = { id: "gold", role: "Senior Backend Engineer", resume, transcript };

describe("MockLLM profile builder", () => {
  test("produces a verified profile", async () => {
    const llm = new MockLLM();
    const profile = await buildProfile(llm, input);
    expect(profile.candidate_id).toBe("gold");
    expect(profile.raw.resume).toBe(resume);
    expect(profile.skills.length + profile.claims.length).toBeGreaterThan(0);
    for (const fact of [...profile.skills, ...profile.experiences, ...profile.claims]) {
      const src = fact.source === "resume" ? resume : transcript;
      expect(src).toContain(fact.quote);
    }
  });
});

describe("Pipeline (mock, offline)", () => {
  test("runs full pipeline and streams events", async () => {
    const llm = new MockLLM();
    const events: SSEEvent[] = [];
    const result = await runPipeline(llm, input, { emit: (e) => events.push(e) });

    expect(result.opinions).toHaveLength(4);
    expect(result.debate).toHaveLength(4);
    expect(result.report.recommendation).toBeDefined();
    expect(result.report.agent_scores).toBeDefined();

    const types = events.map((e) => e.type);
    expect(types).toContain("profile");
    expect(types).toContain("opinion");
    expect(types).toContain("debate");
    expect(types).toContain("decision");

    const referenced = result.debate.filter((t) => t.to_agent !== null && t.to_agent !== t.agent);
    expect(referenced.length).toBeGreaterThan(0);
  });
});

describe("computeVeto", () => {
  test("does not fire without a cross-source skeptic finding", async () => {
    const llm = new MockLLM();
    const result = await runPipeline(llm, input);
    expect(result.report.recommendation).not.toBe("strong_no_hire");
  });
});