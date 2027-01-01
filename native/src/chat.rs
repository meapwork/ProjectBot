//! Bots: every project's bots, their threads, and the chat with one of them.
//!
//! The first part of the Bots page in the browser. It reads and writes what the browser does
//! (`/api/team`, a thread's messages), so a message sent here shows there and the other way round.
//! Making and changing a bot is in `bot_form.rs`, a bot's questions in `asks.rs`, what it asks
//! before a press in `presses.rs`. Not here yet: channels and files.

use crate::api::{Delivery, Thread};
use crate::{Desk, Screen, look};
use gpui_kit::assets::IconName as Lucide;
use gpui_kit::component::button::*;
use gpui_kit::component::input::Input;
use gpui_kit::component::text::TextView;
use gpui_kit::component::*;
use gpui_kit::prelude::FluentBuilder;
use gpui_kit::*;

/// What stands beside a message that is not simply done, in the browser's words.
fn state_word(status: &str) -> Option<&'static str> {
    match status {
        "queued" => Some("Waiting"),
        "starting" | "running" | "waiting" => Some("Working"),
        "failed" => Some("Failed"),
        "interrupted" => Some("Stopped"),
        "cancelled" => Some("Withdrawn"),
        "unconfirmed" => Some("Not confirmed"),
        _ => None,
    }
}

/// The thread a bot opens with: its first one that is not put away.
fn first_thread(threads: &[Thread]) -> Option<i64> {
    threads.iter().find(|t| !t.archived).map(|t| t.id)
}

impl Desk {
    /// The bot whose thread is open, with that thread.
    pub(crate) fn talking_to(&self) -> Option<(&crate::api::Bot, &Thread)> {
        let open = self.thread?;
        self.teams
            .iter()
            .flat_map(|team| &team.agents)
            .find_map(|bot| {
                bot.threads
                    .iter()
                    .find(|t| t.id == open)
                    .map(|thread| (bot, thread))
            })
    }

    pub(crate) fn open_thread(&mut self, thread: i64, cx: &mut Context<Self>) {
        if self.thread == Some(thread) {
            return;
        }
        self.thread = Some(thread);
        self.history.clear();
        self.problem = None;
        cx.notify();
        self.read_history(cx);
        // Looking at it is reading it, as in the browser.
        let unread = self.talking_to().is_some_and(|(_, open)| open.unread > 0);
        if unread {
            self.tell("threads", thread, "read", cx);
        }
    }

    /// Tells a thread or a message something that needs no more words, then reads again.
    fn tell(&self, what: &'static str, id: i64, to: &'static str, cx: &mut Context<Self>) {
        let Some(server) = self.server() else { return };
        cx.spawn(async move |this, cx| {
            let told = cx
                .background_executor()
                .spawn(async move { server.tell(what, id, to) })
                .await;
            this.update(cx, |this, cx| {
                if let Err(why) = told {
                    this.problem = Some(why.into());
                    cx.notify();
                }
                this.refresh(cx);
            })
            .ok();
        })
        .detach();
    }

