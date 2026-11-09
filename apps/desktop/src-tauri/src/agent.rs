//! Локальный агент человека (P-29): Claude Code, Codex CLI или Gemini CLI запускается в папке
//! пространства только на чтение; промпт — через stdin, ответ — JSON в stdout. Команды зашиты
//! здесь: окно приложения выбирает только вид агента и не может запустить произвольную программу.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;

use crate::error::{Error, Result};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Claude,
    Codex,
    Gemini,
}

impl Kind {
    pub const ALL: [Kind; 3] = [Kind::Claude, Kind::Codex, Kind::Gemini];

    pub fn parse(value: &str) -> Result<Kind> {
        match value {
            "claude" => Ok(Kind::Claude),
            "codex" => Ok(Kind::Codex),
            "gemini" => Ok(Kind::Gemini),
            other => Err(Error::Other(format!("Неизвестный агент: {other}"))),
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Kind::Claude => "claude",
            Kind::Codex => "codex",
            Kind::Gemini => "gemini",
        }
    }

    fn program(self) -> &'static str {
        self.id()
    }
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Found {
    pub kind: &'static str,
    pub path: String,
}

#[derive(Debug, Serialize)]
pub struct Output {
    pub stdout: String,
    pub stderr: String,
    pub code: Option<i32>,
}

/// Где искать агента: PATH окна приложения на macOS урезан, поэтому — оболочка входа и
/// привычные папки установки.
fn locate(kind: Kind) -> Option<PathBuf> {
    locate_program(kind.program())
}

/// Программа по имени: оболочка входа, затем привычные папки (агенты, Node для workspace-mcp).
pub fn locate_program(name: &str) -> Option<PathBuf> {
    #[cfg(unix)]
    {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
        if let Ok(out) = Command::new(shell)
            .args(["-l", "-c", &format!("command -v {name}")])
            .stdin(Stdio::null())
            .output()
        {
            let path = String::from_utf8_lossy(&out.stdout).trim().to_owned();
            if out.status.success() && path.starts_with('/') && Path::new(&path).is_file() {
                return Some(PathBuf::from(path));
            }
        }
        let home = std::env::var("HOME").unwrap_or_default();
        let dirs = [
            format!("{home}/.local/bin"),
            "/opt/homebrew/bin".into(),
            "/usr/local/bin".into(),
            format!("{home}/.npm-global/bin"),
            format!("{home}/.bun/bin"),
        ];
        dirs.iter().map(|d| Path::new(d).join(name)).find(|p| p.is_file())
    }
    #[cfg(windows)]
    {
        let out = Command::new("where").arg(name).output().ok()?;
        String::from_utf8_lossy(&out.stdout)
            .lines()
            .map(str::trim)
            .find(|l| l.ends_with(".exe") || l.ends_with(".cmd"))
            .map(PathBuf::from)
    }
}

/// Установленные агенты.
pub fn detect() -> Vec<Found> {
    Kind::ALL
        .iter()
        .filter_map(|&kind| {
            locate(kind).map(|path| Found {
                kind: kind.id(),
                path: path.to_string_lossy().into_owned(),
            })
        })
        .collect()
}

/// Пути из `.aiignore` для запрета чтения: только простые шаблоны, без пробелов и кавычек.
pub fn check_deny(patterns: &[String]) -> Result<()> {
    for pattern in patterns {
        let ok = !pattern.is_empty()
            && !pattern.contains("..")
            && pattern
                .chars()
                .all(|c| c.is_alphanumeric() || "_./*-".contains(c));
        if !ok {
            return Err(Error::Other(format!("Недопустимый путь для запрета: {pattern}")));
        }
    }
    Ok(())
}

/// Аргументы запуска. Всё только на чтение: инструменты правки и команд выключены; `tools: false` —
/// без инструментов вовсе (у Claude Code; Codex и Gemini — только на чтение).
pub fn args(kind: Kind, schema: &str, schema_file: &Path, deny: &[String], tools: bool) -> Vec<String> {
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
                ]
                .map(String::from),
            );
            if tools {
                args.extend(["Read", "Grep", "Glob"].map(String::from));
            } else {
                args.push(String::new());
            }
            if tools && !deny.is_empty() {
                args.push("--disallowedTools".into());
                for pattern in deny {
                    let path = pattern.trim_start_matches('/');
                    args.push(format!("Read(./{path})"));
                }
            }
        }
        Kind::Codex => {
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
            args.push("-".into());
        }
        Kind::Gemini => {
            args.extend(["--output-format", "json"].map(String::from));
        }
    }
    args
}

