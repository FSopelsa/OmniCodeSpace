# Devices: who has which commits

Status: approved in chat on 2026-12-28, including the permanent `Device:` line and the GitHub and cloud labels.

## Why

The owner works on this project from a desktop and a laptop. They want to see which commit each device is on, whether it is behind GitHub or the other device, and which device a commit was made on.

## What you see

Tracks gets a row of devices, one per named device:

```
GitHub  main 3bc36d8
● Desktop   2 commits not pushed
○ Laptop    5 behind GitHub

hover Laptop:
  On main at a2e555f, pulled 26 Dec 18:40
  5 behind GitHub · 7 behind Desktop (2 not pushed)
  Missing: the 5 commit titles
  Last reported 2 days ago
```

Hovering a commit in Tracks adds one line, "Made on Laptop". Commits made elsewhere say "Made on GitHub's website" or "Made in a Claude cloud session". Commits with no known origin get no line. The same details open with keyboard focus.

## How it works

**Turning it on.** Once per device and project, you turn it on in the app or with `omni device <name>`. The name is chosen by you, never the hostname, because the repo can be public. It is kept in the repo's local git config.

**Reports.** Each report is an empty commit on a hidden ref, `refs/omni/status/<name>`, on `origin`. This is step 14 of `docs/PLAN.md`. The chain of reports is that device's pull log. A report has the branch, the commit, the newest commit that is on GitHub, the number of unpushed commits, the event and the time. It has no code, file names or unpushed commit titles, and uses a fixed author instead of your name and email.

**When it reports.** Hooks report after a pull, commit or rebase, in the background, so git never waits or fails because of a report. While Omni is open it also reports changes the hooks can't see, such as a push, and fetches other devices' reports and GitHub's branches at most every 5 minutes, like orders. It never merges or changes your files. A report that can't be sent goes out the next time. Nothing is sent when nothing changed.

**Made on.** A `commit-msg` hook adds a `Device: <name>` line beside the existing `Agent:` and `Why:` lines. An existing `Device:` line stays, so an amended or rebased commit keeps its first device.

**GitHub and cloud.** Git hooks don't run there, but git already records who created the commit. The committer `noreply@github.com` means GitHub's website, which includes its merge button. The committer `noreply@anthropic.com` means a Claude cloud session. This is worked out when Tracks is shown, so it also covers existing commits. A `Device:` line wins over both, because a rebase or squash merge on GitHub keeps the work's own device.

**Existing hooks.** Projectmem already uses `post-merge` and `post-commit`. Omni adds its own marked block to a hook file and removes only that block when turned off. If the project uses its own hooks folder (`core.hooksPath`), Omni says so and leaves the folder alone.

**Turning it off.** `omni disable` removes the hook blocks, the device name and this device's reports, locally and on `origin`. `Device:` lines in commits stay.

## Limits

- Commits made on a device before this is turned on show no device.
- Other cloud agents, such as Codex cloud, show no label until one of their commits is available to check.
- `git commit --no-verify` skips the `Device:` line.
- A device that is switched off shows its last report and how old it is.
- `Device:` lines are part of the commit, so they are public in a public repo and can't be removed without rewriting history.
- The public Pages copy shows no device row.

## Approaches

**Where a device stands**

1. A hidden ref per device. **Picked.** It needs no server, keeps a log and never moves a branch.
2. A normal commit or tracked file per pull. Every note would put the other devices behind again, and could conflict.
3. `git notes`. Both devices would write to one shared ref, so their pushes would collide.

**Which device made a commit**

1. A `Device:` line in the commit. **Picked.** It travels with the commit into every clone and survives a rebase. It is permanent and public.
2. Look the commit up in the device's reports. Commit messages stay clean, but rebases and squashes lose the link, and so does turning the feature off.

## Not included

Pulling or pushing on another device from here, alerts when a device falls behind, live agent status, and guessing the device for old commits.

## Checks

Tests with two clones of a temporary bare repo cover: up to date, behind, ahead and diverged devices, an offline report sent later, hook files that already have content, turning off, and the `Device:` line on new, amended and rebased commits.
