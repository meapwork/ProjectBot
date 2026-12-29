//! Screen Use: the floating icon over every window, set from here.
//!
//! The same panel as Settings, AI tools, Screen Use in the browser (`ScreenUsePanel.tsx`), with the
//! same words. The server decides everything: this shows how it is set and sends what is chosen.

use crate::Desk;
use crate::api::{self, ScreenUse};
use gpui_kit::assets::IconName as Lucide;
use gpui_kit::component::button::*;
use gpui_kit::component::*;
use gpui_kit::prelude::FluentBuilder;
use gpui_kit::*;
use serde_json::{Value, json};

/// A shortcut as it is written for people: `Ctrl + Alt + Space`.
fn keys(shortcut: &str) -> String {
    shortcut.split('+').collect::<Vec<_>>().join(" + ")
}

/// What stands under the bot's name, by how things are.
fn bot_note(now: &ScreenUse) -> (String, bool) {
    let Some(bot) = now.bots.iter().find(|b| Some(b.id) == now.bot) else {
        return ("Make a bot first.".into(), false);
    };
    if let Some(problem) = &now.voice.problem {
        return (problem.clone(), true);
    }
    if now.voice.state == "fetching" {
        let percent = now.voice.percent;
        return (
            format!("Getting what understands your voice, {percent}%."),
            false,
        );
    }
    if !now.on {
        let mut parts = Vec::new();
        if now.voice.state == "none" {
            parts.push("Gets what understands English on this computer, once: 111 MB.".to_owned());
        }
        if bot.apps {
            parts.push(format!(
                "{} can already use your screen from its chat.",
                bot.name
            ));
        }
        return (parts.join(" "), false);
    }
    if bot.apps {
        (format!("{} gets what you say.", bot.name), false)
    } else {
        (format!("{} may not use your screen yet.", bot.name), false)
    }
}

impl Desk {
    fn change_screen_use(&mut self, change: Value, cx: &mut Context<Self>) {
        let Some(server) = self.server() else { return };
        if self.busy {
            return;
        }
        self.busy = true;
        self.problem = None;
        cx.notify();
        cx.spawn(async move |this, cx| {
            let changed = cx
                .background_executor()
                .spawn(async move {
                    match change.get("voice") {
                        Some(_) => server.fetch_voice(),
                        None => server.set_screen_use(&change),
                    }
                })
                .await;
            this.update(cx, |this, cx| {
                this.busy = false;
                this.settle(changed, cx);
            })
            .ok();
        })
        .detach();
    }

    fn settle(&mut self, answer: Result<ScreenUse, String>, cx: &mut Context<Self>) {
        match answer {
            Ok(now) => self.screen_use = Some(now),
            Err(why) => self.problem = Some(why.into()),
        }
        cx.notify();
    }

    pub(crate) fn screen_use_page(&self, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let muted = theme.muted_foreground;
        let border = theme.border;
        let danger = theme.danger;
        let accent = theme.primary;
        let radius = theme.radius;
        let radius_lg = theme.radius_lg;

        let on = self.screen_use.as_ref().is_some_and(|now| now.on);
        let heading = h_flex()
            .gap_3()
            .child(Icon::new(Lucide::Bot))
            .child(div().text_xl().font_semibold().child("Screen Use"))
            .child(
                div()
                    .px_2()
                    .rounded_full()
                    .border_1()
                    .border_color(if on { accent } else { border })
                    .text_xs()
                    .text_color(if on { accent } else { muted })
                    .child(if on { "on" } else { "off" }),
            );
        let page = v_flex()
            .id("screen-use")
            .flex_1()
            .h_full()
            .p_6()
            .gap_4()
            .overflow_y_scroll()
            .child(heading);
        let line = |text: &'static str| div().max_w(px(720.)).text_color(muted).child(text);
        let trouble = |why: SharedString| {
            div()
                .max_w(px(720.))
                .p_3()
                .rounded(radius)
                .border_1()
                .border_color(danger)
                .text_sm()
                .text_color(danger)
                .child(why)
        };

        let Some(now) = &self.screen_use else {
            return page
                .children(self.problem.clone().map(trouble))
                .child(line("Reading how it is set."))
                .into_any_element();
        };
        if !now.available {
            return page
                .child(line("Screen Use runs on Windows for now."))
                .into_any_element();
        }

        let row = |name: &'static str, note: String, alert: bool, controls: Vec<AnyElement>| {
            v_flex()
                .max_w(px(720.))
                .p_4()
                .gap_2()
                .rounded(radius_lg)
                .border_1()
                .border_color(border)
                .child(div().font_semibold().child(name))
                .when(!controls.is_empty(), |row| {
                    row.child(h_flex().flex_wrap().gap_2().children(controls))
                })
                .when(!note.is_empty(), |row| {
                    row.child(
                        div()
                            .text_sm()
                            .text_color(if alert { danger } else { muted })
                            .child(note),
                    )
                })
        };
        // One of several: the one in use carries a tick.
        let choice = |id: ElementId, label: String, chosen: bool, change: Value| {
            Button::new(id)
                .outline()
                .small()
                .when(chosen, |b| b.icon(Icon::new(Lucide::Check)))
                .label(label)
                .on_click(
                    cx.listener(move |this, _, _, cx| this.change_screen_use(change.clone(), cx)),
                )
                .into_any_element()
        };
        let act = |id: &'static str, label: &'static str, main: bool, change: Value| {
            Button::new(id)
                .map(|b| if main { b.primary() } else { b.outline() })
                .small()
                .label(label)
                .on_click(
                    cx.listener(move |this, _, _, cx| this.change_screen_use(change.clone(), cx)),
                )
                .into_any_element()
        };

