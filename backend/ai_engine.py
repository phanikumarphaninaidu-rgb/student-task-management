"""AI Integration & Rule-Based Intelligent Academic Engine.

Clearly distinguishes live LLM API responses (mode='ai_api') from deterministic
rule-based / local NLP algorithms (mode='rule_based').
"""

from datetime import date, datetime, timedelta
import json
import math
import os
import re
from typing import Any, Optional
import urllib.error
import urllib.request

DIFFICULTY_WEIGHTS = {"Easy": 1.0, "Medium": 2.0, "Hard": 3.0}
DIFFICULTY_ORDER = {"Easy": 0, "Medium": 1, "Hard": 2}

STOP_WORDS = {
    "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with", "is",
    "are", "was", "were", "be", "been", "being", "it", "its", "this", "that",
    "these", "those", "as", "at", "by", "from", "which", "can", "will", "has",
    "have", "had", "not", "but", "also", "into", "their", "there", "than", "then",
    "such", "when", "where", "how", "what", "why", "who", "all", "any", "each",
    "more", "most", "other", "some", "only", "very", "using", "used", "use",
}

HARD_TOPIC_RE = re.compile(
    r"(theorem|proof|deriv|advanced|transform|differential|optimi|algorithm|complex|"
    r"cayley|eigen|dynamic|recursion|pointer|electro|quantum|laplace|fourier)",
    re.IGNORECASE,
)
EASY_TOPIC_RE = re.compile(
    r"(intro|basic|overview|definition|grammar|letters|history|fundamentals|types)",
    re.IGNORECASE,
)


def classify_topic_difficulty(topic_name: str) -> str:
    if HARD_TOPIC_RE.search(topic_name or ""):
        return "Hard"
    if EASY_TOPIC_RE.search(topic_name or ""):
        return "Easy"
    return "Medium"


def parse_topics_from_syllabus(syllabus: str) -> list[dict]:
    parts = [p.strip() for p in re.split(r"[,;\n•]+", syllabus or "") if len(p.strip()) > 2]
    return [{"name": name, "difficulty": classify_topic_difficulty(name)} for name in parts]


def predict_priority(due_date_str: str, today_date: Optional[date] = None) -> dict:
    today_d = today_date or date.today()
    try:
        due_d = datetime.strptime(due_date_str, "%Y-%m-%d").date()
    except ValueError:
        return {"priority": "Medium", "days_left": None, "reason": "Invalid date; defaulted to Medium"}
    delta = (due_d - today_d).days
    if delta < 0:
        return {"priority": "High", "days_left": delta, "reason": f"Overdue by {-delta} day(s)"}
    if delta <= 3:
        return {"priority": "High", "days_left": delta, "reason": f"Due in {delta} day(s) (urgent)"}
    if delta <= 7:
        return {"priority": "Medium", "days_left": delta, "reason": f"Due in {delta} day(s)"}
    return {"priority": "Low", "days_left": delta, "reason": f"Due in {delta} day(s)"}


