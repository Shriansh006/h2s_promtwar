import type { LLM } from "./llm";
import type { Profile } from "./schemas";
import { profileSchema } from "./validators";

export interface CandidateInput {
  id: string;
  role: string;
  resume: string;
  transcript: string;
}

const SYSTEM = `You are the Profile Builder. Read the candidate's resume and interview transcript and extract the basic facts every panelist needs. Extract:
- skills: concrete technical skills claimed
- experiences: jobs/roles and what they did
- claims: any claim about impact, scale, years, leadership, or capability

For EVERY fact include a verbatim quote from either the resume or transcript (quote must literally appear in the source text) and its source. Never invent quotes. Respond with JSON only.`;

export async function buildProfile(llm: LLM, input: CandidateInput): Promise<Profile> {
  const user = `CANDIDATE: ${input.id} (${input.role})\n\nRESUME:\n${input.resume}\n\nTRANSCRIPT:\n${input.transcript}\n\nReturn the JSON profile now.`;
  const profile = await llm.completeJSON(
    { system: SYSTEM, user },
    {
      parse: (v) => {
        const { raw, ...rest } = v as Record<string, unknown>;
        const parsed = profileSchema.parse({
          ...rest,
          candidate_id: input.id,
          role: input.role,
          raw: { resume: input.resume, transcript: input.transcript },
        });
        return parsed as Profile;
      },
      description: "Profile",
    },
  );

  const verified = verifyQuotes(profile);
  if (!verified) {
    throw new Error("Profile extraction failed quote verification; facts without real quotes are rejected.");
  }
  return profile;
}

function verifyQuotes(profile: Profile): boolean {
  const sources = { resume: profile.raw.resume, transcript: profile.raw.transcript };
  const all = [...profile.skills, ...profile.experiences, ...profile.claims];
  return all.every((f) => sources[f.source].includes(f.quote) && f.quote.length >= 8);
}