//! A bot waits for the owner: a yes or no before it does something, or a question with options.
//!
//! The browser's card (`AskCard.tsx`), with its words. Without it a bot that asks would stand
//! still for as long as only this app is open.

use crate::Desk;
use crate::api::{Ask, AskFile};
use gpui_kit::assets::IconName as Lucide;
use gpui_kit::component::button::*;
use gpui_kit::component::input::{Input, InputState};
use gpui_kit::component::*;
use gpui_kit::prelude::FluentBuilder;
use gpui_kit::*;
use std::collections::BTreeMap;

/// An ask and one of its questions.
pub(crate) type Asked = (String, String);

/// What the bot wants, after its name. Codex says what it wants to do; other tools name the tool.
fn wants(title: &str) -> String {
    match title {
        "Run a command" => "wants to run a command".to_owned(),
        "Change files" => "wants to change files".to_owned(),
        "More access" => "wants more access".to_owned(),
        "Reach outside the project" => "wants to use a file outside this project".to_owned(),
        tool => format!("wants to use {tool}"),
    }
}

/// What stands beside a file's path.
fn file_note(file: &AskFile) -> Option<&'static str> {
    match file.kind.as_str() {
        "add" => Some("New file"),
        "delete" => Some("Deletes it"),
        _ => None,
    }
}

fn place_note(file: &AskFile) -> Option<&'static str> {
    match file.place.as_deref() {
        Some("outside") => Some("Outside this project"),
        Some("guarded") => Some("Can change what git and the AI tools may do"),
        _ => None,
    }
}

/// What is said under a file when its change is not shown whole.
fn patch_note(file: &AskFile) -> Option<&'static str> {
    if file.cut {
        Some("This is not all of it: the change is too long to show here.")
    } else if file.patch.is_none() {
        Some("What changes in it is not known.")
    } else {
        None
    }
}

/// The owner's own words win over what was picked, as in the browser.
fn answer_to(typed: &str, picked: &[String]) -> String {
    match typed.trim() {
        "" => picked.join(", "),
        own => own.to_owned(),
    }
}

/// Picks an option, or lets go of it. A question that takes one answer keeps only the last.
fn pick(picked: &mut Vec<String>, label: &str, several: bool) {
    if let Some(at) = picked.iter().position(|had| had == label) {
        picked.remove(at);
    } else {
        if !several {
            picked.clear();
        }
        picked.push(label.to_owned());
    }
}

impl Desk {
    /// The questions of the thread that is open.
    fn open_asks(&self) -> &[Ask] {
        self.talking_to()
            .map_or(&[][..], |(_, thread)| thread.asks.as_slice())
    }

    /// A field for the owner's own answer to each question on the screen, and none for those gone.
    pub(crate) fn keep_ask_fields(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let wanted: Vec<(Asked, bool)> = self
            .open_asks()
            .iter()
            .flat_map(|ask| {
                ask.questions
                    .iter()
                    .map(|q| ((ask.id.clone(), q.id.clone()), q.options.is_empty()))
            })
            .collect();
        self.ask_typed
            .retain(|key, _| wanted.iter().any(|(asked, _)| asked == key));
        self.ask_picked
            .retain(|key, _| wanted.iter().any(|(asked, _)| asked == key));
        for (key, bare) in wanted {
            self.ask_typed.entry(key).or_insert_with(|| {
                cx.new(|cx| {
                    InputState::new(window, cx).placeholder(if bare {
                        "Your answer"
                    } else {
                        "Or write your own answer"
                    })
                })
            });
        }
    }

    /// What the owner answers to each question of an ask so far.
    fn answers(&self, ask: &Ask, cx: &App) -> BTreeMap<String, String> {
        ask.questions
            .iter()
            .map(|q| {
                let key = (ask.id.clone(), q.id.clone());
                let typed = self
                    .ask_typed
                    .get(&key)
                    .map(|field| field.read(cx).value())
                    .unwrap_or_default();
                let picked = self.ask_picked.get(&key).map_or(&[][..], Vec::as_slice);
                (q.id.clone(), answer_to(&typed, picked))
            })
            .collect()
    }

    fn answer_ask(
        &mut self,
        thread: i64,
        ask: String,
        allow: bool,
        answers: Option<BTreeMap<String, String>>,
        cx: &mut Context<Self>,
    ) {
        let Some(server) = self.server() else { return };
        if self.ask_sending {
            return;
        }
        self.ask_sending = true;
        self.problem = None;
        cx.notify();
        cx.spawn(async move |this, cx| {
            let sent = cx
                .background_executor()
                .spawn(async move { server.answer_ask(thread, &ask, allow, answers.as_ref()) })
                .await;
            this.update(cx, |this, cx| {
                this.ask_sending = false;
                if let Err(why) = sent {
                    this.problem = Some(why.into());
                }
                cx.notify();
                this.refresh(cx);
            })
            .ok();
        })
        .detach();
    }

