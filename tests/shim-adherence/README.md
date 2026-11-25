# Shim adherence test

Question answered: when a task clearly calls for a shim, does the agent use it (and leave it alone when it does not)? The model decides from
the tool's name, its `Use when ...` description and its schema, so those are what this test measures. It is a step of the `hive-add-shim`
skill: a new shim is not ready until its should-use cases pass every run and its should-avoid cases never call it.

Run it in a throwaway container on the router network, with nothing mounted but this directory (copy it to a scratch directory first; never
run it against a tenant):

    docker run --rm --network router_down --read-only --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp \
      -v <scratch>:/work -w /work --entrypoint node <image with node> run.mjs spec.json 3 < /dev/null

`spec.sample.json` is a two-shim example (journal append, notes search). For a real check use the shim's own `--help` output as the tool, the
agent's real system prompt (a short generic one flatters the result), and cases written in the owner's own words, including indirect ones.
One run per case shows direction; three or more per case shows whether it is stable. The router must be the one the agent really uses (the
conversational role), because tool-use habits differ between models.
