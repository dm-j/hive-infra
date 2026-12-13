# Importing old transcripts (`scripts/hive-transcripts-import.mjs`)

For moving an agent's history from the older layout (one file per UTC day, `YYYY/MM/DD.md`, many conversations mixed) into the current one
(`<transcripts>/YYYY/MM/DD/<writer>/<conversation>.md`, the local day of each message), **deterministically, with no model**. It writes through
hive-vault-tools' own producer, so the result is exactly what a live recorder would have made, and reads every output file back with the tools' own parser.
The source is only read.

## Run it (on any machine that has a hive-vault-tools checkout; no host change)
```
node scripts/hive-transcripts-import.mjs --vt <hive-vault-tools checkout> --in "C:\Lumen-Vault\07-Daily\Transcripts-readonly" \
     --out <staging folder> --instance hive-<tenant>-lumen --dir 20-Daily/Transcripts [--dry-run] [--attachments-to <folder>] [--report r.json]
```
* `--instance` is the agent's **writer id**: `hive-<tenant account>-<agent folder>` (the same id the tenant's `transcript_groups` declares). It must be known before the final run, so run a `--dry-run` first and do the real run once the tenant exists (or run to a staging folder and re-run when the name is fixed).
* `--dir` is the transcripts folder inside the vault (the tenant's `vault_map.transcripts`; the standard map says `20-Daily/Transcripts`).
* `--out` is a vault root or a staging folder with the same shape. Copy the result into the tenant's vault folder (the Syncthing-shared `.../Hive/vault`), owned by the tenant; **never run against a live vault with a different writer id**. A second run into the same folder adds nothing twice (identical messages are recognised).
* Exit 2 means something could not be read (listed with file and line) or the read-back did not match. Nothing is guessed.

## What it repairs (all counted in the report)
* Messages move to the **local day** of their timestamp (the old files were cut at UTC midnight; 331 messages of 13,000 moved).
* The old exporter broke LaTeX `\rightarrow` (its `\r` became a line break): rejoined (45 places).
* HTML entities it added (`&quot;`, `&lt;`, `&gt;`, `&amp;`) are decoded (4,213); `--no-decode-entities` leaves them.
* A message whose **id line is missing**, whose body was **split by an unquoted blank line**, or whose **header was lost** (rebuilt from the id, which says who and when; only when the names are known from other headers) is kept; stray id lines with no message are ignored.
* Speakers: the agent (`--agent-name`, default Lumen) gets its full id; the owner's names (`--owner-name`, first name, `--owner-alias`) become one name with no recipient; `X (Agent)` becomes `X`; the old recipient is kept only when the old header had one. Files tagged `synthetic` (reconstructed from another memory) go to their own conversation (`reconstructed`).
* Block ids are made fresh by the producer.

## First real run (2026-12-13, Lumen's old vault, dry staging)
13,075 messages from 175 files into 177 day files (13,004 written, 71 recognised as the same message twice, 37 empty skipped), 20 lost headers rebuilt, 0 unread; read back 13,004 blocks OK. Conversations: `lumen-legacy` 12,947 and `reconstructed` 128. **Open for the operator:** the 29 attachment images (`![[attachments/...jpg]]`, all in 2026/09) are listed but not copied by default; where they belong in the new vault (the originals folder has its own provenance rules) is a decision. `--attachments-to <folder>` copies them.

## After the copy
Start the digest backfill with Strata (`docs/digest-trial.md`, about 6 minutes a day on `strata-local`); `scripts/hive digest-failures <tenant>` shows what failed.
