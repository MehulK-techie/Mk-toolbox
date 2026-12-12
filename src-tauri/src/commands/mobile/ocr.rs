//! Android/iOS stand-in: OCR runs with the bundled tesseract.js engine instead.
#[tauri::command]
pub async fn ocr_native() -> Result<(), String> {
    Err("Native tesseract is not available on Android; the bundled engine is used".into())
}
