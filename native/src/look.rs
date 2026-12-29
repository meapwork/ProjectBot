//! How the app looks: the same tokens as the app in the browser.
//!
//! Nothing is decided here. `build.rs` reads `client/src/styles.css` and writes the tokens below, and
//! this lays them over the Kit's theme, so that every button, field and list takes them.

use gpui_kit::component::{ActiveTheme, Theme, ThemeTokens};
use gpui_kit::{App, Hsla, px, rgb};

include!(concat!(env!("OUT_DIR"), "/tokens.rs"));

fn hex(value: u32) -> Hsla {
    rgb(value).into()
}

/// The tokens for the system's light or dark setting.
pub fn tokens(cx: &App) -> &'static Tokens {
    if cx.theme().is_dark() { &DARK } else { &LIGHT }
}

/// Follows the system's light or dark setting, then lays our tokens over the Kit's colours.
pub fn apply(cx: &mut App) {
    Theme::sync_system_appearance(None, cx);
    let t = tokens(cx);
    let theme = Theme::global_mut(cx);
    theme.radius = px(RADIUS);
    theme.radius_lg = px(RADIUS_LG);
    theme.shadow = false;
    let c = &mut theme.colors;
    c.background = hex(t.bg);
    c.foreground = hex(t.text);
    c.border = hex(t.border);
    c.muted = hex(t.surface_2);
    c.muted_foreground = hex(t.text_2);
    c.secondary = hex(t.surface_2);
    c.secondary_foreground = hex(t.text);
    c.primary = hex(t.accent);
    c.primary_foreground = hex(t.accent_text);
    c.button_primary = hex(t.inverse);
    c.button_primary_hover = hex(t.inverse_hover);
    c.button_primary_active = hex(t.inverse_hover);
    c.button_primary_foreground = hex(t.on_inverse);
    c.accent = hex(t.accent_soft);
    c.accent_foreground = hex(t.text);
    c.list_hover = hex(t.surface_2);
    c.list_active = hex(t.accent_soft);
    c.sidebar = hex(t.bg);
    c.sidebar_foreground = hex(t.text);
    c.sidebar_border = hex(t.border);
    c.ring = hex(t.accent);
    c.link = hex(t.accent);
    c.danger = hex(t.danger);
    c.warning = hex(t.warn);
    c.drop_target = hex(t.accent).opacity(0.12);
    // The components read their colours from here, worked out from the ones above.
    theme.tokens = ThemeTokens::from(theme.colors);
}
