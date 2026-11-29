# Review cards in Roster

## Why

"Started from here" lists every run on its own. A review and the fixes started from it look like separate runs with identical titles, all saying "Finished". You can't tell which reviews you have looked at, which you tried to fix, whether a fix worked, or whether anything is waiting for you. On TokenUsageTracker, one audit and four fix runs show as five "Finished" rows. Two of the fixes had their commands refused, and the last one said the earlier commits already fixed everything.

## Goals

- One card per branch: the review (or plain run) plus every run that carried on in its folder.
- Each review card shows how many findings are fixed, for example "2/3 fixed".
- Each card is in one clear group, and the ones that need you stand out.
- The Roster tab shows a count when something there needs you.

## Non-goals

- Editing review.md, or tracking findings across different reviews.
- Merging or pushing for you. The card says a merge is needed, and you do it.
- Guessing from commit messages whether a finding is fixed.

## Anti-goals

- A card that says "Fixed" when nobody actually reported it fixed.
- An agent starting on its own without a click.

## Approach (picked: the fix agent reports it)

Considered:
1. **The fix agent reports each finding (picked).** The fix task asks for one line per finding at the end. The server reads those lines. For commits made elsewhere, a **Check** button starts a read-only agent that reports in the same format. This is cheap, and reliable because we write the prompt.
2. The app guesses from git, by matching commit messages and files to findings. No agent needed, but it can be wrong either way.
3. An agent rechecks every time you open Roster. Most accurate, but slow and uses your plan on every visit.

## Design

### What a run records (server/runs.ts)

- `after?: string`: the id of the run it carried on from. It's set when "Fix these findings" or Check starts a run.
- `seen?: string`: when you first opened the run after it ended. Set by a new `POST /api/runs/seen`, which RunPanel calls once the run is over.
- `outcome?: { n: number; state: 'fixed' | 'not fixed'; sha?: string; why?: string }[]`: read from the run's last `say` lines when it ends, and saved with the record.
- `refused?: boolean`: true when the run printed a "Refused by your Claude Code permission rules" line.

Old records have none of these fields. They're grouped by branch, count as seen, and have no outcome.

### The fix report

The "Fix these findings" task text gets one more paragraph:

> End with one line per finding in review.md, using its number: `#2 fixed in <short sha>`, or `#3 not fixed: <one-line reason>`. Use "fixed in" only for a commit you made or checked.

The parser accepts lines like `#2 fixed in ce3f319`, `- #3 not fixed: needs a design decision`, with or without bullets or bold. Later reports win over earlier ones, finding by finding.

### Counting findings

The total is the number of numbered headings in review.md, for example `## 1. Title` or `1. **Title**`. The Reviewer template already writes one section per finding, and it will now ask for numbered headings. If none are found, the card says "findings not numbered" and shows only the fixed count.

### Is it on main?

For each card with commits, `git cherry <checkout branch> <run branch> <base>` says which commits are already on the main checkout's branch. This also catches cherry-picked copies, which have different ids. A fix that isn't merged yet is something you need to do.

### Maybe fixed

For a finding that isn't reported fixed, the app takes the file paths named in its section of review.md. If the checkout's branch has commits since the review's base that touch those files, the finding shows "Maybe fixed in `<sha>`" and a **Check** button.

### Check

Check starts a read-only run, like an order question: Claude Code with only Read, Grep and Glob, or Codex in its read-only sandbox, in the project's own checkout. It gets review.md and is asked to report each finding in the format above. Its outcome counts like a fix's, so the card updates. Its `after` is the review run, so it joins the same card.

### Card state and groups

From most to least important:

1. **Needs you** (highlighted): a push waits for approval, the last run failed or was stopped, commands were refused, some findings are "not fixed" or "maybe fixed", or fixes aren't merged yet. The card names the reason.
2. **Working:** a run on the card is running.
3. **Done:** every finding is fixed and on main, or a plain run finished and was seen. Folded away by default.

Separately, a card is **New** (bold, with a marker) while its newest ended run hasn't been opened. New cards sort first within their group.

Each card shows its title (the review's task), the project and branch, "2/3 fixed", the reason it needs you, and its runs as a short list ("Fix, 14 Nov, refused commands", "Check, 16 Nov, 3/3 fixed"). Clicking a run opens it in the panel as today.

### Badge

The Roster tab shows a count of New and Needs you cards, plus waiting orders. The existing "Needs you" button in the header counts the same total. The cards come from a new `GET /api/runs/cards`, which runs the git checks. App polls it every 30 seconds, and Roster polls it again when you open the tab.

## Left to the builder

- Exact wording, colours and layout, in the style of the existing Roster sections.
- How to share the read-only command between order questions and Check.
- Tests: the report parser, finding counting, card state rules, and the cherry check on a scratch repo.