def build_study_plan(
    exam_date_str: str,
    hours_per_day: float,
    preparation_pct: int,
    topics: list[dict],
    today_date: Optional[date] = None,
) -> list[dict]:
    """Rule-based weighted study timetable generator with revision & practice tests."""
    today_d = today_date or date.today()
    exam_d = datetime.strptime(exam_date_str, "%Y-%m-%d").date()
    days_until_exam = (exam_d - today_d).days
    if days_until_exam < 1:
        raise ValueError("Exam date must be at least 1 day in the future")

    pending = [t for t in topics if not t.get("done")]
    # Preserve deterministic progression: Easy -> Medium -> Hard
    pending.sort(key=lambda t: DIFFICULTY_ORDER.get(t.get("difficulty", "Medium"), 1))

    study_days = max(days_until_exam - 1, 1)
    slots: list[tuple[str, str, str]] = []  # (topic_label, difficulty, kind)

    if pending:
        prep_factor = 1.0 + (100 - max(0, min(100, preparation_pct))) / 100.0
        weights = [DIFFICULTY_WEIGHTS.get(t.get("difficulty", "Medium"), 2.0) * prep_factor for t in pending]
        reserve_practice = 1 if study_days > len(pending) else 0
        available_days = max(study_days - reserve_practice, 1)
        total_weight = sum(weights) or 1.0

        alloc = [max(1, round(available_days * w / total_weight)) for w in weights]
        while sum(alloc) > available_days and max(alloc) > 1:
            idx = alloc.index(max(alloc))
            alloc[idx] -= 1

        # If fewer days than topics, combine consecutive easy/medium topics or keep top priority
        for idx, topic in enumerate(pending):
            diff = topic.get("difficulty", "Medium")
            count = alloc[idx]
            for part in range(count):
                label = topic["name"] if count == 1 else f"{topic['name']} (part {part + 1}/{count})"
                slots.append((label, diff, "topic"))

        if reserve_practice:
            slots.append(("Solved Problems & Previous Year Papers", "Hard", "practice"))

    sessions: list[dict] = []
    for day_idx, (topic_label, diff, kind) in enumerate(slots[:study_days]):
        sessions.append({
            "day_date": (today_d + timedelta(days=day_idx)).isoformat(),
            "topic": topic_label,
            "difficulty": diff,
            "hours": round(float(hours_per_day), 2),
            "kind": kind,
            "done": 0,
        })

    # Final day before exam: dedicated Revision & Practice Test
    rev_day = (exam_d - timedelta(days=1)).isoformat()
    sessions.append({
        "day_date": rev_day,
        "topic": "Full Syllabus Revision & Mock Practice Test",
        "difficulty": "Hard",
        "hours": round(float(hours_per_day), 2),
        "kind": "revision",
        "done": 0,
    })
    return sessions


def _call_external_llm(
    prompt: str,
    api_key: Optional[str] = None,
    provider: Optional[str] = None,
    model: Optional[str] = None,
) -> Optional[dict]:
    """Call OpenAI, Gemini, or Anthropic API when a valid key is configured."""
    key = (api_key or os.environ.get("AI_API_KEY", "")).strip()
    if not key:
        return None
    prov = (provider or os.environ.get("AI_PROVIDER", "")).strip().lower()
    if not prov:
        if key.startswith("sk-ant-"):
            prov = "anthropic"
        elif key.startswith(("AIza", "AQ.")):
            prov = "gemini"
        else:
            prov = "openai"

    try:
        if prov == "anthropic":
            url = "https://api.anthropic.com/v1/messages"
            headers = {
                "content-type": "application/json",
                "x-api-key": key,
                "anthropic-version": "2023-06-01",
            }
            payload = {
                "model": model or os.environ.get("AI_MODEL") or "claude-3-5-sonnet-latest",
                "max_tokens": 900,
                "messages": [{"role": "user", "content": prompt}],
            }
            req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                text = (data.get("content") or [{}])[0].get("text")
                if text:
                    return {"text": text, "provider": "Anthropic Claude"}

        elif prov == "gemini":
            mdl = model or os.environ.get("AI_MODEL") or "gemini-2.0-flash"
            endpoints = [
                f"https://generativelanguage.googleapis.com/v1beta/models/{mdl}:generateContent?key={key}",
            ]
            if key.startswith("AQ."):
                endpoints.append(
                    f"https://aiplatform.googleapis.com/v1/publishers/google/models/{mdl}:generateContent?key={key}"
                )
            headers = {"content-type": "application/json"}
            payload = {"contents": [{"parts": [{"text": prompt}]}]}
            for url in endpoints:
                try:
                    req = urllib.request.Request(
                        url, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST"
                    )
                    with urllib.request.urlopen(req, timeout=15) as resp:
                        data = json.loads(resp.read().decode("utf-8"))
                        cands = data.get("candidates") or []
                        parts = (cands[0].get("content") or {}).get("parts") if cands else []
                        text = parts[0].get("text") if parts else None
                        if text:
                            return {"text": text, "provider": "Google Gemini"}
                except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError, KeyError):
                    continue

        else:
            url = "https://api.openai.com/v1/chat/completions"
            headers = {
                "content-type": "application/json",
                "authorization": f"Bearer {key}",
            }
            payload = {
                "model": model or os.environ.get("AI_MODEL") or "gpt-4o-mini",
                "messages": [
                    {"role": "system", "content": "You are an expert B.Tech engineering tutor."},
                    {"role": "user", "content": prompt},
                ],
                "max_tokens": 900,
            }
            req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                choices = data.get("choices") or []
                text = (choices[0].get("message") or {}).get("content") if choices else None
                if text:
                    return {"text": text, "provider": "OpenAI"}
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError, KeyError):
        return None
    return None


