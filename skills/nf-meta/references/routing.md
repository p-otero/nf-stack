# Routing

## Classify the dispatch unit

Classify the question, not the feature, by uncertainty, coupling, impact and verification:

- **bounded:** acceptance is clear, the pattern is known, impact is limited, checks are concrete. Settled security or data work is bounded.
- **reasoning:** a decision or diagnosis is open, or a contract is still being defined. It returns decisions plus implementable tasks and stops; re-classify each returned task from scratch (normally bounded). It implements only when splitting costs more than it saves; record why.
- **lookup:** locate code, extract facts or summarize sources without a hard decision.
- **review:** independent verification justified by risk or an evidence gap; prefer a model different from the implementer's.

Escalate bounded or lookup work to reasoning only after concrete uncertainty or reasoning failure; missing tools, broken services, quota and failing tests prove nothing about the model.

## Pick a destination

`nf policy resolve <profile>` (`--env <id>` for a linked environment) prints the first eligible candidate; `nf attempt start` records the same one for the task's profile (`--profile` overrides, `--environment-id` for a linked environment).

- **Another candidate:** `--exclude provider:model` on resolve, then `--provider`, `--model`, `--options` and a one-line `--reason` on start. Do this when start refuses on `per_route`; on `max_writers` or `max_reviews`, wait. `--override --reason` only for a reason the user would accept.
- **`probe due` in its output:** read `references/recovery.md`.
- **Non-zero exit:** report its reasons per candidate; never substitute a model.
- **Options:** only those in the catalog; raise effort only for concrete reasoning difficulty, within `max_options`.
- **`frontier`:** only on the user's explicit request and approval (`--approved`); start needs its route named.

A route is the exact provider instance + model ID. Never assume two routes share a quota without evidence.
