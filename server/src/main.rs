mod store;
use axum::{body::Bytes, extract::{DefaultBodyLimit, State}, http::{header, HeaderMap, StatusCode}, response::{IntoResponse, Response}, routing::{get, post}, Json, Router};
use std::{env, sync::{Arc, Mutex}, time::{SystemTime, UNIX_EPOCH}};
use store::{Access, Created};

type Db = Arc<Mutex<rusqlite::Connection>>;
#[derive(Clone, Copy)]
enum Call { Join, Create, Invite, Sync }

async fn handle(call: Call, db: Db, headers: HeaderMap, body: Bytes) -> Response {
    let token = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")).unwrap_or("").to_string();
    tokio::task::spawn_blocking(move || {
        let failed = |e| { eprintln!("database error: {e}"); StatusCode::INTERNAL_SERVER_ERROR.into_response() };
        let (id, auth) = token.split_once('.').unwrap_or(("", ""));
        let mut db = db.lock().unwrap_or_else(|e| e.into_inner());
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as i64;
        if let Call::Create = call {
            let code = String::from_utf8_lossy(&body);
            return match store::create(&mut db, id, auth, code.trim(), &env::var("DAFTAR_SETUP").unwrap_or_default(), now) {
                Ok(Created::Owner) => "owner".into_response(),
                Ok(Created::Member) => "member".into_response(),
                Ok(Created::BadCode) => (StatusCode::FORBIDDEN, "wrong or used code").into_response(),
                Ok(Created::Taken) => (StatusCode::CONFLICT, "this sync ID cannot be created").into_response(),
                Err(e) => failed(e),
            };
        }
        let library = match (store::access(&db, id, auth), call) {
            (Err(e), _) => return failed(e),
            (Ok(Access::Granted(library)), Call::Join | Call::Invite) => {
                return match (store::is_owner(&db, &library), call) {
                    (Err(e), _) => failed(e),
                    (Ok(owner), Call::Join) => if owner { "owner" } else { "member" }.into_response(),
                    (Ok(true), _) => store::new_invite(&db, now).map_or_else(failed, |code| code.into_response()),
                    (Ok(false), _) => (StatusCode::FORBIDDEN, "only the owner can invite").into_response(),
                };
            }
            (Ok(Access::Granted(library)), Call::Sync) => library,
            _ => return (StatusCode::UNAUTHORIZED, "wrong sync ID or password").into_response(),
        };
        let Ok(req) = serde_json::from_slice(&body) else { return (StatusCode::BAD_REQUEST, "malformed request").into_response() };
        match store::sync(&mut db, &library, req, now) {
            Ok(reply) => Json(reply).into_response(),
            Err(store::Error::Invalid(why)) => (StatusCode::CONFLICT, why).into_response(),
            Err(store::Error::Db(e)) => failed(e),
        }
    }).await.unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let db = store::open(&env::var("DAFTAR_DB").unwrap_or_else(|_| "daftar.sqlite".into()))?;
    let args: Vec<String> = env::args().skip(1).collect();
    match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        [] => {
            let addr = env::var("DAFTAR_LISTEN").unwrap_or_else(|_| "127.0.0.1:7420".into());
            let route = |call: Call| post(move |State(db): State<Db>, headers: HeaderMap, body: Bytes| handle(call, db, headers, body));
            let app = Router::new().route("/health", get(|| async { "ok" }))
                .route("/join", route(Call::Join)).route("/create", route(Call::Create)).route("/invite", route(Call::Invite)).route("/sync", route(Call::Sync))
                .layer(DefaultBodyLimit::max(8 * 1024 * 1024)).with_state(Arc::new(Mutex::new(db)));
            let listener = tokio::net::TcpListener::bind(&addr).await?;
            println!("listening on {addr}");
            axum::serve(listener, app).with_graceful_shutdown(async {
                let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("signal handler");
                tokio::select! { _ = term.recv() => {}, _ = tokio::signal::ctrl_c() => {} }
            }).await?;
        }
        _ => { eprintln!("daftar-server takes no arguments. Settings: DAFTAR_DB, DAFTAR_LISTEN, DAFTAR_SETUP"); std::process::exit(2); }
    }
    Ok(())
}
