//! Команды Tauri: тонкая обёртка над `auth` и `git`. Токен в интерфейс не возвращается никогда.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::auth::{self, DeviceCode, DeviceFlow, GitCredentials, HostKind, Provider};
use crate::error::{Error, Result};
use crate::git::{Author, ChangedFile, PushOutcome, RebaseOutcome, Repo, Resolutions, Revision, Status};
use crate::keychain::TokenStore;

/// Состояние приложения: хранилище токенов и начатые входы.
pub struct AppState {
    pub store: Arc<dyn TokenStore>,
    pending: Mutex<HashMap<String, (Provider, DeviceCode)>>,
}

impl AppState {
    pub fn new(store: Arc<dyn TokenStore>) -> Self {
        Self {
            store,
            pending: Mutex::new(HashMap::new()),
        }
    }
}

/// Хостинг, к которому относится вызов.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Host {
    pub kind: HostKind,
    pub base_url: Option<String>,
}

impl Host {
    /// Хостинг с OAuth-приложением (device flow); без `client_id` — только по токену доступа.
    fn provider(&self) -> Result<Provider> {
        let configured = match self.kind {
            HostKind::Gitlab => Provider::gitlab(self.base_url.as_deref(), None),
            HostKind::Github => Provider::github(self.base_url.as_deref(), None),
        };
        match configured {
            Err(Error::NotConfigured(_)) => Ok(Provider::without_oauth(self.kind, self.base_url.as_deref())),
            other => other,
        }
    }
}

/// Можно ли войти через OAuth (device flow); иначе — токеном доступа.
#[tauri::command]
pub fn auth_oauth_available(host: Host) -> Result<bool> {
    Ok(host.provider()?.has_oauth())
}

/// Вход токеном доступа: проверяем на хостинге, сохраняем только в keychain.
#[tauri::command]
pub async fn auth_token(
    host: Host,
    token: crate::secret::Secret,
    state: State<'_, AppState>,
) -> Result<crate::hosting::HostingUser> {
    let provider = host.provider()?;
    let store = state.store.clone();
    blocking(move || {
        let user = crate::hosting::current_user(&crate::hosting::api_base(&provider), &token)?;
        store.set(&provider.account(), &token)?;
        Ok(user)
    })
    .await
}

/// Кто вошёл (по токену из keychain).
#[tauri::command]
pub async fn auth_user(host: Host, state: State<'_, AppState>) -> Result<crate::hosting::HostingUser> {
    let provider = host.provider()?;
    let credentials = credentials(&host, state.store.as_ref())?;
    blocking(move || crate::hosting::current_user(&crate::hosting::api_base(&provider), &credentials.token))
        .await
}

/// Проекты, где человек участник, — выбор репозитория данных при подключении.
#[tauri::command]
pub async fn hosting_projects(
    host: Host,
    search: String,
    state: State<'_, AppState>,
) -> Result<Vec<crate::hosting::HostingProject>> {
    let provider = host.provider()?;
    let credentials = credentials(&host, state.store.as_ref())?;
    blocking(move || {
        crate::hosting::member_projects(&crate::hosting::api_base(&provider), &credentials.token, &search)
    })
    .await
}

/// То, что видит человек при входе.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCodeView {
    pub user_code: String,
    pub verification_uri: String,
    pub verification_uri_complete: Option<String>,
    pub expires_in: u64,
}

async fn blocking<T: Send + 'static>(job: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|error| Error::Other(error.to_string()))?
}

fn credentials(host: &Host, store: &dyn TokenStore) -> Result<GitCredentials> {
    GitCredentials::from_store(&host.provider()?, store)
}

#[tauri::command]
pub async fn auth_start(host: Host, state: State<'_, AppState>) -> Result<DeviceCodeView> {
    let provider = host.provider()?;
    let store = state.store.clone();
    let (provider, code) = blocking(move || {
        let code = DeviceFlow::new(provider.clone(), store.as_ref()).start()?;
        Ok((provider, code))
    })
    .await?;
    let view = DeviceCodeView {
        user_code: code.user_code.clone(),
        verification_uri: code.verification_uri.clone(),
        verification_uri_complete: code.verification_uri_complete.clone(),
        expires_in: code.expires_in,
    };
    state
        .pending
        .lock()
        .map_err(|_| Error::Other("состояние входа повреждено".into()))?
        .insert(code.user_code.clone(), (provider, code));
    Ok(view)
}

