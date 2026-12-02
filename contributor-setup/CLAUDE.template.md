@CONTRIBUTING.md

## Claude Code

This file and the ones below were put here by `npm run agent-setup`. They are yours: git ignores them.

| Comes from | What |
| --- | --- |
| `.claude/rules/` | How to look up current library docs (`ctx7`), and which design skill does which job |
| `.claude/skills/` | `pre-merge-check` (before every commit or PR), `grilling` (question a plan), `frontend-design` |
| `.claude/agents/` | `Explore`: file searches on a smaller model |
| `.claude/settings.json` | Plugins: superpowers (brainstorm, plan, test-first, debug, review), ponytail (smallest change) |
| `.mcp.json` | Playwright and Chrome DevTools, for screenshots, Lighthouse and traces |

If the plugins are not offered, install them by hand and restart:

```
claude plugin marketplace add https://github.com/anthropics/claude-plugins-official.git
claude plugin marketplace add https://github.com/DietrichGebert/ponytail.git
claude plugin install superpowers@claude-plugins-official
claude plugin install ponytail@ponytail
```

`.claude/rules/frontend-skills.md` also names design skills that are not in this repository (animation, polish,
palettes). They are optional; [claude-code-setup](https://github.com/TheDyXer/claude-code-setup) installs the whole
set with one pasted prompt.

### The owner's way of working with Claude

- **Big or unclear request:** look at the code and measure first, then ask the few questions whose answers change
  what gets built, then a short plan, then an OK, then build.
- **Small clear request:** build it, verify it, show it, ask before it goes live.
- **Pace:** one implementing agent plus its reviewer at a time. No wide fan-out of subagents.
- **Models:** a strong model with high effort writes and decides; searches go to the `Explore` agent.
- **Never report what was not run.** Say what was skipped and what is uncertain.
