# Benchmark notes

The [timings](benchmark.json) cover one input, the included build log, on Windows with Node.js 22.15.0 and an Intel i7-11600H. The process loads the o200k_base table once. Each strategy runs five warmups and 100 measured in-process pack operations at a 4,000-token limit. Median averages ranks 50 and 51. The p95 uses rank 95. Times exclude MCP transport, reading files and inference.

| Strategy | Final tokens | Median ms | p95 ms |
| --- | ---: | ---: | ---: |
| head_tail | 4,000 | 5.584 | 6.315 |
| dedupe | 76 | 0.541 | 0.841 |
| relevant | 76 | 0.551 | 0.784 |

The [synthetic quality sweep](quality.json) covers 60 generated inputs across logs, code, prose and JSONL. Each input contains one protected line and a second line with a known three-word search phrase. All 540 outputs retained the required line and passed an independent recount using the same tokenizer.

| Search phrase present | 1,000 tokens | 4,000 tokens | 8,000 tokens |
| --- | ---: | ---: | ---: |
| head_tail | 0/60 | 0/60 | 30/60 |
| dedupe | 15/60 | 30/60 | 60/60 |
| relevant | 60/60 | 60/60 | 60/60 |

The phrase appears in the middle of each input and the query uses its exact words. This intentionally favors keyword ranking. It measures retention of a literal marker, not general semantic recall. The suite contains no model responses or provider bills.

After setup, run `node test/bench.js` and `node test/quality.js` to generate fresh JSON. CI runs `python test/parity.py` against a separate tiktoken implementation on 200 strings per encoding.
