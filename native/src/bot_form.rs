//! The form for a new bot and for changing one, with the browser's words (`AgentDialog.tsx`).
//!
//! It shows a bot's name, what it should do and its role. Everything else a bot has (its models
//! and their backups, when to move on, its rules) is given back to the server as it came, so that
//! saving here never undoes what was set in the browser.

use crate::Desk;
use crate::api::{Bot, tool_name};
use gpui_kit::assets::IconName as Lucide;
use gpui_kit::component::button::*;
use gpui_kit::component::input::{Input, Textarea};
use gpui_kit::component::*;
use gpui_kit::prelude::FluentBuilder;
use gpui_kit::*;
use serde_json::{Value, json};

pub(crate) struct BotForm {
    project: i64,
    project_name: SharedString,
    /// The bot that is changed, with its name when the form opened. None: a new one.
    bot: Option<(i64, SharedString)>,
    /// What the form does not show and gives back as it was.
    keep: Value,
    saving: bool,
    /// "Delete" was pressed once: the question is on the screen.
    deleting: bool,
}

/// What a new bot starts with when the server names nothing: the browser's blank.
fn blank() -> Value {
    json!({
        "targets": [{ "providerId": "claude", "model": null, "reasoningEffort": null, "accountId": null }],
        "switchAtPercent": null,
        "rules": null,
    })
}

/// What the server takes for a bot: the three fields of the form and the rest as it was.
fn body(name: &str, about: &str, role: &str, keep: &Value) -> Value {
    json!({
        "name": name.trim(),
        "title": role.trim(),
        "instructions": about.trim(),
        "targets": keep["targets"],
        "switchAtPercent": keep["switchAtPercent"],
        "rules": keep["rules"],
    })
}

/// The AI tool a bot uses first, and its model when one is chosen, for people.
fn runs_on(keep: &Value) -> String {
    let first = &keep["targets"][0];
    let tool = tool_name(first["providerId"].as_str().unwrap_or_default());
    let more = keep["targets"]
        .as_array()
        .map_or(0, |all| all.len().saturating_sub(1));
    let model = first["model"].as_str().map(|model| format!(", {model}"));
    let backups = match more {
        0 => String::new(),
        1 => ", and one backup".to_owned(),
        n => format!(", and {n} backups"),
    };
    format!("{tool}{}{backups}", model.unwrap_or_default())
}

impl Desk {
    fn fill_bot_form(&self, bot: Option<&Bot>, window: &mut Window, cx: &mut Context<Self>) {
        let (name, role, about) = bot.map_or(("", "", ""), |bot| {
            (
                bot.name.as_str(),
                bot.title.as_str(),
                bot.instructions.as_str(),
            )
        });
        let (name, role, about) = (name.to_owned(), role.to_owned(), about.to_owned());
        self.bot_name
            .update(cx, |field, cx| field.set_value(name, window, cx));
        self.bot_role
            .update(cx, |field, cx| field.set_value(role, window, cx));
        self.bot_about
            .update(cx, |field, cx| field.set_value(about, window, cx));
    }

