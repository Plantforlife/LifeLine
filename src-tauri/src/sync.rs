// 和服务器同步要用到的本机部分：记着对到哪了、哪些改动还没送出去；登录的令牌；替界面去问服务器。
// 改动本身就在 ops 表里：seq 比「已送到」大的就是还没送的，断网、关掉程序都丢不了。
// 从别处收来的也记进 ops（修改历史里看得到），它们的 seq 另记在 sync_remote，不再送回去。

use crate::{ChangeIn, Config, Db, err, load_config, now_ms, save_config};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::net::{Ipv4Addr, Ipv6Addr};
use std::path::Path;
use std::time::Duration;
use tauri::State;

pub const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS sync_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
     CREATE TABLE IF NOT EXISTS sync_remote (seq INTEGER PRIMARY KEY);";

// ── 对到哪了 ──

/// epoch 是 None：还没对过。clock：见过的最晚的一次改动是什么时候
#[derive(Serialize, Deserialize, Default, Debug, PartialEq)]
pub struct Pos {
    epoch: Option<String>,
    rev: i64,
    clock: i64,
}

fn get(conn: &Connection, key: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row("SELECT value FROM sync_state WHERE key = ?1", params![key], |r| r.get(0)).optional()
}

fn num(conn: &Connection, key: &str) -> rusqlite::Result<i64> {
    Ok(get(conn, key)?.and_then(|s| s.parse().ok()).unwrap_or(0))
}

