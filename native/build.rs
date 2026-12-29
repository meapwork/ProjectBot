//! Takes the design tokens from the web app's own file, so that both faces of ProjectBot look alike.
//!
//! `client/src/styles.css` is the one place a colour or a corner is decided (`DESIGN.md`). This
//! reads its light and dark tokens and writes them as Rust for `src/look.rs`. A token that is
//! renamed or removed there stops this build, which is the point: the two cannot drift apart.

use std::collections::HashMap;
use std::fmt::Write as _;
use std::path::Path;
use std::{env, fs};

const STYLES: &str = "../client/src/styles.css";

/// The colours the native app uses, by the names they have in the stylesheet.
const COLOURS: [&str; 13] = [
    "bg",
    "surface-2",
    "border",
    "text",
    "text-2",
    "accent",
    "accent-text",
    "accent-soft",
    "danger",
    "warn",
    // The main button: dark on light, light on dark.
    "inverse",
    "inverse-hover",
    "on-inverse",
];

/// Lengths in px. They are the same in light and dark.
const SIZES: [&str; 3] = ["radius", "radius-nav", "radius-lg"];

fn main() {
    println!("cargo:rerun-if-changed={STYLES}");
    println!("cargo:rerun-if-changed=build.rs");
    let css = fs::read_to_string(STYLES)
        .unwrap_or_else(|why| panic!("{STYLES} is where the design tokens live: {why}"));
    let light = block(&css, ":root {");
    let dark = block(&css, ":root[data-theme='dark'] {");

    let mut out = String::from("// Written by build.rs from client/src/styles.css. Do not edit.\n");
    out.push_str("pub struct Tokens {\n");
    for name in COLOURS {
        writeln!(out, "    pub {}: u32,", field(name)).unwrap();
    }
    out.push_str("}\n");
    for (theme, tokens) in [("LIGHT", &light), ("DARK", &dark)] {
        writeln!(out, "pub const {theme}: Tokens = Tokens {{").unwrap();
        for name in COLOURS {
            // The dark block names only what differs from light.
            let value = tokens.get(name).or_else(|| light.get(name));
            let value = value.unwrap_or_else(|| panic!("--{name} is not in {STYLES}"));
            writeln!(out, "    {}: 0x{:06x},", field(name), colour(name, value)).unwrap();
        }
        out.push_str("};\n");
    }
    for name in SIZES {
        let value = light
            .get(name)
            .unwrap_or_else(|| panic!("--{name} is not in {STYLES}"));
        let px: f32 = value
            .strip_suffix("px")
            .and_then(|n| n.parse().ok())
            .unwrap_or_else(|| panic!("--{name} is {value}, not a length in px"));
        writeln!(
            out,
            "pub const {}: f32 = {px:?};",
            field(name).to_uppercase()
        )
        .unwrap();
    }
    let to = Path::new(&env::var("OUT_DIR").unwrap()).join("tokens.rs");
    fs::write(to, out).unwrap();
}

fn field(name: &str) -> String {
    name.replace('-', "_")
}

/// The `--name: value;` lines of the block that opens with `start` at the beginning of a line.
fn block<'a>(css: &'a str, start: &str) -> HashMap<&'a str, &'a str> {
    let mut found = HashMap::new();
    let mut lines = css.lines().skip_while(|line| *line != start).skip(1);
    for line in lines.by_ref() {
        if line.starts_with('}') {
            return found;
        }
        let Some(rest) = line.trim_start().strip_prefix("--") else {
            continue;
        };
        let Some((name, value)) = rest.split_once(':') else {
            continue;
        };
        let value = value.split(';').next().unwrap_or("").trim();
        found.insert(name.trim(), value);
    }
    panic!("{STYLES} has no block that starts with `{start}`");
}

fn colour(name: &str, value: &str) -> u32 {
    let hex = value.strip_prefix('#').unwrap_or("");
    let full = match hex.len() {
        6 => hex.to_owned(),
        3 => hex.chars().flat_map(|c| [c, c]).collect(),
        _ => String::new(),
    };
    u32::from_str_radix(&full, 16)
        .unwrap_or_else(|_| panic!("--{name} is {value}, not a plain hex colour"))
}
