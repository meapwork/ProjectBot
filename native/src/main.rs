//! ProjectBot as a native app. It draws itself on the GPU: there is no browser inside.
//!
//! It is a second face of the same server (`docs/NATIVE-APP.md`): it finds ProjectBot on this
//! computer and speaks to it over the loopback address, as the browser does. Screens come over one
//! at a time. What has none here yet opens in the browser.

// Without this a console window opens behind the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod api;
mod asks;
mod bot_form;
mod card;
mod chat;
mod host;
mod look;
mod presses;
mod screen_use;

use api::{Card, Project, Server};
use gpui_kit::assets::{Assets, IconName as Lucide, icon_assets};
use gpui_kit::component::button::*;
use gpui_kit::component::input::{Input, InputEvent, InputState, TextareaState};
use gpui_kit::component::*;
use gpui_kit::prelude::FluentBuilder;
use gpui_kit::*;
use std::borrow::Cow;
use std::collections::HashMap;
use std::time::Duration;

// The Kit brings the icons its own components use. These are the ones this app adds, and no more.
icon_assets!(
    OwnIcons,
    [
        ArrowRight, Circle, Folder, GitBranch, Kanban, LayoutGrid, Monitor, Pencil, Store, Trash,
        Users
    ]
);

/// Our icons first, then the Kit's.
struct Icons;

impl AssetSource for Icons {
    fn load(&self, path: &str) -> Result<Option<Cow<'static, [u8]>>> {
        match OwnIcons.load(path)? {
            Some(icon) => Ok(Some(icon)),
            None => Assets.load(path),
        }
    }

    fn list(&self, path: &str) -> Result<Vec<SharedString>> {
        let mut all = OwnIcons.list(path)?;
        all.extend(Assets.list(path)?);
        Ok(all)
    }
}

/// How often the open screen asks the server again. Cards move by themselves there.
const LOOK_AGAIN: Duration = Duration::from_secs(4);

enum Found {
    Looking,
    /// The server that came with the app was started and does not answer yet.
    Starting,
    Missing,
    Here(Server),
}

/// What the window shows. Every screen of the app in the browser has a row in `screens.txt`.
#[derive(Clone, Copy, PartialEq)]
enum Screen {
    Projects,
    /// The board of all projects.
    AllBoard,
    Board(i64),
    Bots,
    ScreenUse,
}

/// What one look at the server brings back for the screen that is open.
type Seen = (
    Vec<Project>,
    Option<Vec<Card>>,
    Option<api::ScreenUse>,
    Option<Vec<api::Team>>,
    Option<Vec<api::Delivery>>,
);

fn look_at(server: &Server, screen: Screen, thread: Option<i64>) -> Result<Seen, String> {
    let projects = server.projects()?;
    let cards = match screen {
        Screen::Board(project) => Some(server.cards(project)?),
        Screen::AllBoard => Some(server.all_cards()?),
        _ => None,
    };
    // Its own trouble is shown on its screen. It does not mean the server is gone.
    let icon = match screen {
        Screen::ScreenUse => server.screen_use().ok(),
        _ => None,
    };
    let (teams, history) = match screen {
        Screen::Bots => (
            Some(server.teams()?),
            thread.and_then(|t| server.history(t).ok()),
        ),
        _ => (None, None),
    };
    Ok((projects, cards, icon, teams, history))
}

/// A card on its way to another column.
#[derive(Clone)]
struct Carried {
    id: i64,
    key: SharedString,
    title: SharedString,
}

impl Render for Carried {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        div()
            .w(px(260.))
            .p_3()
            .rounded(theme.radius)
            .border_1()
            .border_color(theme.primary)
            .bg(theme.background)
            .text_sm()
            .child(self.title.clone())
            .child(
                div()
                    .text_xs()
                    .text_color(theme.muted_foreground)
                    .child(self.key.clone()),
            )
    }
}

