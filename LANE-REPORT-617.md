# Lane report: kavi-617-render-autogrant (Studio #617 part c)

Justin approved Dec 24, 2026 (~22:05 EST): auto-grant studio_render at
Studio tier and above.

Change (commit 7017fa1 on lane/kavi-617-render-autogrant, base 60436cf):
- services/jobAccess.mjs: planGrantsRender() resolves the caller's
  effective plan through effective_plan_level() (PostgREST RPC, caller's
  own bearer token + anon key, 8s timeout, fail closed). account() for
  service "render" admits when the manual app_metadata flag is set OR
  the plan resolves to studio/enterprise.
- services/jobAccess.test.mjs: auth mock dispatches the RPC; new test
  covers plan-studio admitted without flag, plan-creator rejected,
  ingest unaffected.
- services/render/README.md: grant policy updated.

Tests: services vitest 24 passed (jobAccess, security620, asr admission).

Live verification (InterServer VPS, after deploying this exact
jobAccess.mjs to /opt/jobAccess.mjs and restarting finch-render):
recorded on Studio issue #617.
