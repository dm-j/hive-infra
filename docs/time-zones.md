# Time zones: the assistant keeps the owner's clock

Status: **design settled 2026-11-23 (operator); first release built (hive-v0.1.10, pinned, NOT APPLIED): home zone declared and asserted, `ncl timezone show|set` with the impact review, zone line in projected prompts. Still to build: task anchors (`--zone`), quiet-hours default per agent, the sidecar day folder from the current zone, the console field, the calendar-driven prompt.** Raised by the operator: when the owner travels, the assistant must operate
on the owner's time, not the home server's. The model is a good human assistant's, not a settings switch.

## How a good human assistant handles it (the model)

* Knows the trip from the itinerary (the calendar), not from being told; prepares ahead.
* Keeps two clocks: speaks in the boss's current local time and converts anything that involves people back home.
* Separates **floating** things (they follow the person: "every morning, take the pill", "wake me at 7") from **fixed** things (tied
  to a place or other people: a dentist at home, a call with another office).
* Never pings at 3 am the boss's time: quiet hours follow where the boss is.
* Asks when unsure, announces a switch, accepts a correction, and does not decide medical or routine questions alone.
* **Asks how to handle standing events and upcoming events around a change** (the operator's decision), once per trip, and remembers
  the answer.

## What exists today (hive-v0.1.8)

A per-agent-group `timezone` (NULL = the host's clock). Scheduling follows it at once, including the re-arm of recurring tasks; the
container's TZ and message times follow it after a restart. Changing it is `ncl groups config update --timezone` (approval-gated; not
in the console; the agent cannot do it on the owner's word). The vault transcript sidecar has one fixed zone per deployment.
Gaps: the default is the host's clock (a moved or rebuilt agent takes the new server's zone); running containers keep the old zone;
sidecar day folders and digests stay on home time.

## The model

1. **Two zones.** `home_timezone` is declared per deployment in Ansible (never "whatever the host says"). `current_timezone` is where
   the owner is now; empty means home. The agent speaks in the current zone; every turn's header names both ("Lisbon, 6 h ahead of
   home"). The container's clock follows the current zone.
2. **How the current zone changes** (all announced; always correctable):
   * from the calendar feed: travel events carry a zone, so she can prepare a trip card with the switch point;
   * by the owner's word: she acts and says so ("Switching to Lisbon time, tell me if that is wrong");
   * from a cue (messages at odd hours, a place named): this only prompts a question, never a silent switch.
3. **Tasks carry an anchor.** `floating` (follows the current zone; today's behaviour) or `fixed` (a stated IANA zone or an instant).
   `ncl tasks create` gains `--zone current|home|<IANA>`. One-shot reminders are instants unless anchored otherwise.
4. **Presentation and quiet hours.** Times are stated in the current zone, with "(= 9 am home)" when the zones differ and it matters.
   Nudges and quiet hours follow the current zone.
5. **Vault records.** The transcript sidecar keeps the UTC offset on every entry (as now) and reads the group's current zone for the
   day folder, so a day is the owner's local day at the time.

## The change review (the heart of it)

When the current zone changes (out and back), the system produces a deterministic **impact report** and the agent asks, once, in one
grouped message:

* **Standing events** (recurring tasks and routines): for each, its next occurrences in the old and the new local time, flagged where
  it would land in quiet hours (for example 9 am home = 3 pm Lisbon is fine; a 9 am standup moved to 3 am is not).
* **Upcoming events** (one-shot tasks and calendar items in the next 14 days): the instant stays; show its local time in both zones
  and flag collisions.
* For each, the choices are: **follow me** (floating), **stay on home time** (fixed), or **leave as it is**, with shortcuts ("all
  follow me", "same as last trip").
* **Ask once, remember.** The answers are stored as the owner's travel preferences (a vault note); a category already answered is
  applied and announced, and only new or unclear items are asked. On the way back the question is the reverse, defaulting to "same
  as last time".
* Medication and similar routines are never defaulted silently: the first time they are always asked.
* During a flight the old zone stays in force; the switch happens on arrival (or on the owner's word).

## What has to be built

| Part | Where | Notes |
|---|---|---|
| `home_timezone` per deployment, declared and asserted | hive-infra role and `verify` | replaces the host-clock fallback |
| `current_timezone` on the group; narrow "set current zone" for the agent's OWN group, no approval, validated, announced, applied live | fork (`ncl`, Pi tool) | live: restart when idle, or re-read per turn |
| Zone in every turn header (current and home, offset) | fork (formatter, projected context) | |
| Task `--zone` anchor; re-arm honours it; a read-only `ncl tasks impact --zone X` report | fork | deterministic, no model needed |
| Change review turn: the report handed to the agent with the preferences note | fork + persona text | the agent only phrases and asks |
| Travel preferences note | vault (agent-written, ask once) | |
| Console field and the review as a page | hive-console | edit mode |
| Sidecar day folder from the current zone | vault tools | offsets already recorded |
| Calendar-driven prompts ("Lisbon from Tuesday, switch?") | with the calendar feed | needs the calendar source decision |

## Open

* The calendar source (Google API with read-only OAuth, or the private iCal address) decides how proactive the trip card can be.
* Quiet hours: a default window (for example 23:00 to 07:00 local) and whether the owner sets it per agent.
* Owner-level zone (one value for all of an owner's agents, travelling with the root) is the later form; per agent group first.
