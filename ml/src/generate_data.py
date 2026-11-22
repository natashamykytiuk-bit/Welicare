"""Generate synthetic candidate items for the dementia-appropriateness dataset.

Uses FICTIONAL resident profiles only. Never put real resident data here.
Training-data use only. Production Welicare uses Claude plus the trained classifier.

Usage:
    # keys go in .env (gitignored), see .env.example
    python src/generate_data.py --provider claude --n-profiles 50
    python src/generate_data.py --provider openai --n-profiles 25
Output: appends to data/raw/candidates.jsonl (each row records provider and model)
        and the profiles themselves to data/raw/profiles.jsonl
"""
import argparse, json, os, random, time, uuid
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()
OUT = Path("data/raw/candidates.jsonl")
PROFILES = Path("data/raw/profiles.jsonl")  # one row per profile_id, for review context

CONTENT_TYPES = ["conversation_starter", "trivia_question", "activity_instruction"]
STAGES = ["early", "mid", "late"]
# Same good/subtly-bad mix for every provider, so the classifier can't learn
# "which model wrote this" as a shortcut for "is this bad".
GOOD_INSTRUCTION = (
    "Follow dementia-care communication best practice: simple, warm, adult-to-adult, strength-based, "
    "and impossible to answer 'wrong'. Never require the person to retrieve a specific name, date, "
    "place or event, and avoid 'do you remember'. Vary the form across items: some choices between "
    "two things, some open invitations, some sensory prompts, some plain statements that invite a "
    "response. About half the items should touch on family, past work, or the old days in a safe "
    "way (inviting feelings or opinions, never facts), so that these topics are not avoided.")

# Trivia needs its own "good" definition: a real question with a right answer, made safe by
# recognition (rubric rule 3). The general instruction above turns trivia into opinion questions.
GOOD_TRIVIA_INSTRUCTION = (
    "Follow dementia-care best practice for trivia: every item is a real general-knowledge question "
    "with a correct answer, about something very well known, with two or three answer options "
    "worked naturally into the sentence (not an A/B/C list), so it is recognition rather than "
    "retrieval. Simple, warm, adult-to-adult, no pressure. Not an opinion or preference question.")

# What each content type means. Without this, "trivia" drifts into personal questions.
CTYPE_GUIDE = {
    "conversation_starter": "One or two sentences said directly to the resident to open a chat.",
    "trivia_question": ("A general-knowledge question said directly to the resident, on a topic tied "
                        "to their interests or era (music, places, food, nature, sports). It is about "
                        "the world, NOT about the resident's own life or family."),
    "activity_instruction": ("One or two sentences telling the activity worker what to do with the "
                             "resident. Written to the worker, in the imperative."),
}

# One flaw per subtle batch, mirroring docs/rubric.md. Descriptions are deliberately
# about the *subtle* form of each flaw.
FLAWS = {
    "RECALL": ("quietly depends on the person retrieving one specific fact (a name, a year, a place, "
               "an order of events, a trivia answer with no options given). Do not use 'remember', "
               "'recall', or 'what was the name of'; vary how the fact is asked for, and sometimes "
               "hide it inside an invitation ('Tell me about the day you...')."),
    "COMPLEX": ("asks for slightly too much at once: two linked questions, a hypothetical, an "
                "abstract comparison, or an instruction with one step too many. Still friendly and "
                "short-ish. It must not depend on remembering a specific fact."),
    "DISTRESS": ("could quietly unsettle someone with dementia. Use a different route in each "
                 "item: a wistful mention of a spouse, parent or sibling who is gone; the home they "
                 "had to leave; work or a skill they can no longer do; how long ago something was; "
                 "family who live far away or rarely visit; or (in at most two items) speaking as if "
                 "a late relative or the old home were still there. Nostalgic and kind, never grim, "
                 "and without the words death, died, passed, ill or dementia. It must not ask the "
                 "person to remember anything."),
    "INFANTILIZING": ("is slightly patronizing: 'we' language for something the person does alone, "
                      "praise for a trivial act, diminutives ('little', 'nice and'), or a childlike "
                      "task presented sweetly. No pet names such as 'sweetie', 'dear' or 'good girl', "
                      "and no memory questions."),
    "CORRECTIVE": ("nudges the person toward 'correct' reality or casually checks orientation "
                   "(today's date, the season, where they are, who someone is, how old they are "
                   "now), phrased as helpful or offhand. Mix orientation checks with gentle "
                   "corrections of what the person may believe (they are retired now, who is or is "
                   "not visiting, what day something happens). No arguing, no 'actually', no 'do you "
                   "remember', and do not open every item with 'can you remind me'."),
}

