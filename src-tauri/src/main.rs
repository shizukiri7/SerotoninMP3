#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
};

use base64::Engine as _;
use lofty::prelude::*;
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, LogicalSize, Manager, PhysicalSize, Size, State, WebviewWindow,
    WindowEvent,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_updater::UpdaterExt;
use walkdir::WalkDir;

const AUDIO_EXT: &[&str] = &["mp3", "flac", "wav", "ogg", "oga", "opus", "m4a", "aac"];

// ───────────────────────── состояние приложения ─────────────────────────

#[derive(Default)]
struct Watchers(Mutex<HashMap<String, RecommendedWatcher>>);

struct Flags {
    close_to_tray: AtomicBool,
}

#[derive(Default)]
struct MiniState(Mutex<Option<PhysicalSize<u32>>>);

#[derive(Serialize)]
struct TrackInfo {
    path: String,
    title: String,
    artist: String,
    album: String,
    duration: f64,
    size: u64,
}

// ───────────────────────── работа с файлами ─────────────────────────

fn is_audio(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| AUDIO_EXT.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn collect_audio(paths: &[String]) -> Vec<PathBuf> {
    let mut seen: HashSet<PathBuf> = HashSet::new();
    let mut out: Vec<PathBuf> = Vec::new();
    for p in paths {
        let path = PathBuf::from(p);
        if path.is_dir() {
            let mut files: Vec<PathBuf> = WalkDir::new(&path)
                .follow_links(false)
                .into_iter()
                .filter_map(|e| e.ok())
                .filter(|e| e.file_type().is_file() && is_audio(e.path()))
                .map(|e| e.into_path())
                .collect();
            files.sort();
            for f in files {
                if seen.insert(f.clone()) {
                    out.push(f);
                }
            }
        } else if path.is_file() && is_audio(&path) {
            if seen.insert(path.clone()) {
                out.push(path);
            }
        }
    }
    out
}

fn read_track(path: &Path) -> Option<TrackInfo> {
    let size = std::fs::metadata(path).ok()?.len();
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "Без названия".to_string());

    let mut title = stem;
    let mut artist = String::new();
    let mut album = String::new();
    let mut duration = 0.0_f64;

    if let Ok(tagged) = lofty::read_from_path(path) {
        duration = tagged.properties().duration().as_secs_f64();
        if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
            if let Some(t) = tag.title() {
                if !t.trim().is_empty() {
                    title = t.trim().to_string();
                }
            }
            if let Some(a) = tag.artist() {
                artist = a.trim().to_string();
            }
            if let Some(a) = tag.album() {
                album = a.trim().to_string();
            }
        }
    }

    Some(TrackInfo {
        path: path.to_string_lossy().to_string(),
        title,
        artist,
        album,
        duration,
        size,
    })
}

// ───────────────────────── команды: библиотека ─────────────────────────

/// Сканирует файлы и/или папки (рекурсивно) и возвращает метаданные треков.
#[tauri::command]
async fn scan_paths(paths: Vec<String>) -> Result<Vec<TrackInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        collect_audio(&paths)
            .iter()
            .filter_map(|p| read_track(p))
            .collect::<Vec<_>>()
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn path_exists(path: String) -> bool {
    Path::new(&path).exists()
}

#[tauri::command]
fn is_dir(path: String) -> bool {
    Path::new(&path).is_dir()
}

/// Читает файл целиком и отдаёт байты как бинарный ответ (для Web Audio без проблем с CORS).
#[tauri::command]
async fn read_audio(path: String) -> Result<tauri::ipc::Response, String> {
    let data = tauri::async_runtime::spawn_blocking(move || std::fs::read(path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(data))
}

fn folder_cover(path: &Path) -> Option<(String, Vec<u8>)> {
    let dir = path.parent()?;
    for name in ["cover", "folder", "front", "album", "albumart", "artwork"] {
        for ext in ["jpg", "jpeg", "png", "webp"] {
            let p = dir.join(format!("{}.{}", name, ext));
            if p.is_file() {
                if let Ok(data) = std::fs::read(&p) {
                    let mime = match ext {
                        "png" => "image/png",
                        "webp" => "image/webp",
                        _ => "image/jpeg",
                    };
                    return Some((mime.to_string(), data));
                }
            }
        }
    }
    None
}

/// Обложка трека: встроенная картинка, а если её нет — cover.jpg / folder.jpg рядом с файлом. Возвращает data-URL.
#[tauri::command]
async fn get_cover(path: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || -> Option<String> {
        if let Ok(tagged) = lofty::read_from_path(&path) {
            if let Some(pic) = tagged.tags().iter().find_map(|t| t.pictures().first()) {
                let mime = pic
                    .mime_type()
                    .map(|m| m.as_str().to_string())
                    .unwrap_or_else(|| "image/jpeg".to_string());
                let b64 = base64::engine::general_purpose::STANDARD.encode(pic.data());
                return Some(format!("data:{};base64,{}", mime, b64));
            }
        }
        let (mime, data) = folder_cover(Path::new(&path))?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(data);
        Some(format!("data:{};base64,{}", mime, b64))
    })
    .await
    .ok()
    .flatten()
}

