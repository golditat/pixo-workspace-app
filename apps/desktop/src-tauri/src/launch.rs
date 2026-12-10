//! Запуск агента пространства из приложения (P-33): локальный агент человека работает только через
//! workspace-mcp (Node + собранный `workspace-mcp.mjs` из ресурсов приложения). MCP пишет в черновик
//! во временной папке; рабочая копия не меняется — черновик и журнал уходят в окно, а применяет их
//! человек. Окно выбирает только вид агента, имя агента и список его инструментов.
//! Сервер в конфиге агента называется `pixo`: имя `workspace` Claude Code резервирует и не грузит.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use crate::agent::{execute, locate_program, Kind, Output};
use crate::error::{Error, Result};

/// Инструменты workspace-mcp (как `AGENT_TOOLS` в core).
pub const TOOLS: [&str; 11] = [
    "search",
    "read_doc",
    "read_task",
    "list_tasks",
    "create_task",
    "update_task",
    "comment",
    "edit_doc",
    "write_artifact",
    "find_duplicates",
    "git_events",
];

/// Черновик агента: новые тексты файлов и журнал workspace-mcp.
#[derive(Debug, Serialize)]
pub struct Launched {
    pub output: Output,
    pub files: BTreeMap<String, String>,
    pub journal: Vec<Value>,
}

/// Что запустить: всё проверено [`check`].
pub struct Launch<'a> {
    pub kind: Kind,
    pub workspace: &'a Path,
    pub agent: &'a str,
    pub login: &'a str,
    pub tools: &'a [String],
    pub prompt: &'a str,
    pub schema: &'a str,
    pub timeout: Duration,
    /// Конфиг агента вместо `agents/<имя>.yml` — пробный запуск с экрана настройки (P-36).
    pub config: Option<&'a str>,
    /// События кодовых репозиториев (JSON) для `git_events` workspace-mcp (P-37).
    pub events: Option<&'a str>,
}

fn bad(message: impl Into<String>) -> Error {
    Error::Other(message.into())
}

/// Имя агента, логин и инструменты — из окна; проверяем, прежде чем передать в командную строку.
pub fn check(agent: &str, login: &str, tools: &[String]) -> Result<()> {
    let name_ok = |s: &str, extra: &str| {
        !s.is_empty()
            && s.len() <= 64
            && s.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
            && s.chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || extra.contains(c))
    };
    if !name_ok(agent, "-") {
        return Err(bad(format!("Недопустимое имя агента: {agent}")));
    }
    if !name_ok(&login.to_ascii_lowercase(), "-._") {
        return Err(bad(format!("Недопустимый логин: {login}")));
    }
    if tools.is_empty() {
        return Err(bad("У агента нет инструментов"));
    }
    if let Some(tool) = tools.iter().find(|t| !TOOLS.contains(&t.as_str())) {
        return Err(bad(format!("Неизвестный инструмент: {tool}")));
    }
    Ok(())
}

/// Аргументы workspace-mcp: агент с правами человека, записи — в черновик.
pub fn server_args(server: &Path, workspace: &Path, agent: &str, login: &str, dir: &Path) -> Vec<String> {
    let path = |p: &Path| p.to_string_lossy().into_owned();
    vec![
        path(server),
        "--root".into(),
        path(workspace),
        "--agent".into(),
        agent.into(),
        "--as".into(),
        login.into(),
        "--draft".into(),
        path(&dir.join("draft")),
        "--journal".into(),
        path(&dir.join("journal.jsonl")),
    ]
}