fn put(conn: &Connection, key: &str, value: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO sync_state (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

fn pos_of(conn: &Connection) -> rusqlite::Result<Pos> {
    Ok(Pos { epoch: get(conn, "epoch")?, rev: num(conn, "rev")?, clock: num(conn, "clock")? })
}

// ── 还没送出去的 ──

#[derive(Serialize)]
pub struct OpOut {
    ts: i64,
    id: String,
    before: Option<String>,
    after: Option<String>,
}

#[derive(Serialize)]
pub struct Gone {
    id: String,
    ts: i64,
}

#[derive(Serialize)]
pub struct Outbox {
    /// 送到了哪：对完以后还给 settle
    mark: i64,
    ops: Vec<OpOut>,
    /// 改动涉及的节点现在的样子；整份都送时是全部
    nodes: Vec<String>,
    /// 整份都送时：历史里删掉、现在也不在的
    deleted: Vec<Gone>,
}

/// 整份都送时，往回翻多少条改动（用来知道每个字段是什么时候改的）
const LOOK_BACK: i64 = 5000;

/// hold：这一条先扣着（刚新建、还空着），从它开始的都等下次
fn outbox_of(conn: &Connection, all: bool, hold: Option<&str>) -> rusqlite::Result<Outbox> {
    let pushed = num(conn, "pushed")?;
    let top: i64 = conn.query_row("SELECT coalesce(max(seq), 0) FROM ops", [], |r| r.get(0))?;
    let cut: Option<i64> = match hold {
        Some(id) => conn.query_row(
            "SELECT min(seq) FROM ops WHERE seq > ?1 AND node_id = ?2 AND seq NOT IN (SELECT seq FROM sync_remote)",
            params![pushed, id],
            |r| r.get(0),
        )?,
        None => None,
    };
    let mark = cut.map_or(top, |c| c - 1).max(pushed);
    let (from, skip) = if all { (mark - LOOK_BACK, "") } else { (pushed, "AND seq NOT IN (SELECT seq FROM sync_remote)") };
    let ops: Vec<OpOut> = conn
        .prepare(&format!("SELECT ts, node_id, before, after FROM ops WHERE seq > ?1 AND seq <= ?2 {skip} ORDER BY seq"))?
        .query_map(params![from, mark], |r| Ok(OpOut { ts: r.get(0)?, id: r.get(1)?, before: r.get(2)?, after: r.get(3)? }))?
        .collect::<Result<_, _>>()?;
    let (nodes, deleted) = if all {
        let nodes = conn
            .prepare("SELECT data FROM nodes WHERE id IS NOT ?1")?
            .query_map(params![hold], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        let deleted = conn
            .prepare("SELECT node_id, max(ts) FROM ops WHERE kind = 'delete' AND node_id NOT IN (SELECT id FROM nodes) GROUP BY node_id")?
            .query_map([], |r| Ok(Gone { id: r.get(0)?, ts: r.get(1)? }))?
            .collect::<Result<_, _>>()?;
        (nodes, deleted)
    } else {
        let mut ids: Vec<&str> = ops.iter().map(|o| o.id.as_str()).collect();
        ids.sort_unstable();
        ids.dedup();
        let mut one = conn.prepare("SELECT data FROM nodes WHERE id = ?1")?;
        let mut nodes = Vec::new();
        for id in ids {
            nodes.extend(one.query_row(params![id], |r| r.get(0)).optional()?);
        }
        (nodes, Vec::new())
    };
    Ok(Outbox { mark, ops, nodes, deleted })
}

/// 对完一次：收下别处的改动，mark 以前的算送到了，都在一次事务里。
/// mark 是 0：只写，没有新送到的。前后一样的只是补写，不进修改历史
fn settle_into(conn: &mut Connection, pos: &Pos, mark: i64, changes: &[ChangeIn]) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    for c in changes {
        // 历史里写它真正改的时候，不写收到的时候
        let ts = c.after.as_ref().and_then(|v| v["updatedAt"].as_i64()).unwrap_or_else(now_ms);
        let seq = crate::write_change(&tx, c, ts, c.before != c.after)?;
        if let Some(seq) = seq {
            tx.execute("INSERT INTO sync_remote (seq) VALUES (?1)", params![seq])?;
        }
    }
    let pushed = num(&tx, "pushed")?.max(mark);
    tx.execute("DELETE FROM sync_remote WHERE seq <= ?1", params![pushed])?;
    match &pos.epoch {
        Some(e) => put(&tx, "epoch", e)?,
        None => drop(tx.execute("DELETE FROM sync_state WHERE key = 'epoch'", [])?),
    }
    put(&tx, "rev", &pos.rev.to_string())?;
    put(&tx, "clock", &pos.clock.to_string())?;
    put(&tx, "pushed", &pushed.to_string())?;
    tx.commit()
}

#[tauri::command]
pub fn sync_pos(db: State<'_, Db>) -> Result<Pos, String> {
    crate::ensure_open(&db)?;
    pos_of(&*db.conn.lock().map_err(err)?).map_err(err)
}

#[tauri::command]
pub fn sync_outbox(db: State<'_, Db>, all: bool, hold: Option<String>) -> Result<Outbox, String> {
    crate::ensure_open(&db)?;
    outbox_of(&*db.conn.lock().map_err(err)?, all, hold.as_deref()).map_err(err)
}

#[tauri::command]
pub fn sync_settle(db: State<'_, Db>, pos: Pos, mark: i64, changes: Vec<ChangeIn>) -> Result<(), String> {
    crate::ensure_open(&db)?;
    settle_into(&mut *db.conn.lock().map_err(err)?, &pos, mark, &changes).map_err(err)
}

// ── 登录着的是谁 ──
// 记在 config.json 里。令牌用 Windows 的 DPAPI 加密：只有这个 Windows 账户解得开；密码从不保存。

#[derive(Serialize, Deserialize, Default, Clone)]
pub struct Account {
    server: String,
    user: Option<String>,
    token: Option<String>,
}

#[cfg(windows)]
mod secret {
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};

    #[repr(C)]
    struct Blob {
        len: u32,
        data: *mut u8,
    }
    type Crypt = unsafe extern "system" fn(*const Blob, *const c_void, *const Blob, *const c_void, *const c_void, u32, *mut Blob) -> i32;
    #[link(name = "crypt32")]
    unsafe extern "system" {
        fn CryptProtectData(input: *const Blob, name: *const c_void, salt: *const Blob, rest: *const c_void, prompt: *const c_void, flags: u32, out: *mut Blob) -> i32;
        fn CryptUnprotectData(input: *const Blob, name: *const c_void, salt: *const Blob, rest: *const c_void, prompt: *const c_void, flags: u32, out: *mut Blob) -> i32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn LocalFree(p: *mut c_void) -> *mut c_void;
    }
    /// 不弹窗口
    const SILENT: u32 = 1;

    fn run(f: Crypt, bytes: &[u8]) -> Option<Vec<u8>> {
        let input = Blob { len: bytes.len() as u32, data: bytes.as_ptr() as *mut u8 };
        let mut out = Blob { len: 0, data: null_mut() };
        // 系统分配的那块内存，拷出来以后还给它
        unsafe {
            if f(&input, null(), null(), null(), null(), SILENT, &mut out) == 0 {
                return None;
            }
            let v = std::slice::from_raw_parts(out.data, out.len as usize).to_vec();
            LocalFree(out.data.cast());
            Some(v)
        }
    }

    pub fn seal(token: &str) -> Option<String> {
        Some(run(CryptProtectData, token.as_bytes())?.iter().map(|b| format!("{b:02x}")).collect())
    }

    pub fn open(sealed: &str) -> Option<String> {
        let bytes: Option<Vec<u8>> = (0..sealed.len()).step_by(2).map(|i| u8::from_str_radix(sealed.get(i..i + 2)?, 16).ok()).collect();
        String::from_utf8(run(CryptUnprotectData, &bytes?)?).ok()
    }
}

/// 别的系统上没有 DPAPI：原样存，靠文件权限
#[cfg(not(windows))]
mod secret {
    pub fn seal(token: &str) -> Option<String> {
        Some(token.into())
    }
    pub fn open(sealed: &str) -> Option<String> {
        Some(sealed.into())
    }
}

fn account_of(home: &Path) -> Account {
    load_config(home).sync.unwrap_or_default()
}

fn save_account(home: &Path, account: Account) -> Result<(), String> {
    save_config(home, &Config { sync: Some(account), ..load_config(home) })
}

#[derive(Serialize)]
pub struct Who {
    user: Option<String>,
    server: String,
}

#[tauri::command]
pub fn sync_account(db: State<'_, Db>) -> Who {
    let Account { server, user, .. } = account_of(&db.home);
    Who { user, server }
}

// ── 问服务器 ──

#[derive(Serialize)]
pub struct Reply {
    status: u16,
    body: String,
}

/// 最多收这么多：整份数据也就几兆
const MAX_BODY: u64 = 64 * 1024 * 1024;

fn ask(url: &str, token: Option<&str>, body: Option<&str>, secs: u64) -> Result<Reply, String> {
    let agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(secs)))
        .timeout_connect(Some(Duration::from_secs(secs.min(8))))
        // 自己的服务器直接连，不走电脑上设的代理
        .proxy(None)
        // 不跟着跳转：密码、令牌只交给填的那个地址
        .max_redirects(0)
        .http_status_as_error(false)
        .tls_config(ureq::tls::TlsConfig::builder().provider(ureq::tls::TlsProvider::NativeTls).root_certs(ureq::tls::RootCerts::PlatformVerifier).build())
        .build()
        .new_agent();
    let bearer = token.map(|t| format!("Bearer {t}"));
    let sent = match body {
        Some(text) => {
            let mut req = agent.post(url).content_type("application/json");
            if let Some(b) = &bearer {
                req = req.header("authorization", b);
            }
            req.send(text)
        }
        None => agent.get(url).call(),
    };
    let mut r = sent.map_err(|_| "连不上服务器".to_string())?;
    let status = r.status().as_u16();
    let body = r.body_mut().with_config().limit(MAX_BODY).read_to_string().map_err(|_| "连不上服务器".to_string())?;
    Ok(Reply { status, body })
}