    /// Opens the form for a new bot in a project. It starts with what the owner chose for new bots.
    pub(crate) fn new_bot(&mut self, project: i64, window: &mut Window, cx: &mut Context<Self>) {
        let Some(team) = self.teams.iter().find(|team| team.project_id == project) else {
            return;
        };
        self.bot_form = Some(BotForm {
            project,
            project_name: team.project_name.clone().into(),
            bot: None,
            keep: blank(),
            saving: false,
            deleting: false,
        });
        self.problem = None;
        self.fill_bot_form(None, window, cx);
        cx.notify();
        let Some(server) = self.server() else { return };
        cx.spawn(async move |this, cx| {
            let chosen = cx
                .background_executor()
                .spawn(async move { server.new_bot_model() })
                .await;
            // Without an answer the blank stays, as in the browser.
            let Ok(Some(target)) = chosen else { return };
            this.update(cx, |this, cx| {
                if let Some(form) = this.bot_form.as_mut().filter(|form| form.bot.is_none()) {
                    form.keep["targets"] = json!([target]);
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    /// Opens the form for a bot there is.
    pub(crate) fn edit_bot(&mut self, id: i64, window: &mut Window, cx: &mut Context<Self>) {
        let found = self.teams.iter().find_map(|team| {
            team.agents
                .iter()
                .find(|bot| bot.id == id)
                .map(|bot| (team, bot.clone()))
        });
        let Some((team, bot)) = found else { return };
        self.bot_form = Some(BotForm {
            project: team.project_id,
            project_name: team.project_name.clone().into(),
            bot: Some((bot.id, bot.name.clone().into())),
            keep: json!({
                "targets": bot.targets,
                "switchAtPercent": bot.switch_at_percent,
                "rules": bot.rules,
            }),
            saving: false,
            deleting: false,
        });
        self.problem = None;
        self.fill_bot_form(Some(&bot), window, cx);
        cx.notify();
    }

    fn close_bot_form(&mut self, cx: &mut Context<Self>) {
        self.bot_form = None;
        self.problem = None;
        cx.notify();
    }

    fn save_bot(&mut self, cx: &mut Context<Self>) {
        let Some(server) = self.server() else { return };
        let name = self.bot_name.read(cx).value();
        let about = self.bot_about.read(cx).value();
        let role = self.bot_role.read(cx).value();
        let Some(form) = self.bot_form.as_mut().filter(|form| !form.saving) else {
            return;
        };
        let body = body(&name, &about, &role, &form.keep);
        let (project, bot) = (form.project, form.bot.as_ref().map(|(id, _)| *id));
        form.saving = true;
        self.problem = None;
        cx.notify();
        cx.spawn(async move |this, cx| {
            let saved = cx
                .background_executor()
                .spawn(async move { server.save_bot(project, bot, &body) })
                .await;
            this.update(cx, |this, cx| {
                match saved {
                    Ok(saved) => {
                        this.bot_form = None;
                        // A new bot's chat opens, as after "Create bot" in the browser.
                        let first = saved.threads.iter().find(|t| !t.archived).map(|t| t.id);
                        if let (None, Some(first)) = (bot, first) {
                            this.thread = None;
                            this.open_thread(first, cx);
                        }
                    }
                    Err(why) => {
                        if let Some(form) = this.bot_form.as_mut() {
                            form.saving = false;
                        }
                        this.problem = Some(why.into());
                    }
                }
                cx.notify();
                this.refresh(cx);
            })
            .ok();
        })
        .detach();
    }

    fn delete_bot(&mut self, cx: &mut Context<Self>) {
        let Some(server) = self.server() else { return };
        let Some(form) = self.bot_form.as_mut().filter(|form| !form.saving) else {
            return;
        };
        let Some((bot, _)) = form.bot.clone() else {
            return;
        };
        form.saving = true;
        cx.notify();
        cx.spawn(async move |this, cx| {
            let gone = cx
                .background_executor()
                .spawn(async move { server.delete_bot(bot) })
                .await;
            this.update(cx, |this, cx| {
                match gone {
                    Ok(()) => {
                        this.bot_form = None;
                        // Its chat was open: the first bot's opens with the next reading.
                        this.thread = None;
                        this.history.clear();
                    }
                    Err(why) => {
                        if let Some(form) = this.bot_form.as_mut() {
                            form.saving = false;
                            form.deleting = false;
                        }
                        this.problem = Some(why.into());
                    }
                }
                cx.notify();
                this.refresh(cx);
            })
            .ok();
        })
        .detach();
    }

    /// The form, in the place of the chat.
    pub(crate) fn bot_form_page(&self, form: &BotForm, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let muted = theme.muted_foreground;
        let border = theme.border;
        let danger = theme.danger;
        let radius = theme.radius;
        let label = |text: &'static str| div().text_sm().font_medium().child(text);
        let heading: SharedString = match &form.bot {
            Some((_, name)) => format!("Edit {name}").into(),
            None => "New bot".into(),
        };
        let saving = form.saving;

        v_flex()
            .id("bot-form")
            .flex_1()
            .min_w_0()
            .h_full()
            .p_6()
            .gap_4()
            .overflow_y_scroll()
            .child(
                v_flex()
                    .gap_1()
                    .child(div().text_xl().font_semibold().child(heading))
                    .child(
                        div()
                            .text_sm()
                            .text_color(muted)
                            .child(form.project_name.clone()),
                    ),
            )
            .child(
                v_flex()
                    .max_w(px(560.))
                    .gap_4()
                    .child(
                        v_flex()
                            .gap_1()
                            .child(label("Name"))
                            .child(Input::new(&self.bot_name)),
                    )
                    .child(
                        v_flex()
                            .gap_1()
                            .child(label("What should it do?"))
                            .child(Textarea::new(&self.bot_about)),
                    )
                    .child(
                        v_flex()
                            .gap_1()
                            .child(label("Role, shown next to its name"))
                            .child(Input::new(&self.bot_role)),
                    )
                    .child(
                        v_flex()
                            .gap_1()
                            .child(label("Runs on"))
                            .child(div().text_sm().child(runs_on(&form.keep)))
                            .child(div().text_xs().text_color(muted).child(
                                "The model, its backups and the bot's rules are changed in the browser.",
                            )),
                    )
                    .children(self.problem.clone().map(|why| {
                        div()
                            .p_3()
                            .rounded(radius)
                            .border_1()
                            .border_color(danger)
                            .text_sm()
                            .text_color(danger)
                            .child(why)
                    }))
                    .child(
                        h_flex()
                            .gap_2()
                            .child(
                                Button::new("save-bot")
                                    .primary()
                                    .label(match (&form.bot, saving) {
                                        (_, true) => "Saving",
                                        (Some(_), false) => "Save",
                                        (None, false) => "Create bot",
                                    })
                                    .on_click(cx.listener(|this, _, _, cx| this.save_bot(cx))),
                            )
                            .child(
                                Button::new("cancel-bot")
                                    .outline()
                                    .label("Cancel")
                                    .on_click(
                                        cx.listener(|this, _, _, cx| this.close_bot_form(cx)),
                                    ),
                            ),
                    )
                    .children(form.bot.as_ref().map(|(_, name)| {
                        // Deleting asks first, on the screen, with the browser's words.
                        v_flex()
                            .mt_4()
                            .pt_4()
                            .gap_2()
                            .border_t_1()
                            .border_color(border)
                            .when(!form.deleting, |row| {
                                row.child(
                                    h_flex().child(
                                        Button::new("delete-bot")
                                            .outline()
                                            .icon(Icon::new(Lucide::Trash))
                                            .label(format!("Delete {name}"))
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                if let Some(form) = this.bot_form.as_mut() {
                                                    form.deleting = true;
                                                    cx.notify();
                                                }
                                            })),
                                    ),
                                )
                            })
                            .when(form.deleting, |row| {
                                row.child(
                                    div().font_semibold().child(format!("Delete {name}?")),
                                )
                                .child(div().text_sm().text_color(muted).child(
                                    "Its conversations are deleted and open work is cancelled. Files it changed stay as they are.",
                                ))
                                .child(
                                    h_flex()
                                        .gap_2()
                                        .child(
                                            Button::new("delete-bot-yes")
                                                .danger()
                                                .label(format!("Delete {name}"))
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.delete_bot(cx)
                                                })),
                                        )
                                        .child(
                                            Button::new("delete-bot-no")
                                                .outline()
                                                .label("Cancel")
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    if let Some(form) = this.bot_form.as_mut() {
                                                        form.deleting = false;
                                                        cx.notify();
                                                    }
                                                })),
                                        ),
                                )
                            })
                    })),
            )
            .into_any_element()
    }
}

