# Request format (version 1)

One JSON file per request in `requests/`, named `YYYYMMDD-short-slug.json` (lowercase letters, digits and dashes in the slug). Do not write a date or time: you have no clock, and the file's own timestamp is used. No secrets
in any field, ever. Plain text only; no links to follow.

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
* `timezone` : change of zone. `details`: `timezone`.
* `other` : anything else. `details`: `text` (up to 2000 characters).

The operator checks every file with a program before reading it. A file that does not follow this format is sent back, so follow it exactly.