async fn aside<T: Send + 'static>(job: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(job).await.map_err(err)?
}

/// 是不是家里网络里的机器：没有点的名字、.local 这一类、内网的 IP（Tailscale 用的那一段也算）
fn at_home(host: &str) -> bool {
    if let Some(v6) = host.strip_prefix('[') {
        let ip = v6.split(']').next().unwrap_or("").parse::<Ipv6Addr>();
        return ip.is_ok_and(|ip| ip.is_loopback() || ip.is_unique_local() || ip.is_unicast_link_local());
    }
    let name = host.split(':').next().unwrap_or(host);
    if let Ok(ip) = name.parse::<Ipv4Addr>() {
        let [a, b, ..] = ip.octets();
        return ip.is_private() || ip.is_loopback() || ip.is_link_local() || (a == 100 && (64..128).contains(&b));
    }
    match name.rsplit_once('.') {
        None => true,
        Some((_, last)) => ["local", "lan", "home", "internal", "localdomain", "arpa"].iter().any(|t| last.eq_ignore_ascii_case(t)),
    }
}

/// 填的地址可以不写 http://。家里的先试不加密的；外面的只试加密的，连不上也不退回去，免得密码明着走一趟外网
fn addresses(typed: &str) -> Vec<String> {
    let s = typed.trim().trim_end_matches('/');
    let lower = s.to_ascii_lowercase();
    if s.is_empty() || s.contains(char::is_whitespace) {
        return Vec::new();
    }
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return vec![s.to_string()];
    }
    if s.contains("://") {
        return Vec::new();
    }
    let schemes: &[&str] = if at_home(s.split('/').next().unwrap_or(s)) { &["http", "https"] } else { &["https"] };
    schemes.iter().map(|h| format!("{h}://{s}")).collect()
}