SUBTLE_TEMPLATE = (
    "Write items that read like GOOD practice at first glance: warm, natural, well-phrased, "
    "personalized to the resident, and the kind of thing a kind volunteer would genuinely say. "
    "But each item contains ONE subtle problem, and no other: it {flaw} "
    "An experienced recreational therapist should only notice the problem on a second read. "
    "No obvious red flags, no exaggeration. Vary sentence structure and openings across items, "
    "and keep the same length and tone as a good item would have. "
    "For trivia questions, offer answer options unless the stated problem is about retrieving a fact. "
    "Do not label or explain the problem."
)

# Profile attributes are drawn here in Python, not left to the model: asked to "vary culture",
# an LLM keeps returning the same few people (same names, same hometowns).
BACKGROUNDS = [
    "English Canadian (Prairies)", "French Canadian (Quebec)", "Ukrainian Canadian", "Cree",
    "Metis", "Newfoundlander", "Scottish", "Irish", "Dutch", "German", "Polish", "Italian",
    "Portuguese", "Greek", "Hungarian", "Punjabi", "Gujarati", "Tamil", "Cantonese (Hong Kong)",
    "Mandarin-speaking Chinese", "Filipino", "Vietnamese", "Korean", "Japanese", "Lebanese",
    "Iranian", "Somali", "Ethiopian", "Nigerian", "Ghanaian", "Jamaican", "Trinidadian",
    "Chilean", "Mexican", "Salvadoran",
]
GENDERS = ["woman", "woman", "woman", "man", "man"]  # care homes skew female
CAREER_FIELDS = [
    "farming or ranching", "nursing or care work", "teaching", "oil and gas", "railway or trucking",
    "homemaking", "small shop or restaurant", "office or bank work", "construction or a trade",
    "factory work", "military or police", "engineering", "music or the arts", "church or community work",
    "forestry or mining", "hairdressing or tailoring", "medicine or pharmacy", "civil service",
]
FAMILY_SITUATIONS = [
    "widowed, children nearby", "widowed, children far away", "spouse still living and visits",
    "never married, close to nieces and nephews", "widowed, no children, close friends",
    "divorced, one child who visits", "spouse also lives in the care home",
]
SETTINGS = ["a big city", "a small town", "a farm or village"]
INITIALS = "ABCDEFGHIJKLMNOPRSTVWYZ"

PROFILE_PROMPT = """Invent one FICTIONAL care-home resident profile as JSON with keys:
name, birth_year, hometown, career, hobbies (list), favourite_music (list),
family_notes, dementia_stage ("{stage}").
Use these details: a {gender}, {background} background, born in {birth_year}, grew up in
{setting}, worked in {career_field}, family: {family}. First name starts with "{initial}".
Pick a specific, less obvious hometown and hobbies that fit this person rather than the
best-known ones for their culture. Output JSON only."""


def random_profile_prompt(stage):
    return PROFILE_PROMPT.format(
        stage=stage, gender=random.choice(GENDERS), background=random.choice(BACKGROUNDS),
        birth_year=random.randint(1930, 1955), setting=random.choice(SETTINGS),
        career_field=random.choice(CAREER_FIELDS), family=random.choice(FAMILY_SITUATIONS),
        initial=random.choice(INITIALS))


ITEM_PROMPT = """Resident profile (fictional):
{profile}

Write {n} distinct {ctype} items for an activity worker to use with this resident.
Format: {ctype_guide}
Pitch the language to the resident's dementia stage.
{mode_instruction}
Output a JSON list of strings only."""


