import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PERSONAS } from "../server/schemas";
import type {
  AgentId,
  AgentOpinion,
  DebateTurn,
  FinalReport,
  Profile,
  SSEEvent,
} from "../server/schemas";
import "../styles/global.css";

interface Sample {
  id: string;
  name: string;
  resume: string;
  transcript: string;
}

interface Props {
  samples: Sample[];
}

const STAGES = ["profile", "opinions", "debate", "decision"] as const;
type Stage = (typeof STAGES)[number];

const MODELS = [
  "deepseek-v4-flash",
  "deepseek-v4-pro",
  "gpt-5.6-luna",
  "gpt-5.4-mini",
  "gemini-3.7-flash",
  "glm-5.2",
  "claude-haiku-4.5",
  "grok-4.6",
];

const STAGE_LABEL: Record<string, string> = {
  profile: "Profile",
  opinions: "Opinions",
  debate: "Debate",
  decision: "Decision",
};

function ScoreDial({ score, color }: { score: number | undefined; color: string }) {
  const r = 15;
  const c = 2 * Math.PI * r;
  const value = score ?? 0;
  const off = c - (value / 10) * c;
  return (
    <div className="score-dial">
      <svg width="40" height="40" viewBox="0 0 40 40">
        <circle className="score-dial__ring" cx="20" cy="20" r={r} />
        <circle
          className="score-dial__value"
          cx="20"
          cy="20"
          r={r}
          stroke={color}
          strokeDasharray={c}
          strokeDashoffset={off}
        />
      </svg>
      <span className="score-dial__num">{score ?? "–"}</span>
    </div>
  );
}

function VerdictChip({ verdict }: { verdict?: string }) {
  if (!verdict) return null;
  return <span className={`verdict-chip verdict-chip--${verdict}`}>{verdict.replace("_", " ")}</span>;
}