/// Ждёт подтверждения входа. Возвращает учётную запись (`gitlab.com`), токен остаётся в keychain.
#[tauri::command]
pub async fn auth_wait(user_code: String, state: State<'_, AppState>) -> Result<String> {
    let (provider, code) = state
        .pending
        .lock()
        .map_err(|_| Error::Other("состояние входа повреждено".into()))?
        .remove(&user_code)
        .ok_or(Error::Expired)?;
    let store = state.store.clone();
    blocking(move || {
        DeviceFlow::new(provider.clone(), store.as_ref()).wait(&code, std::thread::sleep)?;
        Ok(provider.account())
    })
    .await
}

#[tauri::command]
pub fn auth_status(host: Host, state: State<'_, AppState>) -> Result<bool> {
    auth::is_signed_in(&host.provider()?, state.store.as_ref())
}

#[tauri::command]
pub fn auth_sign_out(host: Host, state: State<'_, AppState>) -> Result<()> {
    auth::sign_out(&host.provider()?, state.store.as_ref())
}

#[tauri::command]
pub async fn repo_clone(
    url: String,
    path: PathBuf,
    host: Host,
    state: State<'_, AppState>,
) -> Result<Status> {
    let credentials = credentials(&host, state.store.as_ref())?;
    blocking(move || Repo::clone(&url, &path, Some(&credentials))?.status()).await
}

#[tauri::command]
pub async fn repo_status(path: PathBuf) -> Result<Status> {
    blocking(move || Repo::open(&path)?.status()).await
}

#[tauri::command]
pub async fn repo_fetch(path: PathBuf, host: Host, state: State<'_, AppState>) -> Result<Status> {
    let credentials = credentials(&host, state.store.as_ref())?;
    blocking(move || {
        let repo = Repo::open(&path)?;
        repo.fetch(Some(&credentials))?;
        repo.status()
    })
    .await
}

#[tauri::command]
pub async fn repo_commit(
    path: PathBuf,
    message: String,
    author_name: String,
    author_email: String,
) -> Result<Option<String>> {
    let author = Author {
        name: author_name,
        email: author_email,
    };
    blocking(move || {
        Ok(Repo::open(&path)?
            .commit_all(&message, &author)?
            .map(|oid| oid.to_string()))
    })
    .await
}

#[tauri::command]
pub async fn repo_rebase(
    path: PathBuf,
    author_name: String,
    author_email: String,
    resolutions: Option<Resolutions>,
) -> Result<RebaseOutcome> {
    let author = Author {
        name: author_name,
        email: author_email,
    };
    let resolutions = resolutions.unwrap_or_default();
    blocking(move || Repo::open(&path)?.rebase_with_resolutions(&author, &resolutions)).await
}

#[tauri::command]
pub async fn repo_read_at(path: PathBuf, revision: Revision, file: String) -> Result<Option<String>> {
    blocking(move || Repo::open(&path)?.read_at(revision, &file)).await
}

#[tauri::command]
pub async fn repo_push(path: PathBuf, host: Host, state: State<'_, AppState>) -> Result<PushOutcome> {
    let credentials = credentials(&host, state.store.as_ref())?;
    blocking(move || Repo::open(&path)?.push(Some(&credentials))).await
}

/// Ветка от `origin/main` с файлами, push и MR/PR — импорт (M8) и изменения на утверждение.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn repo_propose(
    path: PathBuf,
    host: Host,
    branch: String,
    files: Vec<(String, Option<String>)>,
    message: String,
    author_name: String,
    author_email: String,
    title: String,
    description: String,
    state: State<'_, AppState>,
) -> Result<crate::hosting::MergeRequest> {
    let provider = host.provider()?;
    let credentials = credentials(&host, state.store.as_ref())?;
    let author = Author {
        name: author_name,
        email: author_email,
    };
    blocking(move || {
        let repo = Repo::open(&path)?;
        repo.fetch(Some(&credentials))?;
        repo.commit_to_branch(&branch, &files, &message, &author)?;
        if let PushOutcome::Rejected { reason } = repo.push_branch(&branch, Some(&credentials))? {
            return Err(Error::Http(format!("push ветки {branch} отклонён: {reason}")));
        }
        let project = crate::hosting::project_path(&repo.origin_url()?)?;
        let draft = crate::hosting::MergeRequestDraft {
            source: branch,
            target: "main".into(),
            title,
            description,
        };
        crate::hosting::open_merge_request(
            provider.kind,
            &crate::hosting::api_base(&provider),
            &credentials.token,
            &project,
            &draft,
        )
    })
    .await
}

