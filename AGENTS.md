# Working on the encyclopedia

This is a content project, not a fork of the reach application. Read
`README.md`, `GOAL.md`, and the reach authoring skill before changing its topic
structure or explanations. `../reach/FORMAT.md` is the file-format authority.

- Preserve article identifiers, relations and bibliography references.
- Agent-written content is not automatically authoritative. Check substantive
  claims against sources and clearly describe factual corrections.
- Application/compiler changes belong in the sibling `reach` repository.
- Compile into a scratch copy of the current reach webapp, not directly over
  a dirty application checkout.
- `.github/workflows/rebuild-demo.yml` builds from content plus public reach
  sources and deploys a Pages artifact. It must not push generated files back
  using a read-only token or require the old `REACH_TOKEN` to clone a public repo.
- `docs/` is a checked-in viewer snapshot, not the current deployment source of
  truth. The workflow's compiled artifact is the live viewer.
- Keep private credentials, local plans and session exports out of Git.

To verify content, use the reach compiler and MCP checks. To verify the viewer,
follow `../reach/DEVELOPMENT.md`, including WebKit checks on the expanded graph.
