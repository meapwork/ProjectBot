//! What a bot asks before it uses an app of this computer or presses something there (Screen Use),
//! and what it asks on a page of its own browser.
//!
//! The browser's `DesktopCard` and `PageCard` (`Conversation.tsx`), with their words. This app runs
//! on the computer that runs ProjectBot, which is the only place where such a yes may be given.
//! Looking at the page itself, and saving a sign-in, are still in the browser.

use crate::Desk;
use crate::api::{AppAsk, Page};
use gpui_kit::assets::IconName as Lucide;
use gpui_kit::component::button::*;
use gpui_kit::component::*;
use gpui_kit::prelude::FluentBuilder;
use gpui_kit::*;

/// What a yes to a question about the apps of this computer means.
fn app_note(name: &str, ask: &AppAsk) -> String {
    if ask.kind == "app" {
        format!(
            "{name} can then read and use everything in {}, until this task is done. Its AI tool sends what it reads to its provider. Stop, or Esc twice, ends it at once.",
            ask.about
        )
    } else {
        "Look at the window first if you are not sure what it does.".to_owned()
    }
}

/// An app is allowed for the task, a press only once.
fn app_yes(ask: &AppAsk) -> &'static str {
    if ask.kind == "app" {
        "Allow for this task"
    } else {
        "Allow once"
    }
}

/// The address as the browser shows it: its first 200 letters.
fn on(url: &str) -> String {
    url.chars().take(200).collect()
}

/// What a page wants from the owner.
#[derive(Debug, PartialEq)]
enum Wants<'a> {
    /// A yes or no: to a saved sign-in the bot wants to use (true), or to a press.
    Answer(&'a str, bool),
    /// A sign-in the owner saves or types in. Both are in the browser.
    SignIn,
    /// Nothing that this app can answer: the page is shown as one line.
    Look,
}

fn wants(page: &Page) -> Wants<'_> {
    if let Some(id) = &page.sign_in {
        return Wants::Answer(id, true);
    }
    if let Some(id) = &page.press {
        return Wants::Answer(id, false);
    }
    let web = page.url.starts_with("http://") || page.url.starts_with("https://");
    if page.control == "bot" && page.wants_sign_in && web {
        return Wants::SignIn;
    }
    Wants::Look
}

/// The two lines of a page that asks nothing this app can answer, and the word on its button.
fn line(name: &str, page: &Page) -> (String, String, &'static str) {
    let first = page.asked.clone().unwrap_or_else(|| {
        if page.title.is_empty() {
            page.url.clone()
        } else {
            page.title.clone()
        }
    });
    let owner = page.control == "owner";
    let second = if owner {
        format!("You have the browser. {name} waits until you give it back")
    } else if page.asked.is_some() {
        format!("{name} needs you in its browser")
    } else if let Some(mark) = &page.mark {
        format!("Marked: {mark}")
    } else {
        page.url.clone()
    };
    let button = if page.asked.is_some() || owner {
        "Open"
    } else if page.mark.is_some() {
        "See it"
    } else {
        "Watch"
    };
    (first, second, button)
}

impl Desk {
    /// Says yes or no to a question of the thread's browser ("browser") or of Screen Use ("desktop").
    fn allow(
        &mut self,
        thread: i64,
        place: &'static str,
        id: String,
        allow: bool,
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
                .spawn(async move { server.allow(thread, place, &id, allow) })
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

    /// The cards of the open thread's browser and of Screen Use, in the browser's order.
    pub(crate) fn press_cards(&self, thread: i64, name: &str, cx: &Context<Self>) -> Vec<Div> {
        let Some((_, open)) = self.talking_to() else {
            return Vec::new();
        };
        let theme = cx.theme();
        let muted = theme.muted_foreground;
        let border = theme.border;
        let accent = theme.primary;
        let radius = theme.radius;
        let card = || {
            v_flex()
                .p_4()
                .gap_3()
                .rounded(radius)
                .border_1()
                .border_color(accent)
        };
        let heading = |text: String| {
            h_flex()
                .gap_2()
                .items_start()
                .font_semibold()
                .child(Icon::new(Lucide::CircleAlert).small().text_color(accent))
                .child(div().flex_1().min_w_0().child(text))
        };
        let note = |text: String| div().text_sm().text_color(muted).child(text);
        let answers = |place: &'static str, id: &str, yes: &'static str| {
            let (allowed, refused) = (id.to_owned(), id.to_owned());
            [
                Button::new((place, 0usize))
                    .primary()
                    .label(yes)
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.allow(thread, place, allowed.clone(), true, cx)
                    })),
                Button::new((place, 1usize))
                    .outline()
                    .label("Do not allow")
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.allow(thread, place, refused.clone(), false, cx)
                    })),
            ]
        };
        let in_browser = |id: &'static str, label: &'static str| {
            Button::new(id)
                .outline()
                .icon(Icon::new(Lucide::ExternalLink))
                .label(label)
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.in_browser(&format!("/bots?chat={thread}"), cx)
                }))
        };

        let mut cards = Vec::new();
        if let Some(page) = &open.browser {
            let asked = page.asked.clone().unwrap_or_default();
            cards.push(match wants(page) {
                Wants::Answer(id, sign_in) => card()
                    .child(heading(asked))
                    .child(note(format!(
                        "On {}. {}",
                        on(&page.url),
                        if sign_in {
                            format!("{name} does not see the password.")
                        } else {
                            "Look at the page first if you are not sure what it does.".to_owned()
                        }
                    )))
                    .child(
                        h_flex()
                            .gap_2()
                            .children(answers("browser", id, "Allow"))
                            .when(!sign_in, |row| {
                                row.child(in_browser("page-see", "See the page"))
                            }),
                    ),
                Wants::SignIn => card()
                    .child(heading(asked))
                    .child(note(format!(
                        "On {}. Save the sign-in and {name} uses it now and next time, without being shown the password. Or open the browser and sign in yourself.",
                        on(&page.url)
                    )))
                    .child(h_flex().child(in_browser("page-open", "Open the browser"))),
                Wants::Look => {
                    let (first, second, button) = line(name, page);
                    h_flex()
                        .p_3()
                        .gap_3()
                        .rounded(radius)
                        .border_1()
                        .border_color(border)
                        .child(Icon::new(Lucide::Globe).small().text_color(muted))
                        .child(
                            v_flex()
                                .flex_1()
                                .min_w_0()
                                .child(div().text_sm().font_medium().truncate().child(first))
                                .child(div().text_xs().text_color(muted).truncate().child(second)),
                        )
                        .child(in_browser("page-look", button))
                }
            });
        }
        if let Some(ask) = open.desktop.as_ref().and_then(|apps| apps.asked.as_ref()) {
            cards.push(
                card()
                    .child(heading(ask.text.clone()))
                    .child(note(app_note(name, ask)))
                    .child(
                        h_flex()
                            .gap_2()
                            .children(answers("desktop", &ask.id, app_yes(ask))),
                    ),
            );
        }
        cards
    }
}

