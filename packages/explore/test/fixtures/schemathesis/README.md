# Schemathesis NDJSON fixture

`run.ndjson` holds real events from one Schemathesis 4.34.4 run against ShopZero (2026-12-04), trimmed
to the `Initialize` event and a few failing `ScenarioFinished` events (coverage and stateful phases):

    schemathesis run spec.json --url http://127.0.0.1:3917 --checks not_a_server_error --seed 7 \
      --max-examples 30 --report ndjson --report-dir out --no-color

The failures are 500s for request bodies that are not valid JSON objects: ShopZero mounts
`express.json()` before its error handler maps errors, so a body-parser 400 becomes a 500.
Do not edit by hand; re-run the command and trim the same way if the format changes.
