# Baseline before spec 013

Branch `013-ai-cost-control` at `6a40668` (code of `main`), 2026-12-26.

| Suite | Result |
|---|---|
| api unit and contract | 680 passed |
| web | 918 passed |
| grading | 243 passed |
| timeline | 79 passed |
| api integration | 975 passed (see note) |
| e2e | 49 passed (see note) |

**Note**: the integration and e2e numbers come from the run of the same code earlier that day
(`main` at `06e3e73`; only documents changed since). One integration suite
(`one-account-migration`) timed out in its clean-up hook and passed when run again. The integration
run made at the start of this feature is not usable: test helpers were edited while it ran.