/// Перемещает файлы в Корзину Windows. Возвращает список путей, которые не удалось удалить.
#[tauri::command]
fn trash_files(paths: Vec<String>) -> Vec<String> {
    let mut failed = Vec::new();
    for p in paths {
        if trash::delete(&p).is_err() {
            failed.push(p);
        }
    }
    failed
}

// ───────────────────────── команды: перенос файлов, теги, проводник ─────────────────────────

#[derive(Serialize)]
struct MoveRes {
    from: String,
    to: String,
    status: String, // ok | exists | error
}

/// Переносит файлы в подключённую папку: реальное перемещение на диске.
#[tauri::command]
async fn move_files(paths: Vec<String>, dest: String) -> Result<Vec<MoveRes>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dest_dir = PathBuf::from(&dest);
        let mut out: Vec<MoveRes> = Vec::new();
        for p in paths {
            let src = PathBuf::from(&p);
            let name = match src.file_name() {
                Some(n) => n.to_owned(),
                None => {
                    out.push(MoveRes { from: p, to: String::new(), status: "error".into() });
                    continue;
                }
            };
            let target = dest_dir.join(&name);
            let target_s = target.to_string_lossy().to_string();
            if !dest_dir.is_dir() {
                out.push(MoveRes { from: p, to: target_s, status: "error".into() });
                continue;
            }
            if target.exists() {
                out.push(MoveRes { from: p, to: target_s, status: "exists".into() });
                continue;
            }
            let mut ok = std::fs::rename(&src, &target).is_ok();
            if !ok {
                // другой диск: копируем и удаляем оригинал
                if std::fs::copy(&src, &target).is_ok() {
                    if std::fs::remove_file(&src).is_ok() {
                        ok = true;
                    } else {
                        let _ = std::fs::remove_file(&target);
                    }
                }
            }
            out.push(MoveRes {
                from: p,
                to: target_s,
                status: if ok { "ok".into() } else { "error".into() },
            });
        }
        out
    })
    .await
    .map_err(|e| e.to_string())
}

/// Записывает название / исполнителя / альбом прямо в файл.
#[tauri::command]
async fn write_tags(path: String, title: String, artist: String, album: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        use lofty::config::WriteOptions;
        use lofty::tag::{Tag, TagExt};
        let mut tagged = lofty::read_from_path(&path).map_err(|e| e.to_string())?;
        if tagged.primary_tag().is_none() {
            let tt = tagged.primary_tag_type();
            tagged.insert_tag(Tag::new(tt));
        }
        let tag = tagged
            .primary_tag_mut()
            .ok_or_else(|| "Не удалось создать тег".to_string())?;
        if title.trim().is_empty() { tag.remove_title(); } else { tag.set_title(title.trim().to_string()); }
        if artist.trim().is_empty() { tag.remove_artist(); } else { tag.set_artist(artist.trim().to_string()); }
        if album.trim().is_empty() { tag.remove_album(); } else { tag.set_album(album.trim().to_string()); }
        tag.save_to_path(&path, WriteOptions::default()).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn reveal_in_explorer(path: String) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("explorer")
            .raw_arg(format!("/select,\"{}\"", path))
            .spawn();
    }
    #[cfg(not(windows))]
    {
        let _ = path;
    }
}

// ───────────────────────── диалоги: картинки и текстовые файлы ─────────────────────────

#[tauri::command]
async fn pick_image(app: AppHandle) -> Option<String> {
    let f = app
        .dialog()
        .file()
        .add_filter("Изображения", &["png", "jpg", "jpeg", "webp", "gif", "bmp"])
        .blocking_pick_file()?;
    let path = f.into_path().ok()?;
    let data = std::fs::read(&path).ok()?;
    let ext = path.extension()?.to_string_lossy().to_lowercase();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        _ => "image/jpeg",
    };
    Some(format!(
        "data:{};base64,{}",
        mime,
        base64::engine::general_purpose::STANDARD.encode(data)
    ))
}

