mod host;
mod local;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    env, fs,
    io::Read,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LinkPreview {
    kind: String,
    title: String,
    subtitle: String,
    mime_type: Option<String>,
    data: Option<Vec<u8>>,
    lines: Option<Vec<String>>,
    entries: Option<Vec<String>>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct AppConfig {
    terminal: TerminalConfig,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalConfig {
    font_size: u16,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CharacterDefinitions {
    config_dir: String,
    characters_dir: String,
    characters: Vec<CharacterDefinition>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CharacterDefinition {
    id: String,
    name: Option<String>,
    primary: Option<String>,
    terminal_background: Option<String>,
    load_error: Option<String>,
    icon_path: Option<String>,
    idle_path: Option<String>,
    needs_you_path: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct CharacterDefinitionFile {
    id: Option<String>,
    name: Option<String>,
    primary: Option<String>,
    terminal_background: Option<String>,
}

struct BuiltInCharacter {
    id: &'static str,
    name: &'static str,
    primary: &'static str,
    terminal_background: &'static str,
    icon_file: &'static str,
    idle_file: &'static str,
    needs_you_file: &'static str,
}

const MIN_TERMINAL_FONT_SIZE: u16 = 10;
const MAX_TERMINAL_FONT_SIZE: u16 = 32;
const DEFAULT_CHARACTER_ICON_FILE: &str = "icon_32x32.png";
const DEFAULT_CHARACTER_IDLE_FILE: &str = "idle_32x32_6f.png";
const DEFAULT_CHARACTER_NEEDS_YOU_FILE: &str = "needs_you_32x32_8f.png";
const LOAD_FAILED_CHARACTER_DIR: &str = "_load_failed";
const LOAD_FAILED_CHARACTER_ID: &str = "void";
const LOAD_FAILED_CHARACTER_NAME: &str = "Void";
const LOAD_FAILED_CHARACTER_PRIMARY: &str = "#60D9F5";
const LOAD_FAILED_CHARACTER_BACKGROUND: &str = "#102027";
const BUILT_IN_CHARACTERS: [BuiltInCharacter; 8] = [
    BuiltInCharacter {
        id: "mugi",
        name: "Mugi",
        primary: "#D9F28B",
        terminal_background: "#1D2015",
        icon_file: DEFAULT_CHARACTER_ICON_FILE,
        idle_file: DEFAULT_CHARACTER_IDLE_FILE,
        needs_you_file: DEFAULT_CHARACTER_NEEDS_YOU_FILE,
    },
    BuiltInCharacter {
        id: "rune",
        name: "Rune",
        primary: "#9EE7FF",
        terminal_background: "#181D1F",
        icon_file: DEFAULT_CHARACTER_ICON_FILE,
        idle_file: DEFAULT_CHARACTER_IDLE_FILE,
        needs_you_file: DEFAULT_CHARACTER_NEEDS_YOU_FILE,
    },
    BuiltInCharacter {
        id: "kiku",
        name: "Kiku",
        primary: "#FFB4D6",
        terminal_background: "#2A2024",
        icon_file: DEFAULT_CHARACTER_ICON_FILE,
        idle_file: DEFAULT_CHARACTER_IDLE_FILE,
        needs_you_file: DEFAULT_CHARACTER_NEEDS_YOU_FILE,
    },
    BuiltInCharacter {
        id: "sora",
        name: "Sora",
        primary: "#FFC979",
        terminal_background: "#2A2116",
        icon_file: DEFAULT_CHARACTER_ICON_FILE,
        idle_file: DEFAULT_CHARACTER_IDLE_FILE,
        needs_you_file: DEFAULT_CHARACTER_NEEDS_YOU_FILE,
    },
    BuiltInCharacter {
        id: "nagi",
        name: "Nagi",
        primary: "#BCA7FF",
        terminal_background: "#211E2A",
        icon_file: DEFAULT_CHARACTER_ICON_FILE,
        idle_file: DEFAULT_CHARACTER_IDLE_FILE,
        needs_you_file: DEFAULT_CHARACTER_NEEDS_YOU_FILE,
    },
    BuiltInCharacter {
        id: "yuzu",
        name: "Yuzu",
        primary: "#FFE066",
        terminal_background: "#2A2816",
        icon_file: DEFAULT_CHARACTER_ICON_FILE,
        idle_file: DEFAULT_CHARACTER_IDLE_FILE,
        needs_you_file: DEFAULT_CHARACTER_NEEDS_YOU_FILE,
    },
    BuiltInCharacter {
        id: "haru",
        name: "Haru",
        primary: "#98F5C4",
        terminal_background: "#16221B",
        icon_file: DEFAULT_CHARACTER_ICON_FILE,
        idle_file: DEFAULT_CHARACTER_IDLE_FILE,
        needs_you_file: DEFAULT_CHARACTER_NEEDS_YOU_FILE,
    },
    BuiltInCharacter {
        id: "kiri",
        name: "Kiri",
        primary: "#D49BFF",
        terminal_background: "#211827",
        icon_file: DEFAULT_CHARACTER_ICON_FILE,
        idle_file: DEFAULT_CHARACTER_IDLE_FILE,
        needs_you_file: DEFAULT_CHARACTER_NEEDS_YOU_FILE,
    },
];

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            terminal: TerminalConfig { font_size: 18 },
        }
    }
}

#[tauri::command]
fn get_app_config(app: AppHandle) -> Result<AppConfig, String> {
    read_app_config(&app)
}

#[tauri::command]
fn update_terminal_font_size(app: AppHandle, font_size: u16) -> Result<AppConfig, String> {
    let font_size = font_size.clamp(MIN_TERMINAL_FONT_SIZE, MAX_TERMINAL_FONT_SIZE);
    let mut config = read_app_config(&app)?;
    config.terminal.font_size = font_size;
    let config_path = app_config_path(&app)?;
    write_default_app_config(&config_path, &config)?;
    Ok(config)
}

#[tauri::command]
fn get_character_definitions(app: AppHandle) -> Result<CharacterDefinitions, String> {
    let config_dir = app_config_dir(&app)?;
    let characters_dir = config_dir.join("characters");
    fs::create_dir_all(&characters_dir).map_err(|error| error.to_string())?;

    let mut characters = Vec::new();
    let mut seen_ids = HashSet::new();
    let mut failed_definition_index = 1;
    let load_failed_definition = ensure_load_failed_character_definition(&characters_dir)?;

    for character in BUILT_IN_CHARACTERS {
        let character_dir = characters_dir.join(character.id);
        fs::create_dir_all(&character_dir).map_err(|error| error.to_string())?;
        ensure_default_character_definition(&character_dir, &character)?;

        if let Some(definition) = read_character_definition(
            &character_dir,
            character.id,
            character.icon_file,
            character.idle_file,
            character.needs_you_file,
            false,
        ) {
            seen_ids.insert(definition.id.clone());
            characters.push(definition);
        }
    }

    for entry in fs::read_dir(&characters_dir).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let character_dir = entry.path();

        if !character_dir.is_dir() {
            continue;
        }

        let folder_id = match character_dir.file_name().and_then(|name| name.to_str()) {
            Some(folder_id) => folder_id,
            None => continue,
        };

        if folder_id == LOAD_FAILED_CHARACTER_DIR {
            continue;
        }

        if BUILT_IN_CHARACTERS
            .iter()
            .any(|character| character.id == folder_id)
        {
            continue;
        }

        if let Some(definition) = read_character_definition(
            &character_dir,
            folder_id,
            DEFAULT_CHARACTER_ICON_FILE,
            DEFAULT_CHARACTER_IDLE_FILE,
            DEFAULT_CHARACTER_NEEDS_YOU_FILE,
            true,
        ) {
            if seen_ids.insert(definition.id.clone()) {
                characters.push(definition);
            }
        } else {
            loop {
                let definition = create_load_failed_character_definition(
                    folder_id,
                    failed_definition_index,
                    &load_failed_definition,
                );
                failed_definition_index += 1;

                if seen_ids.insert(definition.id.clone()) {
                    characters.push(definition);
                    break;
                }
            }
        }
    }

    Ok(CharacterDefinitions {
        config_dir: config_dir.to_string_lossy().into_owned(),
        characters_dir: characters_dir.to_string_lossy().into_owned(),
        characters,
    })
}

#[tauri::command]
fn stage_dropped_file(app: AppHandle, file_name: String, data: Vec<u8>) -> Result<String, String> {
    let drops_dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("dropped-files");
    fs::create_dir_all(&drops_dir).map_err(|error| error.to_string())?;

    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_millis();
    let file_path = drops_dir.join(format!("{timestamp}-{}", sanitize_file_name(&file_name)));

    fs::write(&file_path, data).map_err(|error| error.to_string())?;
    Ok(file_path.to_string_lossy().into_owned())
}

#[tauri::command]
fn get_link_preview(path: String) -> Result<LinkPreview, String> {
    let path = PathBuf::from(path);
    let home_dir = env::var("HOME")
        .map(PathBuf::from)
        .map_err(|_| "home directory unavailable".to_string())?;
    let home_dir = home_dir
        .canonicalize()
        .map_err(|error| format!("failed to resolve home directory: {error}"))?;
    let canonical_path = path
        .canonicalize()
        .map_err(|error| format!("failed to resolve path: {error}"))?;

    if !canonical_path.starts_with(&home_dir) {
        return Err("path is outside the home directory".to_string());
    }

    let metadata = fs::metadata(&canonical_path).map_err(|error| error.to_string())?;
    let title = canonical_path
        .file_name()
        .and_then(|name| name.to_str())
        .map_or_else(
            || canonical_path.to_string_lossy().to_string(),
            String::from,
        );

    if metadata.is_dir() {
        let entries = read_preview_directory_entries(&canonical_path)?;

        return Ok(LinkPreview {
            kind: "directory".to_string(),
            title,
            subtitle: canonical_path.to_string_lossy().to_string(),
            mime_type: None,
            data: None,
            lines: None,
            entries: Some(entries),
        });
    }

    let extension = canonical_path
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    if let Some(mime_type) = image_mime_type(&extension) {
        let data = fs::read(&canonical_path).map_err(|error| error.to_string())?;

        if data.len() > 5 * 1024 * 1024 {
            return Ok(unknown_file_preview(title, &canonical_path, metadata.len()));
        }

        return Ok(LinkPreview {
            kind: "image".to_string(),
            title,
            subtitle: format_file_size(metadata.len()),
            mime_type: Some(mime_type.to_string()),
            data: Some(data),
            lines: None,
            entries: None,
        });
    }

    if is_text_preview_extension(&extension) {
        let text = read_preview_text(&canonical_path)?;

        return Ok(LinkPreview {
            kind: "text".to_string(),
            title,
            subtitle: format_file_size(metadata.len()),
            mime_type: None,
            data: None,
            lines: Some(text),
            entries: None,
        });
    }

    Ok(unknown_file_preview(title, &canonical_path, metadata.len()))
}

fn read_preview_directory_entries(path: &Path) -> Result<Vec<String>, String> {
    let mut entries = Vec::new();

    for entry in fs::read_dir(path)
        .map_err(|error| error.to_string())?
        .take(8)
    {
        let entry = entry.map_err(|error| error.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        let suffix = if entry.path().is_dir() { "/" } else { "" };
        entries.push(format!("{name}{suffix}"));
    }

    Ok(entries)
}

fn read_preview_text(path: &Path) -> Result<Vec<String>, String> {
    let mut file = fs::File::open(path).map_err(|error| error.to_string())?;
    let mut buffer = Vec::new();
    std::io::Read::by_ref(&mut file)
        .take(64 * 1024)
        .read_to_end(&mut buffer)
        .map_err(|error| error.to_string())?;
    let text = String::from_utf8_lossy(&buffer);

    Ok(text.lines().take(8).map(|line| line.to_string()).collect())
}

fn image_mime_type(extension: &str) -> Option<&'static str> {
    match extension {
        "gif" => Some("image/gif"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "png" => Some("image/png"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

fn is_text_preview_extension(extension: &str) -> bool {
    matches!(
        extension,
        "css"
            | "csv"
            | "json"
            | "log"
            | "md"
            | "rs"
            | "sh"
            | "toml"
            | "ts"
            | "tsx"
            | "txt"
            | "yaml"
            | "yml"
    )
}

fn unknown_file_preview(title: String, path: &Path, size: u64) -> LinkPreview {
    LinkPreview {
        kind: "unknown".to_string(),
        title,
        subtitle: format!("{} · {}", path.to_string_lossy(), format_file_size(size)),
        mime_type: None,
        data: None,
        lines: None,
        entries: None,
    }
}

fn format_file_size(size: u64) -> String {
    if size < 1024 {
        return format!("{size} B");
    }

    if size < 1024 * 1024 {
        return format!("{:.1} KB", size as f64 / 1024.0);
    }

    format!("{:.1} MB", size as f64 / 1024.0 / 1024.0)
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .menu(|app| {
            use tauri::menu::{Menu, MenuItem, MenuItemKind};
            let menu = Menu::default(app)?;
            if let Some(MenuItemKind::Submenu(sub)) = menu.items()?.first() {
                let item =
                    MenuItem::with_id(app, "connection", "接続設定…", true, Some("CmdOrCtrl+,"))?;
                sub.insert(&item, 2)?;
            }
            Ok(menu)
        })
        .on_menu_event(|app, event| {
            if event.id().as_ref() == "connection" {
                use tauri::Emitter;
                let _ = app.emit("connection-settings", ());
            }
        })
        .manage(host::TerminalState::default())
        .invoke_handler(tauri::generate_handler![
            get_app_config,
            update_terminal_font_size,
            get_character_definitions,
            stage_dropped_file,
            host::create_session,
            host::write_to_session,
            host::resize_session,
            host::close_session,
            host::connect_host,
            host::workspace,
            get_link_preview
        ])
        .build(tauri::generate_context!())
        .expect("error while building Tauri application")
        .run(|_, event| match event {
            tauri::RunEvent::Exit => local::shutdown(),
            tauri::RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::Destroyed,
                ..
            } if label == "main" => local::shutdown(),
            _ => {}
        });
}

fn sanitize_file_name(file_name: &str) -> String {
    let file_path = PathBuf::from(file_name);
    let base_name = file_path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("dropped-file");
    let sanitized = base_name
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || matches!(character, '.' | '-' | '_') {
                character
            } else {
                '_'
            }
        })
        .collect::<String>()
        .trim_matches('.')
        .to_string();

    if sanitized.is_empty() {
        "dropped-file".to_string()
    } else {
        sanitized
    }
}

fn app_config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|error| error.to_string())?;
    fs::create_dir_all(&config_dir).map_err(|error| error.to_string())?;
    Ok(config_dir)
}

