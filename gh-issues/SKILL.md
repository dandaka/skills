---
name: gh-issues
description: Create or update GitHub issues the way we organize them — every issue under an epic as a native sub-issue, with a fixed body shape, links, and native blocked-by dependencies. Use whenever you file, split, relabel or triage a GitHub issue with gh.
---

# GitHub issues

Work is organized in **epics** (label `epic`). Every issue sits under an epic as a **native sub-issue**; epics sit under a root epic. Never leave an issue orphaned.

A project may add its own rules (root epic number, theme epics, priority labels, automation that picks up issues). Look for a project-level `gh-issues` skill or a doc in the repo and follow it on top of this one; the project's rules win.

## 1. Find the epic

```bash
gh issue list --label epic --state open
```

Pick the epic the work belongs to. If none fits, create one (`--label epic`) and attach it under the root epic (or the closest parent epic) the same way as a child issue.

## 2. Create the issue

First line: `Part of <epic title>. Parent: #N.` Then:

```markdown
## Problem
What is wrong or missing, with evidence (links, logs, screenshots).

## Do
What to change: files/paths, expected behaviour.

## Not in scope
What this issue deliberately leaves out.

## Gate
How we know it is done (test, check, metric).
```

Link related issues, PRs, docs and code paths in the body. Label by type: `bug`, `enhancement`, `spec`, `experiment` as fits.

Write the body so someone (or an agent) can implement it from the body alone. If it does not fit one PR, split it into several sub-issues under the same epic.

## 3. Attach natively and set dependencies

A body mention is not enough: attach the issue as a native sub-issue, and record ordering as native blocked-by.

```bash
OWNER=$(gh repo view --json owner -q .owner.login)
NAME=$(gh repo view --json name -q .name)
id() { gh api graphql -f query="{repository(owner:\"$OWNER\",name:\"$NAME\"){issue(number:$1){id}}}" -q .data.repository.issue.id; }

# CHILD under EPIC
gh api graphql -f query='mutation($p:ID!,$c:ID!){addSubIssue(input:{issueId:$p,subIssueId:$c}){issue{number}}}' \
  -f p=$(id EPIC) -f c=$(id CHILD)

# CHILD is blocked by BLOCKER
gh api graphql -f query='mutation($i:ID!,$b:ID!){addBlockedBy(input:{issueId:$i,blockingIssueId:$b}){issue{number}}}' \
  -f i=$(id CHILD) -f b=$(id BLOCKER)
```

A sub-issue has only one parent; an "already has a parent" error means it is already attached. To move it, remove it from the old parent first (`removeSubIssue`).

Verify:

```bash
gh api graphql -f query="{repository(owner:\"$OWNER\",name:\"$NAME\"){issue(number:CHILD){parent{number} blockedBy(first:20){nodes{number}} subIssues(first:50){nodes{number}}}}}"
```

## 4. Keep the parent's body clean

Do not list sub-issues in the parent's body — no `- [ ] #N` checklist, no "Children:" list. GitHub shows native sub-issues in their own section; a body list duplicates it and drifts.

## 5. Close with a link

Close finished issues with a link to the PR that did the work (`Fixes #N` in the PR body, or a closing comment with the PR link).

## Labels that start work

If the repo has automation that implements issues by label (a priority label such as `p0`–`p3`, a model label, a queue), labelling is an action, not metadata. Read the project's rules before adding one. Never give a priority to an issue that needs a person (ops, decisions, production steps) or that a coding agent cannot implement from the body alone.
