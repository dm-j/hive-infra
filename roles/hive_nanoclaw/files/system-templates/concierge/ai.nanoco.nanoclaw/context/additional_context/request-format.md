# Request format (version 1)

You file a request with the `operator_request` tool, giving `kind`, `summary` and `details` as below. The tool writes the file for you and tells you
when it has. Do not put a date or time in it: the tool adds the date. No secrets in any field, ever. Plain text only; no links to follow.

```json
{
  "version": 1,
  "kind": "agent",
  "summary": "One plain sentence for the operator.",
  "details": { }
}
```

`kind` and its `details`:

* `agent` : a new assistant. `details`: `folder` (lowercase slug), `name`, `timezone` (IANA, e.g. America/Chicago), `quiet_hours`
  (`{"from": "23:00", "to": "07:00"}`, optional), `about` (up to 2000 characters: purpose, manner, anything the owner said about
  themselves that they are happy to have written down), `others_may_use` (list of first names, optional).
* `channel` : a way to reach an assistant. `details`: `channel` (the app's name, for example telegram), `who_may_talk` (list of first names),
  `notes` (optional, up to 500 characters).
* `capability` : something an assistant should be able to do that it cannot now (keep notes in a journal, look something up, use another
  service). `details`: `agent` (the assistant's folder name), `goal` (up to 1000 characters: what the owner wants to be able to say or ask, and
  what should then happen), `limits` (optional, up to 1000: what must never happen or must always be the same, such as "only ever the journal
  folder, never overwrite"), `example` (optional, up to 300: one thing the owner might actually say), `existing` (optional: the name of
  something that already exists, only if the owner or the status file named it). Do not describe how it would be built.
* `timezone` : change of zone. `details`: `timezone`.
* `other` : anything else. `details`: `text` (up to 2000 characters).

The operator checks every file with a program before reading it. A file that does not follow this format is sent back, so follow it exactly.
