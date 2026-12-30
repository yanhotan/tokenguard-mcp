# Data boundaries

Use one trusted local account and one trusted stdio client per server. Anyone with that account can change the configuration or SQLite ledger. Use owner-only access to the home directory, particularly on shared Windows machines.

Only register stable directories containing approved text files. The server rejects hidden paths, links, multiple hard links, parent traversal, unsupported extensions and inputs above 512 KiB. File checks are defensive safeguards. Never use a directory writable by an untrusted process. Package creation accepts at most 30,000 lines.

A client can read a registered file through the packing tools. The service does not redact secrets. A connected assistant could forward text to a model provider. Inspect sensitive content locally first. References expire in 15 minutes and are revalidated against the file hash on read. Expiry cannot recall data already returned.

The CLI can read an explicitly supplied import file up to 8 MiB and 10,000 records. Import numeric usage exports where possible. SQLite stores account aliases, request IDs, model names, timestamps, token quantities, derived pricing and import metadata. Request prompts and completions are discarded. Use opaque aliases. To purge all projects, stop the servers and remove the dedicated TokenGuard data directory after reviewing any backups you need.

Only the explicit vocabulary installation command downloads data. Keep the local configuration private. Report issues using a minimal synthetic reproduction without real invoices, keys or prompts.