def _tokenize(text: str) -> list[str]:
    return [w for w in re.findall(r"[a-z][a-z\-]{2,}", text.lower()) if w not in STOP_WORDS]


def _split_sentences(text: str) -> list[str]:
    cleaned = re.sub(r"\s+", " ", text or "").strip()
    parts = re.findall(r"[^.!?]+[.!?]?", cleaned)
    return [p.strip() for p in parts if len(p.strip()) > 20]


def _rule_based_notes_analysis(notes: str) -> dict:
    sentences = _split_sentences(notes)
    words = _tokenize(notes)
    freq: dict[str, int] = {}
    for w in words:
        freq[w] = freq.get(w, 0) + 1

    scored = []
    for idx, sent in enumerate(sentences):
        toks = _tokenize(sent)
        score = sum(freq.get(t, 0) for t in toks) / math.sqrt(max(len(toks), 1))
        scored.append((score, idx, sent))

    top_sentences = [x[2] for x in sorted(sorted(scored, reverse=True)[:4], key=lambda item: item[1])]
    keywords = [k for k, _ in sorted(freq.items(), key=lambda kv: (-kv[1], kv[0]))[:8]]

    flashcards = []
    for sent in sentences:
        m = re.match(r"^(.{3,65}?)\s+(is|are|means|refers to|states that|represents)\s+(.+)$", sent, re.IGNORECASE)
        if m:
            subj = m.group(1).strip()
            verb = m.group(2).lower()
            ans = m.group(3).strip()
            q_verb = "are" if verb == "are" else "does" if verb in ("means", "refers to", "states that", "represents") else "is"
            if q_verb == "does":
                q = f"What does {subj} mean or state?"
            else:
                q = f"What {q_verb} {subj}?"
            flashcards.append({"q": q, "a": ans})
        if len(flashcards) >= 5:
            break

    exam_questions = []
    for kw in keywords[:3]:
        exam_questions.append({
            "type": "Short Answer (2 Marks)",
            "question": f"Define {kw} and state its primary role in this topic.",
        })
    if len(keywords) >= 2:
        exam_questions.append({
            "type": "Descriptive (5 Marks)",
            "question": f"Explain the relationship between {keywords[0]} and {keywords[1]} with a suitable example.",
        })
    if sentences:
        exam_questions.append({
            "type": "Application / Analysis (10 Marks)",
            "question": f"Discuss the core principles summarized in: \"{sentences[0][:90]}...\" and derive or illustrate its engineering application.",
        })

    revision_tasks = [f"Revise concept: {kw}" for kw in keywords[:3]]

    return {
        "summary": top_sentences or ([notes[:200]] if notes else []),
        "keywords": keywords,
        "flashcards": flashcards,
        "exam_questions": exam_questions,
        "revision_tasks": revision_tasks,
    }


