use serde::Serialize;
use std::fs;
use std::path::Path;
#[cfg(desktop)]
use tauri_plugin_dialog::DialogExt;
use walkdir::WalkDir;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DiscoveredFile {
    name: String,
    relative_path: String,
    full_path: String,
    size: u64,
}

#[tauri::command]
async fn pick_folder(
    #[allow(unused_variables)] app: tauri::AppHandle,
    #[allow(unused_variables)] title: Option<String>,
) -> Result<Option<String>, String> {
    #[cfg(desktop)]
    {
        let mut builder = app.dialog().file();
        if let Some(t) = title {
            builder = builder.set_title(t);
        }
        let picked = builder.blocking_pick_folder();
        return Ok(picked.map(|p| p.to_string()));
    }
    #[cfg(not(desktop))]
    {
        Ok(None)
    }
}

#[tauri::command]
fn scan_directory_files(root_path: String) -> Result<Vec<DiscoveredFile>, String> {
    let root = Path::new(&root_path);
    if !root.exists() {
        return Err(format!("Path does not exist: {}", root_path));
    }
    if !root.is_dir() {
        return Err(format!("Path is not a directory: {}", root_path));
    }

    let allowed_exts = ["pdf", "csv", "ofx", "qfx", "qbo", "json"];
    let mut results: Vec<DiscoveredFile> = Vec::new();

    for entry in WalkDir::new(root).follow_links(true).into_iter().filter_map(|e| e.ok()) {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();

        if !allowed_exts.contains(&ext.as_str()) {
            continue;
        }

        let rel = path
            .strip_prefix(root)
            .unwrap_or(path)
            .to_string_lossy()
            .replace('\\', "/");

        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default()
            .to_string();

        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);

        results.push(DiscoveredFile {
            name,
            relative_path: rel,
            full_path: path.to_string_lossy().to_string(),
            size,
        });
    }

    Ok(results)
}

#[tauri::command]
fn read_file_bytes(full_path: String) -> Result<Vec<u8>, String> {
    fs::read(&full_path).map_err(|e| format!("Failed to read '{}': {}", full_path, e))
}

#[tauri::command]
fn read_text_file(full_path: String) -> Result<Option<String>, String> {
    let p = Path::new(&full_path);
    if !p.exists() {
        return Ok(None);
    }
    fs::read_to_string(p)
        .map(Some)
        .map_err(|e| format!("Failed to read '{}': {}", full_path, e))
}

#[tauri::command]
fn write_text_file(full_path: String, content: String) -> Result<(), String> {
    let p = Path::new(&full_path);
    if let Some(parent) = p.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create parent folder: {}", e))?;
        }
    }
    fs::write(p, content).map_err(|e| format!("Failed to write '{}': {}", full_path, e))
}

#[tauri::command]
fn ensure_dir(dir_path: String) -> Result<(), String> {
    fs::create_dir_all(&dir_path)
        .map_err(|e| format!("Failed to create directory '{}': {}", dir_path, e))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            pick_folder,
            scan_directory_files,
            read_file_bytes,
            read_text_file,
            write_text_file,
            ensure_dir
        ])
        .run(tauri::generate_context!())
        .expect("error while running Spending Explorer");
}