/// Аргументы агента: только инструменты `mcp__pixo__*` из конфига, встроенные выключены.
pub fn launch_args(
    kind: Kind,
    schema: &str,
    schema_file: &Path,
    mcp_file: &Path,
    node: &Path,
    server: &[String],
    tools: &[String],
) -> Result<Vec<String>> {
    let mut args: Vec<String> = Vec::new();
    match kind {
        Kind::Claude => {
            args.extend(
                [
                    "-p",
                    "--output-format",
                    "json",
                    "--json-schema",
                    schema,
                    "--no-session-persistence",
                    "--tools",
                    "",
                    "--strict-mcp-config",
                    "--mcp-config",
                ]
                .map(String::from),
            );
            args.push(mcp_file.to_string_lossy().into_owned());
            args.push("--allowedTools".into());
            args.extend(tools.iter().map(|t| format!("mcp__pixo__{t}")));
        }
        Kind::Codex => {
            let quoted = |s: &str| serde_json::to_string(s).unwrap_or_default();
            let list = server.iter().map(|s| quoted(s)).collect::<Vec<_>>().join(", ");
            args.extend(
                [
                    "exec",
                    "--sandbox",
                    "read-only",
                    "--skip-git-repo-check",
                    "--output-schema",
                ]
                .map(String::from),
            );
            args.push(schema_file.to_string_lossy().into_owned());
            args.push("-c".into());
            args.push(format!(
                "mcp_servers.pixo.command={}",
                quoted(&node.to_string_lossy())
            ));
            args.push("-c".into());
            args.push(format!("mcp_servers.pixo.args=[{list}]"));
            args.push("-".into());
        }
        Kind::Gemini => {
            return Err(bad(
                "Gemini CLI пока не запускает агентов пространства — выберите Claude Code или Codex CLI",
            ))
        }
    }
    Ok(args)
}

/// Файлы черновика: относительные пути с `/`.
fn read_draft(dir: &Path) -> BTreeMap<String, String> {
    let mut files = BTreeMap::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(current) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&current) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if let (Ok(rel), Ok(text)) = (path.strip_prefix(dir), std::fs::read_to_string(&path)) {
                let key = rel
                    .components()
                    .map(|c| c.as_os_str().to_string_lossy().into_owned())
                    .collect::<Vec<_>>()
                    .join("/");
                files.insert(key, text);
            }
        }
    }
    files
}

fn read_journal(file: &Path) -> Vec<Value> {
    std::fs::read_to_string(file)
        .unwrap_or_default()
        .lines()
        .filter_map(|line| serde_json::from_str(line).ok())
        .collect()
}

/// Временная папка запуска; удаляется после чтения черновика.
fn run_dir() -> Result<PathBuf> {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("pixo-launch-{}-{nanos}", std::process::id()));
    std::fs::create_dir_all(dir.join("draft")).map_err(|e| bad(e.to_string()))?;
    Ok(dir)
}

/// Запустить агента с workspace-mcp `server` (путь к `workspace-mcp.mjs`) и Node `node`.
pub fn launch(job: &Launch, node: &Path, server: &Path) -> Result<Launched> {
    if !job.workspace.join(".git").exists() {
        return Err(Error::BadPath(job.workspace.to_string_lossy().into_owned()));
    }
    check(job.agent, job.login, job.tools)?;
    serde_json::from_str::<Value>(job.schema).map_err(|_| bad("Схема ответа — не JSON"))?;
    let program =
        locate_program(job.kind.id()).ok_or_else(|| bad(format!("{} не установлен", job.kind.id())))?;
    let dir = run_dir()?;
    let result = (|| {
        let mut server_args = server_args(server, job.workspace, job.agent, job.login, &dir);
        if let Some(config) = job.config {
            let file = dir.join("agent.yml");
            std::fs::write(&file, config).map_err(|e| bad(e.to_string()))?;
            server_args.push("--config".into());
            server_args.push(file.to_string_lossy().into_owned());
        }
        if let Some(events) = job.events {
            serde_json::from_str::<Value>(events).map_err(|_| bad("События кода — не JSON"))?;
            let file = dir.join("events.json");
            std::fs::write(&file, events).map_err(|e| bad(e.to_string()))?;
            server_args.push("--events".into());
            server_args.push(file.to_string_lossy().into_owned());
        }
        let mcp = serde_json::json!({
            "mcpServers": { "pixo": { "command": node, "args": server_args } }
        });
        let mcp_file = dir.join("mcp.json");
        std::fs::write(&mcp_file, mcp.to_string()).map_err(|e| bad(e.to_string()))?;
        let schema_file = dir.join("schema.json");
        std::fs::write(&schema_file, job.schema).map_err(|e| bad(e.to_string()))?;
        let args = launch_args(
            job.kind,
            job.schema,
            &schema_file,
            &mcp_file,
            node,
            &server_args,
            job.tools,
        )?;
        let output = execute(&program, &args, job.workspace, job.prompt, job.timeout)?;
        Ok(Launched {
            output,
            files: read_draft(&dir.join("draft")),
            journal: read_journal(&dir.join("journal.jsonl")),
        })
    })();
    let _ = std::fs::remove_dir_all(&dir);
    result
}