fn app_config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let config_dir = app_config_dir(app)?;
    Ok(config_dir.join("config.json"))
}

fn existing_image_path(path: PathBuf) -> Option<String> {
    if path.is_file() {
        Some(path.to_string_lossy().into_owned())
    } else {
        None
    }
}

fn ensure_default_character_definition(
    character_dir: &PathBuf,
    character: &BuiltInCharacter,
) -> Result<(), String> {
    let definition_path = character_dir.join("character.json");

    if definition_path.exists() {
        return Ok(());
    }

    let definition = CharacterDefinitionFile {
        id: Some(character.id.to_string()),
        name: Some(character.name.to_string()),
        primary: Some(character.primary.to_string()),
        terminal_background: Some(character.terminal_background.to_string()),
    };
    let definition_text =
        serde_json::to_string_pretty(&definition).map_err(|error| error.to_string())?;
    fs::write(definition_path, format!("{definition_text}\n")).map_err(|error| error.to_string())
}

fn ensure_load_failed_character_definition(
    characters_dir: &PathBuf,
) -> Result<CharacterDefinitionFile, String> {
    let character_dir = characters_dir.join(LOAD_FAILED_CHARACTER_DIR);
    fs::create_dir_all(&character_dir).map_err(|error| error.to_string())?;

    let definition_path = character_dir.join("character.json");
    if !definition_path.exists() {
        let definition = CharacterDefinitionFile {
            id: Some(LOAD_FAILED_CHARACTER_ID.to_string()),
            name: Some(LOAD_FAILED_CHARACTER_NAME.to_string()),
            primary: Some(LOAD_FAILED_CHARACTER_PRIMARY.to_string()),
            terminal_background: Some(LOAD_FAILED_CHARACTER_BACKGROUND.to_string()),
        };
        write_character_definition_file(&definition_path, &definition)?;
    } else if let Some(definition) = read_character_definition_file(&definition_path) {
        if is_legacy_load_failed_definition(&definition) {
            let definition = CharacterDefinitionFile {
                id: Some(LOAD_FAILED_CHARACTER_ID.to_string()),
                name: Some(LOAD_FAILED_CHARACTER_NAME.to_string()),
                primary: Some(LOAD_FAILED_CHARACTER_PRIMARY.to_string()),
                terminal_background: Some(LOAD_FAILED_CHARACTER_BACKGROUND.to_string()),
            };
            write_character_definition_file(&definition_path, &definition)?;
        }
    }

    Ok(
        read_character_definition_file(&definition_path).unwrap_or(CharacterDefinitionFile {
            id: Some(LOAD_FAILED_CHARACTER_ID.to_string()),
            name: Some(LOAD_FAILED_CHARACTER_NAME.to_string()),
            primary: Some(LOAD_FAILED_CHARACTER_PRIMARY.to_string()),
            terminal_background: Some(LOAD_FAILED_CHARACTER_BACKGROUND.to_string()),
        }),
    )
}

