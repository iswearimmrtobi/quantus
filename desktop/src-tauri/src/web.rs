//! The web dev mode (`npm run web`): the app's own commands answered over HTTP, so the renderer
//! runs in any browser. Each `POST /api/<command>` with the arguments as JSON goes through Tauri's
//! IPC layer on the mock runtime, as in the tests, so every command behaves as in the app. For
//! development only: anyone who reaches the port can use the engine and write files.
//!
//! `quantus-web [--port N] [--data DIR]`: port 5180 (where `vite.config.ts` forwards to), and
//! the settings and sessions in `desktop/.web-data/`, apart from the app's.

use std::path::PathBuf;

use serde_json::Value;
use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
use tauri::webview::InvokeRequest;
use tauri::{Manager, WebviewWindow, WebviewWindowBuilder};
use tiny_http::{Header, Method, Response, Server};

use crate::commands::Engine;

pub fn main() {
    let mut port = 5180;
    let mut data = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../.web-data"));
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match (arg.as_str(), args.next()) {
            ("--port", Some(value)) => port = value.parse().unwrap_or_else(|_| usage()),
            ("--data", Some(value)) => data = value.into(),
            _ => usage(),
        }
    }

    // The mock webview keeps its data under XDG_DATA_HOME; the temp folder will do.
    if std::env::var_os("XDG_DATA_HOME").is_none() {
        std::env::set_var("XDG_DATA_HOME", std::env::temp_dir());
    }
    let app = crate::app(mock_builder())
        .build(mock_context(noop_assets()))
        .expect("the app on the mock runtime");
    app.state::<Engine>().persist_in(&data);
    let window = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("a mock window");

    let address = format!("127.0.0.1:{port}");
    let server = Server::http(&address).unwrap_or_else(|error| {
        eprintln!("quantus-web: cannot listen on {address}: {error}");
        std::process::exit(1);
    });
    let _ = std::fs::create_dir_all(&data);
    let data = data.canonicalize().unwrap_or(data);
    println!("quantus-web: engine on http://{address}/api, data in {}", data.display());

    for mut request in server.incoming_requests() {
        let command = request.url().strip_prefix("/api/").map(str::to_owned);
        let response = match (request.method(), command) {
            (Method::Post, Some(command)) => {
                let mut body = String::new();
                let args = match request.as_reader().read_to_string(&mut body) {
                    Ok(_) if body.trim().is_empty() => Ok(Value::Object(Default::default())),
                    Ok(_) => serde_json::from_str(&body).map_err(|error| Value::String(error.to_string())),
                    Err(error) => Err(Value::String(error.to_string())),
                };
                match args.and_then(|args| invoke(&window, &command, args)) {
                    Ok(value) => json(200, &value),
                    Err(error) => json(400, &error),
                }
            }
            _ => json(404, &Value::String("not found".into())),
        };
        let _ = request.respond(response);
    }
}

/// One command through Tauri's IPC layer, as `invoke` in the renderer reaches it.
fn invoke(window: &WebviewWindow<MockRuntime>, command: &str, args: Value) -> Result<Value, Value> {
    // The app's own origin; any other one is refused by the permission check.
    let origin = if cfg!(windows) { "http://tauri.localhost" } else { "tauri://localhost" };
    let request = InvokeRequest {
        cmd: command.into(),
        callback: tauri::ipc::CallbackFn(0),
        error: tauri::ipc::CallbackFn(1),
        url: origin.parse().expect("the app's origin"),
        body: tauri::ipc::InvokeBody::Json(args),
        headers: Default::default(),
        invoke_key: tauri::test::INVOKE_KEY.to_string(),
    };
    tauri::test::get_ipc_response(window, request)
        .and_then(|body| body.deserialize().map_err(|error| Value::String(error.to_string())))
}

fn json(status: u16, value: &Value) -> Response<std::io::Cursor<Vec<u8>>> {
    let header = Header::from_bytes("Content-Type", "application/json").expect("a valid header");
    Response::from_string(value.to_string()).with_status_code(status).with_header(header)
}

fn usage() -> ! {
    eprintln!("usage: quantus-web [--port N] [--data DIR]");
    std::process::exit(2);
}
