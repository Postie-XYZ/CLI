# Documentation Principles

Read this before creating or editing any documentation in this repository (`README.md`, `AGENTS.md`, `CONTRIBUTING.md`, `RELEASING.md`, `SECURITY.md`, and app/package READMEs).

Documentation exists for human readers who want to understand how Postie CLI works without reading the source code.

## When Features Are Added or Edited

Every pull request that adds or edits a feature must check documentation before opening the PR:

1. **Edited feature:** update `apps/cli/README.md` (and root `README.md` if installation or workspace layout changed) to match the new behaviour.
2. **Release notes:** update `apps/cli/CHANGELOG.md` for user-visible changes.
3. **Cross-references:** keep links between `README.md`, `apps/cli/README.md`, `CONTRIBUTING.md`, `RELEASING.md`, and `SECURITY.md` accurate.

## Writing Rules

- **Lead with human context:** open every document by explaining what the tool or process does and why it exists before covering internal mechanics or files.
- **Plain, direct language:** write clear, concrete sentences. Cut filler words, vague hype, and repetitive disclaimers. Avoid overly technical engineering jargon when a plain phrase explains the behaviour accurately.
- **No casual filler:** do not use chatty headings or phrases such as "things to know", "quick heads-up", "TL;DR", or "let's dive in". Plain and simple does not mean informal.
- **Present tense only:** describe how the CLI works today. Never write PR diff commentary ("unchanged by this move", "replaces the old flow", "in this phase").
- **No historical noise:** omit inline issue numbers, migration timelines, test counts, and one-off setup or audit reports. Git history and `CHANGELOG.md` hold that context. Mention an issue only for an active, unresolved limitation.
- **One topic, one home:** put each rule, procedure, or overview in one document and link to it from elsewhere instead of repeating it.
- **Scannable layout:** keep paragraphs to 3–4 lines. Use headings to separate topics, tables for reference values or comparisons, and numbered lists for procedures.
- **Delete what no longer fits:** when a command, flag, or constraint is retired, remove its documentation rather than appending a disclaimer explaining that it is obsolete.
