# Skills

A skill is how the owner wants one kind of work done: a name, when to use it, and the steps. It belongs to a project, and
to every bot in it or only to those that are ticked. They are under **Skills** in the menu of a project's bots, and ten
ready-made ones are in the Marketplace (`SKILL_LISTINGS` in `shared/marketplace.ts`).

**Rebuild from a look** expects [Craft Anything](https://github.com/storytold/craft-anything) on this computer. Under
Tools, Craft Anything is in the list. Connect uses it when it is already installed. Install and connect fetches the
official command-line build, checks the published checksum, and keeps that program in this app's data folder. Adding
the skill from the Marketplace opens that step when the project does not have it yet. Closing the step leaves the
skill in place. The skill does not download it, and it does not look inside a website or a program unless the owner
asks. A bot that may only read still cannot be given that server, because its tools can write.

- A bot is told the names and when to use them in its first message. It fetches the steps with `use_skill` when the work
  comes up or the owner names the skill, so many skills cost little (`server/team/skills.ts`).
- The owner can also choose one: a message that begins with `/` lists those the bot may use (`SkillPicker.tsx`). It is
  written out as "Use the skill …", because several CLIs have commands of their own that begin with a slash.
  The task of a routine does the same.
- **Copy** puts one into other projects, for every bot there. The copies are separate from then on, and a project that has
  one of that name keeps its own.
- They work the same on every CLI, because they come through ProjectBot's own tools. Nothing is written into the folders
  where a CLI looks for its own skills, and those keep working beside these. In a terminal Grok does not get
  ProjectBot's tools, so it has no skills there.
- The steps count as the owner's instructions. So only the owner adds them: a bot has no tool that adds or changes one.
- **Make a skill of this** in a bot's menu asks it to write one from the conversation. It hands in a draft with
  `draft_skill`, which works only after that request and only on the owner's own message, so that a website, another bot
  or a routine cannot get one written. The owner reads it in the ordinary form and adds, changes or dismisses it
  (`team_skill_drafts`). A draft may still carry something the bot read elsewhere, which is why the form says who wrote it.
- A skill gives no rights. What a bot may do is still decided by its rules and its CLI.
- One that is added or changed later is there at once when a bot asks for the list. A bot in a running conversation may not
  think of asking; name the skill in the message then.
- Skills with files or scripts of their own are not supported, and nothing is installed from the internet.