/// API GitLab от имени человека (экран «Участники и доступ»): проект — из `origin`.
#[tauri::command]
pub async fn hosting_api(
    path: PathBuf,
    host: Host,
    method: String,
    endpoint: String,
    body: Option<serde_json::Value>,
    state: State<'_, AppState>,
) -> Result<serde_json::Value> {
    let provider = host.provider()?;
    if provider.kind != HostKind::Gitlab {
        return Err(Error::Other("Экран доступа работает с GitLab".into()));
    }
    let credentials = credentials(&host, state.store.as_ref())?;
    blocking(move || {
        let project = crate::hosting::project_path(&Repo::open(&path)?.origin_url()?)?;
        if !crate::hosting::allowed_endpoint(&method, &endpoint, &project) {
            return Err(Error::Other(format!("Запрос {method} {endpoint} не разрешён")));
        }
        crate::hosting::gitlab_call(
            &crate::hosting::api_base(&provider),
            &credentials.token,
            &method,
            &endpoint,
            body.as_ref(),
        )
    })
    .await
}

/// Адрес проекта на хостинге (`group/project`) — для запросов к API.
#[tauri::command]
pub async fn repo_project(path: PathBuf) -> Result<String> {
    blocking(move || crate::hosting::project_path(&Repo::open(&path)?.origin_url()?)).await
}

#[tauri::command]
pub async fn repo_outgoing(path: PathBuf) -> Result<Vec<String>> {
    blocking(move || Repo::open(&path)?.outgoing()).await
}

#[tauri::command]
pub async fn repo_changes(path: PathBuf) -> Result<Vec<ChangedFile>> {
    blocking(move || Repo::open(&path)?.changes()).await
}

#[tauri::command]
pub async fn repo_read_head(path: PathBuf, file: String) -> Result<Option<String>> {
    blocking(move || Repo::open(&path)?.read_head(&file)).await
}

#[tauri::command]
pub async fn repo_read_work(path: PathBuf, file: String) -> Result<Option<String>> {
    blocking(move || Repo::open(&path)?.read_work(&file)).await
}

#[tauri::command]
pub async fn repo_commit_paths(
    path: PathBuf,
    files: Vec<String>,
    message: String,
    author_name: String,
    author_email: String,
) -> Result<Option<String>> {
    let author = Author {
        name: author_name,
        email: author_email,
    };
    blocking(move || {
        Ok(Repo::open(&path)?
            .commit_paths(&files, &message, &author)?
            .map(|oid| oid.to_string()))
    })
    .await
}

#[tauri::command]
pub async fn repo_head(path: PathBuf) -> Result<Option<String>> {
    blocking(move || Repo::open(&path)?.head()).await
}

#[tauri::command]
pub async fn repo_reset_hard(path: PathBuf, commit: String) -> Result<()> {
    blocking(move || Repo::open(&path)?.reset_hard(&commit)).await
}

#[tauri::command]
pub async fn repo_list(path: PathBuf, dir: String) -> Result<Vec<String>> {
    blocking(move || Repo::open(&path)?.list_files(&dir)).await
}

#[tauri::command]
pub async fn repo_write_work(path: PathBuf, file: String, text: Option<String>) -> Result<()> {
    blocking(move || Repo::open(&path)?.write_work(&file, text.as_deref())).await
}

#[tauri::command]
pub async fn repo_snapshot(path: PathBuf) -> Result<Vec<crate::git::SnapshotEntry>> {
    blocking(move || Repo::open(&path)?.snapshot()).await
}

#[tauri::command]
pub async fn repo_move(path: PathBuf, from: String, to: String) -> Result<()> {
    blocking(move || Repo::open(&path)?.move_path(&from, &to)).await
}

#[tauri::command]
pub async fn repo_remove(path: PathBuf, file: String) -> Result<()> {
    blocking(move || Repo::open(&path)?.remove_path(&file)).await
}

#[tauri::command]
pub async fn repo_read_many(
    path: PathBuf,
    files: Vec<String>,
) -> Result<std::collections::HashMap<String, Option<String>>> {
    blocking(move || Ok(Repo::open(&path)?.read_many(&files)?.into_iter().collect())).await
}

#[tauri::command]
pub async fn repo_file_history(
    path: PathBuf,
    file: String,
    limit: Option<usize>,
) -> Result<Vec<crate::git::HistoryEntry>> {
    blocking(move || Repo::open(&path)?.file_history(&file, limit.unwrap_or(50))).await
}