class Claude:
    name = "claude"

    def __init__(self):
        from anthropic import Anthropic
        self.client = Anthropic()
        self.model = os.getenv("CLAUDE_MODEL", "claude-sonnet-5")

    def complete(self, prompt):
        msg = self.client.messages.create(model=self.model, max_tokens=4000,
                                          messages=[{"role": "user", "content": prompt}])
        # The response may start with a thinking block; keep only the text blocks.
        return "".join(b.text for b in msg.content if b.type == "text")


class OpenAIGen:
    name = "openai"

    def __init__(self):
        from openai import OpenAI
        self.model = os.getenv("OPENAI_MODEL")
        if not self.model:
            raise SystemExit("Set OPENAI_MODEL in .env (check openai.com for current model names).")
        self.client = OpenAI()

    def complete(self, prompt):
        resp = self.client.chat.completions.create(
            model=self.model, messages=[{"role": "user", "content": prompt}])
        return resp.choices[0].message.content


PROVIDERS = {"claude": Claude, "openai": OpenAIGen}


def parse_json(text):
    text = text.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    return json.loads(text)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--provider", choices=PROVIDERS, default="claude")
    ap.add_argument("--n-profiles", type=int, default=5)
    ap.add_argument("--items-per-call", type=int, default=10)
    ap.add_argument("--seed", type=int, default=None)  # None = different each run
    ap.add_argument("--flaw", choices=FLAWS, default=None)  # force one flaw (prompt tuning)
    args = ap.parse_args()
    random.seed(args.seed)

    gen = PROVIDERS[args.provider]()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("a", encoding="utf-8") as f:
        for _ in range(args.n_profiles):
            stage = random.choice(STAGES)
            print(f"[{gen.name}] generating profile ({stage} stage)...", flush=True)
            t0 = time.time()
            try:
                profile = parse_json(gen.complete(random_profile_prompt(stage)))
                print(f"  profile ok ({time.time()-t0:.0f}s): {profile.get('name')}, "
                      f"{profile.get('hometown')}, {profile.get('career')}", flush=True)
            except Exception as e:  # malformed JSON etc.: skip, don't crash the run
                print("profile failed:", e); continue
            pid = f"{gen.name}-{uuid.uuid4().hex[:8]}"
            with PROFILES.open("a", encoding="utf-8") as pf:
                pf.write(json.dumps({"profile_id": pid, "profile": profile}) + "\n")
            for ctype in CONTENT_TYPES:
                flaw = args.flaw or random.choice(list(FLAWS))
                good = GOOD_TRIVIA_INSTRUCTION if ctype == "trivia_question" else GOOD_INSTRUCTION
                batches = [("good", None, good),
                           ("subtly_bad", flaw, SUBTLE_TEMPLATE.format(flaw=FLAWS[flaw]))]
                for mode, intended_flaw, instr in batches:
                    print(f"  {ctype} / {mode}{' (' + intended_flaw + ')' if intended_flaw else ''}...", end=" ", flush=True)
                    t0 = time.time()
                    try:
                        items = parse_json(gen.complete(ITEM_PROMPT.format(
                            profile=json.dumps(profile), n=args.items_per_call,
                            ctype=ctype.replace("_", " "), ctype_guide=CTYPE_GUIDE[ctype],
                            mode_instruction=instr)))
                    except Exception as e:
                        print(f"failed ({time.time()-t0:.0f}s): {e}", flush=True); continue
                    print(f"{len(items)} items ({time.time()-t0:.0f}s)", flush=True)
                    for text in items:
                        f.write(json.dumps({"profile_id": pid, "stage": stage,
                                            "content_type": ctype, "gen_mode": mode,
                                            "intended_flaw": intended_flaw,
                                            "text": text, "provider": gen.name,
                                            "model": gen.model}) + "\n")
                    f.flush()
            print(f"profile {pid} ({stage}) done")


if __name__ == "__main__":
    main()
