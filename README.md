# TokenGuard MCP

Fit logs and documents into a token budget without losing the lines you need. Inspect what was removed, estimate a request’s cost and reconcile imported usage by project.

## Quick start

From the checkout, use Node.js 22.15 or later. Install the public tokenizer tables once. The demo and MCP server then run offline without a model or API key.

```sh
npm ci --ignore-scripts
npm run build
node dist/cli.js install o200k_base
node dist/cli.js install cl100k_base
npm run demo
```

The synthetic build log contains 740 identical retries. With a 4,000-token budget, deduplication takes it from **5,225 to 76 tokens** including line numbers and the gap marker. The failure, stack and summary survive. The second import of the same two usage records adds zero charges.

This deliberately repetitive example measures text size. It cannot predict your invoice or the effect on task quality. [Inspect the log](fixtures/build.log) and [measurements](examples/benchmark.json).

## Connect an assistant

```sh
node dist/cli.js init demo fixtures
node dist/cli.js config demo
```

Paste the generated JSON into your client's MCP configuration. Restart the client, then try the following request.

> Inspect build.log in project demo. Count its o200k_base tokens, pack it into 4,000 tokens using dedupe and preserve lines 723 through 725. Show the excerpt and the omitted ranges.

Register a different project with `node dist/cli.js init PROJECT DIRECTORY`. Choose a directory containing only files the assistant may read. Registration is local and never overwrites an existing project. Configuration, installed vocabularies and usage.db live in `~/.tokenguard` or TOKENGUARD_HOME.

For CI, run `node dist/cli.js check demo build.log 4000`. Exit 0 means the original text fits, 2 means over budget and 3 indicates invalid or missing input. The example intentionally exits 2. This check only applies to callers that use it.

## Choose a strategy

| Strategy | Behavior |
| --- | --- |
| head_tail | Alternate between early and late lines |
| dedupe | Keep one occurrence of identical lines, in source order |
| relevant | Prefer exact query terms per token, then return selected lines in source order |

Explicit one-based inclusive ranges take priority. The packer also protects distinct error lines, indentation after the first failure and the final nonblank line. If required content cannot fit the rendered format, it returns REQUIRED_OVERFLOW. The final size includes separators and labels. The manifest is fetched separately.

## Usage and cost

```sh
node dist/cli.js import demo local fixtures/usage.jsonl
node dist/cli.js import demo local fixtures/usage.jsonl --commit
node dist/cli.js report demo 2026-07
```

The first command previews an import. Use a stable account alias. Identical events are ignored across batches, while conflicting identities are flagged. Accepted records keep their original price and rate fingerprint.

Before the first committed import, edit the generated project JSON. Set the timezone, monthly USD budget, encoding profile and context limit. The initial rates array is empty. Copy the structure in [rates.json](fixtures/rates.json) and replace the fictional rates with reviewed prices per million tokens. Rates use decimal strings, UTC start inclusive and end exclusive. An unpriced quantity leaves headroom unknown. The demo alone supplies fictional prices in a separate in-memory database.

Accepted formats are [normalized JSONL or completed OpenAI Responses objects](fixtures/usage.jsonl), one event per line. Timestamps in normalized events use ISO UTC with milliseconds. Input includes cached tokens. The calculator subtracts the cached portion before pricing ordinary input and never adds reasoning tokens to output twice. Estimates exclude subscriptions, taxes, discounts and provider adjustments.

## MCP tools

| Tools | Purpose |
| --- | --- |
| get_capabilities, inspect_artifact | Discover available encodings and register an expiring file reference |
| count_tokens, plan_context | Count ordinary text and reserve output, history and overhead |
| pack_context, read_package | Protect line ranges, rank content and page through text or the manifest |
| estimate_cost | Price supplied quantities using an exact model name as profile_id |
| usage_report, budget_status | Review accepted imports and thresholds at 80%, 95% and 100% |

For plan_context, profile_id is the configured encoding. Omitted history or overhead makes whole-request fit unknown. The server cannot see the rest of an assistant's conversation or intercept unrelated calls.

## Reproduce the checks

```sh
npm test
npm run benchmark
node test/quality.js
node test/stdio.js
```

[Benchmark method and limitations](examples/README.md) · [Security and storage](SECURITY.md) · [MIT](LICENSE)

The tokenizer uses the public [OpenAI encoding definitions](https://github.com/openai/tiktoken/blob/main/tiktoken_ext/openai_public.py). Use `node dist/cli.js install ENCODING PATH` for a previously downloaded official table. The installer validates the pinned SHA-256 before storing it. Counts cover ordinary UTF-8 text only. The independent Python parity check is part of CI.