/// Запустить программу: stdin — промпт, ждём не дольше `timeout`, потом убиваем.
pub fn execute(
    program: &Path,
    args: &[String],
    cwd: &Path,
    stdin: &str,
    timeout: Duration,
) -> Result<Output> {
    let mut child = Command::new(program)
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| Error::Other(format!("Не удалось запустить агента: {e}")))?;
    if let Some(mut input) = child.stdin.take() {
        let text = stdin.to_owned();
        std::thread::spawn(move || {
            let _ = input.write_all(text.as_bytes());
        });
    }
    let mut out = child.stdout.take().expect("stdout");
    let mut err = child.stderr.take().expect("stderr");
    let out_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = out.read_to_end(&mut buf);
        buf
    });
    let err_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = err.read_to_end(&mut buf);
        buf
    });
    let started = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| Error::Other(e.to_string()))? {
            break status;
        }
        if started.elapsed() > timeout {
            let _ = child.kill();
            let _ = child.wait();
            return Err(Error::Other(format!(
                "Агент не ответил за {} с — остановлен",
                timeout.as_secs()
            )));
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    let stdout = String::from_utf8_lossy(&out_thread.join().unwrap_or_default()).into_owned();
    let stderr = String::from_utf8_lossy(&err_thread.join().unwrap_or_default()).into_owned();
    Ok(Output {
        stdout,
        stderr: stderr
            .chars()
            .rev()
            .take(4000)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect(),
        code: status.code(),
    })
}

