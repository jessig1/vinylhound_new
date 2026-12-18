# Review a diff

```text
Follow AGENTS.md for VinylHound. Review <PR or exact commit> in read-only mode.

Diff base: <base branch or SHA>
Acceptance criteria: <link or short list>
Focus (optional): <specific regression, contract, security boundary, or UX concern>

Start from changed paths and the diff. Expand into callers, contracts, and tests as needed to verify concrete risks. Check the intended behavior and cases likely to regress. Use existing check evidence for this exact revision and run a targeted check if evidence is missing and it is practical.

Report findings in severity order with file and line, trigger, and impact. State any meaningful coverage gaps. If there are no findings, say what you checked and what remains unverified.
```
