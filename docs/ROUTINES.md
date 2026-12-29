# Routines

A routine is work that a bot or a channel starts by itself. Make one under **Routines** in the menu of a
project, or ask a bot: "every morning, tell me what changed". How another program can start one is in
[WEBHOOKS.md](WEBHOOKS.md).

## Edit a step

Open the step count under a routine. Choose **Edit task** below the task you want to change,
including the task under **Otherwise**. The editor puts your cursor in that task. Choose **Save**
to apply the change to future runs, or **Cancel** to leave the routine alone.

![Routine diagram with a separate edit button for each task](screenshots/routine-diagram.png)

After a successful run, open the step count and look under **Last run**. **Done** marks tasks
that ran. **Skipped** marks tasks the run passed over, including the unused branch. If you change
the tasks or routing, the old path disappears.

![Completed routine with the unused task marked Skipped](screenshots/routine-completed.png)

## Change the path after step one

Open the step count and choose **Add condition** or **Edit condition**. Enter the last line
that should lead to step two. If the reply ends differently, the alternate task runs once. Leave it blank to end the run.
Under **Who does the alternate task?**, keep the first bot or select another project bot.
That bot receives the first reply. If you require approval, you can check the bot and task first.
**Save condition** leaves the schedule alone. Clearing the condition removes the alternate task and its assignment.

Turn on **Continue after the alternate task**. With several later steps, choose where to resume.
The run follows that step and all remaining steps, including their bot assignments and reviews.
A numbered choice follows its position. **Final step** always follows the last task.
For example, step one checks a release. Step two drafts an announcement if it is ready. Otherwise
the alternate task lists blockers. Step three summarizes either outcome. Check the preview before
saving, especially if you reorder the steps. A failed, stopped or quiet alternate task ends the run.

![Editing a condition and alternate task on a phone](screenshots/routine-branch.png)

## When it runs

- By the clock: every day, on chosen weekdays, every few hours, or once.
- It can end on a date, or when what it waited for has happened. For the second, say it in the task: "look every
  morning **until the parcel is here**". Its bot has to show those words to end it; without them it stays on.
- If the computer was off at that time, it runs once when ProjectBot is back.

## Steps in order

With one bot chosen, **Add step** adds a task that starts after the one before it succeeded. Each step is
a turn of its own in the same chat. A quiet reply, a failure or Stop ends the run.

- **Only when there is work.** Tell the bot in step 1 to end with `READY` on its own line when it finds
  something, and enter `READY` in the condition field. Any other last line ends that run, or starts the task under **Otherwise** if there is one.
- **Look at each step first.** Turn on **Ask me before each next step**. The next task then waits in Routines
  until you start it.
- **Skip ahead** shows a later task. Starting it leaves out the ones between, for this run only.