/// Запуск агента в рабочей копии `workspace` (папка с `.git`).
pub fn run(
    kind: Kind,
    workspace: &Path,
    prompt: &str,
    schema: &str,
    deny: &[String],
    tools: bool,
    timeout: Duration,
) -> Result<Output> {
    if !workspace.join(".git").exists() {
        return Err(Error::BadPath(workspace.to_string_lossy().into_owned()));
    }
    serde_json::from_str::<serde_json::Value>(schema)
        .map_err(|_| Error::Other("Схема ответа — не JSON".into()))?;
    check_deny(deny)?;
    let program = locate(kind).ok_or_else(|| Error::Other(format!("{} не установлен", kind.id())))?;
    let dir = std::env::temp_dir().join(format!("pixo-agent-{}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| Error::Other(e.to_string()))?;
    let schema_file = dir.join("schema.json");
    std::fs::write(&schema_file, schema).map_err(|e| Error::Other(e.to_string()))?;
    let args = args(kind, schema, &schema_file, deny, tools);
    let result = execute(&program, &args, workspace, prompt, timeout);
    let _ = std::fs::remove_file(&schema_file);
    result
}

/// Строка журнала `ai-requests.log` — без текста промпта и ответа (НФТ «Безопасность»).
pub fn log_entry(
    kind: Kind,
    purpose: &str,
    sources: &[String],
    chars: usize,
    result: &Result<Output>,
    elapsed: Duration,
    time: u64,
) -> Value {
    let (status, code) = match result {
        Ok(out) if out.code == Some(0) => ("ok", out.code),
        Ok(out) => ("failed", out.code),
        Err(_) => ("error", None),
    };
    serde_json::json!({
        "time": time,
        "agent": kind.id(),
        "purpose": purpose,
        "sources": sources,
        "chars": chars,
        "status": status,
        "code": code,
        "seconds": (elapsed.as_secs_f64() * 10.0).round() / 10.0,
    })
}

/// Дописать строку в журнал. Ошибка записи журнала запуск не ломает.
pub fn append_log(dir: &Path, entry: &Value) {
    let _ = std::fs::create_dir_all(dir);
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("ai-requests.log"))
    {
        let _ = writeln!(file, "{entry}");
    }
}

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kinds() {
        assert_eq!(Kind::parse("codex").unwrap(), Kind::Codex);
        assert!(Kind::parse("sh").is_err());
    }

    #[test]
    fn claude_read_only_with_deny() {
        let args = args(
            Kind::Claude,
            "{}",
            Path::new("/tmp/s.json"),
            &["finance/**".into(), "/secrets/**".into()],
            true,
        );
        assert_eq!(
            args,
            [
                "-p",
                "--output-format",
                "json",
                "--json-schema",
                "{}",
                "--no-session-persistence",
                "--tools",
                "Read",
                "Grep",
                "Glob",
                "--disallowedTools",
                "Read(./finance/**)",
                "Read(./secrets/**)",
            ]
        );
    }

    #[test]
    fn claude_without_tools() {
        let args = args(
            Kind::Claude,
            "{}",
            Path::new("/tmp/s.json"),
            &["finance/**".into()],
            false,
        );
        assert_eq!(args[args.len() - 2..], ["--tools", ""]);
        assert!(!args.iter().any(|a| a.starts_with("Read")));
    }

    #[test]
    fn log_without_text() {
        let ok = Ok(Output {
            stdout: "секрет ответа".into(),
            stderr: String::new(),
            code: Some(0),
        });
        let entry = log_entry(
            Kind::Claude,
            "ask",
            &["docs/a.md#L3".into()],
            120,
            &ok,
            Duration::from_millis(4321),
            7,
        );
        assert_eq!(
            entry,
            serde_json::json!({
                "time": 7, "agent": "claude", "purpose": "ask", "sources": ["docs/a.md#L3"],
                "chars": 120, "status": "ok", "code": 0, "seconds": 4.3,
            })
        );
        assert!(!entry.to_string().contains("секрет"));
        let failed = Ok(Output {
            stdout: String::new(),
            stderr: String::new(),
            code: Some(1),
        });
        assert_eq!(
            log_entry(Kind::Codex, "estimate", &[], 1, &failed, Duration::ZERO, 0)["status"],
            "failed"
        );
        let err = Err(Error::Other("x".into()));
        assert_eq!(
            log_entry(Kind::Gemini, "estimate", &[], 1, &err, Duration::ZERO, 0)["status"],
            "error"
        );
        let dir = tempfile::tempdir().unwrap();
        append_log(dir.path(), &entry);
        append_log(dir.path(), &entry);
        let text = std::fs::read_to_string(dir.path().join("ai-requests.log")).unwrap();
        assert_eq!(text.lines().count(), 2);
        assert!(now() > 0);
    }

    #[test]
    fn codex_and_gemini() {
        let codex = args(Kind::Codex, "{}", Path::new("/tmp/s.json"), &[], true);
        assert_eq!(codex[..3], ["exec", "--sandbox", "read-only"]);
        assert_eq!(codex.last().unwrap(), "-");
        assert!(codex.contains(&"/tmp/s.json".to_string()));
        assert_eq!(
            args(Kind::Gemini, "{}", Path::new("/tmp/s.json"), &[], true),
            ["--output-format", "json"]
        );
    }

    #[test]
    fn deny_patterns() {
        assert!(check_deny(&["finance/**".into(), "**/*.key".into()]).is_ok());
        assert!(check_deny(&["a b".into()]).is_err());
        assert!(check_deny(&["../x".into()]).is_err());
        assert!(check_deny(&["".into()]).is_err());
        assert!(check_deny(&["x\"".into()]).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn execute_passes_stdin_and_times_out() {
        let dir = tempfile::tempdir().unwrap();
        let out = execute(
            Path::new("/bin/cat"),
            &[],
            dir.path(),
            "{\"a\":1}",
            Duration::from_secs(5),
        )
        .unwrap();
        assert_eq!(out.stdout, "{\"a\":1}");
        assert_eq!(out.code, Some(0));
        let slow = execute(
            Path::new("/bin/sleep"),
            &["5".into()],
            dir.path(),
            "",
            Duration::from_millis(300),
        );
        assert!(slow.unwrap_err().to_string().contains("не ответил"));
    }

    #[test]
    fn run_needs_git_workspace_and_json_schema() {
        let dir = tempfile::tempdir().unwrap();
        let err = run(
            Kind::Claude,
            dir.path(),
            "x",
            "{}",
            &[],
            true,
            Duration::from_secs(1),
        );
        assert!(matches!(err, Err(Error::BadPath(_))));
        std::fs::create_dir(dir.path().join(".git")).unwrap();
        let err = run(
            Kind::Claude,
            dir.path(),
            "x",
            "не json",
            &[],
            true,
            Duration::from_secs(1),
        );
        assert!(err.unwrap_err().to_string().contains("не JSON"));
        let err = run(
            Kind::Claude,
            dir.path(),
            "x",
            "{}",
            &["a b".into()],
            true,
            Duration::from_secs(1),
        );
        assert!(err.unwrap_err().to_string().contains("Недопустимый"));
    }
}
