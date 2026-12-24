// LifeLine 桌面端：本地 SQLite 存储、自动备份、导出导入、换数据位置。
// 节点整条存成 JSON（字段以后还会加），每次修改另记一条操作日志（ops 表），
// 它就是"修改历史"，和服务器同步时也靠它知道哪些还没送（见 sync.rs）。

mod sync;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Manager, State};

const DB_FILE: &str = "lifeline.db";
const DEFAULT_KEEP: usize = 30;

/// 放在主目录（%APPDATA%\LifeLine）里的 config.json
#[derive(Serialize, Deserialize, Default, Clone)]
struct Config {
    data_dir: Option<String>,
    backup_dir: Option<String>,
    keep: Option<usize>,
    /// 登录的服务器和账号（见 sync.rs）
    #[serde(skip_serializing_if = "Option::is_none")]
    sync: Option<sync::Account>,
}

struct Db {
    conn: Mutex<Connection>,
    path: Mutex<PathBuf>,
    /// 放 config.json 的目录
    home: PathBuf,
    /// 旧名字 Lifelist 的主目录（测试时没有）：数据从那里接过来
    old_home: Option<PathBuf>,
    /// 启动时数据库没打开（比如数据换到了移动硬盘上、现在没插）：记下原因，界面上显示出来；
    /// 这时 conn 只是个内存里的占位，读写都会被拒绝，免得改动写进占位里丢掉
    error: Mutex<Option<String>>,
}

/// 按 config.json 找到数据库并打开。old_home 是旧名字的主目录，里面有数据就先接过来
fn open_configured(home: &Path, old_home: Option<&Path>) -> Result<(PathBuf, Connection), (PathBuf, String)> {
    if let Some(old) = old_home {
        adopt_home(home, old).map_err(|e| (old.join(OLD_DB_FILE), e))?;
    }
    let cfg = load_config(home);
    let dir = data_dir_of(home, &cfg);
    let path = dir.join(DB_FILE);
    if let Err(e) = fs::create_dir_all(&dir) {
        return Err((path, e.to_string()));
    }
    let old = dir.join(OLD_DB_FILE);
    if let Err(e) = adopt_db(&old, &path) {
        return Err((old, e));
    }
    match open_db(&path) {
        Ok(conn) => Ok((path, conn)),
        Err(e) => Err((path, e.to_string())),
    }
}

fn open_error(path: &Path, e: &str) -> String {
    format!("打不开数据库 {}：{e}", path.display())
}

/// 数据库没打开时拒绝读写
fn ensure_open(db: &Db) -> Result<(), String> {
    match db.error.lock().map_err(err)?.as_ref() {
        Some(e) => Err(e.clone()),
        None => Ok(()),
    }
}

#[derive(Deserialize)]
struct ChangeIn {
    id: String,
    before: Option<serde_json::Value>,
    after: Option<serde_json::Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DataInfo {
    db_path: String,
    backup_dir: String,
    keep: usize,
    last_backup: Option<String>,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS nodes (
           id TEXT PRIMARY KEY,
           data TEXT NOT NULL,
           updated_at INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS ops (
           seq INTEGER PRIMARY KEY AUTOINCREMENT,
           ts INTEGER NOT NULL,
           node_id TEXT NOT NULL,
           kind TEXT NOT NULL,
           before TEXT,
           after TEXT
         );
         CREATE INDEX IF NOT EXISTS ops_by_node ON ops(node_id, seq);",
    )?;
    conn.execute_batch(sync::SCHEMA)
}

fn open_db(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.execute_batch("PRAGMA journal_mode = WAL;")?;
    init_schema(&conn)?;
    fold_wal(&conn);
    Ok(conn)
}

/// 把 -wal 里的改动并回主库，再把 -wal 清空：打开时、退出时各做一次。
/// 程序被强关时连接来不及正常关，改动会一直留在 -wal 里；只复制 lifeline.db、
/// 或者同步盘只同步了主文件，就会丢数据。并回去以后 lifeline.db 一个文件就是完整的。
/// 并不了（比如别的程序正读着）就算了，不影响正常使用。
fn fold_wal(conn: &Connection) {
    let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
}

fn load_nodes(conn: &Connection) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare("SELECT data FROM nodes")?;
    let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
    rows.collect()
}

/// 写一条改动；log：同时记进修改历史，返回它的 seq
fn write_change(conn: &Connection, c: &ChangeIn, ts: i64, log: bool) -> rusqlite::Result<Option<i64>> {
    let before = c.before.as_ref().map(|v| v.to_string());
    let after = c.after.as_ref().map(|v| v.to_string());
    let kind = match (&before, &after) {
        (None, Some(_)) => "create",
        (Some(_), None) => "delete",
        _ => "update",
    };
    match &after {
        Some(data) => {
            conn.execute(
                "INSERT INTO nodes (id, data, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
                params![c.id, data, ts],
            )?;
        }
        None => {
            conn.execute("DELETE FROM nodes WHERE id = ?1", params![c.id])?;
        }
    }
    if !log {
        return Ok(None);
    }
    conn.execute(
        "INSERT INTO ops (ts, node_id, kind, before, after) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![ts, c.id, kind, before, after],
    )?;
    Ok(Some(conn.last_insert_rowid()))
}

