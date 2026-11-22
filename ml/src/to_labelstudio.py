"""Convert generated candidates into a Label Studio import file.

Usage: python src/to_labelstudio.py [--profile ID ...] [--flaw NAME] [--seed 1]
Output: data/processed/labelstudio_tasks.json (import it in the Label Studio UI)
"""
import argparse, json, random
from pathlib import Path

SRC = Path("data/raw/candidates.jsonl")
PROFILES = Path("data/raw/profiles.jsonl")
OUT = Path("data/processed/labelstudio_tasks.json")


def profile_summary(profile):
    """One 'key: value' line per profile field, for the context panel."""
    if not profile:
        return "(profile was not saved for this item)"
    lines = []
    for key, value in profile.items():
        if isinstance(value, list):
            value = ", ".join(str(v) for v in value)
        lines.append(f"{key.replace('_', ' ')}: {value}")
    return "\n".join(lines)


ap = argparse.ArgumentParser()
ap.add_argument("--profile", nargs="*")  # one or more profile_ids; default = all
ap.add_argument("--flaw")  # keeps only subtly_bad rows with this intended flaw
ap.add_argument("--seed", type=int, default=1)
args = ap.parse_args()

with SRC.open(encoding="utf-8") as f:
    # Keep the line number so a label can always be traced back to its source row.
    rows = [(i, json.loads(line)) for i, line in enumerate(f, start=1) if line.strip()]

profiles = {}
if PROFILES.exists():  # rows generated before profiles were saved have no entry
    with PROFILES.open(encoding="utf-8") as f:
        for line in f:
            if line.strip():
                p = json.loads(line)
                profiles[p["profile_id"]] = p["profile"]

if args.profile:
    rows = [(i, r) for i, r in rows if r["profile_id"] in args.profile]
if args.flaw:
    rows = [(i, r) for i, r in rows if r.get("intended_flaw") == args.flaw]

# The file is written good batch, then subtly_bad batch, so position alone gives the
# answer away. Shuffle so the labeler can't tell from the order.
random.seed(args.seed)
random.shuffle(rows)

tasks = []
for i, r in rows:
    tasks.append({
        # "data" is what the labeling screen can show.
        # The profile is context only: labels are judged on the text alone, because the
        # classifier never sees the profile.
        "data": {"text": r["text"], "content_type": r["content_type"], "stage": r["stage"],
                 "profile": profile_summary(profiles.get(r["profile_id"]))},
        # "meta" travels with the task into the export but is not on the labeling screen:
        # seeing the generator's intent would bias the label.
        "meta": {"row": i, "profile_id": r["profile_id"], "gen_mode": r["gen_mode"],
                 "intended_flaw": r.get("intended_flaw"), "provider": r.get("provider"),
                 "model": r.get("model")},
    })

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(tasks, ensure_ascii=False, indent=2), encoding="utf-8")
print(f"wrote {len(tasks)} tasks to {OUT}")
