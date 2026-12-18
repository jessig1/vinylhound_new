# Documentation

**Type: navigation.** Start with your task; read only the relevant references.
The [project README](../README.md) describes the product and quick start.

## Find the right document

| Task                                          | Start here                                                           | Related reference                                                                                                                    |
| --------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Run the app locally                           | [Local development](guides/local-development.md)                     | [Troubleshooting](guides/troubleshooting.md)                                                                                         |
| Understand the product                        | [Product](PRODUCT.md)                                                | [Domain model](DOMAIN.md)                                                                                                            |
| Understand the system                         | [Architecture summary](ARCHITECTURE.md)                              | [Diagram reading path](architecture/README.md)                                                                                       |
| Change an endpoint or event                   | [API contracts](API.md)                                              | [Compatibility rules](decisions/0022-contract-versioning-and-compatibility.md), [fixtures](../packages/contracts/fixtures/README.md) |
| Change persistence                            | [Database package](../packages/database/README.md)                   | [Ownership diagram](architecture/03-data-architecture.md), [ADRs](decisions/README.md)                                               |
| Run checks                                    | [Testing](TESTING.md)                                                | [Contribution requirements](../CONTRIBUTING.md)                                                                                      |
| Work on identification                        | [OpenAI integration](OPENAI_INTEGRATION.md)                          | [Private evaluation](EVALUATION.md), [catalog evaluation](CATALOG_EVALUATION.md)                                                     |
| Work on camera capture                        | [Phase 5 detection plan](roadmap/p5.1-album-detection-iterations.md) | [Diagnostics](CAPTURE_DIAGNOSTICS_D01.md), [baseline](CAPTURE_BASELINE_D02.md), [device gates](CAPTURE_GATE_EVALUATION.md)           |
| Deploy, roll back, or investigate failures    | [Operations](OPERATIONS.md)                                          | [Troubleshooting](guides/troubleshooting.md), [platform repository](https://github.com/jessig1/vinylhound-platform)                  |
| Review privacy and security                   | [Security design](SECURITY.md)                                       | [Private reporting policy](../SECURITY.md)                                                                                           |
| Configure public repository settings          | [Public repository operations](PUBLIC_REPOSITORY.md)                 | [Support](../SUPPORT.md)                                                                                                             |
| Choose the next task                          | [Roadmap](ROADMAP.md)                                                | [Phase 5](roadmap/phase-5-capture-ai-discovery.md)                                                                                   |
| Continue an AI session                        | [AGENTS.md](../AGENTS.md), then [handoff](HANDOFF.md)                | [Task delivery](AGENT_DELIVERY.md)                                                                                                   |
| Brief an AI agent or review its work          | [Prompt templates](prompts/README.md)                                | [AI workflow guide](AGENT_WORKFLOW.md)                                                                                               |
| Investigate an earlier decision or experiment | [ADRs](decisions/README.md)                                          | [Historical evidence index](history/README.md)                                                                                       |

## Document roles and authority

- **Reference** describes implemented behavior: architecture, domain, API,
  security, and provider configuration. Check source and contracts when these
  disagree, then fix the documentation; report behavior that conflicts with an
  accepted decision instead of silently changing the decision.
- **Guide/runbook** gives prerequisites, commands, and verification. Local
  guides apply to this checkout; live infrastructure procedures belong to the
  platform repository. Verify the target environment before operating it.
- **Roadmap** tracks tasks and release gates. Implementation complete does not
  prove deployment, device validation, or a private evaluation passed.
- **ADR** records a decision and its consequences. Follow accepted decisions;
  keep superseded rationale visible and link its replacement.
- **Proposal** describes unimplemented options. It does not authorize adopting
  a provider, architecture, or runtime.
- **Historical evidence** records a dated observation. It is read on demand and
  does not override current reference or the compact handoff.

Code ownership and implementation are in this repository; platform state and
deployments are owned by [vinylhound-platform](https://github.com/jessig1/vinylhound-platform).
Neither code nor documentation alone proves that a cloud environment is healthy.
Use exact-SHA run evidence and linked issues for current delivery results.

## Maintaining documentation

Update the authoritative page when behavior changes and link to it from other
pages. Preserve old URLs with a short pointer when moving content. Keep dated
measurements out of current procedures and append session history to the
[handoff archive](handoff/archive/README.md).

Run `npm run check:docs` to validate local Markdown links and heading anchors,
plus the handoff's 200-line / 12-KB limits. It skips outgoing links in historical
records (see [checker scope](../scripts/docs/README.md)); external URLs are not
network-checked. The same check runs in `npm run check` and CI.