fn write_character_definition_file(
    path: &PathBuf,
    definition: &CharacterDefinitionFile,
) -> Result<(), String> {
    let definition_text =
        serde_json::to_string_pretty(definition).map_err(|error| error.to_string())?;
    fs::write(path, format!("{definition_text}\n")).map_err(|error| error.to_string())
}

fn is_legacy_load_failed_definition(definition: &CharacterDefinitionFile) -> bool {
    definition.id.as_deref() == Some("load-failed")
        && definition.name.as_deref() == Some("Load Failed")
        && definition.primary.as_deref() == Some("#FF6B6B")
        && definition.terminal_background.as_deref() == Some("#281316")
}

fn create_load_failed_character_definition(
    folder_id: &str,
    index: usize,
    load_failed_definition: &CharacterDefinitionFile,
) -> CharacterDefinition {
    let fallback_id = clean_optional_string(&load_failed_definition.id)
        .filter(|id| is_valid_character_id(id))
        .unwrap_or_else(|| LOAD_FAILED_CHARACTER_ID.to_string());
    let suffix = alphabetic_suffix(index);
    let id = format!("{fallback_id}-{}", suffix.to_ascii_lowercase());
    let name = clean_optional_string(&load_failed_definition.name)
        .unwrap_or_else(|| LOAD_FAILED_CHARACTER_NAME.to_string());

    CharacterDefinition {
        id,
        name: Some(format!("{name} {suffix}")),
        primary: clean_hex_color(&load_failed_definition.primary)
            .or_else(|| Some(LOAD_FAILED_CHARACTER_PRIMARY.to_string())),
        terminal_background: clean_hex_color(&load_failed_definition.terminal_background)
            .or_else(|| Some(LOAD_FAILED_CHARACTER_BACKGROUND.to_string())),
        load_error: Some(format!("Failed to load character folder: {folder_id}")),
        icon_path: None,
        idle_path: None,
        needs_you_path: None,
    }
}

