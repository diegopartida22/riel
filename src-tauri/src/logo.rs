//! El logo de un proyecto: de un archivo de imagen a una data URL pequeña.
//!
//! Lo hace Rust y no el webview porque lo que se elige es una ruta del disco, y el webview no
//! lee archivos. La imagen se reduce con `sips`, que ya está en cualquier macOS y entiende
//! `.icns`: así no entra ninguna dependencia de imagen por sesenta y cuatro píxeles.

use std::path::Path;

/// El tope de lo que se guarda. Un PNG de 64 px pesa unos pocos KB; lo que pase de aquí no es
/// un logo reducido sino algo que `sips` no supo encoger.
const MAX_BYTES: usize = 150 * 1024;

/// Dónde suele estar el icono de un proyecto, en el orden en que se prueba.
const CANDIDATOS: &[&str] = &[
    "src-tauri/icons/128x128@2x.png",
    "src-tauri/icons/icon.png",
    "public/favicon.png",
    "public/logo.png",
    "public/icon.png",
    "app/icon.png",
    "src/app/icon.png",
    "assets/icon.png",
    "icon.png",
    "logo.png",
    "public/apple-touch-icon.png",
    "build/icon.png",
    "resources/icon.png",
];

/// Reduce la imagen a 64 px de lado mayor y la devuelve como `data:image/png;base64,…`.
/// El error es el que se enseña, así que dice qué pasó (spec 3.8).
pub fn from_file(path: &str) -> Result<String, String> {
    if !Path::new(path).is_file() {
        return Err("Ese archivo ya no está ahí. Vuelve a elegirlo.".to_string());
    }

    let tmp = std::env::temp_dir().join(format!("riel-logo-{}.png", std::process::id()));
    let status = std::process::Command::new("/usr/bin/sips")
        .args(["-s", "format", "png", "-Z", "64"])
        .arg(path)
        .arg("--out")
        .arg(&tmp)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();

    let bytes = match status {
        Ok(status) if status.success() => std::fs::read(&tmp).ok(),
        _ => None,
    };
    let _ = std::fs::remove_file(&tmp);

    let bytes = bytes.ok_or_else(|| "No se pudo leer esa imagen. Prueba con un PNG.".to_string())?;
    if bytes.is_empty() || bytes.len() > MAX_BYTES {
        return Err("Esa imagen no sirve de logo. Prueba con un PNG.".to_string());
    }

    Ok(format!("data:image/png;base64,{}", base64(&bytes)))
}

/// El icono que ya vive en la carpeta del proyecto, si hay alguno de los de siempre.
pub fn find(folder: &str) -> Option<String> {
    let root = Path::new(folder);
    if !root.is_dir() {
        return None;
    }
    CANDIDATOS
        .iter()
        .map(|relative| root.join(relative))
        .filter(|path| path.is_file())
        .find_map(|path| from_file(&path.to_string_lossy()).ok())
}

/// Base64 estándar con relleno. A mano porque es lo único que haría falta de la crate.
fn base64(bytes: &[u8]) -> String {
    const ALFABETO: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (u32::from(chunk[0]) << 16)
            | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8)
            | u32::from(*chunk.get(2).unwrap_or(&0));
        out.push(ALFABETO[(n >> 18) as usize & 63] as char);
        out.push(ALFABETO[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { ALFABETO[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { ALFABETO[n as usize & 63] as char } else { '=' });
    }
    out
}
