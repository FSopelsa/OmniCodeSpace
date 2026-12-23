# #0029 Projects loses the selected task or highlights a stale line after unrelated TODO edits, and Suggested matching differs by caller.

- 2026-12-23T14:47:46Z `issue`: Projects loses the selected task or highlights a stale line after unrelated TODO edits, and Suggested matching differs by caller. [src/Projects.tsx:122]
- 2026-12-23T14:50:02Z `attempt`: Resolve by list, section and text after revision changes only when both sides are unique. Reuse isSuggested for drafts, additions and Projects. Typecheck and 42 tests passed. (worked)
- 2026-12-23T14:51:57Z `fix`: Typecheck and 42 tests passed, including duplicate task ambiguity, shifted lines and mixed-case draft import into an existing Suggested section.