fn alphabetic_suffix(index: usize) -> String {
    let mut index = index.max(1);
    let mut suffix = String::new();

    while index > 0 {
        index -= 1;
        let character = (b'A' + (index % 26) as u8) as char;
        suffix.insert(0, character);
        index /= 26;
    }

    suffix
}

fn read_character_definition(
    character_dir: &PathBuf,
    fallback_id: &str,
    icon_file: &str,
    idle_file: &str,
    needs_you_file: &str,
    allow_metadata_id: bool,
) -> Option<CharacterDefinition> {
    let metadata = read_character_definition_file(&character_dir.join("character.json"));

    if allow_metadata_id && metadata.is_none() {
        return None;
    }

    let metadata_id = if allow_metadata_id {
        metadata
            .as_ref()
            .and_then(|metadata| metadata.id.as_deref())
            .filter(|id| is_valid_character_id(id))
    } else {
        None
    };
    let id = metadata_id
        .or_else(|| is_valid_character_id(fallback_id).then_some(fallback_id))?
        .to_string();

    Some(CharacterDefinition {
        id,
        name: metadata
            .as_ref()
            .and_then(|metadata| clean_optional_string(&metadata.name)),
        primary: metadata
            .as_ref()
            .and_then(|metadata| clean_hex_color(&metadata.primary)),
        terminal_background: metadata
            .as_ref()
            .and_then(|metadata| clean_hex_color(&metadata.terminal_background)),
        load_error: None,
        icon_path: existing_image_path(character_dir.join(icon_file)),
        idle_path: existing_image_path(character_dir.join(idle_file)),
        needs_you_path: existing_image_path(character_dir.join(needs_you_file)),
    })
}