struct Desk {
    found: Found,
    projects: Vec<Project>,
    screen: Screen,
    cards: Vec<Card>,
    /// The card that shows its move buttons, for moving without a mouse drag.
    picked: Option<i64>,
    problem: Option<SharedString>,
    /// The server this app started, if it did. It ends with the app.
    own: Option<host::Own>,
    /// Why the server that came with the app could not be started.
    not_started: Option<SharedString>,
    /// How Screen Use is set, once the server has said so.
    screen_use: Option<api::ScreenUse>,
    /// A change to Screen Use is on its way. Nothing else is sent until it is answered.
    busy: bool,
    teams: Vec<api::Team>,
    /// The thread whose chat is open.
    thread: Option<i64>,
    history: Vec<api::Delivery>,
    composer: Entity<InputState>,
    chat_scroll: ScrollHandle,
    /// A message is on its way to the server.
    sending: bool,
    new_card: Entity<InputState>,
    /// The form for a new bot or for changing one, in the place of the chat while it is open.
    bot_form: Option<bot_form::BotForm>,
    bot_name: Entity<InputState>,
    bot_role: Entity<InputState>,
    bot_about: Entity<TextareaState>,
    /// The panel of the card that is picked: its fields, the column chosen there, and what it is doing.
    card_title: Entity<InputState>,
    card_notes: Entity<TextareaState>,
    card_column: Option<&'static str>,
    card_saving: bool,
    card_deleting: bool,
    /// What the owner picked and typed so far for the questions of the open thread.
    ask_picked: HashMap<asks::Asked, Vec<String>>,
    ask_typed: HashMap<asks::Asked, Entity<InputState>>,
    ask_sending: bool,
    _subscriptions: Vec<Subscription>,
}