#[cfg(test)]
mod tests {
    // Not `super::*`: the Kit has a `test` macro of its own, which would take the place of Rust's.
    use super::{Wants, app_note, app_yes, line, on, wants};
    use crate::api::{AppAsk, Page};

    fn ask(kind: &str) -> AppAsk {
        AppAsk {
            id: "q1".into(),
            kind: kind.into(),
            text: "May Ada use Calculator?".into(),
            about: "Calculator".into(),
        }
    }

    fn page() -> Page {
        Page {
            title: "Checkout".into(),
            url: "https://shop.example/pay".into(),
            control: "bot".into(),
            ..Page::default()
        }
    }

    #[test]
    fn an_app_is_allowed_for_the_task_and_a_press_once() {
        assert_eq!(app_yes(&ask("app")), "Allow for this task");
        assert_eq!(app_yes(&ask("press")), "Allow once");
        assert!(
            app_note("Ada", &ask("app"))
                .starts_with("Ada can then read and use everything in Calculator,")
        );
        assert_eq!(
            app_note("Ada", &ask("press")),
            "Look at the window first if you are not sure what it does."
        );
    }

    #[test]
    fn a_saved_sign_in_comes_before_a_press() {
        let both = Page {
            sign_in: Some("s1".into()),
            press: Some("p1".into()),
            ..page()
        };
        assert_eq!(wants(&both), Wants::Answer("s1", true));
        let press = Page {
            press: Some("p1".into()),
            ..page()
        };
        assert_eq!(wants(&press), Wants::Answer("p1", false));
    }

    #[test]
    fn a_sign_in_is_offered_only_on_a_website_the_bot_has() {
        let asks = Page {
            wants_sign_in: true,
            asked: Some("Sign in to the shop".into()),
            ..page()
        };
        assert_eq!(wants(&asks), Wants::SignIn);
        let owner = Page {
            control: "owner".into(),
            ..asks.clone()
        };
        assert_eq!(wants(&owner), Wants::Look);
        let blank = Page {
            url: "about:blank".into(),
            ..asks
        };
        assert_eq!(wants(&blank), Wants::Look);
        assert_eq!(wants(&page()), Wants::Look);
    }

    #[test]
    fn says_of_a_page_what_the_browser_says() {
        assert_eq!(
            line("Ada", &page()),
            (
                "Checkout".into(),
                "https://shop.example/pay".into(),
                "Watch"
            )
        );
        let marked = Page {
            mark: Some("the total".into()),
            title: String::new(),
            ..page()
        };
        assert_eq!(
            line("Ada", &marked),
            (
                "https://shop.example/pay".into(),
                "Marked: the total".into(),
                "See it"
            )
        );
        let owner = Page {
            control: "owner".into(),
            ..page()
        };
        assert_eq!(
            line("Ada", &owner).1,
            "You have the browser. Ada waits until you give it back"
        );
        assert_eq!(line("Ada", &owner).2, "Open");
    }

    #[test]
    fn cuts_a_long_address() {
        assert_eq!(on(&"a".repeat(300)).len(), 200);
        assert_eq!(on("https://shop.example"), "https://shop.example");
    }
}