fn apply_changes(conn: &mut Connection, changes: &[ChangeIn], ts: i64) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    for c in changes {
        write_change(&tx, c, ts, true)?;
    }
    tx.commit()
}

fn load_config(home: &Path) -> Config {
    fs::read_to_string(home.join("config.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_config(home: &Path, cfg: &Config) -> Result<(), String> {
    let text = serde_json::to_string_pretty(cfg).map_err(err)?;
    // 先写到旁边再换过去：写到一半断电也不会剩半个文件，丢了数据放在哪
    let tmp = home.join("config.json.tmp");
    fs::write(&tmp, text).map_err(err)?;
    fs::rename(&tmp, home.join("config.json")).map_err(err)
}

fn data_dir_of(home: &Path, cfg: &Config) -> PathBuf {
    cfg.data_dir.as_ref().map(PathBuf::from).unwrap_or_else(|| home.to_path_buf())
}

fn backup_dir_of(db_path: &Path, cfg: &Config) -> PathBuf {
    cfg.backup_dir.as_ref().map(PathBuf::from).unwrap_or_else(|| {
        db_path.parent().map(|p| p.join("backups")).unwrap_or_else(|| PathBuf::from("backups"))
    })
}

/// 备份文件按名字排序就是按时间排序：lifeline-20261210-073015.db
fn list_backups(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .map(|it| {
            it.filter_map(|e| e.ok())
                .filter_map(|e| e.file_name().into_string().ok())
                .filter(|n| n.starts_with("lifeline-") && n.ends_with(".db"))
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}

/// 用 VACUUM INTO 把当前数据库完整拷一份到备份文件夹，再删掉超出保留份数的旧备份
fn backup_into(conn: &Connection, dir: &Path, stamp: &str, keep: usize) -> Result<PathBuf, String> {
    fs::create_dir_all(dir).map_err(err)?;
    let mut target = dir.join(format!("lifeline-{stamp}.db"));
    let mut n = 1;
    while target.exists() {
        target = dir.join(format!("lifeline-{stamp}-{n}.db"));
        n += 1;
    }
    conn.execute("VACUUM INTO ?1", params![target.to_string_lossy()]).map_err(err)?;
    let names = list_backups(dir);
    if names.len() > keep {
        for old in &names[..names.len() - keep] {
            let _ = fs::remove_file(dir.join(old));
        }
    }
    Ok(target)
}

#[tauri::command]
fn db_load(db: State<'_, Db>) -> Result<Vec<String>, String> {
    ensure_open(&db)?;
    let conn = db.conn.lock().map_err(err)?;
    load_nodes(&conn).map_err(err)
}

/// ts：这次改动算什么时候改的（和别的设备比先后用，见 src/sync/clock.ts）；不给就是现在
#[tauri::command]
fn db_apply(db: State<'_, Db>, changes: Vec<ChangeIn>, ts: Option<i64>) -> Result<(), String> {
    ensure_open(&db)?;
    let mut conn = db.conn.lock().map_err(err)?;
    apply_changes(&mut conn, &changes, ts.unwrap_or_else(now_ms)).map_err(err)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DbStatus {
    error: Option<String>,
    path: String,
    /// 数据换过位置（不在默认的主目录里）
    custom_dir: bool,
    /// 测试模式（设了 LIFELINE_DATA_DIR）
    test_mode: bool,
}

#[tauri::command]
fn db_status(db: State<'_, Db>) -> Result<DbStatus, String> {
    Ok(DbStatus {
        error: db.error.lock().map_err(err)?.clone(),
        path: db.path.lock().map_err(err)?.display().to_string(),
        custom_dir: load_config(&db.home).data_dir.is_some(),
        test_mode: std::env::var_os("LIFELINE_DATA_DIR").is_some(),
    })
}

/// 启动时没打开的数据库再试一次
#[tauri::command]
fn db_retry(app: tauri::AppHandle, db: State<'_, Db>) -> Result<(), String> {
    match open_configured(&db.home, db.old_home.as_deref()) {
        Ok((path, conn)) => {
            let _ = app.asset_protocol_scope().allow_directory(attachments_dir_of(&path), true);
            *db.conn.lock().map_err(err)? = conn;
            *db.path.lock().map_err(err)? = path;
            *db.error.lock().map_err(err)? = None;
            Ok(())
        }
        Err((path, e)) => {
            let msg = open_error(&path, &e);
            *db.error.lock().map_err(err)? = Some(msg.clone());
            Err(msg)
        }
    }
}

/// 换过位置的数据找不到了：改回默认位置（主目录）再打开。原来的位置只是不再用，不删任何文件
#[tauri::command]
fn db_use_default(app: tauri::AppHandle, db: State<'_, Db>) -> Result<(), String> {
    let mut cfg = load_config(&db.home);
    cfg.data_dir = None;
    save_config(&db.home, &cfg)?;
    db_retry(app, db)
}

#[tauri::command]
fn db_path(db: State<'_, Db>) -> Result<String, String> {
    Ok(db.path.lock().map_err(err)?.display().to_string())
}

#[tauri::command]
fn data_info(db: State<'_, Db>) -> Result<DataInfo, String> {
    let cfg = load_config(&db.home);
    let path = db.path.lock().map_err(err)?.clone();
    let dir = backup_dir_of(&path, &cfg);
    Ok(DataInfo {
        db_path: path.display().to_string(),
        backup_dir: dir.display().to_string(),
        keep: cfg.keep.unwrap_or(DEFAULT_KEEP),
        last_backup: list_backups(&dir).pop(),
    })
}

#[tauri::command]
fn backup_now(db: State<'_, Db>, stamp: String) -> Result<String, String> {
    ensure_open(&db)?;
    let cfg = load_config(&db.home);
    let path = db.path.lock().map_err(err)?.clone();
    let conn = db.conn.lock().map_err(err)?;
    let out = backup_into(&conn, &backup_dir_of(&path, &cfg), &stamp, cfg.keep.unwrap_or(DEFAULT_KEEP))?;
    Ok(out.display().to_string())
}

/// 迁移数据格式之前单独备份一份：before-<版本>-<时间>.db。每个版本只备份一次，
/// 名字不以 lifeline- 开头，所以不参与自动清理，一直留着
fn backup_before_into(conn: &Connection, dir: &Path, tag: &str, stamp: &str) -> Result<Option<PathBuf>, String> {
    fs::create_dir_all(dir).map_err(err)?;
    let prefix = format!("before-{tag}-");
    let exists = fs::read_dir(dir)
        .map(|it| it.filter_map(|e| e.ok()).any(|e| e.file_name().to_string_lossy().starts_with(&prefix)))
        .unwrap_or(false);
    if exists {
        return Ok(None);
    }
    let target = dir.join(format!("{prefix}{stamp}.db"));
    conn.execute("VACUUM INTO ?1", params![target.to_string_lossy()]).map_err(err)?;
    Ok(Some(target))
}

#[tauri::command]
fn backup_before(db: State<'_, Db>, tag: String, stamp: String) -> Result<Option<String>, String> {
    ensure_open(&db)?;
    let cfg = load_config(&db.home);
    let path = db.path.lock().map_err(err)?.clone();
    let conn = db.conn.lock().map_err(err)?;
    let out = backup_before_into(&conn, &backup_dir_of(&path, &cfg), &tag, &stamp)?;
    Ok(out.map(|p| p.display().to_string()))
}

/// 今天（day = 20261210）还没有备份就备份一份
#[tauri::command]
fn auto_backup(db: State<'_, Db>, day: String, stamp: String) -> Result<Option<String>, String> {
    ensure_open(&db)?;
    let cfg = load_config(&db.home);
    let path = db.path.lock().map_err(err)?.clone();
    let dir = backup_dir_of(&path, &cfg);
    let prefix = format!("lifeline-{day}");
    if list_backups(&dir).iter().any(|n| n.starts_with(&prefix)) {
        return Ok(None);
    }
    let conn = db.conn.lock().map_err(err)?;
    let out = backup_into(&conn, &dir, &stamp, cfg.keep.unwrap_or(DEFAULT_KEEP))?;
    Ok(Some(out.display().to_string()))
}

#[tauri::command]
fn set_backup_dir(db: State<'_, Db>, dir: String) -> Result<(), String> {
    let mut cfg = load_config(&db.home);
    fs::create_dir_all(&dir).map_err(err)?;
    cfg.backup_dir = Some(dir);
    save_config(&db.home, &cfg)
}

/// 把数据库搬到新文件夹：完整拷一份过去（附件也拷过去），以后就用新的；原来的文件留在原处
#[tauri::command]
fn move_data(app: tauri::AppHandle, db: State<'_, Db>, dir: String) -> Result<String, String> {
    ensure_open(&db)?;
    let target_dir = PathBuf::from(&dir);
    let target = target_dir.join(DB_FILE);
    if target.exists() {
        return Err("那个文件夹里已经有 lifeline.db 了，换一个空文件夹".into());
    }
    fs::create_dir_all(&target_dir).map_err(err)?;
    let mut conn = db.conn.lock().map_err(err)?;
    let old_path = db.path.lock().map_err(err)?.clone();
    conn.execute("VACUUM INTO ?1", params![target.to_string_lossy()]).map_err(err)?;
    copy_dir_all(&attachments_dir_of(&old_path), &attachments_dir_of(&target)).map_err(err)?;
    let _ = app.asset_protocol_scope().allow_directory(attachments_dir_of(&target), true);
    let fresh = open_db(&target).map_err(err)?;
    *conn = fresh;
    *db.path.lock().map_err(err)? = target.clone();
    let mut cfg = load_config(&db.home);
    cfg.data_dir = Some(dir);
    save_config(&db.home, &cfg)?;
    Ok(target.display().to_string())
}

#[tauri::command]
fn write_text(path: String, text: String) -> Result<(), String> {
    fs::write(path, text).map_err(err)
}

#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    fs::read_to_string(path).map_err(err)
}

// ── 附件：复制到数据文件夹下的 attachments\，节点里只记相对路径 ──

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AttachmentOut {
    id: String,
    name: String,
    path: String,
    size: u64,
    kind: String,
}

const IMAGE_EXT: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif"];

fn attachments_dir_of(db_path: &Path) -> PathBuf {
    db_path.parent().map(|p| p.join("attachments")).unwrap_or_else(|| PathBuf::from("attachments"))
}

/// 附件文件名：时间戳 + 原名，去掉 Windows 不允许的字符
fn attachment_name(id: &str, original: &str) -> String {
    let clean: String = original
        .chars()
        .map(|c| if "<>:\"/\\|?*".contains(c) || c.is_control() { '_' } else { c })
        .collect();
    format!("{id}-{clean}")
}

fn copy_into_attachments(dir: &Path, src: &Path, id: &str) -> Result<AttachmentOut, String> {
    fs::create_dir_all(dir).map_err(err)?;
    let original = src
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .ok_or("这不是一个文件")?;
    let stored = attachment_name(id, &original);
    let target = dir.join(&stored);
    let size = fs::copy(src, &target).map_err(err)?;
    let ext = src.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    Ok(AttachmentOut {
        id: id.to_string(),
        name: original,
        path: stored,
        size,
        kind: if IMAGE_EXT.contains(&ext.as_str()) { "image".into() } else { "file".into() },
    })
}

/// 附件路径不能跑出附件文件夹
fn resolve_attachment(dir: &Path, rel: &str) -> Result<PathBuf, String> {
    if rel.contains("..") || rel.contains('/') || rel.contains('\\') {
        return Err("附件路径不对".into());
    }
    Ok(dir.join(rel))
}

#[tauri::command]
fn attachments_dir(db: State<'_, Db>) -> Result<String, String> {
    let path = db.path.lock().map_err(err)?.clone();
    Ok(attachments_dir_of(&path).display().to_string())
}

#[tauri::command]
fn attach_file(db: State<'_, Db>, src: String) -> Result<AttachmentOut, String> {
    let path = db.path.lock().map_err(err)?.clone();
    let id = format!("{:x}", now_ms());
    copy_into_attachments(&attachments_dir_of(&path), Path::new(&src), &id)
}

#[tauri::command]
fn open_attachment(app: tauri::AppHandle, db: State<'_, Db>, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let db_path = db.path.lock().map_err(err)?.clone();
    let full = resolve_attachment(&attachments_dir_of(&db_path), &path)?;
    if !full.exists() {
        return Err("附件文件找不到了".into());
    }
    app.opener().open_path(full.to_string_lossy(), None::<&str>).map_err(err)
}

/// 打开链接：只认 http、https、mailto 和 obsidian
#[tauri::command]
fn open_link(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let lower = url.to_lowercase();
    let ok = ["http://", "https://", "mailto:", "obsidian://"].iter().any(|p| lower.starts_with(p));
    if !ok {
        return Err("只能打开 http、https、mailto 和 obsidian 链接".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(err)
}

// ── 修改历史：读 ops 表 ──

#[derive(Serialize)]
struct HistoryItem {
    ts: i64,
    kind: String,
    before: Option<String>,
    after: Option<String>,
}

fn history_of(conn: &Connection, id: &str, limit: u32) -> rusqlite::Result<Vec<HistoryItem>> {
    let mut stmt =
        conn.prepare("SELECT ts, kind, before, after FROM ops WHERE node_id = ?1 ORDER BY seq DESC LIMIT ?2")?;
    let rows = stmt.query_map(params![id, limit], |r| {
        Ok(HistoryItem { ts: r.get(0)?, kind: r.get(1)?, before: r.get(2)?, after: r.get(3)? })
    })?;
    rows.collect()
}

#[tauri::command]
fn node_history(db: State<'_, Db>, id: String, limit: Option<u32>) -> Result<Vec<HistoryItem>, String> {
    let conn = db.conn.lock().map_err(err)?;
    history_of(&conn, &id, limit.unwrap_or(50)).map_err(err)
}

fn copy_dir_all(from: &Path, to: &Path) -> std::io::Result<()> {
    if !from.exists() {
        return Ok(());
    }
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir_all(&entry.path(), &target)?;
        } else if !target.exists() {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

// ── 从旧名字接过来 ──
// 这个程序以前叫 Lifelist。第一次用新名字打开时，把数据、界面设置、窗口位置各拷一份过来接着用；
// 原来的文件一个都不动，想反悔随时能回去。

const OLD_NAME: &str = "Lifelist";
const OLD_DB_FILE: &str = "lifelist.db";
const OLD_ID: &str = "com.lifelist.app";

/// 把旧名字的数据库完整拷成新名字的。先拷到临时文件再改名：拷到一半断电，下次重来，不会留下半个库
fn adopt_db(old: &Path, new: &Path) -> Result<bool, String> {
    if new.exists() || !old.exists() {
        return Ok(false);
    }
    let tmp = new.with_extension("db.tmp");
    let _ = fs::remove_file(&tmp);
    // 用 SQLite 打开再拷：上次没来得及并回主库的改动（在 -wal 里）也一起带过来
    let conn = Connection::open_with_flags(old, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE).map_err(err)?;
    conn.execute("VACUUM INTO ?1", params![tmp.to_string_lossy()]).map_err(err)?;
    drop(conn);
    fs::rename(&tmp, new).map_err(err)?;
    Ok(true)
}

/// 这边还没有数据、旧名字的主目录里有：设置、附件、数据库依次拷过来。数据库放最后，有了它就算接完了
fn adopt_home(home: &Path, old: &Path) -> Result<(), String> {
    if data_dir_of(home, &load_config(home)).join(DB_FILE).exists() {
        return Ok(());
    }
    let old_cfg = old.join("config.json");
    let old_db = old.join(OLD_DB_FILE);
    if !old_cfg.exists() && !old_db.exists() {
        return Ok(());
    }
    fs::create_dir_all(home).map_err(err)?;
    let cfg = home.join("config.json");
    if old_cfg.exists() && !cfg.exists() {
        fs::copy(&old_cfg, &cfg).map_err(err)?;
    }
    // 数据换过位置的，库在那个文件夹里，打开时再在那里接
    if load_config(home).data_dir.is_none() {
        copy_dir_all(&attachments_dir_of(&old_db), &home.join("attachments")).map_err(err)?;
        adopt_db(&old_db, &home.join(DB_FILE))?;
    }
    Ok(())
}

/// 界面设置（主题、面板收没收起）在 WebView 的 localStorage 里，窗口位置在另一个文件里，
/// 都按程序标识分文件夹放，换了标识要拷过来。拷不成就用默认的，不耽误打开
fn adopt_profile(roaming: &Path, local: &Path, id: &str) {
    let web = |id: &str| local.join(id).join("EBWebView");
    let storage = |id: &str| web(id).join("Default").join("Local Storage");
    if !web(id).exists() && copy_dir_all(&storage(OLD_ID), &storage(id)).is_err() {
        let _ = fs::remove_dir_all(web(id));
    }
    let state = |id: &str| roaming.join(id).join(".window-state.json");
    if !state(id).exists() && state(OLD_ID).exists() {
        let _ = fs::create_dir_all(roaming.join(id));
        let _ = fs::copy(state(OLD_ID), state(id));
    }
}

/// 测试窗口挪到屏幕外面再显示，不抢焦点。
/// 不能直接在窗口配置里写屏幕外的位置：窗口库发现那里没有屏幕，会改放到主屏的默认位置，
/// 真鼠标就会碰到它。它自己的 show() 又会抢焦点，所以直接调系统接口。
#[cfg(windows)]
fn show_offscreen(w: &tauri::WebviewWindow) {
    use std::ffi::c_void;
    #[link(name = "user32")]
    unsafe extern "system" {
        fn SetWindowPos(hwnd: *mut c_void, after: *mut c_void, x: i32, y: i32, cx: i32, cy: i32, flags: u32) -> i32;
    }
    const NOSIZE_NOZORDER_NOACTIVATE_SHOW: u32 = 0x1 | 0x4 | 0x10 | 0x40;
    if let Ok(h) = w.hwnd() {
        unsafe { SetWindowPos(h.0, std::ptr::null_mut(), -20000, -20000, 0, 0, NOSIZE_NOZORDER_NOACTIVATE_SHOW) };
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 测试时（设了 LIFELINE_DATA_DIR）不限制只开一个、不记窗口位置，免得和正在用的那个互相影响
    let testing = std::env::var_os("LIFELINE_DATA_DIR").is_some();
    let mut context = tauri::generate_context!();
    // 自动测试开的窗口别打扰正在用电脑的人：offscreen 放到屏幕外面，quiet 照常显示但不抢焦点；都不进任务栏
    let how = std::env::var("LIFELINE_TEST_WINDOW").unwrap_or_default();
    let offscreen = testing && how == "offscreen";
    if offscreen || (testing && how == "quiet") {
        for w in &mut context.config_mut().app.windows {
            w.focus = false;
            w.skip_taskbar = true;
            // 先藏着建，建好了再挪到屏幕外面显示（见 show_offscreen）
            w.visible = !offscreen;
        }
    }
    // 要赶在窗口和 WebView 建起来之前
    if !testing {
        if let (Some(roaming), Some(local)) = (std::env::var_os("APPDATA"), std::env::var_os("LOCALAPPDATA")) {
            adopt_profile(Path::new(&roaming), Path::new(&local), &context.config().identifier);
        }
    }
    let mut builder = tauri::Builder::default();
    if !testing {
        builder = builder
            // 只开一个：再双击图标时把已经开着的窗口调到前面
            .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.unminimize();
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }))
            // 记住窗口大小、位置和是否最大化
            .plugin(tauri_plugin_window_state::Builder::default().build());
    }
    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            // 主目录默认 %APPDATA%\LifeLine；设了 LIFELINE_DATA_DIR 就用它（测试用）
            let (home, old_home) = match std::env::var_os("LIFELINE_DATA_DIR") {
                Some(d) => (PathBuf::from(d), None),
                None => (app.path().data_dir()?.join("LifeLine"), Some(app.path().data_dir()?.join(OLD_NAME))),
            };
            fs::create_dir_all(&home)?;
            // 数据库打不开时不闪退：先用内存里的占位顶着，界面上显示原因，可以重试或改回默认位置
            let (path, conn, error) = match open_configured(&home, old_home.as_deref()) {
                Ok((path, conn)) => (path, conn, None),
                Err((path, e)) => {
                    let msg = open_error(&path, &e);
                    let placeholder = Connection::open_in_memory()?;
                    init_schema(&placeholder)?;
                    (path, placeholder, Some(msg))
                }
            };
            // 附件图片要在界面里显示缩略图：允许资源协议读附件文件夹
            let _ = app.asset_protocol_scope().allow_directory(attachments_dir_of(&path), true);
            app.manage(Db {
                conn: Mutex::new(conn),
                path: Mutex::new(path),
                home,
                old_home,
                error: Mutex::new(error),
            });
            // 窗口在这里建，样子还是写在 tauri.conf.json 里。那里没有「能读剪贴板」这一项，
            // 不打开的话，点菜单里的粘贴、用自己换的键粘贴，WebView 会一直等着问用户
            let look = app.config().app.windows[0].clone();
            let window = tauri::WebviewWindowBuilder::from_config(app, &look)?.enable_clipboard_access().build()?;
            // 测试模式：窗口标题带上「测试」，和正在用的那个区分开
            if testing {
                let _ = window.set_title("LifeLine（测试数据）");
                #[cfg(windows)]
                if offscreen {
                    show_offscreen(&window);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            db_load,
            db_apply,
            db_status,
            db_retry,
            db_use_default,
            db_path,
            data_info,
            backup_now,
            auto_backup,
            backup_before,
            set_backup_dir,
            move_data,
            write_text,
            read_text,
            attachments_dir,
            attach_file,
            open_attachment,
            open_link,
            node_history,
            sync::sync_pos,
            sync::sync_outbox,
            sync::sync_settle,
            sync::sync_account,
            sync::sync_look,
            sync::sync_enter,
            sync::sync_leave,
            sync::sync_call
        ])
        .build(context)
        .expect("error while building tauri application")
        .run(|app, event| {
            // 退出时把 -wal 并回主库（下次打开时也会再并一次，防着被强关的情况）
            if let tauri::RunEvent::Exit = event {
                if let Some(db) = app.try_state::<Db>() {
                    if let Ok(conn) = db.conn.lock() {
                        fold_wal(&conn);
                    }
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn mem() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        conn
    }

    /// 测试用的临时文件夹，用完自己删。先声明的后放手，删的时候里面的数据库已经关了（Windows 上开着的删不掉）
    struct TempDir(PathBuf);
    impl std::ops::Deref for TempDir {
        type Target = PathBuf;
        fn deref(&self) -> &PathBuf {
            &self.0
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn temp_dir(name: &str) -> TempDir {
        let d = std::env::temp_dir().join(format!("lifeline-test-{name}-{}", now_ms()));
        fs::create_dir_all(&d).unwrap();
        TempDir(d)
    }

    #[test]
    fn create_update_delete_round_trip() {
        let mut conn = mem();
        let a = json!({"id": "a", "title": "买菜"});
        let a2 = json!({"id": "a", "title": "买菜和水果"});
        apply_changes(&mut conn, &[ChangeIn { id: "a".into(), before: None, after: Some(a.clone()) }], now_ms()).unwrap();
        apply_changes(&mut conn, &[ChangeIn { id: "a".into(), before: Some(a), after: Some(a2.clone()) }], now_ms()).unwrap();
        let rows = load_nodes(&conn).unwrap();
        assert_eq!(rows.len(), 1);
        let v: serde_json::Value = serde_json::from_str(&rows[0]).unwrap();
        assert_eq!(v["title"], "买菜和水果");

        apply_changes(&mut conn, &[ChangeIn { id: "a".into(), before: Some(a2), after: None }], now_ms()).unwrap();
        assert!(load_nodes(&conn).unwrap().is_empty());

        let kinds: Vec<String> = conn
            .prepare("SELECT kind FROM ops ORDER BY seq")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(kinds, vec!["create", "update", "delete"]);
    }

    /// 只看主文件（不读 -wal）时有几个节点
    fn nodes_in_main_file(path: &Path) -> i64 {
        let uri = format!("file:///{}?immutable=1", path.to_string_lossy().replace('\\', "/"));
        let flags = rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_URI;
        Connection::open_with_flags(uri, flags)
            .and_then(|c| c.query_row("SELECT count(*) FROM nodes", [], |r| r.get(0)))
            .unwrap_or(0)
    }

    #[test]
    fn open_folds_wal_back_into_main_file() {
        let dir = temp_dir("wal");
        let path = dir.join("lifeline.db");
        // 像被强关的那次：改动还在 -wal 里，主文件里没有
        let mut first = open_db(&path).unwrap();
        first.execute_batch("PRAGMA wal_autocheckpoint = 0;").unwrap();
        apply_changes(&mut first, &[ChangeIn { id: "a".into(), before: None, after: Some(json!({"id": "a"})) }], now_ms()).unwrap();
        assert_eq!(nodes_in_main_file(&path), 0);
        // 下次打开：并回主库，-wal 清空
        let second = open_db(&path).unwrap();
        assert_eq!(nodes_in_main_file(&path), 1);
        assert_eq!(fs::metadata(dir.join("lifeline.db-wal")).map(|m| m.len()).unwrap_or(0), 0);
        drop(second);
        drop(first);
    }

    /// 旧名字的主目录：数据库里有一个节点还留在 -wal 里，另外有一个附件
    fn old_home(dir: &Path) -> PathBuf {
        let old = dir.join(OLD_NAME);
        fs::create_dir_all(old.join("attachments")).unwrap();
        fs::write(old.join("attachments").join("1-a.png"), b"img").unwrap();
        let making = dir.join("making");
        fs::create_dir_all(&making).unwrap();
        let mut conn = open_db(&making.join(OLD_DB_FILE)).unwrap();
        conn.execute_batch("PRAGMA wal_autocheckpoint = 0;").unwrap();
        apply_changes(&mut conn, &[ChangeIn { id: "a".into(), before: None, after: Some(json!({"id": "a"})) }], now_ms()).unwrap();
        // 像被强关的那次：连接还开着就把文件拷走，改动只在 -wal 里
        let files: Vec<_> = fs::read_dir(&making).unwrap().flatten().collect();
        assert_eq!(files.len(), 3);
        for f in files {
            fs::copy(f.path(), old.join(f.file_name())).unwrap();
        }
        assert!(fs::metadata(old.join(format!("{OLD_DB_FILE}-wal"))).unwrap().len() > 0);
        old
    }

    #[test]
    fn old_name_data_is_copied_once_and_left_alone() {
        let dir = temp_dir("adopt");
        let old = old_home(&dir);
        save_config(&old, &Config { keep: Some(7), ..Default::default() }).unwrap();
        let home = dir.join("LifeLine");
        let (path, mut conn) = open_configured(&home, Some(&old)).unwrap();
        assert_eq!(path, home.join(DB_FILE));
        assert_eq!(load_nodes(&conn).unwrap().len(), 1);
        assert_eq!(load_config(&home).keep, Some(7));
        assert!(home.join("attachments").join("1-a.png").exists());
        // 新的里面又记了一条，下次打开不会被旧的盖掉；旧的还是原来那一条
        apply_changes(&mut conn, &[ChangeIn { id: "b".into(), before: None, after: Some(json!({"id": "b"})) }], now_ms()).unwrap();
        drop(conn);
        let (_, again) = open_configured(&home, Some(&old)).unwrap();
        assert_eq!(load_nodes(&again).unwrap().len(), 2);
        assert_eq!(load_nodes(&Connection::open(old.join(OLD_DB_FILE)).unwrap()).unwrap().len(), 1);
    }

    #[test]
    fn old_name_data_in_custom_dir_is_adopted_there() {
        let dir = temp_dir("adopt-dir");
        let old = old_home(&dir);
        let elsewhere = dir.join("elsewhere");
        fs::create_dir_all(&elsewhere).unwrap();
        adopt_db(&old.join(OLD_DB_FILE), &elsewhere.join(OLD_DB_FILE)).unwrap();
        save_config(&old, &Config { data_dir: Some(elsewhere.display().to_string()), ..Default::default() }).unwrap();
        let (path, conn) = open_configured(&dir.join("LifeLine"), Some(&old)).unwrap();
        assert_eq!(path, elsewhere.join(DB_FILE));
        assert_eq!(load_nodes(&conn).unwrap().len(), 1);
        assert!(elsewhere.join(OLD_DB_FILE).exists());
        drop(conn);
    }

    #[test]
    fn broken_old_data_is_reported_not_replaced_by_an_empty_one() {
        let dir = temp_dir("adopt-bad");
        let old = dir.join(OLD_NAME);
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join(OLD_DB_FILE), vec![7u8; 4096]).unwrap();
        let home = dir.join("LifeLine");
        let (path, _) = open_configured(&home, Some(&old)).err().unwrap();
        assert_eq!(path, old.join(OLD_DB_FILE));
        assert!(!home.join(DB_FILE).exists());
        // 没有旧数据的新用户：直接建新的
        assert!(open_configured(&dir.join("fresh"), Some(&dir.join("nothing"))).is_ok());
    }

    #[test]
    fn old_name_settings_and_window_are_copied_once() {
        let dir = temp_dir("adopt-profile");
        let (roaming, local) = (dir.join("roaming"), dir.join("local"));
        let storage = |id: &str| local.join(id).join("EBWebView").join("Default").join("Local Storage").join("leveldb");
        fs::create_dir_all(storage(OLD_ID)).unwrap();
        fs::write(storage(OLD_ID).join("000003.log"), b"dark").unwrap();
        fs::create_dir_all(roaming.join(OLD_ID)).unwrap();
        fs::write(roaming.join(OLD_ID).join(".window-state.json"), b"{}").unwrap();
        adopt_profile(&roaming, &local, "new.id");
        assert_eq!(fs::read(storage("new.id").join("000003.log")).unwrap(), b"dark");
        assert!(roaming.join("new.id").join(".window-state.json").exists());
        // 已经用起来了就不再拷
        fs::write(storage("new.id").join("000003.log"), b"light").unwrap();
        adopt_profile(&roaming, &local, "new.id");
        assert_eq!(fs::read(storage("new.id").join("000003.log")).unwrap(), b"light");
    }

    #[test]
    fn batch_is_atomic_per_call() {
        let mut conn = mem();
        let changes: Vec<ChangeIn> = (0..3)
            .map(|i| ChangeIn { id: format!("n{i}"), before: None, after: Some(json!({"id": format!("n{i}")})) })
            .collect();
        apply_changes(&mut conn, &changes, now_ms()).unwrap();
        assert_eq!(load_nodes(&conn).unwrap().len(), 3);
    }

    #[test]
    fn backup_copies_data_and_keeps_only_latest() {
        let dir = temp_dir("backup");
        let mut conn = mem();
        apply_changes(&mut conn, &[ChangeIn { id: "a".into(), before: None, after: Some(json!({"id": "a"})) }], now_ms()).unwrap();
        for i in 0..4 {
            backup_into(&conn, &dir, &format!("20261210-07000{i}"), 2).unwrap();
        }
        let names = list_backups(&dir);
        assert_eq!(names, vec!["lifeline-20261210-070002.db", "lifeline-20261210-070003.db"]);
        let copy = Connection::open(dir.join(&names[1])).unwrap();
        assert_eq!(load_nodes(&copy).unwrap().len(), 1);
    }

    #[test]
    fn missing_data_dir_is_reported_not_fatal() {
        let home = temp_dir("open");
        // 默认位置：能打开
        let (path, _) = open_configured(&home, None).unwrap();
        assert_eq!(path, home.join(DB_FILE));
        // 数据换到了一个打不开的位置（这里用一个普通文件当文件夹）：报错，带上路径
        let blocker = home.join("not-a-dir");
        fs::write(&blocker, "x").unwrap();
        let cfg = Config { data_dir: Some(blocker.join("data").display().to_string()), ..Default::default() };
        save_config(&home, &cfg).unwrap();
        let (bad, e) = open_configured(&home, None).err().unwrap();
        assert_eq!(bad, blocker.join("data").join(DB_FILE));
        assert!(open_error(&bad, &e).contains("not-a-dir"));
    }

    #[test]
    fn backup_before_migration_happens_once_and_is_kept() {
        let dir = temp_dir("before");
        let mut conn = mem();
        apply_changes(&mut conn, &[ChangeIn { id: "a".into(), before: None, after: Some(json!({"id": "a"})) }], now_ms()).unwrap();
        let first = backup_before_into(&conn, &dir, "0.4", "20261210-080000").unwrap();
        assert!(first.is_some());
        assert!(backup_before_into(&conn, &dir, "0.4", "20261210-090000").unwrap().is_none());
        // 自动备份清理旧备份时不动它
        for i in 0..3 {
            backup_into(&conn, &dir, &format!("20261211-07000{i}"), 1).unwrap();
        }
        assert!(first.unwrap().exists());
    }

    #[test]
    fn same_stamp_does_not_overwrite() {
        let dir = temp_dir("stamp");
        let conn = mem();
        let a = backup_into(&conn, &dir, "20261210-070000", 30).unwrap();
        let b = backup_into(&conn, &dir, "20261210-070000", 30).unwrap();
        assert_ne!(a, b);
        assert_eq!(list_backups(&dir).len(), 2);
    }

    #[test]
    fn attachments_are_copied_and_paths_checked() {
        let dir = temp_dir("attach");
        let src = dir.join("照片 1.PNG");
        fs::write(&src, b"fake").unwrap();
        let out = copy_into_attachments(&dir.join("attachments"), &src, "abc").unwrap();
        assert_eq!(out.name, "照片 1.PNG");
        assert_eq!(out.path, "abc-照片 1.PNG");
        assert_eq!(out.kind, "image");
        assert_eq!(out.size, 4);
        assert!(dir.join("attachments").join(&out.path).exists());
        assert!(resolve_attachment(&dir, "..\\secret").is_err());
        assert!(resolve_attachment(&dir, "a/b").is_err());
        assert_eq!(attachment_name("x", "a:b?.txt"), "x-a_b_.txt");
    }

    #[test]
    fn history_lists_newest_first() {
        let mut conn = mem();
        let a = json!({"id": "a", "title": "一"});
        let a2 = json!({"id": "a", "title": "二"});
        apply_changes(&mut conn, &[ChangeIn { id: "a".into(), before: None, after: Some(a.clone()) }], now_ms()).unwrap();
        apply_changes(&mut conn, &[ChangeIn { id: "a".into(), before: Some(a), after: Some(a2) }], now_ms()).unwrap();
        let h = history_of(&conn, "a", 10).unwrap();
        assert_eq!(h.iter().map(|x| x.kind.as_str()).collect::<Vec<_>>(), vec!["update", "create"]);
    }

    #[test]
    fn config_round_trip() {
        let dir = temp_dir("config");
        assert!(load_config(&dir).data_dir.is_none());
        save_config(&dir, &Config { data_dir: Some("D:/x".into()), keep: Some(7), ..Default::default() }).unwrap();
        let cfg = load_config(&dir);
        assert_eq!(cfg.data_dir.as_deref(), Some("D:/x"));
        assert_eq!(cfg.keep, Some(7));
    }
}