#[derive(Serialize)]
pub struct Look {
    /// 连得上的那个地址
    server: String,
    status: u16,
    body: String,
}

/// 看看这个地址上有没有 LifeLine 的服务器、有没有账号
#[tauri::command]
pub async fn sync_look(server: String) -> Result<Look, String> {
    aside(move || {
        let list = addresses(&server);
        if list.is_empty() {
            return Err("服务器地址不对".into());
        }
        let only = list.len() == 1 && !server.contains("://");
        let mut last = Err(if only { "连不上服务器。没有加密的地址要写上 http://" } else { "连不上服务器" }.into());
        for server in list {
            match ask(&format!("{server}/api/me"), None, None, 8) {
                Ok(r) if r.status == 200 => return Ok(Look { server, status: r.status, body: r.body }),
                Ok(r) => last = Ok(Look { server, status: r.status, body: r.body }),
                Err(_) => {}
            }
        }
        last
    })
    .await
}

/// 登录或者建账号。成了就记下令牌，令牌不交给界面
#[tauri::command]
pub async fn sync_enter(db: State<'_, Db>, server: String, name: String, password: String, create: bool) -> Result<Reply, String> {
    let home = db.home.clone();
    aside(move || {
        let body = serde_json::json!({ "name": name, "password": password, "token": true }).to_string();
        let r = ask(&format!("{server}/api/{}", if create { "register" } else { "login" }), None, Some(&body), 20)?;
        if r.status != 200 {
            return Ok(r);
        }
        #[derive(Deserialize)]
        struct In {
            user: String,
            token: String,
        }
        let In { user, token } = serde_json::from_str(&r.body).map_err(|_| "服务器的回答看不懂".to_string())?;
        let token = secret::seal(&token).ok_or("登录状态存不下来")?;
        save_account(&home, Account { server, user: Some(user.clone()), token: Some(token) })?;
        Ok(Reply { status: 200, body: serde_json::json!({ "user": user }).to_string() })
    })
    .await
}

/// 退出登录：服务器那边也作废。连不上就只清本机的；地址留着，下次不用再填
#[tauri::command]
pub async fn sync_leave(db: State<'_, Db>) -> Result<(), String> {
    let home = db.home.clone();
    aside(move || {
        let a = account_of(&home);
        if let Some(token) = a.token.as_deref().and_then(secret::open) {
            let _ = ask(&format!("{}/api/logout", a.server), Some(&token), Some("{}"), 5);
        }
        save_account(&home, Account { server: a.server, user: None, token: None })
    })
    .await
}

