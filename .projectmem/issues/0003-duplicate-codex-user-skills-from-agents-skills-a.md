# #0003 Duplicate Codex user skills from ~/.agents/skills and ~/.codex/skills share a React key in the setup view.

- 2026-12-03T16:46:56Z `issue`: Duplicate Codex user skills from ~/.agents/skills and ~/.codex/skills share a React key in the setup view. [server/setup.ts]
- 2026-12-03T16:51:54Z `attempt`: Deduplicated Codex skills by source label and folder name, preserving separate project and user rows. (partial)
- 2026-12-03T16:53:06Z `fix`: Setup regression test verifies duplicate Codex user skills collapse to one row while a same-named project skill stays visible.