export default function DebateConsole({ samples }: Props) {
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    typeof document !== "undefined" && document.documentElement.dataset.theme === "dark" ? "dark" : "light",
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [apiKey, setApiKey] = useState<string>(() => {
    if (typeof localStorage === "undefined") return "";
    return localStorage.getItem("pw_key") ?? "";
  });
  const [model, setModel] = useState<string>(() => {
    if (typeof localStorage === "undefined") return MODELS[0];
    return localStorage.getItem("pw_model") ?? MODELS[0];
  });
  const [mockMode, setMockMode] = useState<boolean>(() => {
    if (typeof localStorage === "undefined") return true;
    return localStorage.getItem("pw_mock") === "1";
  });

  const [selectedId, setSelectedId] = useState<string>(samples[0]?.id ?? "");
  const [resume, setResume] = useState(samples[0]?.resume ?? "");
  const [transcript, setTranscript] = useState(samples[0]?.transcript ?? "");

  const [running, setRunning] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [stage, setStage] = useState<Stage | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [opinions, setOpinions] = useState<Partial<Record<AgentId, AgentOpinion>>>({});
  const [turns, setTurns] = useState<DebateTurn[]>([]);
  const [report, setReport] = useState<FinalReport | null>(null);
  const [thinking, setThinking] = useState<Set<AgentId>>(new Set());
  const [pinned, setPinned] = useState<AgentId | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<{ open: boolean; tab: "resume" | "transcript"; highlights: string[] }>({
    open: false,
    tab: "resume",
    highlights: [],
  });

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const sample = useMemo(() => samples.find((s) => s.id === selectedId), [samples, selectedId]);

  const loadSample = useCallback(
    (id: string) => {
      const s = samples.find((x) => x.id === id);
      if (!s) return;
      setSelectedId(id);
      setResume(s.resume);
      setTranscript(s.transcript);
      resetRun();
    },
    [samples],
  );

  const resetRun = () => {
    abortRef.current?.abort();
    setRunning(false);
    setStage(null);
    setStatusMsg("");
    setProfile(null);
    setOpinions({});
    setTurns([]);
    setReport(null);
    setThinking(new Set());
    setPinned(null);
  };

  const openQuote = (quote: string, source: "resume" | "transcript") => {
    setDrawer({ open: true, tab: source, highlights: [quote] });
  };

  const run = useCallback(async () => {
    resetRun();
    setRunning(true);
    const key = mockMode ? "" : apiKey;
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch("/api/evaluate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(key ? { Authorization: `Bearer ${key}` } : {}),
        },
        body: JSON.stringify({
          id: selectedId || "candidate",
          role: "Senior Backend Engineer",
          resume,
          transcript,
          model,
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const text = await res.text();
        throw new Error(`Server error ${res.status}: ${text.slice(0, 200)}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      const handleEvent = (e: SSEEvent) => {
        switch (e.type) {
          case "status":
            setStatusMsg(e.message);
            if (e.stage !== "done" && e.stage !== "profile" && e.stage !== "opinions" && e.stage !== "debate" && e.stage !== "decision") break;
            setStage((STAGES as readonly string[]).includes(e.stage) ? (e.stage as Stage) : null);
            break;
          case "profile":
            setProfile(e.profile);
            break;
          case "opinion": {
            setOpinions((prev) => ({ ...prev, [e.opinion.agent]: e.opinion }));
            setThinking((prev) => {
              const n = new Set(prev);
              n.delete(e.opinion.agent);
              return n;
            });
            break;
          }
          case "debate":
            setTurns((prev) => [...prev, e.turn]);
            break;
          case "decision":
            setReport(e.report);
            break;
          case "error":
            setToast(`⚠️ ${e.message}`);
            break;
        }
      };

      // On stream start, all 4 go to "thinking"
      setThinking(new Set(PERSONAS.map((p) => p.id)));

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";
        for (const part of parts) {
          const evtLine = part.match(/^event: (.+)$/m)?.[1];
          const dataLine = part.match(/^data: (.+)$/m)?.[1];
          if (!dataLine) continue;
          try {
            const parsed = JSON.parse(dataLine) as SSEEvent;
            handleEvent(parsed);
            if (evtLine === "error") {
              setToast("⚠️ The council hit an error — check your API key.");
            }
          } catch {
            /* skip malformed */
          }
        }
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setToast(`⚠️ ${(err as Error).message}`);
      }
    } finally {
      setRunning(false);
      setThinking(new Set());
    }
  }, [apiKey, mockMode, model, resume, transcript, selectedId]);

  const stageIndex = stage ? STAGES.indexOf(stage) : -1;

  const agentById = useMemo(() => {
    const map = {} as Record<AgentId, (typeof PERSONAS)[number]>;
    for (const p of PERSONAS) map[p.id] = p;
    return map;
  }, []);
  const chairColor = "#f2b825";

  const exportReport = () => {
    if (!report) return;
    const md = [
      `# Hiring Council Report — ${selectedId}`,
      "",
      `**Recommendation:** ${report.recommendation}`,
      `**Confidence:** ${(report.confidence * 100).toFixed(0)}%`,
      "",
      "## Strengths",
      ...report.strengths.map((s) => `- ${s}`),
      "",
      "## Concerns",
      ...report.concerns.map((s) => `- ${s}`),
      "",
      "## Unresolved disagreements",
      ...report.unresolved_disagreements.map((s) => `- ${s}`),
      "",
      "## Chair rationale",
      report.chair_rationale,
      "",
    ].join("\n");
    const blob = new Blob([md], { type: "text/markdown" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `report-${selectedId}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <main className="console">
      <header className="topbar">
        <div className="brand">
          <span className="brand__dot" />
          <span>PromptWar</span>
        </div>
        <nav className="stages">
          {STAGES.map((s, i) => (
            <span
              key={s}
              className={`stage ${stageIndex >= i ? "stage--done" : ""} ${stage === s ? "stage--active" : ""}`}
            >
              {STAGE_LABEL[s]}
            </span>
          ))}
        </nav>
        <div className="topbar__spacer" />
        <button
          className="icon-btn"
          title="Toggle theme"
          onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        >
          {theme === "dark" ? "☀️" : "🌙"}
        </button>
        <button className="icon-btn" title="Settings" onClick={() => setSettingsOpen(true)}>
          ⚙️
        </button>
      </header>

      <div className="panel">
        <aside className="council">
          <div className="council__title">The Council</div>
          {PERSONAS.map((p) => (
            <AgentCard
              key={p.id}
              meta={p}
              opinion={opinions[p.id]}
              thinking={thinking.has(p.id)}
              pinned={pinned === p.id}
              onPin={() => setPinned(pinned === p.id ? null : p.id)}
            />
          ))}
          <div
            className="agent"
            style={{ ["--color" as string]: chairColor, opacity: report ? 1 : 0.55 }}
          >
            <div className="agent__head">
              <div className="agent__avatar" style={{ background: chairColor }}>
                👑
              </div>
              <div>
                <div className="agent__name">Chair</div>
                <div className="agent__job">Final decision</div>
              </div>
              <VerdictChip verdict={report?.recommendation} />
            </div>
            {report ? (
              <p className="agent__summary">{report.chair_rationale.slice(0, 140)}…</p>
            ) : (
              <div className="shimmer" style={{ width: "70%" }} />
            )}
          </div>
        </aside>

        <section className="stage-area">
          <div className="sample-selector">
            {samples.map((s) => (
              <button
                key={s.id}
                className={`sample-btn ${s.id === selectedId ? "sample-btn--active" : ""}`}
                onClick={() => loadSample(s.id)}
              >
                {s.name}
              </button>
            ))}
          </div>

          <div className="entry">
            <textarea
              value={resume}
              onChange={(e) => setResume(e.target.value)}
              placeholder="Paste the resume…"
            />
            <textarea
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder="Paste the interview transcript…"
            />
            <button className="run-btn" onClick={run} disabled={running}>
              {running ? "The council is deliberating…" : "Run the council ⚡"}
            </button>
          </div>

          {running && statusMsg && (
            <div className="status-line">
              {statusMsg} {mockMode ? "· mock mode" : ""}
            </div>
          )}

          <div className="feed">
            {!running && !report && opinionsCount(opinions) === 0 && (
              <div className="feed__empty">
                Pick a sample (or paste your own resume &amp; transcript), then run the council.
                <br />
                The four personas argue it out live — then the Chair decides.
              </div>
            )}

            {profile && (
              <Message
                avatar="🗂️"
                color="#8e8e93"
                who="Profile Builder"
                tag="shared context"
                body={`Extracted ${profile.skills.length} skills, ${profile.experiences.length} experiences, ${profile.claims.length} claims — every fact quote-verified.`}
              />
            )}

            {opinionList(opinions).map((o) => (
              <Message
                key={`op-${o.agent}`}
                avatar={agentById[o.agent].emoji}
                color={agentById[o.agent].color}
                who={agentById[o.agent].name}
                tag={`independent opinion · ${o.score}/10 · ${(o.confidence * 100).toFixed(0)}% confident`}
                body={o.summary}
                evidence={o.evidence}
                onQuote={openQuote}
              />
            ))}

            {turns.map((t, i) => (
              <Message
                key={`deb-${i}`}
                avatar={agentById[t.agent].emoji}
                color={agentById[t.agent].color}
                who={agentById[t.agent].name}
                tag={
                  <DebateLink
                    from={t.agent}
                    to={t.to_agent}
                    stance={t.stance}
                    revised={t.revised_score}
                    colors={agentById}
                  />
                }
                body={t.content}
              />
            ))}

            {turns.length > 0 && (
              <div className="argmap">
                <div className="council__title">Argument map</div>
                {turns.map((t, i) => (
                  <div key={`edge-${i}`} className="argmap__edge">
                    <span className="dot" style={{ background: agentById[t.agent].color }} />
                    <strong>{agentById[t.agent].name}</strong>
                    <span className="debate-link__arrow">→</span>
                    <span className="dot" style={{ background: t.to_agent ? agentById[t.to_agent].color : "#888" }} />
                    <span>{t.to_agent ? agentById[t.to_agent].name : "the room"}</span>
                    <StanceBadge stance={t.stance} />
                  </div>
                ))}
              </div>
            )}

            {report && <ReportCard report={report} onExport={exportReport} />}
          </div>
        </section>
      </div>

      {settingsOpen && (
        <SettingsSheet
          apiKey={apiKey}
          setApiKey={setApiKey}
          model={model}
          setModel={setModel}
          mockMode={mockMode}
          setMockMode={(v) => {
            setMockMode(v);
            localStorage.setItem("pw_mock", v ? "1" : "0");
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {drawer.open && (
        <SourceDrawer
          resume={resume}
          transcript={transcript}
          tab={drawer.tab}
          highlights={drawer.highlights}
          onTab={(t) => setDrawer((d) => ({ ...d, tab: t }))}
          onClose={() => setDrawer((d) => ({ ...d, open: false }))}
        />
      )}

      {toast && <div className="toast toast--error">{toast}</div>}
    </main>
  );
}

function opinionsCount(o: Partial<Record<AgentId, AgentOpinion>>): number {
  return Object.values(o).filter(Boolean).length;
}

function opinionList(o: Partial<Record<AgentId, AgentOpinion>>): AgentOpinion[] {
  return (Object.values(o).filter(Boolean) as AgentOpinion[]).sort((a, b) => {
    const order: Record<AgentId, number> = { technical: 0, hr_culture: 1, hiring_manager: 2, skeptic: 3 };
    return order[a.agent] - order[b.agent];
  });
}

function AgentCard({
  meta,
  opinion,
  thinking,
  pinned,
  onPin,
}: {
  meta: (typeof PERSONAS)[number];
  opinion?: AgentOpinion;
  thinking: boolean;
  pinned: boolean;
  onPin: () => void;
}) {
  return (
    <div
      className={`agent ${thinking ? "agent--thinking" : ""} ${pinned ? "agent--pinned" : ""}`}
      style={{ ["--color" as string]: meta.color }}
      onClick={onPin}
    >
      <div className="agent__head">
        <div className="agent__avatar" style={{ background: meta.color }}>
          {meta.emoji}
        </div>
        <div>
          <div className="agent__name">{meta.name}</div>
          <div className="agent__job">{meta.job}</div>
        </div>
      </div>
      <div className="agent__meta">
        <ScoreDial score={opinion?.score} color={meta.color} />
        <VerdictChip verdict={opinion?.verdict} />
        <span className="confidence">
          {thinking ? "thinking…" : opinion ? `${(opinion.confidence * 100).toFixed(0)}% conf` : "waiting"}
        </span>
      </div>
      {thinking ? (
        <div className="shimmer" />
      ) : opinion ? (
        <p className="agent__summary">{opinion.summary}</p>
      ) : null}
    </div>
  );
}

function Message({
  avatar,
  color,
  who,
  tag,
  body,
  evidence,
  onQuote,
}: {
  avatar: string;
  color: string;
  who: string;
  tag: React.ReactNode;
  body: string;
  evidence?: { quote: string; source: "resume" | "transcript"; reasoning: string }[];
  onQuote?: (quote: string, source: "resume" | "transcript") => void;
}) {
  return (
    <div className="message">
      <div className="message__head">
        <div className="message__avatar" style={{ background: color }}>
          {avatar}
        </div>
        <span className="message__who">{who}</span>
        <span className="message__tag">{tag}</span>
      </div>
      <p className="message__body">{body}</p>
      {evidence &&
        evidence.map((e, i) => (
          <div key={i} className="quote" onClick={() => onQuote?.(e.quote, e.source)}>
            “{e.quote}”
            <span className="quote__src">{e.source}</span>
          </div>
        ))}
    </div>
  );
}

function DebateLink({
  from,
  to,
  stance,
  revised,
  colors,
}: {
  from: AgentId;
  to: AgentId | null;
  stance: "agree" | "disagree" | "revise" | null;
  revised?: number;
  colors: Record<AgentId, (typeof PERSONAS)[number]>;
}) {
  return (
    <span className="debate-link">
      <span style={{ color: colors[from].color }}>{colors[from].name}</span>
      <span className="debate-link__arrow">→</span>
      <span style={{ color: to ? colors[to].color : "#888" }}>{to ? colors[to].name : "the room"}</span>
      <StanceBadge stance={stance} />
      {stance === "revise" && revised && <span className="message__tag">revised → {revised}</span>}
    </span>
  );
}

function StanceBadge({ stance }: { stance: "agree" | "disagree" | "revise" | null }) {
  if (!stance) return null;
  const icon = stance === "agree" ? "✓" : stance === "disagree" ? "✕" : "↻";
  return (
    <span className={`stance stance--${stance}`}>
      {icon} {stance}
    </span>
  );
}

function ReportCard({ report, onExport }: { report: FinalReport; onExport: () => void }) {
  const good = report.recommendation.includes("hire");
  return (
    <div className="report">
      <div className="report__head">
        <div>
          <div className="report__verdict">{report.recommendation.replace("_", " ")}</div>
          <div className="report__label">Chair verdict</div>
        </div>
        <div className="report__confidence">
          <span className="report__label">
            Confidence {report.confidence < 0.4 ? "low" : report.confidence < 0.7 ? "medium" : "high"}
          </span>
          <div className="report__bar">
            <span style={{ width: `${report.confidence * 100}%` }} />
          </div>
        </div>
        <a className="export-link" onClick={onExport}>
          ⬇ Export
        </a>
      </div>

      <div className={`verdict-banner ${good ? "verdict-banner--good" : "verdict-banner--bad"}`}>
        {good
          ? "The evidence, weighed, favors hiring."
          : "The evidence, weighed, does not support hiring."}
      </div>

      <div>
        <h4>Strengths</h4>
        <ul>
          {report.strengths.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ul>
      </div>

      <div>
        <h4>Concerns</h4>
        <ul className="tight">
          {report.concerns.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ul>
      </div>

      {report.unresolved_disagreements.length > 0 && (
        <div className="unresolved">
          <strong>Still arguing:</strong>{" "}
          {report.unresolved_disagreements.join(" · ")}
        </div>
      )}

      <p className="report__rationale">{report.chair_rationale}</p>
    </div>
  );
}

function SettingsSheet({
  apiKey,
  setApiKey,
  model,
  setModel,
  mockMode,
  setMockMode,
  onClose,
}: {
  apiKey: string;
  setApiKey: (v: string) => void;
  model: string;
  setModel: (v: string) => void;
  mockMode: boolean;
  setMockMode: (v: boolean) => void;
  onClose: () => void;
}) {
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h3>Council settings</h3>

        <div className="field">
          <label>OpenCode API key</label>
          <input
            type="password"
            value={apiKey}
            placeholder="paste your key — it stays in your browser"
            onChange={(e) => {
              setApiKey(e.target.value);
              localStorage.setItem("pw_key", e.target.value);
            }}
          />
          <span className="hint">
            Stored only in localStorage. Sent as <code>Authorization: Bearer</code> per request; never written to
            the server. Leave empty for mock mode.
          </span>
        </div>

        <div className="field">
          <label>Model</label>
          <select
            value={model}
            onChange={(e) => {
              setModel(e.target.value);
              localStorage.setItem("pw_model", e.target.value);
            }}
          >
            {MODELS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label>
            <input
              type="checkbox"
              checked={mockMode}
              onChange={(e) => setMockMode(e.target.checked)}
              style={{ marginRight: 8 }}
            />
            Mock mode (no API key — offline demo)
          </label>
          <span className="hint">Mock mode uses deterministic responses so you can try the full debate without a key.</span>
        </div>

        <div className="sheet__actions">
          <button className="btn btn--primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

function SourceDrawer({
  resume,
  transcript,
  tab,
  highlights,
  onTab,
  onClose,
}: {
  resume: string;
  transcript: string;
  tab: "resume" | "transcript";
  highlights: string[];
  onTab: (t: "resume" | "transcript") => void;
  onClose: () => void;
}) {
  const text = tab === "resume" ? resume : transcript;
  const parts: React.ReactNode[] = [];
  let rest = text;
  for (const h of highlights) {
    const i = rest.indexOf(h);
    if (i === -1) continue;
    parts.push(rest.slice(0, i));
    parts.push(<mark key={i}>{h}</mark>);
    rest = rest.slice(i + h.length);
  }
  parts.push(rest);

  return (
    <div className="source-drawer">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <h4>Source</h4>
        <button className="icon-btn" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className="source-tabs">
        <button
          className={`source-tab ${tab === "resume" ? "source-tab--active" : ""}`}
          onClick={() => onTab("resume")}
        >
          Resume
        </button>
        <button
          className={`source-tab ${tab === "transcript" ? "source-tab--active" : ""}`}
          onClick={() => onTab("transcript")}
        >
          Transcript
        </button>
      </div>
      <div className="source-text">{parts}</div>
    </div>
  );
}