impl Desk {
    fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let new_card = cx.new(|cx| InputState::new(window, cx).placeholder("Add a card"));
        let typed = cx.subscribe_in(
            &new_card,
            window,
            |this, _, event: &InputEvent, window, cx| {
                if matches!(event, InputEvent::PressEnter { .. }) {
                    this.add_card(window, cx);
                }
            },
        );
        let composer = cx.new(|cx| InputState::new(window, cx).placeholder("Write a message"));
        let said = cx.subscribe_in(
            &composer,
            window,
            |this, _, event: &InputEvent, window, cx| {
                if matches!(event, InputEvent::PressEnter { .. }) {
                    this.send_message(window, cx);
                }
            },
        );
        // The browser's own examples stand in the empty fields.
        let bot_name = cx.new(|cx| InputState::new(window, cx).placeholder("Forge"));
        let bot_role = cx.new(|cx| InputState::new(window, cx).placeholder("Reviewer"));
        let bot_about = cx.new(|cx| {
            TextareaState::new(window, cx).auto_grow(4, 14).placeholder(
                "Build the features I ask for, and test them before saying they are done.",
            )
        });
        let card_title = cx.new(|cx| InputState::new(window, cx));
        let card_notes = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(6, 18)
                .placeholder("What should this feature do? Acceptance criteria, links, ideas…")
        });
        // What this app started ends with it. A server it only joined stays.
        let quit = cx.on_app_quit(|this: &mut Desk, _| {
            this.own.take();
            async {}
        });
        let desk = Desk {
            found: Found::Looking,
            projects: Vec::new(),
            screen: Screen::Projects,
            cards: Vec::new(),
            screen_use: None,
            busy: false,
            teams: Vec::new(),
            thread: None,
            history: Vec::new(),
            composer,
            chat_scroll: ScrollHandle::new(),
            sending: false,
            picked: None,
            problem: None,
            own: None,
            not_started: None,
            new_card,
            bot_form: None,
            bot_name,
            bot_role,
            bot_about,
            card_title,
            card_notes,
            card_column: None,
            card_saving: false,
            card_deleting: false,
            ask_picked: HashMap::new(),
            ask_typed: HashMap::new(),
            ask_sending: false,
            _subscriptions: vec![typed, said, quit],
        };
        desk.keep_looking(cx);
        desk
    }

    /// One loop for the app's life: find the server, then keep the open screen fresh.
    fn keep_looking(&self, cx: &mut Context<Self>) {
        cx.spawn(async move |this, cx| {
            loop {
                let known = this.read_with(cx, |this, _| match &this.found {
                    Found::Here(server) => Some((server.clone(), this.screen, this.thread)),
                    _ => None,
                });
                let Ok(known) = known else { return };
                let wait = match known {
                    None => {
                        let server = cx
                            .background_executor()
                            .spawn(async { Server::find() })
                            .await;
                        let found = server.is_some();
                        let seen = this.update(cx, |this, cx| {
                            this.found = match server {
                                Some(server) => Found::Here(server),
                                None => this.start_own(),
                            };
                            cx.notify();
                            matches!(this.found, Found::Starting)
                        });
                        let Ok(starting) = seen else { return };
                        if found {
                            Duration::ZERO
                        } else if starting {
                            // Its own server is on the way: ask again soon.
                            Duration::from_millis(300)
                        } else {
                            Duration::from_secs(2)
                        }
                    }
                    Some((server, screen, thread)) => {
                        let read = cx
                            .background_executor()
                            .spawn(async move { look_at(&server, screen, thread) })
                            .await;
                        // While a bot is on a message, its answer should show soon after it is there.
                        let soon = this.update(cx, |this, cx| {
                            this.take(screen, thread, read, cx);
                            this.screen == Screen::Bots && this.history.iter().any(|m| m.open())
                        });
                        match soon {
                            Ok(true) => Duration::from_secs(1),
                            Ok(false) => LOOK_AGAIN,
                            Err(_) => return,
                        }
                    }
                };
                cx.background_executor().timer(wait).await;
            }
        })
        .detach();
    }

    /// One look now, for a screen that was just opened. The loop keeps it fresh after that.
    fn refresh(&self, cx: &mut Context<Self>) {
        let Some(server) = self.server() else { return };
        let (screen, thread) = (self.screen, self.thread);
        cx.spawn(async move |this, cx| {
            let read = cx
                .background_executor()
                .spawn(async move { look_at(&server, screen, thread) })
                .await;
            this.update(cx, |this, cx| this.take(screen, thread, read, cx))
                .ok();
        })
        .detach();
    }

    fn take(
        &mut self,
        asked_for: Screen,
        asked_thread: Option<i64>,
        read: Result<Seen, String>,
        cx: &mut Context<Self>,
    ) {
        match read {
            Ok((projects, cards, icon, teams, history)) => {
                self.projects = projects;
                // An answer for a screen that was left meanwhile is thrown away.
                if let (Some(cards), true) = (cards, asked_for == self.screen) {
                    self.cards = cards;
                }
                if let (Some(icon), false) = (icon, self.busy) {
                    self.screen_use = Some(icon);
                }
                if self.board_id().is_some_and(|id| self.project(id).is_none()) {
                    self.screen = Screen::Projects;
                }
                if let Some(teams) = teams {
                    self.teams = teams;
                    // The first bot's chat opens by itself, as it does in the browser.
                    let first = self
                        .teams
                        .iter()
                        .flat_map(|team| &team.agents)
                        .find_map(|bot| bot.threads.iter().find(|t| !t.archived))
                        .map(|t| t.id);
                    if let (None, Some(first)) = (self.thread, first) {
                        self.open_thread(first, cx);
                    }
                }
                if let (Some(history), Some(thread)) = (history, asked_thread) {
                    self.take_history(thread, history, cx);
                }
            }
            // The server went away: look for it again, it may come back on another port.
            Err(_) => self.found = Found::Looking,
        }
        cx.notify();
    }

    /// No ProjectBot answers. Starts the one that came with the app, once, when there is one.
    fn start_own(&mut self) -> Found {
        if self.own.is_some() {
            return Found::Starting;
        }
        if self.not_started.is_some() {
            return Found::Missing;
        }
        let Some(home) = host::home() else {
            return Found::Missing;
        };
        match home.start() {
            Ok(own) => {
                self.own = Some(own);
                Found::Starting
            }
            Err(why) => {
                self.not_started = Some(why.into());
                Found::Missing
            }
        }
    }

    fn server(&self) -> Option<Server> {
        match &self.found {
            Found::Here(server) => Some(server.clone()),
            _ => None,
        }
    }

    fn board_id(&self) -> Option<i64> {
        match self.screen {
            Screen::Board(id) => Some(id),
            _ => None,
        }
    }

    fn go(&mut self, screen: Screen, cx: &mut Context<Self>) {
        self.screen = screen;
        self.cards.clear();
        self.picked = None;
        self.card_deleting = false;
        self.problem = None;
        cx.notify();
        self.refresh(cx);
    }

    fn read_cards(&self, cx: &mut Context<Self>) {
        let Some(server) = self.server() else { return };
        let screen = self.screen;
        let project = match screen {
            Screen::Board(project) => Some(project),
            Screen::AllBoard => None,
            _ => return,
        };
        cx.spawn(async move |this, cx| {
            let cards = cx
                .background_executor()
                .spawn(async move {
                    match project {
                        Some(project) => server.cards(project),
                        None => server.all_cards(),
                    }
                })
                .await;
            this.update(cx, |this, cx| {
                if this.screen == screen {
                    match cards {
                        Ok(cards) => this.cards = cards,
                        Err(why) => this.problem = Some(why.into()),
                    }
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    fn move_card(&mut self, card: i64, status: &'static str, cx: &mut Context<Self>) {
        let Some(server) = self.server() else { return };
        let Some(at) = self.cards.iter().position(|c| c.id == card) else {
            return;
        };
        if self.cards[at].status == status {
            return;
        }
        // Shown at once on top of its new column, where the server puts it. The answer settles it.
        let top = self
            .cards
            .iter()
            .filter(|c| c.status == status)
            .map(|c| c.position)
            .fold(f64::INFINITY, f64::min);
        self.cards[at].status = status.to_owned();
        self.cards[at].position = if top.is_finite() { top - 1. } else { 0. };
        self.problem = None;
        cx.notify();
        cx.spawn(async move |this, cx| {
            let moved = cx
                .background_executor()
                .spawn(async move { server.move_card(card, status) })
                .await;
            this.update(cx, |this, cx| {
                if let Err(why) = moved {
                    this.problem = Some(why.into());
                }
                this.read_cards(cx);
            })
            .ok();
        })
        .detach();
    }

    fn add_card(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(server) = self.server() else { return };
        // On the board for all projects a new card belongs to none.
        let project = match self.screen {
            Screen::Board(project) => Some(project),
            Screen::AllBoard => None,
            _ => return,
        };
        let title = self.new_card.read(cx).value().trim().to_owned();
        if title.is_empty() {
            return;
        }
        let preset = project
            .and_then(|id| self.project(id))
            .map_or("full", |p| p.board_preset.as_str());
        let first = api::columns(preset)[0];
        self.new_card
            .update(cx, |field, cx| field.set_value("", window, cx));
        cx.spawn(async move |this, cx| {
            let added = cx
                .background_executor()
                .spawn(async move {
                    match project {
                        Some(project) => server.add_card(project, &title, first),
                        None => server.add_loose_card(&title, first),
                    }
                })
                .await;
            this.update(cx, |this, cx| {
                if let Err(why) = added {
                    this.problem = Some(why.into());
                }
                this.read_cards(cx);
            })
            .ok();
        })
        .detach();
    }

    /// Asks for a folder with the system's own window and adds it as a project.
    fn add_project(&mut self, cx: &mut Context<Self>) {
        let Some(server) = self.server() else { return };
        self.problem = None;
        let chosen = cx.prompt_for_paths(PathPromptOptions {
            files: false,
            directories: true,
            multiple: false,
            prompt: Some("Add project".into()),
        });
        cx.spawn(async move |this, cx| {
            let folder = match chosen.await {
                Ok(Ok(Some(folders))) => folders.into_iter().next(),
                Ok(Ok(None)) => None,
                _ => {
                    this.update(cx, |this, cx| {
                        this.problem =
                            Some("This computer has no window for choosing a folder".into());
                        cx.notify();
                    })
                    .ok();
                    return;
                }
            };
            let Some(folder) = folder else { return };
            let folder = folder.to_string_lossy().into_owned();
            let added = cx
                .background_executor()
                .spawn(async move { server.add_project(&folder) })
                .await;
            this.update(cx, |this, cx| match added {
                Ok(id) => this.go(Screen::Board(id), cx),
                Err(why) => {
                    this.problem = Some(why.into());
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    fn project(&self, id: i64) -> Option<&Project> {
        self.projects.iter().find(|p| p.id == id)
    }

    fn in_browser(&self, path: &str, cx: &mut Context<Self>) {
        if let Some(server) = self.server() {
            cx.open_url(&format!("{}{path}", server.address()));
        }
    }
}

impl Render for Desk {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if self.screen == Screen::Bots {
            self.keep_ask_fields(window, cx);
        }
        let (background, foreground) = (cx.theme().background, cx.theme().foreground);
        let body = match (&self.found, self.screen) {
            (Found::Looking, _) => self.notice("Looking for ProjectBot on this computer", None, cx),
            (Found::Starting, _) => self.notice(
                "Starting ProjectBot",
                self.own
                    .as_ref()
                    .map(|own| format!("It will answer at 127.0.0.1:{}", own.port).into()),
                cx,
            ),
            (Found::Missing, _) => self.notice(
                "ProjectBot is not running on this computer",
                Some(match &self.not_started {
                    Some(why) => why.clone(),
                    None => "Start it, and this window finds it by itself.".into(),
                }),
                cx,
            ),
            (Found::Here(_), Screen::ScreenUse) => self.screen_use_page(cx),
            (Found::Here(_), Screen::Bots) => self.bots_page(cx),
            (Found::Here(_), Screen::AllBoard) => self.board(None, cx),
            (Found::Here(_), Screen::Board(id)) => match self.project(id) {
                Some(project) => self.board(Some(project), cx),
                None => self.project_list(cx),
            },
            (Found::Here(_), Screen::Projects) => self.project_list(cx),
        };
        h_flex()
            .size_full()
            .items_start()
            .bg(background)
            .text_color(foreground)
            .child(self.side(cx))
            .child(body)
    }
}

impl Desk {
    fn notice(
        &self,
        title: &'static str,
        more: Option<SharedString>,
        cx: &Context<Self>,
    ) -> AnyElement {
        v_flex()
            .flex_1()
            .h_full()
            .items_center()
            .justify_center()
            .gap_1()
            .child(div().text_lg().child(title))
            .children(more.map(|more| {
                div()
                    .text_sm()
                    .text_color(cx.theme().muted_foreground)
                    .child(more)
            }))
            .into_any_element()
    }

    fn side(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let muted = theme.muted_foreground;
        let active = theme.list_active;
        let hover = theme.list_hover;
        let row = |id: ElementId, chosen: bool| {
            h_flex()
                .id(id)
                .h(px(36.))
                .px_3()
                .gap_2()
                .rounded(px(look::RADIUS_NAV))
                .text_sm()
                .cursor_pointer()
                .when(chosen, |row| row.bg(active))
                .hover(|row| row.bg(hover))
        };
        v_flex()
            .w(px(232.))
            .h_full()
            .flex_none()
            .p_2()
            .gap_1()
            .border_r_1()
            .border_color(theme.border)
            .child(div().px_3().py_2().font_semibold().child("ProjectBot"))
            // The browser's order: Bots, Projects, Board, Preview, Marketplace.
            .child(
                row("bots".into(), self.screen == Screen::Bots)
                    .child(Icon::new(Lucide::Users).small())
                    .child("Bots")
                    .on_click(cx.listener(|this, _, _, cx| this.go(Screen::Bots, cx))),
            )
            .child(
                row("all".into(), self.screen == Screen::Projects)
                    .child(Icon::new(Lucide::LayoutGrid).small())
                    .child("Projects")
                    .on_click(cx.listener(|this, _, _, cx| this.go(Screen::Projects, cx))),
            )
            .child(
                row("board".into(), self.screen == Screen::AllBoard)
                    .child(Icon::new(Lucide::Kanban).small())
                    .child("Board")
                    .on_click(cx.listener(|this, _, _, cx| this.go(Screen::AllBoard, cx))),
            )
            .children(
                [
                    ("preview", "Preview", "/preview", Lucide::Monitor),
                    ("marketplace", "Marketplace", "/marketplace", Lucide::Store),
                    ("settings", "Settings", "/settings", Lucide::Settings),
                ]
                .map(|(id, name, path, icon)| {
                    // Not drawn here yet: they open in the browser, and say so.
                    row(id.into(), false)
                        .child(Icon::new(icon).small())
                        .child(div().flex_1().child(name))
                        .child(Icon::new(Lucide::ExternalLink).xsmall().text_color(muted))
                        .on_click(cx.listener(move |this, _, _, cx| this.in_browser(path, cx)))
                }),
            )
            .child(
                div()
                    .px_3()
                    .pt_3()
                    .pb_1()
                    .text_xs()
                    .text_color(muted)
                    .child("Boards"),
            )
            .child(
                v_flex()
                    .id("boards")
                    .flex_1()
                    .min_h_0()
                    .gap_1()
                    .overflow_y_scroll()
                    .children(self.projects.iter().map(|project| {
                        let id = project.id;
                        row(
                            ("board", id as usize).into(),
                            self.screen == Screen::Board(id),
                        )
                        .child(Icon::new(Lucide::Folder).small().text_color(muted))
                        .child(
                            div()
                                .flex_1()
                                .min_w_0()
                                .truncate()
                                .child(project.name.clone()),
                        )
                        .on_click(cx.listener(move |this, _, _, cx| this.go(Screen::Board(id), cx)))
                    })),
            )
            .child(
                row("screen-use".into(), self.screen == Screen::ScreenUse)
                    .child(Icon::new(Lucide::Bot).small())
                    .child("Screen Use")
                    .on_click(cx.listener(|this, _, _, cx| this.go(Screen::ScreenUse, cx))),
            )
            .children(self.server().map(|server| {
                v_flex()
                    .gap_2()
                    .p_2()
                    .child(
                        Button::new("browser")
                            .outline()
                            .small()
                            .icon(Icon::new(Lucide::ExternalLink))
                            .label("Open in browser")
                            .on_click(cx.listener(|this, _, _, cx| this.in_browser("/", cx))),
                    )
                    .child(
                        div()
                            .text_xs()
                            .text_color(muted)
                            .child(format!("127.0.0.1:{}", server.port)),
                    )
            }))
    }

    fn project_list(&self, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let muted = theme.muted_foreground;
        let border = theme.border;
        let hover = theme.list_hover;
        let radius = theme.radius_lg;
        let danger = theme.danger;
        let add = || {
            Button::new("add")
                .primary()
                .icon(Icon::new(Lucide::Plus))
                .label("Add project")
                .on_click(cx.listener(|this, _, _, cx| this.add_project(cx)))
        };
        let tiles = self.projects.iter().map(|project| {
            let id = project.id;
            let open: i64 = project
                .card_counts
                .iter()
                .filter(|(status, _)| status.as_str() != "done")
                .map(|(_, n)| n)
                .sum();
            let done = project.card_counts.get("done").copied().unwrap_or(0);
            let branch = project
                .git
                .as_ref()
                .filter(|git| git.is_repo)
                .and_then(|git| git.branch.clone());
            let changed = project
                .git
                .as_ref()
                .and_then(|git| git.dirty_files)
                .unwrap_or(0);
            v_flex()
                .id(("project", id as usize))
                .w(px(300.))
                .p_4()
                .gap_2()
                .rounded(radius)
                .border_1()
                .border_color(border)
                .cursor_pointer()
                .hover(|tile| tile.bg(hover))
                .on_click(cx.listener(move |this, _, _, cx| this.go(Screen::Board(id), cx)))
                .child(div().font_semibold().truncate().child(project.name.clone()))
                .child(
                    div()
                        .text_xs()
                        .text_color(muted)
                        .truncate()
                        .child(project.path.clone()),
                )
                .child(
                    h_flex()
                        .gap_3()
                        .text_sm()
                        .text_color(muted)
                        .child(format!("{open} open"))
                        .child(format!("{done} done"))
                        .when(project.running_sessions > 0, |line| {
                            line.child(format!("{} running", project.running_sessions))
                        }),
                )
                .children(branch.map(|branch| {
                    h_flex()
                        .gap_1()
                        .text_xs()
                        .text_color(muted)
                        .child(Icon::new(Lucide::GitBranch).xsmall())
                        .child(branch)
                        .when(changed > 0, |line| {
                            line.child(format!("· {changed} changed"))
                        })
                }))
                .when(project.missing, |tile| {
                    tile.child(
                        div()
                            .text_xs()
                            .text_color(cx.theme().danger)
                            .child("The folder is not there"),
                    )
                })
        });
        v_flex()
            .id("projects")
            .flex_1()
            .h_full()
            .p_6()
            .gap_4()
            .overflow_y_scroll()
            .child(
                h_flex()
                    .justify_between()
                    .child(div().text_xl().font_semibold().child("Projects"))
                    .when(!self.projects.is_empty(), |header| header.child(add())),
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
            .when(self.projects.is_empty(), |page| {
                page.child(
                    v_flex()
                        .gap_3()
                        .items_start()
                        .child(div().text_lg().font_semibold().child("Add your first project"))
                        .child(div().max_w(px(440.)).text_color(muted).child(
                            "Choose a folder on this computer. You get a team of bots to work on it, and a board to plan with.",
                        ))
                        .child(add()),
                )
            })
            .child(h_flex().flex_wrap().gap_4().items_start().children(tiles))
            .into_any_element()
    }

    /// A project's board, or with no project the board of them all.
    fn board(&self, project: Option<&Project>, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let muted = theme.muted_foreground;
        let well = theme.muted;
        let border = theme.border;
        let surface = theme.background;
        let accent = theme.primary;
        let danger = theme.danger;
        let radius = theme.radius;
        let drop_target = theme.drop_target;
        let shown = api::columns(project.map_or("full", |p| p.board_preset.as_str()));
        let in_browser = project.map_or("/board".to_owned(), |p| format!("/projects/{}", p.id));
        let name: SharedString = project.map_or("Board".into(), |p| p.name.clone().into());
        let all = project.is_none();
        let panel = self.card_panel(in_browser.clone(), shown, cx);
        let columns = shown.iter().enumerate().map(|(at, status)| {
            let status: &'static str = status;
            let mut cards: Vec<&Card> = self.cards.iter().filter(|c| c.status == status).collect();
            cards.sort_by(|a, b| a.position.total_cmp(&b.position).then(a.id.cmp(&b.id)));
            let left = at.checked_sub(1).map(|i| shown[i]);
            let right = shown.get(at + 1).copied();
            v_flex()
                .id(("column", at))
                .flex_1()
                .min_w(px(180.))
                .h_full()
                .p_2()
                .gap_2()
                .rounded(px(look::RADIUS_LG))
                .bg(well)
                .drag_over::<Carried>(move |column, _, _, _| column.bg(drop_target))
                .on_drop(cx.listener(move |this, carried: &Carried, _, cx| {
                    this.move_card(carried.id, status, cx)
                }))
                .child(
                    h_flex()
                        .px_2()
                        .py_1()
                        .gap_2()
                        .text_sm()
                        .font_semibold()
                        .child(api::label(status))
                        .child(
                            div()
                                .font_normal()
                                .text_color(muted)
                                .child(cards.len().to_string()),
                        ),
                )
                .child(
                    v_flex()
                        .id(("cards", at))
                        .flex_1()
                        .min_h_0()
                        .gap_2()
                        .overflow_y_scroll()
                        .children(cards.into_iter().map(|card| {
                            let card_id = card.id;
                            let picked = self.picked == Some(card_id);
                            let carried = Carried {
                                id: card_id,
                                key: card.key.clone().into(),
                                title: card.title.clone().into(),
                            };
                            let step =
                                |name: &'static str, icon: Lucide, to: Option<&'static str>| {
                                    to.map(|to| {
                                        Button::new((name, card_id as usize))
                                            .ghost()
                                            .xsmall()
                                            .icon(Icon::new(icon))
                                            .tooltip(format!("Move to {}", api::label(to)))
                                            .on_click(cx.listener(move |this, _, _, cx| {
                                                cx.stop_propagation();
                                                this.move_card(card_id, to, cx)
                                            }))
                                    })
                                };
                            v_flex()
                                .id(("card", card_id as usize))
                                .p_3()
                                .gap_1()
                                .rounded(radius)
                                .border_1()
                                .border_color(if picked { accent } else { border })
                                .bg(surface)
                                .cursor_pointer()
                                .on_click(cx.listener(move |this, _, window, cx| {
                                    this.open_card(card_id, window, cx)
                                }))
                                .on_drag(carried, |carried, _, _, cx| cx.new(|_| carried.clone()))
                                .child(div().text_sm().child(card.title.clone()))
                                .when(all, |tile| {
                                    // Whose card it is, as the browser's tag says it.
                                    let whose = card.project_name.clone().unwrap_or_default();
                                    tile.child(div().text_xs().text_color(muted).truncate().child(
                                        if whose.is_empty() {
                                            "All projects".to_owned()
                                        } else {
                                            whose
                                        },
                                    ))
                                })
                                .child(
                                    h_flex()
                                        .h(px(22.))
                                        .justify_between()
                                        .child(
                                            div()
                                                .text_xs()
                                                .text_color(muted)
                                                .child(card.key.clone()),
                                        )
                                        .when(picked, |line| {
                                            line.child(
                                                h_flex()
                                                    .gap_1()
                                                    .children(step("left", Lucide::ArrowLeft, left))
                                                    .children(step(
                                                        "right",
                                                        Lucide::ArrowRight,
                                                        right,
                                                    )),
                                            )
                                        }),
                                )
                        })),
                )
        });
        v_flex()
            .flex_1()
            .min_w_0()
            .h_full()
            .p_6()
            .gap_4()
            .child(
                h_flex()
                    .gap_3()
                    .child(div().text_xl().font_semibold().truncate().child(name))
                    .child(div().flex_1())
                    .child(div().w(px(260.)).child(Input::new(&self.new_card)))
                    .child(
                        Button::new("in-browser")
                            .outline()
                            .icon(Icon::new(Lucide::ExternalLink))
                            .label("Open in browser")
                            .on_click(
                                cx.listener(move |this, _, _, cx| this.in_browser(&in_browser, cx)),
                            ),
                    ),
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
                    .flex_1()
                    .min_h_0()
                    .gap_4()
                    .items_start()
                    .child(
                        h_flex()
                            .id("board")
                            .flex_1()
                            .min_w_0()
                            .h_full()
                            .gap_3()
                            .items_start()
                            .overflow_x_scroll()
                            .children(columns),
                    )
                    .children(panel),
            )
            .into_any_element()
    }
}

fn main() {
    gpui_kit::application().with_assets(Icons).run(move |cx| {
        gpui_kit::init(cx);
        look::apply(cx);
        let options = WindowOptions {
            titlebar: Some(TitlebarOptions {
                title: Some("ProjectBot".into()),
                ..Default::default()
            }),
            window_bounds: Some(WindowBounds::centered(None, size(px(1240.), px(800.)), cx)),
            window_min_size: Some(size(px(720.), px(480.))),
            ..Default::default()
        };
        // Closing the window ends the app, on every system.
        cx.on_window_closed(|cx, _| {
            if cx.windows().is_empty() {
                cx.quit();
            }
        })
        .detach();
        gpui_kit::open_window(options, cx, |window, cx| cx.new(|cx| Desk::new(window, cx)))
            .detach_and_log_err(cx);
    });
}
