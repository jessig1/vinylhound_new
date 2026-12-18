# AI prompt templates

Pick the file that matches the outcome you want. Copy its prompt, replace the
angle-bracketed fields, and remove optional lines you do not need. You can also
ask a workspace agent to use that file and give it the filled-in task details.
The templates work with Codex, Claude, and Gemini and refer to the same
[repository rules](../../AGENTS.md).

| I want to…                                             | Use                                            |
| ------------------------------------------------------ | ---------------------------------------------- |
| Diagnose and fix a bug, failed check, or regression    | [Debug and fix](debug-and-fix.md)              |
| Build a feature with clear acceptance criteria         | [Implement a feature](implement-feature.md)    |
| Decide scope, design, or rollout before writing code   | [Plan a change](plan-a-change.md)              |
| Improve a screen or workflow and verify the experience | [Improve a UI](improve-ui.md)                  |
| Get an independent review of a PR or patch             | [Review a diff](review-a-diff.md)              |
| Trace current behavior or answer a technical question  | [Investigate](investigate.md)                  |
| Continue an existing task across sessions or agents    | [Resume a task](resume-task.md)                |
| Finish a commit, publish a PR, or monitor Actions      | [Finish delivery](finish-delivery.md)          |
| Measure a model, prompt, or preprocessing change       | [Evaluate an AI change](evaluate-ai-change.md) |

## Quick request

For a small change, a single sentence may be enough:

```text
In VinylHound, follow AGENTS.md. Change <surface> so <observable outcome>. Start with <file, issue, or failing check>. Verify <behavior> and deliver through the repository workflow.
```

For broader or uncertain work, include the exact decision you need or the
behavior that proves completion. A file, URL, exact revision, or short sanitized
example usually gives better direction than a full transcript. See the
[shared workflow guide](../AGENT_WORKFLOW.md).

Example using a template by path:

```text
Use docs/prompts/debug-and-fix.md for /dashboard. The populated collection preview overflows at 360 px. Done when saved records and their links fit without horizontal scrolling. Start with apps/web/src/app/dashboard/page.tsx.
```