#[cfg(test)]
mod tests {
    // Not `super::*`: the Kit has a `test` macro of its own, which would take the place of Rust's.
    use super::{blank, body, runs_on};
    use serde_json::json;

    #[test]
    fn gives_back_what_the_form_does_not_show() {
        let keep = json!({
            "targets": [
                { "providerId": "codex", "model": "gpt-5", "reasoningEffort": "high", "accountId": 3 },
                { "providerId": "claude", "model": null, "reasoningEffort": null, "accountId": null },
            ],
            "switchAtPercent": 10,
            "rules": { "work": "read" },
        });
        let sent = body("  Forge ", "Build things.\n", " Builder", &keep);
        assert_eq!(sent["name"], "Forge");
        assert_eq!(sent["instructions"], "Build things.");
        assert_eq!(sent["title"], "Builder");
        assert_eq!(sent["targets"], keep["targets"]);
        assert_eq!(sent["switchAtPercent"], 10);
        assert_eq!(sent["rules"], keep["rules"]);
    }

    #[test]
    fn a_new_bot_starts_as_the_browsers_blank() {
        let sent = body("Forge", "", "", &blank());
        assert_eq!(sent["targets"][0]["providerId"], "claude");
        assert!(sent["switchAtPercent"].is_null() && sent["rules"].is_null());
    }

    #[test]
    fn says_what_a_bot_runs_on() {
        assert_eq!(runs_on(&blank()), "Claude Code");
        let two = json!({ "targets": [
            { "providerId": "codex", "model": "gpt-5" },
            { "providerId": "grok", "model": null },
        ] });
        assert_eq!(runs_on(&two), "Codex, gpt-5, and one backup");
    }
}