#[tauri::command]
pub async fn repo_commits_since(
    path: PathBuf,
    from: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<crate::git::CommitEntry>> {
    blocking(move || Repo::open(&path)?.commits_since(from.as_deref(), limit.unwrap_or(200))).await
}

#[tauri::command]
pub async fn repo_read_at_commit(path: PathBuf, commit: String, file: String) -> Result<Option<String>> {
    blocking(move || Repo::open(&path)?.read_at_commit(&commit, &file)).await
}

/// Установленные локальные агенты (P-29).
#[tauri::command]
pub async fn agent_detect() -> Result<Vec<crate::agent::Found>> {
    blocking(|| Ok(crate::agent::detect())).await
}

/// Запуск локального агента в рабочей копии только на чтение; не дольше 10 минут. `tools: false` —
/// без инструментов (ответ только по промпту). В журнал `ai-requests.log` — без текста: агент,
/// назначение, пути источников, объём, итог и время.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn agent_run(
    path: PathBuf,
    kind: String,
    purpose: String,
    prompt: String,
    schema: String,
    deny: Vec<String>,
    sources: Vec<String>,
    tools: bool,
    timeout_secs: u64,
    app: tauri::AppHandle,
) -> Result<crate::agent::Output> {
    use tauri::Manager;
    let kind = crate::agent::Kind::parse(&kind)?;
    let timeout = std::time::Duration::from_secs(timeout_secs.clamp(10, 600));
    let log_dir = app.path().app_log_dir().ok();
    blocking(move || {
        let started = std::time::Instant::now();
        let result = crate::agent::run(kind, &path, &prompt, &schema, &deny, tools, timeout);
        if let Some(dir) = log_dir {
            let entry = crate::agent::log_entry(
                kind,
                &purpose,
                &sources,
                prompt.chars().count(),
                &result,
                started.elapsed(),
                crate::agent::now(),
            );
            crate::agent::append_log(&dir, &entry);
        }
        result
    })
    .await
}

/// Запуск агента пространства из приложения (P-33): локальный агент + workspace-mcp, записи — в
/// черновик. Журнал `ai-requests.log` — назначение `agent:<имя>` и пути изменённых файлов.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn agent_launch(
    path: PathBuf,
    kind: String,
    agent: String,
    login: String,
    tools: Vec<String>,
    prompt: String,
    schema: String,
    timeout_secs: u64,
    config: Option<String>,
    events: Option<String>,
    app: tauri::AppHandle,
) -> Result<crate::launch::Launched> {
    use tauri::Manager;
    let kind = crate::agent::Kind::parse(&kind)?;
    let timeout = std::time::Duration::from_secs(timeout_secs.clamp(10, 900));
    let log_dir = app.path().app_log_dir().ok();
    let server = app
        .path()
        .resolve("workspace-mcp.mjs", tauri::path::BaseDirectory::Resource)
        .map_err(|e| Error::Other(format!("Нет workspace-mcp в приложении: {e}")))?;
    blocking(move || {
        let node = crate::launch::find_node()?;
        let started = std::time::Instant::now();
        let job = crate::launch::Launch {
            kind,
            workspace: &path,
            agent: &agent,
            login: &login,
            tools: &tools,
            prompt: &prompt,
            schema: &schema,
            timeout,
            config: config.as_deref(),
            events: events.as_deref(),
        };
        let result = crate::launch::launch(&job, &node, &server);
        if let Some(dir) = log_dir {
            let sources: Vec<String> = match &result {
                Ok(done) => done.files.keys().cloned().collect(),
                Err(_) => Vec::new(),
            };
            let output = match &result {
                Ok(done) => Ok(crate::agent::Output {
                    stdout: String::new(),
                    stderr: String::new(),
                    code: done.output.code,
                }),
                Err(error) => Err(Error::Other(error.to_string())),
            };
            let entry = crate::agent::log_entry(
                kind,
                &format!("agent:{agent}"),
                &sources,
                prompt.chars().count(),
                &output,
                started.elapsed(),
                crate::agent::now(),
            );
            crate::agent::append_log(&dir, &entry);
        }
        result
    })
    .await
}

/// Сохранить экспорт (E-05): файл в «Загрузки» пользователя, путь — в ответе.
#[tauri::command]
pub async fn save_export(name: String, bytes: Vec<u8>) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move || {
        // Имя файла без путей: только имя.
        let clean = name.replace(['/', '\\'], "_");
        if clean.is_empty() || clean.starts_with('.') {
            return Err(Error::Other("Некорректное имя файла".into()));
        }
        let home = std::env::var("HOME")
            .or_else(|_| std::env::var("USERPROFILE"))
            .map_err(|_| Error::Other("Не найти домашнюю папку".into()))?;
        let dir = PathBuf::from(home).join("Downloads");
        std::fs::create_dir_all(&dir).map_err(|e| Error::Other(e.to_string()))?;
        let mut path = dir.join(&clean);
        // Не перезаписывать существующие: добавляем « (2)», « (3)»…
        let stem = path
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        let ext = path
            .extension()
            .map(|s| format!(".{}", s.to_string_lossy()))
            .unwrap_or_default();
        let mut n = 2;
        while path.exists() {
            path = dir.join(format!("{stem} ({n}){ext}"));
            n += 1;
        }
        std::fs::write(&path, bytes).map_err(|e| Error::Other(e.to_string()))?;
        Ok(path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| Error::Other(e.to_string()))?
}