#[tauri::command]
pub async fn sync_call(db: State<'_, Db>, path: String, body: String, secs: u64) -> Result<Reply, String> {
    let a = account_of(&db.home);
    // 令牌解不开（配置是从别的电脑拷来的）：当成要重新登录
    let Some(token) = a.token.as_deref().and_then(secret::open) else {
        return Ok(Reply { status: 401, body: r#"{"error":"要先登录"}"#.into() });
    };
    if !path.chars().all(|c| c.is_ascii_lowercase()) {
        return Err("没有这个接口".into());
    }
    aside(move || ask(&format!("{}/api/{path}", a.server), Some(&token), Some(&body), secs.min(120))).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{apply_changes, history_of, init_schema, load_nodes};
    use serde_json::{Value, json};

    fn mem() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        conn
    }
    fn change(id: &str, before: Option<Value>, after: Option<Value>) -> ChangeIn {
        ChangeIn { id: id.into(), before, after }
    }
    fn local(conn: &mut Connection, ts: i64, id: &str, before: Option<Value>, after: Option<Value>) {
        apply_changes(conn, &[change(id, before, after)], ts).unwrap();
    }
    fn at(epoch: &str, rev: i64) -> Pos {
        Pos { epoch: Some(epoch.into()), rev, clock: 50 }
    }
    fn ids(o: &Outbox) -> Vec<(i64, String)> {
        o.ops.iter().map(|x| (x.ts, x.id.clone())).collect()
    }

    #[test]
    fn only_unsent_local_changes_go_out() {
        let mut conn = mem();
        assert_eq!(pos_of(&conn).unwrap(), Pos::default());
        local(&mut conn, 10, "a", None, Some(json!({"id": "a", "title": "一"})));
        let out = outbox_of(&conn, false, None).unwrap();
        assert_eq!(ids(&out), vec![(10, "a".into())]);
        assert_eq!(out.nodes.len(), 1);
        // 送的时候本机又改了一次；同时收到别处的一条
        local(&mut conn, 20, "a", Some(json!({"id": "a", "title": "一"})), Some(json!({"id": "a", "title": "二"})));
        settle_into(&mut conn, &at("e", 3), out.mark, &[change("b", None, Some(json!({"id": "b", "updatedAt": 15})))]).unwrap();
        assert_eq!(pos_of(&conn).unwrap(), at("e", 3));
        // 送过的不再送，别处来的也不送回去
        let next = outbox_of(&conn, false, None).unwrap();
        assert_eq!(ids(&next), vec![(20, "a".into())]);
        settle_into(&mut conn, &at("e", 4), next.mark, &[]).unwrap();
        assert!(outbox_of(&conn, false, None).unwrap().ops.is_empty());
        assert_eq!(load_nodes(&conn).unwrap().len(), 2);
        // 收来的进修改历史，时间是它真正改的时候
        assert_eq!(history_of(&conn, "b", 9).unwrap()[0].ts, 15);
        let left: i64 = conn.query_row("SELECT count(*) FROM sync_remote", [], |r| r.get(0)).unwrap();
        assert_eq!(left, 0);
    }

    #[test]
    fn rewriting_what_is_on_screen_is_not_history() {
        let mut conn = mem();
        let a = json!({"id": "a", "title": "一"});
        settle_into(&mut conn, &at("e", 1), 0, &[change("a", Some(a.clone()), Some(a)), change("x", None, None)]).unwrap();
        assert_eq!(load_nodes(&conn).unwrap().len(), 1);
        assert!(history_of(&conn, "a", 9).unwrap().is_empty());
        assert!(outbox_of(&conn, false, None).unwrap().ops.is_empty());
    }

    #[test]
    fn a_blank_new_node_is_held_back() {
        let mut conn = mem();
        local(&mut conn, 10, "a", None, Some(json!({"id": "a"})));
        local(&mut conn, 11, "new", None, Some(json!({"id": "new"})));
        local(&mut conn, 12, "a", Some(json!({"id": "a"})), Some(json!({"id": "a", "title": "x"})));
        let out = outbox_of(&conn, false, Some("new")).unwrap();
        assert_eq!(ids(&out), vec![(10, "a".into())]);
        settle_into(&mut conn, &at("e", 1), out.mark, &[]).unwrap();
        assert_eq!(ids(&outbox_of(&conn, false, None).unwrap()), vec![(11, "new".into()), (12, "a".into())]);
        assert_eq!(outbox_of(&conn, true, Some("new")).unwrap().nodes.len(), 1);
        // 已经送过的不用再扣
        settle_into(&mut conn, &at("e", 2), 3, &[]).unwrap();
        assert_eq!(outbox_of(&conn, false, Some("new")).unwrap().mark, 3);
    }

    #[test]
    fn everything_goes_out_the_first_time() {
        let mut conn = mem();
        for id in ["a", "b"] {
            local(&mut conn, 10, id, None, Some(json!({"id": id})));
        }
        local(&mut conn, 30, "b", Some(json!({"id": "b"})), None);
        let out = outbox_of(&conn, true, None).unwrap();
        assert_eq!((out.nodes.len(), out.ops.len(), out.mark), (1, 3, 3));
        assert_eq!(out.deleted.iter().map(|g| (g.id.as_str(), g.ts)).collect::<Vec<_>>(), vec![("b", 30)]);
    }

    #[test]
    fn half_written_settle_leaves_nothing() {
        let mut conn = mem();
        conn.execute_batch("CREATE TRIGGER boom BEFORE INSERT ON sync_state BEGIN SELECT RAISE(ABORT, 'x'); END;").unwrap();
        assert!(settle_into(&mut conn, &at("e", 1), 0, &[change("a", None, Some(json!({"id": "a"})))]).is_err());
        assert!(load_nodes(&conn).unwrap().is_empty());
        assert_eq!(pos_of(&conn).unwrap(), Pos::default());
    }

    #[test]
    fn typed_addresses() {
        assert_eq!(addresses("10.0.0.2:8080/"), vec!["http://10.0.0.2:8080", "https://10.0.0.2:8080"]);
        assert_eq!(addresses("nas"), vec!["http://nas", "https://nas"]);
        for home in ["127.0.0.1:1", "192.168.1.9", "172.20.0.3:80", "100.100.1.2:8080", "nas.local", "box.LAN:81", "localhost:3000", "[fd00::5]:8080", "[::1]"] {
            assert_eq!(addresses(home), vec![format!("http://{home}"), format!("https://{home}")]);
        }
        // 外面的只走加密的；真要不加密，得自己写上
        for away in ["life.example.com", "life.example.com:8443/x", "8.8.8.8:8080", "172.32.0.1", "100.128.0.1", "[2001:db8::1]:8080", "local.example.com"] {
            assert_eq!(addresses(away), vec![format!("https://{away}")]);
        }
        assert_eq!(addresses("http://life.example.com"), vec!["http://life.example.com"]);
        assert_eq!(addresses("HTTPS://life.example.com/"), vec!["HTTPS://life.example.com"]);
        assert!(addresses("").is_empty() && addresses("a b").is_empty() && addresses("ftp://x").is_empty());
    }

    #[test]
    fn token_is_sealed_and_password_never_stored() {
        let sealed = secret::seal("令牌-xyz").unwrap();
        // 存的是十六进制：原样、转成十六进制的都不能露出来
        #[cfg(windows)]
        assert!(!sealed.contains("xyz") && !sealed.to_lowercase().contains("2d78797a"));
        assert_eq!(secret::open(&sealed).as_deref(), Some("令牌-xyz"));
        assert_eq!(secret::open("zz"), if cfg!(windows) { None } else { Some("zz".into()) });
    }

    /// 一个只回一句话的服务器：看请求头、看怎么认回答
    fn once(reply: &'static str) -> (String, std::thread::JoinHandle<String>) {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", l.local_addr().unwrap());
        let t = std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let mut got = String::new();
            // 请求读完了再回：没读完就关，对面收到的是连接被重置
            while !got.split_once("\r\n\r\n").is_some_and(|(_, body)| body.ends_with('}')) {
                let mut buf = [0; 4096];
                let n = s.read(&mut buf).unwrap();
                got += &String::from_utf8_lossy(&buf[..n]).to_lowercase();
            }
            s.write_all(reply.as_bytes()).unwrap();
            got
        });
        (url, t)
    }

    #[test]
    fn asks_the_server_with_the_token() {
        let (url, t) = once("HTTP/1.1 401 X\r\ncontent-length: 2\r\nconnection: close\r\n\r\n{}");
        let r = ask(&format!("{url}/api/sync"), Some("tok"), Some("{\"a\":1}"), 5).unwrap();
        assert_eq!((r.status, r.body.as_str()), (401, "{}"));
        let sent = t.join().unwrap();
        assert!(sent.starts_with("post /api/sync") && sent.contains("authorization: bearer tok") && sent.contains("content-type: application/json"));
        // 让跳到别处去的不跟：令牌不会交给别人
        let (url, t) = once("HTTP/1.1 302 X\r\nlocation: http://127.0.0.1:1/\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
        assert_eq!(ask(&format!("{url}/api/me"), Some("tok"), Some("{}"), 5).unwrap().status, 302);
        t.join().unwrap();
        assert!(ask("http://127.0.0.1:1/api/me", None, None, 5).is_err());
    }
}