        let bot = now.bots.iter().find(|b| Some(b.id) == now.bot);
        let mut bots = Vec::new();
        if let Some(bot) = bot {
            if !(now.on && bot.apps) {
                bots.push(act(
                    "turn-on",
                    "Turn on",
                    true,
                    json!({ "on": true, "use": true }),
                ));
            }
            if now.on && bot.apps && now.voice.state == "ready" {
                bots.push(act("try", "Try it", false, json!({ "practice": true })));
            }
        }
        if now.on && now.voice.state == "none" {
            bots.push(act("voice", "Get voice", false, json!({ "voice": true })));
        }
        if now.on {
            bots.push(act("turn-off", "Turn off", false, json!({ "on": false })));
        }
        for b in &now.bots {
            let label = format!("{} · {}", b.name, b.project);
            bots.push(choice(
                ("bot", b.id as usize).into(),
                label,
                Some(b.id) == now.bot,
                json!({ "bot": b.id }),
            ));
        }
        let (note, alert) = bot_note(now);

        let page = page
            .child(line(
                "Say what you want from any app, and go on talking while it works. Your bot uses \
                 whatever is on your screen, without asking, and answers there. Esc twice stops it.",
            ))
            .children(now.problem.clone().map(|why| trouble(why.into())))
            .children(self.problem.clone().map(trouble))
            .child(row("Bot", note, alert, bots));
        if !now.on {
            return page.into_any_element();
        }

        let speed = if now.fast {
            "A quick model does what you say, in a thread of its own called Screen Use. Claude only: \
             other tools use the bot’s model."
        } else {
            "The bot’s own model does it, in its main chat. It can think longer, and takes longer."
        };
        let speeds = vec![
            choice(
                "fast".into(),
                "Fastest".into(),
                now.fast,
                json!({ "fast": true }),
            ),
            choice(
                "own".into(),
                "The bot’s own model".into(),
                !now.fast,
                json!({ "fast": false }),
            ),
        ];
        let shortcut = if now.taken {
            format!(
                "Another program already uses {}. Choose another one.",
                keys(&now.shortcut)
            )
        } else {
            "Press it, or click the robot, and speak. It keeps listening until you press again, or \
             nobody speaks for a minute. To type, right-click the robot."
                .to_owned()
        };
        let mut shortcuts: Vec<AnyElement> = api::SHORTCUTS
            .iter()
            .enumerate()
            .map(|(at, s)| {
                choice(
                    ("shortcut", at).into(),
                    keys(s),
                    now.shortcut == *s,
                    json!({ "shortcut": s }),
                )
            })
            .collect();
        shortcuts.push(choice(
            "no-shortcut".into(),
            "None".into(),
            now.shortcut == "none",
            json!({ "shortcut": "none" }),
        ));
        page.child(row("Speed", speed.into(), false, speeds))
            .child(row("Shortcut", shortcut, now.taken, shortcuts))
            .into_any_element()
    }
}

#[cfg(test)]
mod tests {
    // Not `super::*`: the Kit has a `test` macro of its own, which would take the place of Rust's.
    use super::{bot_note, keys};
    use crate::api::{IconBot, ScreenUse, Voice};

    fn set(on: bool, apps: bool, voice: &str) -> ScreenUse {
        ScreenUse {
            available: true,
            on,
            shortcut: "Ctrl+Alt+Space".into(),
            taken: false,
            fast: true,
            bot: Some(1),
            bots: vec![IconBot {
                id: 1,
                name: "Ada".into(),
                project: "atlas".into(),
                apps,
            }],
            problem: None,
            voice: Voice {
                state: voice.into(),
                percent: 40.,
                problem: None,
            },
        }
    }

    #[test]
    fn writes_a_shortcut_for_people() {
        assert_eq!(keys("Ctrl+Alt+Space"), "Ctrl + Alt + Space");
    }

    #[test]
    fn says_under_the_bot_what_the_browser_says() {
        let none = ScreenUse {
            bot: None,
            bots: vec![],
            ..set(false, false, "none")
        };
        assert_eq!(bot_note(&none).0, "Make a bot first.");
        assert_eq!(
            bot_note(&set(false, true, "none")).0,
            "Gets what understands English on this computer, once: 111 MB. Ada can already use your screen from its chat."
        );
        assert_eq!(bot_note(&set(false, false, "ready")).0, "");
        assert_eq!(
            bot_note(&set(true, true, "ready")).0,
            "Ada gets what you say."
        );
        assert_eq!(
            bot_note(&set(true, false, "ready")).0,
            "Ada may not use your screen yet."
        );
        assert_eq!(
            bot_note(&set(true, true, "fetching")).0,
            "Getting what understands your voice, 40%."
        );
        let broken = ScreenUse {
            voice: Voice {
                state: "none".into(),
                percent: 0.,
                problem: Some("No room".into()),
            },
            ..set(true, true, "none")
        };
        assert_eq!(bot_note(&broken), ("No room".to_owned(), true));
    }
}