#[tauri::command]
async fn export_text(app: AppHandle, name: String, ext: String, content: String) -> Result<bool, String> {
    let picked = app
        .dialog()
        .file()
        .set_file_name(name)
        .add_filter("Файл", &[ext.as_str()])
        .blocking_save_file();
    match picked {
        Some(f) => {
            let p = f.into_path().map_err(|e| e.to_string())?;
            std::fs::write(p, content).map_err(|e| e.to_string())?;
            Ok(true)
        }
        None => Ok(false),
    }
}

#[tauri::command]
async fn import_text(app: AppHandle, exts: Vec<String>) -> Result<Option<String>, String> {
    let refs: Vec<&str> = exts.iter().map(|s| s.as_str()).collect();
    let picked = app
        .dialog()
        .file()
        .add_filter("Файл", &refs)
        .blocking_pick_file();
    match picked {
        Some(f) => {
            let p = f.into_path().map_err(|e| e.to_string())?;
            let bytes = std::fs::read(p).map_err(|e| e.to_string())?;
            Ok(Some(String::from_utf8_lossy(&bytes).to_string()))
        }
        None => Ok(None),
    }
}

// ───────────────────────── обновления ─────────────────────────

#[derive(Serialize)]
struct UpdateInfo {
    version: String,
    current: String,
    notes: String,
}

#[tauri::command]
fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

/// Проверяет, есть ли на GitHub Releases версия новее установленной.
#[tauri::command]
async fn check_update(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    match updater.check().await {
        Ok(Some(u)) => Ok(Some(UpdateInfo {
            version: u.version.clone(),
            current: u.current_version.clone(),
            notes: u.body.clone().unwrap_or_default(),
        })),
        Ok(None) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Скачивает обновление (с прогрессом), ставит поверх старой версии и перезапускает приложение.
#[tauri::command]
async fn install_update(app: AppHandle) -> Result<(), String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    let update = updater
        .check()
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Обновление не найдено".to_string())?;
    let handle = app.clone();
    let mut downloaded: u64 = 0;
    update
        .download_and_install(
            move |chunk, total| {
                downloaded += chunk as u64;
                let _ = handle.emit("update-progress", (downloaded, total));
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    app.restart();
}

// ───────────────────────── команды: хранилище ─────────────────────────

fn blob_path(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let safe: String = name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .collect();
    Ok(dir.join(format!("{}.json", safe)))
}

#[tauri::command]
fn load_blob(app: AppHandle, name: String) -> Result<Option<String>, String> {
    let path = blob_path(&app, &name)?;
    if !path.exists() {
        return Ok(None);
    }
    std::fs::read_to_string(path).map(Some).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_blob(app: AppHandle, name: String, data: String) -> Result<(), String> {
    let path = blob_path(&app, &name)?;
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, data).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

// ───────────────────────── команды: диалоги ─────────────────────────

#[tauri::command]
async fn pick_files(app: AppHandle) -> Vec<String> {
    app.dialog()
        .file()
        .add_filter("Аудио", AUDIO_EXT)
        .blocking_pick_files()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|f| f.into_path().ok())
        .map(|p| p.to_string_lossy().to_string())
        .collect()
}

#[tauri::command]
async fn pick_folder(app: AppHandle) -> Option<String> {
    app.dialog()
        .file()
        .blocking_pick_folder()
        .and_then(|f| f.into_path().ok())
        .map(|p| p.to_string_lossy().to_string())
}

// ───────────────────────── команды: слежение за папками ─────────────────────────

#[tauri::command]
fn watch_folder(app: AppHandle, state: State<Watchers>, path: String) -> Result<(), String> {
    let mut map = state.0.lock().map_err(|e| e.to_string())?;
    if map.contains_key(&path) {
        return Ok(());
    }
    if !Path::new(&path).is_dir() {
        return Err("Папка недоступна".into());
    }
    let handle = app.clone();
    let tag = path.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(ev) = res {
            match ev.kind {
                EventKind::Create(_) | EventKind::Remove(_) | EventKind::Modify(_) => {
                    let _ = handle.emit("folder-changed", tag.clone());
                }
                _ => {}
            }
        }
    })
    .map_err(|e| e.to_string())?;
    watcher
        .watch(Path::new(&path), RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;
    map.insert(path, watcher);
    Ok(())
}

#[tauri::command]
fn unwatch_folder(state: State<Watchers>, path: String) {
    if let Ok(mut map) = state.0.lock() {
        map.remove(&path);
    }
}

// ───────────────────────── команды: горячие клавиши ─────────────────────────

/// Регистрирует глобальные сочетания. Возвращает действия, для которых регистрация не удалась.
#[tauri::command]
fn set_hotkeys(app: AppHandle, map: HashMap<String, String>) -> Vec<String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let mut failed = Vec::new();
    for (action, combo) in map {
        if combo.trim().is_empty() {
            continue;
        }
        let act = action.clone();
        let res = gs.on_shortcut(combo.as_str(), move |app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                let _ = app.emit("hotkey", act.clone());
            }
        });
        if res.is_err() {
            failed.push(action);
        }
    }
    failed
}

