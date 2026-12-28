# Quickstart

1. Tour coverage: `node --import tsx --test tests/behaviour/tour-coverage.test.ts`
2. In a running local UAT app: `node --import tsx scripts/uat/verify-tours.ts <out-dir>` (add `--phone`).
3. UAT features: set `UAT_FEEDBACK_DIR`, `UAT_GUIDES_DIR`, `UAT_APP_VERSION` for the app process.
4. Remote access: `remote.ps1 start | status | stop` on the UAT host.
