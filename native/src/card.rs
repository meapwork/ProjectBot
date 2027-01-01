//! A card's own panel beside the board: its title, column and notes, and deleting it.
//!
//! The first part of the browser's card window (`CardDialog.tsx`), with its words. A card's
//! images, its GitHub issue and handing it to a bot are still in the browser.

use crate::api::{self, Card};
use crate::{Desk, look};
use gpui_kit::assets::IconName as Lucide;
use gpui_kit::component::button::*;
use gpui_kit::component::input::{Input, Textarea};
use gpui_kit::component::*;
use gpui_kit::prelude::FluentBuilder;
use gpui_kit::*;
use serde_json::{Map, Value};

/// What the panel changes in a card, and nothing it leaves alone. None: nothing was changed.
///
/// Only what differs is sent: a column that is named again would do no harm, but a card saved
/// here must never undo what a bot wrote into it a moment ago.
fn changes(card: &Card, title: &str, notes: &str, column: &str) -> Option<Value> {
    let mut patch = Map::new();
    let title = title.trim();
    if !title.is_empty() && title != card.title {
        patch.insert("title".into(), title.into());
    }
    if notes != card.description {
        patch.insert("description".into(), notes.into());
    }
    if column != card.status {
        patch.insert("status".into(), column.into());
    }
    (!patch.is_empty()).then_some(Value::Object(patch))
}

impl Desk {
    fn picked_card(&self) -> Option<&Card> {
        self.cards.iter().find(|card| Some(card.id) == self.picked)
    }

    /// Picks a card and puts it into the panel. Picking it again lets go of it.
    pub(crate) fn open_card(&mut self, id: i64, window: &mut Window, cx: &mut Context<Self>) {
        if self.picked == Some(id) {
            return self.close_card(cx);
        }
        let Some(card) = self.cards.iter().find(|card| card.id == id) else {
            return;
        };
        let (title, notes) = (card.title.clone(), card.description.clone());
        self.card_column = api::STATUSES
            .iter()
            .map(|(status, _)| *status)
            .find(|status| *status == card.status);
        self.picked = Some(id);
        self.card_deleting = false;
        self.problem = None;
        self.card_title
            .update(cx, |field, cx| field.set_value(title, window, cx));
        self.card_notes
            .update(cx, |field, cx| field.set_value(notes, window, cx));
        cx.notify();
    }

    pub(crate) fn close_card(&mut self, cx: &mut Context<Self>) {
        self.picked = None;
        self.card_deleting = false;
        cx.notify();
    }

    fn save_card(&mut self, cx: &mut Context<Self>) {
        let (Some(server), Some(card)) = (self.server(), self.picked_card()) else {
            return;
        };
        let title = self.card_title.read(cx).value();
        let notes = self.card_notes.read(cx).value();
        let column = self.card_column.unwrap_or(card.status.as_str());
        let Some(patch) = changes(card, &title, &notes, column) else {
            return self.close_card(cx);
        };
        if self.card_saving {
            return;
        }
        let id = card.id;
        self.card_saving = true;
        self.problem = None;
        cx.notify();
        cx.spawn(async move |this, cx| {
            let saved = cx
                .background_executor()
                .spawn(async move { server.change_card(id, &patch) })
                .await;
            this.update(cx, |this, cx| {
                this.card_saving = false;
                match saved {
                    Ok(_) => this.close_card(cx),
                    Err(why) => this.problem = Some(why.into()),
                }
                cx.notify();
                this.read_cards(cx);
            })
            .ok();
        })
        .detach();
    }

    fn delete_card(&mut self, cx: &mut Context<Self>) {
        let (Some(server), Some(id), false) = (self.server(), self.picked, self.card_saving) else {
            return;
        };
        self.card_saving = true;
        cx.notify();
        cx.spawn(async move |this, cx| {
            let gone = cx
                .background_executor()
                .spawn(async move { server.delete_card(id) })
                .await;
            this.update(cx, |this, cx| {
                this.card_saving = false;
                match gone {
                    Ok(()) => this.close_card(cx),
                    Err(why) => {
                        this.card_deleting = false;
                        this.problem = Some(why.into());
                    }
                }
                cx.notify();
                this.read_cards(cx);
            })
            .ok();
        })
        .detach();
    }