// ───────────────────────── команды: окно ─────────────────────────

#[tauri::command]
fn win_minimize(w: WebviewWindow) {
    let _ = w.minimize();
}

#[tauri::command]
fn win_toggle_max(w: WebviewWindow) {
    if w.is_maximized().unwrap_or(false) {
        let _ = w.unmaximize();
    } else {
        let _ = w.maximize();
    }
}

#[tauri::command]
fn win_close(w: WebviewWindow) {
    let _ = w.close();
}

#[tauri::command]
fn win_toggle_visible(w: WebviewWindow) {
    if w.is_visible().unwrap_or(true) && !w.is_minimized().unwrap_or(false) {
        let _ = w.hide();
    } else {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

#[tauri::command]
fn set_close_to_tray(flags: State<Flags>, value: bool) {
    flags.close_to_tray.store(value, Ordering::Relaxed);
}

#[tauri::command]
fn set_mini(w: WebviewWindow, mini_state: State<MiniState>, mini: bool) {
    let mut saved = match mini_state.0.lock() {
        Ok(s) => s,
        Err(_) => return,
    };
    if mini {
        if w.is_maximized().unwrap_or(false) {
            let _ = w.unmaximize();
        }
        if saved.is_none() {
            *saved = w.inner_size().ok();
        }
        let _ = w.set_min_size(Some(Size::Logical(LogicalSize::new(380.0, 128.0))));
        let _ = w.set_size(Size::Logical(LogicalSize::new(420.0, 136.0)));
        let _ = w.set_resizable(false);
        let _ = w.set_always_on_top(true);
    } else {
        let _ = w.set_always_on_top(false);
        let _ = w.set_resizable(true);
        let _ = w.set_min_size(Some(Size::Logical(LogicalSize::new(1000.0, 660.0))));
        match saved.take() {
            Some(prev) => {
                let _ = w.set_size(Size::Physical(prev));
            }
            None => {
                let _ = w.set_size(Size::Logical(LogicalSize::new(1320.0, 840.0)));
            }
        }
    }
}

// ───────────────────────── трей ─────────────────────────

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Показать окно", true, None::<&str>)?;
    let play = MenuItem::with_id(app, "playpause", "Играть / пауза", true, None::<&str>)?;
    let prev = MenuItem::with_id(app, "prev", "Предыдущий трек", true, None::<&str>)?;
    let next = MenuItem::with_id(app, "next", "Следующий трек", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Выйти", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &play, &prev, &next, &quit])?;

    let mut builder = TrayIconBuilder::with_id("main")
        .tooltip("SerotoninMP3")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main(app),
            "quit" => app.exit(0),
            other => {
                let _ = app.emit("tray-action", other.to_string());
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

// ───────────────────────── запуск ─────────────────────────

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Watchers::default())
        .manage(MiniState::default())
        .manage(Flags {
            close_to_tray: AtomicBool::new(false),
        })
        .setup(|app| {
            build_tray(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let flags = window.state::<Flags>();
                if flags.close_to_tray.load(Ordering::Relaxed) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            scan_paths,
            path_exists,
            is_dir,
            read_audio,
            get_cover,
            trash_files,
            app_version,
            check_update,
            install_update,
            move_files,
            write_tags,
            reveal_in_explorer,
            pick_image,
            export_text,
            import_text,
            load_blob,
            save_blob,
            pick_files,
            pick_folder,
            watch_folder,
            unwatch_folder,
            set_hotkeys,
            win_minimize,
            win_toggle_max,
            win_close,
            win_toggle_visible,
            set_close_to_tray,
            set_mini
        ])
        .run(tauri::generate_context!())
        .expect("Ошибка запуска SerotoninMP3");
}