fn read_character_definition_file(path: &PathBuf) -> Option<CharacterDefinitionFile> {
    let text = fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

fn clean_optional_string(value: &Option<String>) -> Option<String> {
    let value = value.as_ref()?.trim();

    if value.is_empty() {
        None
    } else {
        Some(value.to_string())
    }
}

fn clean_hex_color(value: &Option<String>) -> Option<String> {
    let value = value.as_ref()?.trim();

    if is_hex_color(value) {
        Some(value.to_string())
    } else {
        None
    }
}

fn is_hex_color(value: &str) -> bool {
    value.len() == 7
        && value.starts_with('#')
        && value
            .chars()
            .skip(1)
            .all(|character| character.is_ascii_hexdigit())
}

fn is_valid_character_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 32
        && id.chars().all(|character| {
            character.is_ascii_lowercase()
                || character.is_ascii_digit()
                || character == '-'
                || character == '_'
        })
}

fn write_default_app_config(config_path: &PathBuf, config: &AppConfig) -> Result<(), String> {
    let config_text = serde_json::to_string_pretty(config).map_err(|error| error.to_string())?;
    fs::write(config_path, format!("{config_text}\n")).map_err(|error| error.to_string())
}

fn read_app_config(app: &AppHandle) -> Result<AppConfig, String> {
    let config_path = app_config_path(app)?;

    if !config_path.exists() {
        let config = AppConfig::default();
        write_default_app_config(&config_path, &config)?;
        return Ok(config);
    }

    let config_text = fs::read_to_string(&config_path).map_err(|error| error.to_string())?;
    serde_json::from_str(&config_text).map_err(|error| {
        format!(
            "failed to parse config at {}: {}",
            config_path.display(),
            error
        )
    })
}