def analyze_notes(
    notes: str,
    subject: str = "",
    api_key: Optional[str] = None,
    provider: Optional[str] = None,
) -> dict:
    """Analyze notes using live LLM API when available, otherwise deterministic NLP."""
    base = _rule_based_notes_analysis(notes)

    llm_prompt = (
        f"Subject: {subject or 'B.Tech Engineering'}\n"
        "Analyze the study notes below and return valid JSON with keys: "
        "summary (array of 4 concise bullet strings), keywords (array of up to 8 key terms), "
        "flashcards (array of {q, a} objects, up to 5), exam_questions (array of {type, question} objects, up to 5).\n\n"
        f"Notes:\n{notes[:4000]}"
    )
    llm_res = _call_external_llm(llm_prompt, api_key=api_key, provider=provider)
    if llm_res:
        text = llm_res["text"].strip()
        try:
            # Strip markdown code fences if present
            cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.MULTILINE).strip()
            parsed = json.loads(cleaned)
            return {
                "mode": "ai_api",
                "mode_label": f"Live AI API ({llm_res['provider']})",
                "summary": parsed.get("summary") or base["summary"],
                "keywords": parsed.get("keywords") or base["keywords"],
                "flashcards": parsed.get("flashcards") or base["flashcards"],
                "exam_questions": parsed.get("exam_questions") or base["exam_questions"],
                "revision_tasks": base["revision_tasks"],
            }
        except Exception:
            # If LLM returned prose instead of strict JSON, surface it cleanly as summary text
            return {
                "mode": "ai_api",
                "mode_label": f"Live AI API ({llm_res['provider']})",
                "summary": [line.lstrip("-• ").strip() for line in text.splitlines() if line.strip()][:6],
                "keywords": base["keywords"],
                "flashcards": base["flashcards"],
                "exam_questions": base["exam_questions"],
                "revision_tasks": base["revision_tasks"],
            }

    return {
        "mode": "rule_based",
        "mode_label": "Built-in Extractive NLP Engine (Offline / Rule-Based)",
        **base,
    }


def explain_concept(
    concept: str,
    context: str = "",
    api_key: Optional[str] = None,
    provider: Optional[str] = None,
) -> dict:
    """Explain a difficult engineering concept via AI API or rule-based decomposition."""
    prompt = (
        f"Explain the B.Tech engineering concept '{concept}' clearly for a college student: "
        "1) Intuitive definition, 2) Key formula/mechanism or steps, 3) Common exam mistake to avoid."
        + (f"\nStudent notes context:\n{context[:1500]}" if context else "")
    )
    llm_res = _call_external_llm(prompt, api_key=api_key, provider=provider)
    if llm_res:
        return {
            "mode": "ai_api",
            "mode_label": f"Live AI API ({llm_res['provider']})",
            "concept": concept,
            "explanation": llm_res["text"],
        }

    # Honest rule-based fallback: extract matching sentences from pasted notes + structured study guide
    matching = [
        s for s in _split_sentences(context)
        if concept.lower() in s.lower()
    ]
    if matching:
        core = " ".join(matching[:2])
        source_note = "Extracted directly from your provided notes."
    else:
        core = (
            f"No live AI API key is configured, so this is a structured study framework for '{concept}' "
            "rather than a generated textbook definition."
        )
        source_note = "Rule-based study guide (configure AI_API_KEY in .env or LLM Key in UI for full AI explanations)."

    guide = (
        f"Core Concept: {concept}\n"
        f"{core}\n\n"
        f"Recommended 3-Step Mastery Approach:\n"
        f"1. Definition & Notation: Write a 2-line formal definition and list all variables/units for '{concept}'.\n"
        f"2. Worked Example: Solve 2 standard problems (1 direct formula application, 1 boundary/edge case).\n"
        f"3. Self-Test: Close your notes and recall the derivation or algorithm steps in under 3 minutes.\n\n"
        f"Note: {source_note}"
    )
    return {
        "mode": "rule_based",
        "mode_label": "Rule-Based Concept Guide (Configure AI API key for generative explanations)",
        "concept": concept,
        "explanation": guide,
    }