    /// The cards for what the bot of the open thread waits for.
    pub(crate) fn ask_cards(&self, thread: i64, name: &str, cx: &Context<Self>) -> Vec<Div> {
        let theme = cx.theme();
        let muted = theme.muted_foreground;
        let border = theme.border;
        let accent = theme.primary;
        let active = theme.list_active;
        let hover = theme.list_hover;
        let warning = theme.warning;
        let radius = theme.radius;
        let mono = theme.mono_font_family.clone();
        let sending = self.ask_sending;

        self.open_asks()
            .iter()
            .enumerate()
            .map(|(n, ask)| {
                let id = ask.id.clone();
                let card = v_flex()
                    .p_4()
                    .gap_3()
                    .rounded(radius)
                    .border_1()
                    .border_color(accent);
                // Shown as written, line for line: a command, a path, a change.
                let code = |key: (&'static str, usize), text: String| {
                    div()
                        .id(key)
                        .max_h(px(220.))
                        .p_2()
                        .rounded(radius)
                        .border_1()
                        .border_color(border)
                        .font_family(mono.clone())
                        .text_xs()
                        .overflow_y_scroll()
                        .child(text)
                };

                if ask.kind == "approval" {
                    let (yes, no) = (id.clone(), id.clone());
                    return card
                        .child(
                            h_flex()
                                .gap_2()
                                .font_semibold()
                                .child(Icon::new(Lucide::CircleAlert).small().text_color(accent))
                                .child(format!("{name} {}", wants(&ask.title))),
                        )
                        .children(ask.files.iter().enumerate().map(|(f, file)| {
                            v_flex()
                                .gap_1()
                                .child(
                                    h_flex()
                                        .gap_2()
                                        .child(
                                            div()
                                                .font_family(mono.clone())
                                                .text_sm()
                                                .child(file.path.clone()),
                                        )
                                        .children(file_note(file).map(|note| {
                                            div().text_xs().text_color(muted).child(note)
                                        })),
                                )
                                .children(
                                    place_note(file).map(|note| {
                                        div().text_sm().text_color(warning).child(note)
                                    }),
                                )
                                .children(
                                    file.patch
                                        .clone()
                                        .map(|patch| code(("ask-patch", n * 1000 + f), patch)),
                                )
                                .children(
                                    patch_note(file)
                                        .map(|note| div().text_sm().text_color(muted).child(note)),
                                )
                        }))
                        .when(!ask.detail.is_empty(), |card| {
                            card.child(code(("ask-detail", n), ask.detail.clone()))
                        })
                        .child(
                            h_flex()
                                .gap_2()
                                .child(
                                    Button::new(("ask-allow", n))
                                        .primary()
                                        .label("Allow")
                                        .on_click(cx.listener(move |this, _, _, cx| {
                                            this.answer_ask(thread, yes.clone(), true, None, cx)
                                        })),
                                )
                                .child(
                                    Button::new(("ask-deny", n))
                                        .outline()
                                        .label("Don’t allow")
                                        .on_click(cx.listener(move |this, _, _, cx| {
                                            this.answer_ask(thread, no.clone(), false, None, cx)
                                        })),
                                ),
                        );
                }

                let answers = self.answers(ask, cx);
                let ready = answers.values().all(|answer| !answer.is_empty());
                let (yes, no) = (id.clone(), id.clone());
                card.child(
                    h_flex()
                        .gap_2()
                        .font_semibold()
                        .child(Icon::new(Lucide::Info).small().text_color(accent))
                        .child(format!("{name} asks you")),
                )
                .children(ask.questions.iter().enumerate().map(|(q_at, q)| {
                    let key: Asked = (ask.id.clone(), q.id.clone());
                    let picked = self.ask_picked.get(&key).cloned().unwrap_or_default();
                    let several = q.several;
                    v_flex()
                        .gap_2()
                        .child(div().child(q.question.clone()))
                        .children(q.options.iter().enumerate().map(|(o_at, option)| {
                            let chosen = picked.contains(&option.label);
                            let (key, label) = (key.clone(), option.label.clone());
                            h_flex()
                                .id(("ask-option", n * 10_000 + q_at * 100 + o_at))
                                .p_2()
                                .gap_2()
                                .items_start()
                                .rounded(radius)
                                .border_1()
                                .border_color(if chosen { accent } else { border })
                                .cursor_pointer()
                                .when(chosen, |row| row.bg(active))
                                .hover(|row| row.bg(hover))
                                .child(
                                    Icon::new(if chosen {
                                        Lucide::CircleCheck
                                    } else {
                                        Lucide::Circle
                                    })
                                    .small()
                                    .text_color(if chosen { accent } else { muted }),
                                )
                                .child(
                                    v_flex()
                                        .flex_1()
                                        .min_w_0()
                                        .child(div().text_sm().child(option.label.clone()))
                                        .when(!option.description.is_empty(), |text| {
                                            text.child(
                                                div()
                                                    .text_xs()
                                                    .text_color(muted)
                                                    .child(option.description.clone()),
                                            )
                                        }),
                                )
                                .on_click(cx.listener(move |this, _, window, cx| {
                                    pick(
                                        this.ask_picked.entry(key.clone()).or_default(),
                                        &label,
                                        several,
                                    );
                                    // Picking takes the place of what was typed, as in the browser.
                                    if let Some(field) = this.ask_typed.get(&key) {
                                        field.update(cx, |field, cx| {
                                            field.set_value("", window, cx)
                                        });
                                    }
                                    cx.notify();
                                }))
                        }))
                        .children(self.ask_typed.get(&key).map(Input::new))
                }))
                .child(
                    h_flex()
                        .gap_2()
                        .child(
                            Button::new(("ask-answer", n))
                                .primary()
                                .label("Answer")
                                .disabled(!ready || sending)
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    let Some(ask) =
                                        this.open_asks().iter().find(|ask| ask.id == yes).cloned()
                                    else {
                                        return;
                                    };
                                    let answers = this.answers(&ask, cx);
                                    if answers.values().all(|answer| !answer.is_empty()) {
                                        this.answer_ask(
                                            thread,
                                            yes.clone(),
                                            true,
                                            Some(answers),
                                            cx,
                                        )
                                    }
                                })),
                        )
                        .child(
                            Button::new(("ask-skip", n))
                                .outline()
                                .label("Skip")
                                .disabled(sending)
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    this.answer_ask(thread, no.clone(), false, None, cx)
                                })),
                        ),
                )
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    // Not `super::*`: the Kit has a `test` macro of its own, which would take the place of Rust's.
    use super::{answer_to, file_note, patch_note, pick, place_note, wants};
    use crate::api::AskFile;

    fn file(kind: &str, patch: Option<&str>, cut: bool, place: Option<&str>) -> AskFile {
        AskFile {
            path: "src/a.ts".into(),
            kind: kind.into(),
            patch: patch.map(str::to_owned),
            cut,
            place: place.map(str::to_owned),
        }
    }

    #[test]
    fn says_what_a_bot_wants_as_the_browser_does() {
        assert_eq!(wants("Run a command"), "wants to run a command");
        assert_eq!(
            wants("Reach outside the project"),
            "wants to use a file outside this project"
        );
        assert_eq!(wants("Bash"), "wants to use Bash");
    }

    #[test]
    fn says_of_a_file_what_the_browser_says() {
        assert_eq!(file_note(&file("add", None, false, None)), Some("New file"));
        assert_eq!(file_note(&file("change", None, false, None)), None);
        assert_eq!(
            place_note(&file("change", None, false, Some("guarded"))),
            Some("Can change what git and the AI tools may do")
        );
        assert_eq!(
            patch_note(&file("change", None, false, None)),
            Some("What changes in it is not known.")
        );
        assert!(
            patch_note(&file("change", Some("@@"), true, None))
                .unwrap()
                .starts_with("This is not all")
        );
        assert_eq!(patch_note(&file("change", Some("@@"), false, None)), None);
    }

    #[test]
    fn the_owners_own_words_win_over_what_was_picked() {
        let picked = vec!["Red".to_owned(), "Blue".to_owned()];
        assert_eq!(answer_to("", &picked), "Red, Blue");
        assert_eq!(answer_to("  Green ", &picked), "Green");
        assert_eq!(answer_to(" ", &[]), "");
    }

    #[test]
    fn picks_one_answer_or_several() {
        let mut one = Vec::new();
        pick(&mut one, "Red", false);
        pick(&mut one, "Blue", false);
        assert_eq!(one, ["Blue"]);
        pick(&mut one, "Blue", false);
        assert!(one.is_empty());
        let mut many = Vec::new();
        pick(&mut many, "Red", true);
        pick(&mut many, "Blue", true);
        assert_eq!(many, ["Red", "Blue"]);
        pick(&mut many, "Red", true);
        assert_eq!(many, ["Blue"]);
    }
}