    /// The panel for the card that is picked, beside the board.
    pub(crate) fn card_panel(
        &self,
        in_browser: String,
        shown: &'static [&'static str],
        cx: &Context<Self>,
    ) -> Option<AnyElement> {
        let card = self.picked_card()?;
        let theme = cx.theme();
        let muted = theme.muted_foreground;
        let border = theme.border;
        let active = theme.list_active;
        let hover = theme.list_hover;
        let label = |text: &'static str| div().text_sm().font_medium().child(text);
        let key: SharedString = card.key.clone().into();
        let chosen = self.card_column.unwrap_or(card.status.as_str());

        Some(
            v_flex()
                .id("card-panel")
                .w(px(360.))
                .h_full()
                .flex_none()
                .pl_4()
                .gap_4()
                .border_l_1()
                .border_color(border)
                .overflow_y_scroll()
                .child(
                    h_flex()
                        .gap_2()
                        .child(div().text_sm().text_color(muted).child(key.clone()))
                        .child(div().flex_1())
                        .child(
                            Button::new("card-in-browser")
                                .ghost()
                                .small()
                                .icon(Icon::new(Lucide::ExternalLink))
                                .tooltip("Images, its GitHub issue and handing it to a bot: in the browser")
                                .on_click(
                                    cx.listener(move |this, _, _, cx| {
                                        this.in_browser(&in_browser, cx)
                                    }),
                                ),
                        )
                        .child(
                            Button::new("card-close")
                                .ghost()
                                .small()
                                .icon(Icon::new(Lucide::Close))
                                .tooltip("Close")
                                .on_click(cx.listener(|this, _, _, cx| this.close_card(cx))),
                        ),
                )
                .child(
                    v_flex()
                        .gap_1()
                        .child(label("Title"))
                        .child(Input::new(&self.card_title)),
                )
                .child(
                    v_flex().gap_1().child(label("Column")).child(
                        h_flex()
                            .flex_wrap()
                            .gap_1()
                            .children(shown.iter().enumerate().map(|(at, status)| {
                                let status: &'static str = status;
                                h_flex()
                                    .id(("card-column", at))
                                    .h(px(28.))
                                    .px_3()
                                    .rounded(px(look::RADIUS_NAV))
                                    .border_1()
                                    .border_color(border)
                                    .text_sm()
                                    .cursor_pointer()
                                    .when(status == chosen, |choice| choice.bg(active))
                                    .hover(|choice| choice.bg(hover))
                                    .child(api::label(status))
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        this.card_column = Some(status);
                                        cx.notify();
                                    }))
                            })),
                    ),
                )
                .child(
                    v_flex()
                        .gap_1()
                        .child(label("Notes"))
                        .child(Textarea::new(&self.card_notes)),
                )
                .child(
                    h_flex()
                        .gap_2()
                        .child(
                            Button::new("card-save")
                                .primary()
                                .label(if self.card_saving { "Saving" } else { "Save" })
                                .on_click(cx.listener(|this, _, _, cx| this.save_card(cx))),
                        )
                        .child(
                            Button::new("card-cancel")
                                .outline()
                                .label("Cancel")
                                .on_click(cx.listener(|this, _, _, cx| this.close_card(cx))),
                        ),
                )
                .child(
                    // Deleting asks first, on the screen, with the browser's words.
                    v_flex()
                        .pt_4()
                        .gap_2()
                        .border_t_1()
                        .border_color(border)
                        .when(!self.card_deleting, |row| {
                            row.child(
                                h_flex().child(
                                    Button::new("card-delete")
                                        .outline()
                                        .icon(Icon::new(Lucide::Trash))
                                        .label("Delete card")
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.card_deleting = true;
                                            cx.notify();
                                        })),
                                ),
                            )
                        })
                        .when(self.card_deleting, |row| {
                            row.child(
                                div()
                                    .font_semibold()
                                    .child(format!("Delete card {key}?")),
                            )
                            .child(div().text_sm().text_color(muted).child(
                                "The card and its notes are removed from the board. This can't be undone.",
                            ))
                            .child(
                                h_flex()
                                    .gap_2()
                                    .child(
                                        Button::new("card-delete-yes")
                                            .danger()
                                            .label("Delete card")
                                            .on_click(
                                                cx.listener(|this, _, _, cx| this.delete_card(cx)),
                                            ),
                                    )
                                    .child(
                                        Button::new("card-delete-no")
                                            .outline()
                                            .label("Cancel")
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                this.card_deleting = false;
                                                cx.notify();
                                            })),
                                    ),
                            )
                        }),
                )
                .into_any_element(),
        )
    }
}

#[cfg(test)]
mod tests {
    // Not `super::*`: the Kit has a `test` macro of its own, which would take the place of Rust's.
    use super::changes;
    use crate::api::Card;
    use serde_json::json;

    fn card() -> Card {
        Card {
            id: 7,
            key: "PB-7".into(),
            title: "Faster search".into(),
            description: "Use an index.".into(),
            status: "todo".into(),
            position: 1.,
            project_id: 1,
            project_name: None,
        }
    }

    #[test]
    fn sends_only_what_was_changed() {
        assert_eq!(
            changes(&card(), "Faster search", "Use an index.", "todo"),
            None
        );
        assert_eq!(
            changes(&card(), " Faster search ", "Use an index.", "review"),
            Some(json!({ "status": "review" }))
        );
        assert_eq!(
            changes(&card(), "Search", "Use an index.\nAnd a test.", "todo"),
            Some(json!({ "title": "Search", "description": "Use an index.\nAnd a test." }))
        );
    }

    #[test]
    fn never_sends_an_empty_title() {
        assert_eq!(changes(&card(), "  ", "Use an index.", "todo"), None);
    }
}