def generate_recommendations(stats: dict) -> list[dict]:
    """Produce data-driven daily and weekly study recommendations."""
    recs: list[dict] = []

    overdue_a = stats.get("overdue_assignments", 0)
    overdue_t = stats.get("overdue_tasks", 0)
    if overdue_a > 0 or overdue_t > 0:
        recs.append({
            "type": "urgent",
            "title": "Clear overdue backlog first",
            "detail": f"You have {overdue_a} overdue assignment(s) and {overdue_t} overdue task(s). Finish the highest-priority overdue item before starting new topics.",
        })

    next_exam = stats.get("next_exam")
    if next_exam:
        days_left = next_exam.get("days_left")
        if days_left is not None and days_left <= 7:
            recs.append({
                "type": "exam",
                "title": f"Exam sprint: {next_exam['subject']} in {days_left} day(s)",
                "detail": "Focus 70% of today's study time on High/Hard syllabus topics and solve at least one previous question paper.",
            })

    today_sessions = stats.get("today_sessions") or []
    pending_today = [s for s in today_sessions if not s.get("done")]
    if pending_today:
        recs.append({
            "type": "schedule",
            "title": f"{len(pending_today)} planned study session(s) left today",
            "detail": f"Next up: {pending_today[0]['subject']} — {pending_today[0]['topic']} ({pending_today[0]['hours']}h).",
        })
    elif not today_sessions:
        recs.append({
            "type": "planner",
            "title": "Generate a study timetable for your next exam",
            "detail": "You have no scheduled study sessions for today. Open AI Study Planner to allocate daily study blocks.",
        })

    weak_subjects = [sp for sp in stats.get("subject_progress", []) if sp.get("pct", 0) < 50]
    if weak_subjects:
        weakest = sorted(weak_subjects, key=lambda x: x["pct"])[0]
        recs.append({
            "type": "subject",
            "title": f"Boost preparation in {weakest['subject']} ({weakest['pct']}%)",
            "detail": f"{weakest['subject']} currently has the lowest completion rate. Schedule an extra 1-hour revision block this week.",
        })

    streak = stats.get("streak_days", 0)
    if streak >= 3:
        recs.append({
            "type": "consistency",
            "title": f"Keep your {streak}-day study streak alive!",
            "detail": "Logging even a 30-minute focused session today preserves your consistency momentum.",
        })
    else:
        recs.append({
            "type": "consistency",
            "title": "Build a 3-day study consistency habit",
            "detail": "Complete at least one study session or log your study hours daily to raise your Academic Productivity Score.",
        })

    return recs[:4]


def generate_ai_weekly_coach(
    stats: dict,
    api_key: Optional[str] = None,
    provider: Optional[str] = None,
) -> dict:
    """Generate personalized weekly study coaching via live AI API with rule-based fallback."""
    rule_recs = generate_recommendations(stats)
    prompt = (
        "You are an academic mentor for a B.Tech engineering student. "
        "Based on these real metrics, give 4 concise, actionable study recommendations for this week:\n"
        f"- Assignments: {stats.get('completed', 0)}/{stats.get('total_assignments', 0)} completed, "
        f"{stats.get('overdue_assignments', 0)} overdue\n"
        f"- Daily tasks: {stats.get('completed_tasks', 0)} done, {stats.get('pending_tasks', 0)} pending, "
        f"{stats.get('overdue_tasks', 0)} overdue\n"
        f"- Study hours total: {stats.get('total_study_hours', 0)}h, streak: {stats.get('streak_days', 0)} day(s)\n"
        f"- Productivity score: {stats.get('productivity_score', 0)}/100\n"
        f"- Next exam: {json.dumps(stats.get('next_exam'))}\n"
        f"- Subject progress: {json.dumps(stats.get('subject_progress', []))}\n"
        "Return a clean bullet list (4 bullets)."
    )
    llm_res = _call_external_llm(prompt, api_key=api_key, provider=provider)
    if llm_res:
        lines = [ln.lstrip("-•* ").strip() for ln in llm_res["text"].splitlines() if ln.strip()]
        return {
            "mode": "ai_api",
            "mode_label": f"Live AI API ({llm_res['provider']})",
            "insights": lines[:5],
            "recommendations": rule_recs,
        }
    return {
        "mode": "rule_based",
        "mode_label": "Rule-Based Academic Coach (Offline / Fallback)",
        "insights": [f"{r['title']}: {r['detail']}" for r in rule_recs],
        "recommendations": rule_recs,
    }