/// Node для workspace-mcp: нужен 20+; нет — понятная ошибка.
pub fn find_node() -> Result<PathBuf> {
    locate_program("node")
        .ok_or_else(|| bad("Для запуска агентов нужен Node.js 20 или новее — установите его с nodejs.org"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tools(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn checks_names_and_tools() {
        assert!(check("triage", "ivan-petrov", &tools(&["read_task"])).is_ok());
        assert!(check("Triage", "x", &tools(&["read_task"])).is_err());
        assert!(check("../x", "x", &tools(&["read_task"])).is_err());
        assert!(check("triage", "a b", &tools(&["read_task"])).is_err());
        assert!(check("triage", "--root", &tools(&["read_task"])).is_err());
        assert!(check("triage", "x", &[]).is_err());
        assert!(check("triage", "x", &tools(&["Bash"])).is_err());
    }

    #[test]
    fn claude_only_workspace_tools() {
        let server = server_args(
            Path::new("/app/workspace-mcp.mjs"),
            Path::new("/w"),
            "triage",
            "ivan-petrov",
            Path::new("/tmp/run"),
        );
        assert_eq!(
            server[1..9],
            [
                "--root",
                "/w",
                "--agent",
                "triage",
                "--as",
                "ivan-petrov",
                "--draft",
                // Путь собирает Path::join — на Windows разделитель обратный.
                &Path::new("/tmp/run").join("draft").to_string_lossy()
            ]
        );
        let args = launch_args(
            Kind::Claude,
            "{}",
            Path::new("/tmp/run/schema.json"),
            Path::new("/tmp/run/mcp.json"),
            Path::new("/usr/bin/node"),
            &server,
            &tools(&["read_task", "update_task"]),
        )
        .unwrap();
        assert_eq!(
            args[args.len() - 8..],
            [
                "--tools",
                "",
                "--strict-mcp-config",
                "--mcp-config",
                "/tmp/run/mcp.json",
                "--allowedTools",
                "mcp__pixo__read_task",
                "mcp__pixo__update_task",
            ]
        );
    }

    #[test]
    fn codex_and_gemini() {
        let server = tools(&["/app/m.mjs", "--root", "C:\\w"]);
        let args = launch_args(
            Kind::Codex,
            "{}",
            Path::new("/s.json"),
            Path::new("/m.json"),
            Path::new("/usr/bin/node"),
            &server,
            &tools(&["read_task"]),
        )
        .unwrap();
        assert!(args.contains(&"mcp_servers.pixo.command=\"/usr/bin/node\"".to_string()));
        assert!(args.contains(&"mcp_servers.pixo.args=[\"/app/m.mjs\", \"--root\", \"C:\\\\w\"]".to_string()));
        assert_eq!(args.last().map(String::as_str), Some("-"));
        assert!(launch_args(
            Kind::Gemini,
            "{}",
            Path::new("/s.json"),
            Path::new("/m.json"),
            Path::new("/n"),
            &server,
            &tools(&["read_task"]),
        )
        .is_err());
    }

    #[test]
    fn draft_and_journal() {
        let dir = tempfile::tempdir().unwrap();
        let draft = dir.path().join("draft");
        std::fs::create_dir_all(draft.join("tasks")).unwrap();
        std::fs::write(draft.join("tasks/TASK-1.md"), "---\nid: TASK-1\n---\n").unwrap();
        let files = read_draft(&draft);
        assert_eq!(files.keys().collect::<Vec<_>>(), ["tasks/TASK-1.md"]);
        let journal = dir.path().join("journal.jsonl");
        std::fs::write(&journal, "{\"tool\":\"update_task\"}\nне json\n").unwrap();
        assert_eq!(read_journal(&journal).len(), 1);
        assert!(read_journal(&dir.path().join("нет")).is_empty());
    }

    #[test]
    fn launch_needs_git_workspace() {
        let dir = tempfile::tempdir().unwrap();
        let job = Launch {
            kind: Kind::Claude,
            workspace: dir.path(),
            agent: "triage",
            login: "x",
            tools: &tools(&["read_task"]),
            prompt: "",
            schema: "{}",
            timeout: Duration::from_secs(10),
            config: Some("name: x"),
            events: Some("[]"),
        };
        assert!(launch(&job, Path::new("/n"), Path::new("/s")).is_err());
        std::fs::create_dir(dir.path().join(".git")).unwrap();
        let bad_name = Launch { agent: "../x", ..job };
        assert!(launch(&bad_name, Path::new("/n"), Path::new("/s")).is_err());
    }
}
