# Evaluate an AI change

```text
Follow AGENTS.md for VinylHound. <Plan or run the authorized evaluation of> <model, prompt, retrieval, or preprocessing change>.

Decision: <what result would justify adopting the change>
Baseline and candidate: <model or prompt versions and relevant settings>
Dataset and budget: <approved private dataset or synthetic fixture, run scope, and cost limit>

Use docs/EVALUATION.md and the relevant test guides. Define acceptance thresholds before looking at results. Compare baseline and candidate on the same cases and record version, settings, and dataset reference. Start with a dry run or a small synthetic check. Use the agreed budget and data scope for paid or private runs.

Report quality and failure cases alongside latency and cost. Include input and output tokens where reported, and distinguish artist/title correctness from edition evidence. Give a keep, revise, or defer recommendation supported by the measurements and their limits.
```
