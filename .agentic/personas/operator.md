# Solo operator

Role in code: none. Atelier has no roles or permissions; every user can reach every screen (evidence: no auth or role checks under apps/desktop/src; docs/vision.md "From any of my 3 computers").
Goal: run several AI coding agents in parallel across this machine and SSH hosts, step in only when one needs a decision, and get back to past work fast.
Top jobs:
1. Unblock an agent: see a blocked session, read the request, approve or deny, return to own work.
2. Monitor running work: check which agents are working, for how long, on which machine, at what cost.
3. Resume work: find a recent workspace, project or closed workspace and reopen it.
Context: desktop or laptop window (1100 to 1920 wide, sidebar 320px by default), checks Home between tasks many times a day, expert user, 4 to 10 agents at once on This machine plus 2 to 3 SSH hosts.
Screens: Home (Dashboard), Attention queue, Machines, Project, Workspace panes, Usage, Settings, Command palette.
Pain points:
- Home has seven same-weight bands; Needs you weighs what Recently closed weighs (organisms/Dashboard.tsx, molecules/DashboardBand.tsx).
- A running workspace appears in Projects, Running now and Needs you at once (organisms/Dashboard.tsx).
- Running rows only show a session count, so checking an agent costs a click (molecules/DashboardWorkspaceRow.tsx).
Assumptions: the product has one persona (the owner); a working session's current tool is not tracked today, inferred from lib/workspaceTypes.ts.
Last checked: 2026-12-08 against 2d534a4e
