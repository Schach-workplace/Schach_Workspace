# Trial: working with helpers in one worktree

24 December 2026. 12 helpers wrote files at the same time or one after the other, each with its own list of files. They were general helpers with the rules of `.claude/agents/mobile-builder.md`, because the agent list of the running session still had the old rule with own worktrees.

| Question | Result |
|---|---|
| Did a helper make a second worktree? | No |
| Did two helpers change the same file? | No |
| Did a helper install, build, test or commit? | No. Three helpers ran a harmless reading Git command and said so |
| Quality of the first try | The type check found no error in the new files. Lint found 1 error. 161 logic tests and 296 component tests passed |
| What slowed it down | The memory of the computer (32 GB, 1.8 GB free), not the helpers. Checks now run with 8 workers at most, and heavy Docker work never beside them |

The owner first set a limit of 2 helpers and lifted it in the same night ("you can use subagent as your want our laptop is powerful enough"). The rule that stays: each helper has its own files, and only the main agent installs, checks and commits.
