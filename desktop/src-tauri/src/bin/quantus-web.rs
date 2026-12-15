//! The web dev mode's engine server: `npm run web` starts it next to Vite, which forwards `/api`
//! here. See `quantus_desktop_lib::web`.

fn main() {
    quantus_desktop_lib::web::main();
}
