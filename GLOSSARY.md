# OmniCodeSpace

A local app for one developer's repos: the chats and runs of their coding agents, and the work still to do in each repo.

## Language

### To-do

**To-do list**:
The tasks in one branch's `TODO.md`, written as GitHub task-list lines.
_Avoid_: todo file, task file

**Home branch**:
The branch whose **To-do list** is the **Shared list**: main, else master, else the branch of the repo's first worktree.
_Avoid_: primary branch, default branch

**Shared list**:
The **To-do list** on the **Home branch**, and the only one Omni changes.
_Avoid_: general list, main list

**Branch list**:
A read-only view of another branch's **To-do list** that shows only the tasks that branch added or changed.
_Avoid_: lane, branch lane

**Section**:
A `## ` heading in a **To-do list** and the tasks under it. Its heading text names it.
_Avoid_: group, category

**General**:
The tasks above the first **Section** heading of a **To-do list**. It names nothing else, and never a whole list.
_Avoid_: unheaded section

**Collect**:
To copy a **Branch list**'s tasks into the **Shared list**, under a **Section** named `Branch: <name>`, or `Remote: <name>` for a remote branch.
_Avoid_: import (that word is for profile-draft suggestions)
