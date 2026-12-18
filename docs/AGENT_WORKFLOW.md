# Working with AI on VinylHound

Start with a task outcome and a small set of evidence. Codex, Claude, and Gemini
share the repository rules in [AGENTS.md](../AGENTS.md). Pick a prompt from the
[template library](prompts/README.md) when it helps define the work.

## Before work starts

- Give the agent the goal, observable acceptance criteria, and one starting
  point such as a route, issue, failing test, PR, or file. Include constraints
  that change the result. Link existing evidence in place of pasting it.
- Check the intended base and `git status --short` early. Use an isolated
  worktree when the shared checkout contains other work or another agent is
  active. Prefer a worktree outside the repository tree so workspace tools see
  one copy of the project. Keep the same checkout through the task when possible.
- Give one agent responsibility for implementation and delivery. If you want
  an independent review, give a second agent the exact revision, the diff base,
  acceptance criteria, and a review focus. [Review template](prompts/review-a-diff.md)

## Keep context focused

- Start with the shared instructions and compact [handoff](HANDOFF.md), then
  follow the task-specific references in the [docs index](README.md). Load one
  template at a time. Open archived sessions only for a specific missing fact.
- Use search to identify owning code and tests, then read relevant sections.
  Start reviews from changed paths and a diff summary. Expand into callers,
  contracts, ADRs, or older history when the change or evidence warrants it.
- Keep raw output in the tool or run that produced it. Bring back a brief
  result, the exact failing assertion or sanitized log excerpt, and a link or
  path. Report new findings or blockers during long work and collect routine
  outcomes in the final verification summary.
- Keep a single issue or PR as the durable record for scope, evidence, and open
  decisions. Continue the same task with its working context. For a fresh
  session or a different agent, carry forward the issue, branch, commit, next
  action, and relevant verification. [Continuation template](prompts/resume-task.md)

## Verify efficiently

Run the closest meaningful check during iteration. Use a small reproducer, a
focused test, or a rendered UI check that proves the requested behavior. Run the
required repository checks on the final task revision. Reuse results for the
same revision and environment. Repeat affected checks after a change, failure,
or verification gap. [Testing guide](TESTING.md)

For GitHub delivery, identify the expected workflows and the exact pushed SHA.
A short status query keeps polling output manageable:

```bash
gh run list --repo jessig1/vinylhound_new --commit <sha> --json name,status,conclusion,attempt,url
```

Use the failing job and step for diagnostics, with sanitized excerpts and durable
links in the issue. Reuse an existing issue for a recurring failure. Monitor all
applicable workflows, including downstream runs when required. Follow the full
[delivery procedure](AGENT_DELIVERY.md) and use the
[delivery prompt](prompts/finish-delivery.md) for an interrupted publish.

## Compare workflow results

If your tool exposes usage, compare input tokens, cached input where available,
and output tokens across a few similar tasks. Record elapsed time, repeated
checks, and whether the first implementation met the acceptance criteria. Keep
the task type and tool or model setting with the numbers so comparisons make
sense. When usage counts are unavailable, use elapsed time and repeated work as
signals. A shorter run is useful when it leaves equally strong evidence.

For a quick experiment, record one line per task:

```text
Task or PR | tool and model setting | input / cached / output tokens if available | elapsed | repeated work | acceptance met
```