    /// A second conversation with the bot, so that two jobs do not mix.
    fn new_thread(&self, bot: i64, cx: &mut Context<Self>) {
        let Some(server) = self.server() else { return };
        cx.spawn(async move |this, cx| {
            let made = cx
                .background_executor()
                .spawn(async move { server.new_thread(bot) })
                .await;
            this.update(cx, |this, cx| match made {
                Ok(thread) => {
                    this.open_thread(thread, cx);
                    this.refresh(cx);
                }
                Err(why) => {
                    this.problem = Some(why.into());
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    pub(crate) fn read_history(&self, cx: &mut Context<Self>) {
        let (Some(server), Screen::Bots, Some(thread)) = (self.server(), self.screen, self.thread)
        else {
            return;
        };
        cx.spawn(async move |this, cx| {
            let read = cx
                .background_executor()
                .spawn(async move { server.history(thread) })
                .await;
            this.update(cx, |this, cx| match read {
                Ok(history) => this.take_history(thread, history, cx),
                Err(why) => {
                    this.problem = Some(why.into());
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    /// Shows a thread's messages, and goes to the newest when something was added.
    pub(crate) fn take_history(
        &mut self,
        thread: i64,
        history: Vec<Delivery>,
        cx: &mut Context<Self>,
    ) {
        if self.thread != Some(thread) || self.history == history {
            return;
        }
        let grew = history.len() > self.history.len()
            || history.last().map(|m| &m.answer) != self.history.last().map(|m| &m.answer);
        self.history = history;
        if grew {
            self.chat_scroll.scroll_to_bottom();
        }
        cx.notify();
    }

    pub(crate) fn send_message(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (Some(server), Some(thread)) = (self.server(), self.thread) else {
            return;
        };
        let text = self.composer.read(cx).value().trim().to_owned();
        if text.is_empty() || self.sending {
            return;
        }
        self.sending = true;
        self.problem = None;
        // The words stay in the field until the server has taken them.
        cx.notify();
        let field = self.composer.clone();
        let window = window.window_handle();
        cx.spawn(async move |this, cx| {
            let sent = cx
                .background_executor()
                .spawn(async move { server.say(thread, &text) })
                .await;
            let taken = sent.is_ok();
            this.update(cx, |this, cx| {
                this.sending = false;
                if let Err(why) = sent {
                    this.problem = Some(why.into());
                }
                cx.notify();
                this.read_history(cx);
            })
            .ok();
            if taken {
                window
                    .update(cx, |_, window, cx| {
                        field.update(cx, |field, cx| field.set_value("", window, cx));
                    })
                    .ok();
            }
        })
        .detach();
    }

    pub(crate) fn bots_page(&self, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let muted = theme.muted_foreground;
        let border = theme.border;
        let well = theme.muted;
        let active = theme.list_active;
        let hover = theme.list_hover;
        let danger = theme.danger;
        let accent = theme.primary;
        let warning = theme.warning;
        let radius = theme.radius;

        // Without a project there is nowhere to put a bot.
        if self.teams.is_empty() {
            return v_flex()
                .flex_1()
                .h_full()
                .p_6()
                .gap_3()
                .items_start()
                .child(div().text_xl().font_semibold().child("Bots"))
                .child(
                    div()
                        .text_color(muted)
                        .child("A bot works on a project. Add a project first."),
                )
                .child(
                    Button::new("to-projects")
                        .primary()
                        .label("Projects")
                        .on_click(cx.listener(|this, _, _, cx| this.go(Screen::Projects, cx))),
                )
                .into_any_element();
        }

        // Who there is: each project's bots, in the server's order.
        let list = v_flex()
            .id("bots")
            .w(px(240.))
            .h_full()
            .flex_none()
            .p_2()
            .gap_1()
            .border_r_1()
            .border_color(border)
            .overflow_y_scroll()
            .children(self.teams.iter().map(|team| {
                let project = team.project_id;
                v_flex()
                    .gap_1()
                    .child(
                        h_flex()
                            .pl_3()
                            .pt_2()
                            .gap_1()
                            .child(
                                div()
                                    .flex_1()
                                    .min_w_0()
                                    .text_xs()
                                    .text_color(muted)
                                    .truncate()
                                    .child(team.project_name.clone()),
                            )
                            .child(
                                Button::new(("new-bot", project as usize))
                                    .ghost()
                                    .xsmall()
                                    .icon(Icon::new(Lucide::Plus))
                                    .tooltip("New bot")
                                    .on_click(cx.listener(move |this, _, window, cx| {
                                        this.new_bot(project, window, cx)
                                    })),
                            ),
                    )
                    .children(team.agents.iter().map(|bot| {
                        let chosen = bot.threads.iter().any(|t| Some(t.id) == self.thread);
                        let unread: i64 = bot.threads.iter().map(|t| t.unread).sum();
                        let working = bot.threads.iter().any(|t| t.state == "working");
                        // Its work stands still until the owner answers.
                        let asks = bot.threads.iter().any(|t| t.state == "needs-you");
                        let first = first_thread(&bot.threads);
                        h_flex()
                            .id(("bot", bot.id as usize))
                            .h(px(40.))
                            .px_3()
                            .gap_2()
                            .rounded(px(look::RADIUS_NAV))
                            .text_sm()
                            .cursor_pointer()
                            .when(chosen, |row| row.bg(active))
                            .hover(|row| row.bg(hover))
                            .child(Icon::new(Lucide::Bot).small().text_color(muted))
                            .child(div().flex_1().min_w_0().truncate().child(bot.name.clone()))
                            .when(asks, |row| {
                                row.child(div().text_xs().text_color(warning).child("Needs you"))
                            })
                            .when(working && !asks, |row| {
                                row.child(div().text_xs().text_color(accent).child("Working"))
                            })
                            .when(unread > 0, |row| {
                                row.child(
                                    div()
                                        .px_2()
                                        .rounded_full()
                                        .bg(accent)
                                        .text_xs()
                                        .text_color(cx.theme().primary_foreground)
                                        .child(unread.to_string()),
                                )
                            })
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.bot_form = None;
                                cx.notify();
                                if let Some(thread) = first {
                                    this.open_thread(thread, cx);
                                }
                            }))
                    }))
            }));

        if let Some(form) = &self.bot_form {
            return h_flex()
                .flex_1()
                .h_full()
                .items_start()
                .child(list)
                .child(self.bot_form_page(form, cx))
                .into_any_element();
        }

        let no_bots = self.teams.iter().all(|team| team.agents.is_empty());
        let Some((bot, thread)) = self.talking_to() else {
            return h_flex()
                .flex_1()
                .h_full()
                .items_start()
                .child(list)
                .child(
                    v_flex()
                        .flex_1()
                        .h_full()
                        .items_center()
                        .justify_center()
                        .text_color(muted)
                        .child(if no_bots {
                            "No bot yet. Press + beside a project to make one."
                        } else {
                            "Choose a bot to talk to."
                        }),
                )
                .into_any_element();
        };

        let bot_name: SharedString = bot.name.clone().into();
        let (bot_id, thread_id) = (bot.id, thread.id);
        let working = thread.state == "working";
        let tabs = h_flex()
            .gap_1()
            .children(bot.threads.iter().filter(|t| !t.archived).map(|t| {
                let id = t.id;
                let chosen = id == thread.id;
                h_flex()
                    .id(("thread", id as usize))
                    .h(px(30.))
                    .px_3()
                    .gap_2()
                    .rounded(px(look::RADIUS_NAV))
                    .text_sm()
                    .cursor_pointer()
                    .when(chosen, |tab| tab.bg(active))
                    .hover(|tab| tab.bg(hover))
                    .child(t.title.clone())
                    .when(t.unread > 0 && !chosen, |tab| {
                        tab.child(
                            div()
                                .text_xs()
                                .text_color(accent)
                                .child(t.unread.to_string()),
                        )
                    })
                    .on_click(cx.listener(move |this, _, _, cx| this.open_thread(id, cx)))
            }))
            .child(
                Button::new("new-thread")
                    .ghost()
                    .small()
                    .icon(Icon::new(Lucide::Plus))
                    .tooltip("New thread: a second conversation, so two jobs do not mix")
                    .on_click(cx.listener(move |this, _, _, cx| this.new_thread(bot_id, cx))),
            );

        let messages = self.history.iter().map(|m| {
            let from: SharedString = match m.from.name.as_deref() {
                Some(name) if m.from.kind == "agent" => name.to_owned().into(),
                _ => "You".into(),
            };
            let word = state_word(&m.status);
            let failed = matches!(m.status.as_str(), "failed" | "unconfirmed");
            let id = m.id;
            let waiting = m.status == "queued";
            let bad = m.bad();
            v_flex()
                .gap_2()
                .child(
                    v_flex()
                        .gap_1()
                        .p_3()
                        .rounded(radius)
                        .bg(well)
                        .child(
                            h_flex()
                                .gap_2()
                                .text_xs()
                                .text_color(muted)
                                .child(from)
                                .children(word.map(|word| {
                                    div()
                                        .text_color(if failed { danger } else { accent })
                                        .child(word)
                                })),
                        )
                        .child(div().child(m.body.clone())),
                )
                .children(m.reason.clone().filter(|_| word.is_some()).map(|why| {
                    div()
                        .px_3()
                        .text_sm()
                        .text_color(if failed { danger } else { muted })
                        .child(why)
                }))
                .when(waiting || bad, |message| {
                    message.child(
                        h_flex()
                            .px_3()
                            .gap_2()
                            .when(waiting, |row| {
                                row.child(
                                    Button::new(("withdraw", id as usize))
                                        .outline()
                                        .small()
                                        .label("Withdraw")
                                        .on_click(cx.listener(move |this, _, _, cx| {
                                            this.tell("messages", id, "cancel", cx)
                                        })),
                                )
                            })
                            .when(bad, |row| {
                                row.child(
                                    Button::new(("again", id as usize))
                                        .outline()
                                        .small()
                                        .label("Send again")
                                        .on_click(cx.listener(move |this, _, _, cx| {
                                            this.tell("messages", id, "retry", cx)
                                        })),
                                )
                            }),
                    )
                })
                .children(m.answer.clone().map(|answer| {
                    v_flex()
                        .gap_1()
                        .px_3()
                        .child(div().text_xs().text_color(muted).child(bot_name.clone()))
                        .child(
                            TextView::markdown(("answer", m.id as usize), answer).selectable(true),
                        )
                }))
        });

        // The browser's order: its page, Screen Use, then what else it asks.
        let mut asks = self.press_cards(thread_id, &bot_name, cx);
        asks.extend(self.ask_cards(thread_id, &bot_name, cx));
        let chat = v_flex()
            .flex_1()
            .min_w_0()
            .h_full()
            .child(
                h_flex()
                    .h(px(52.))
                    .flex_none()
                    .px_4()
                    .gap_3()
                    .border_b_1()
                    .border_color(border)
                    .child(div().font_semibold().child(bot_name.clone()))
                    .when(!bot.title.is_empty(), |head| {
                        head.child(div().text_sm().text_color(muted).child(bot.title.clone()))
                    })
                    .child(tabs)
                    .child(div().flex_1())
                    .child(
                        Button::new("edit-bot")
                            .ghost()
                            .small()
                            .icon(Icon::new(Lucide::Pencil))
                            .tooltip(format!("Edit {bot_name}"))
                            .on_click(cx.listener(move |this, _, window, cx| {
                                this.edit_bot(bot_id, window, cx)
                            })),
                    )
                    .child(
                        Button::new("bots-in-browser")
                            .ghost()
                            .small()
                            .icon(Icon::new(Lucide::ExternalLink))
                            .tooltip("Open in browser")
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.in_browser(&format!("/bots?chat={thread_id}"), cx)
                            })),
                    ),
            )
            .child(
                v_flex()
                    .id("messages")
                    .flex_1()
                    .min_h_0()
                    .p_4()
                    .gap_4()
                    .overflow_y_scroll()
                    .track_scroll(&self.chat_scroll)
                    .when(self.history.is_empty(), |list| {
                        list.child(
                            div()
                                .text_color(muted)
                                .child(format!("Nothing here yet. Write to {bot_name} below.")),
                        )
                    })
                    .children(messages)
                    .children(asks),
            )
            .children(self.problem.clone().map(|why| {
                div()
                    .mx_4()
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
                    .flex_none()
                    .p_4()
                    .gap_2()
                    .child(div().flex_1().child(Input::new(&self.composer)))
                    .when(working, |row| {
                        row.child(Button::new("stop").outline().label("Stop").on_click(
                            cx.listener(move |this, _, _, cx| {
                                this.tell("threads", thread_id, "stop", cx)
                            }),
                        ))
                    })
                    .child(
                        Button::new("send")
                            .primary()
                            .label(if self.sending { "Sending" } else { "Send" })
                            .on_click(
                                cx.listener(|this, _, window, cx| this.send_message(window, cx)),
                            ),
                    ),
            );

        h_flex()
            .flex_1()
            .min_w_0()
            .h_full()
            .items_start()
            .child(list)
            .child(chat)
            .into_any_element()
    }
}

#[cfg(test)]
mod tests {
    // Not `super::*`: the Kit has a `test` macro of its own, which would take the place of Rust's.
    use super::{first_thread, state_word};
    use crate::api::{Delivery, Sender, Thread};

    fn message(status: &str, kind: &str, again: bool) -> Delivery {
        Delivery {
            id: 1,
            from: Sender {
                kind: "owner".into(),
                name: None,
            },
            body: "Hello".into(),
            status: status.into(),
            reason: None,
            answer: None,
            kind: kind.into(),
            again,
        }
    }

    #[test]
    fn offers_to_send_again_what_the_browser_offers() {
        assert!(message("failed", "request", false).bad());
        assert!(message("interrupted", "request", false).bad());
        assert!(message("unconfirmed", "update", false).bad());
        // Sent again already, a bot's result, or simply done.
        assert!(!message("failed", "request", true).bad());
        assert!(!message("failed", "result", false).bad());
        assert!(!message("completed", "request", false).bad());
    }

    fn thread(id: i64, archived: bool) -> Thread {
        Thread {
            id,
            title: "Main".into(),
            archived,
            state: "idle".into(),
            unread: 0,
            asks: Vec::new(),
            browser: None,
            desktop: None,
        }
    }

    #[test]
    fn says_of_a_message_what_the_browser_says() {
        assert_eq!(state_word("queued"), Some("Waiting"));
        assert_eq!(state_word("running"), Some("Working"));
        assert_eq!(state_word("cancelled"), Some("Withdrawn"));
        assert_eq!(state_word("completed"), None);
    }

    #[test]
    fn opens_a_bot_at_its_first_thread_that_is_not_put_away() {
        assert_eq!(
            first_thread(&[thread(1, true), thread(2, false), thread(3, false)]),
            Some(2)
        );
        assert_eq!(first_thread(&[thread(1, true)]), None);
    }
}
