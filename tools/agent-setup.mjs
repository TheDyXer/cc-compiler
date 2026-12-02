// npm run agent-setup: puts the agent files of contributor-setup/ into place in this clone (all git-ignored).
// They are stored under names no agent loads, so a merged pull request cannot steer the agents of other people.
// A file that is already there is kept.
import { cpSync, existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url)), from = root + "contributor-setup/";
for (const [a, b] of [["claude", ".claude"], ["CLAUDE.template.md", "CLAUDE.md"], ["mcp.json", ".mcp.json"]]) {
  cpSync(from + a, root + b, { recursive: true, force: false });
  console.log(`${b} is in place`);
}
if (!existsSync(root + "AGENTS.md")) writeFileSync(root + "AGENTS.md", "Read CONTRIBUTING.md and ROADMAP.md before anything else.\n");      // for agents other than Claude Code
console.log("AGENTS.md is in place\nRead them, then open your agent in this folder.");
