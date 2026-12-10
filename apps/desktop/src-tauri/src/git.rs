//! Git-слой поверх libgit2: clone, fetch, commit, rebase на `origin/main`, push.
//! Токен передаётся только через callback учётных данных и не пишется в `.git/config`.

use std::cell::Cell;
use std::path::{Component, Path, PathBuf};

use git2::build::CheckoutBuilder;
use git2::{
    Cred, CredentialType, ErrorCode, FetchOptions, IndexAddOption, Oid, PushOptions, RebaseOptions,
    RemoteCallbacks, Repository, Signature, StatusOptions,
};
use serde::Serialize;

use crate::auth::GitCredentials;
use crate::error::{Error, Result};

pub const REMOTE: &str = "origin";
pub const BRANCH: &str = "main";
const LOCAL_REF: &str = "refs/heads/main";
const UPSTREAM_REF: &str = "refs/remotes/origin/main";

/// Автор коммита.
#[derive(Debug, Clone)]
pub struct Author {
    pub name: String,
    pub email: String,
}

impl Author {
    fn signature(&self) -> Result<Signature<'static>> {
        Ok(Signature::now(&self.name, &self.email)?)
    }
}

/// Состояние рабочей копии.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Status {
    /// Изменённых, новых и удалённых файлов, ещё не в коммите.
    pub changed: usize,
    /// Коммитов, которых нет в `origin/main`.
    pub ahead: usize,
    /// Коммитов `origin/main`, которых нет локально.
    pub behind: usize,
}

/// Изменённый файл рабочей копии (путь через `/` от корня).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ChangedFile {
    pub path: String,
    pub state: ChangeState,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ChangeState {
    Added,
    Modified,
    Deleted,
}

/// Запись истории файла.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub commit: String,
    /// Путь файла в этом коммите (до переименования — старый).
    pub path: String,
    pub author: String,
    pub email: String,
    /// Время коммита, секунды Unix.
    pub time: i64,
    /// Первая строка сообщения.
    pub summary: String,
    /// Имя агента из трейлера `Agent:` — коммит сделал агент.
    pub agent: Option<String>,
}

/// Коммит со списком изменённых файлов — для уведомлений (M9).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitEntry {
    pub commit: String,
    /// Первый родитель; `None` — первый коммит репозитория.
    pub parent: Option<String>,
    pub author: String,
    pub email: String,
    /// Время коммита, секунды Unix.
    pub time: i64,
    pub summary: String,
    pub agent: Option<String>,
    /// Изменённые пути относительно первого родителя (удалённые — старым путём).
    pub paths: Vec<String>,
}

fn history_entry(commit: &git2::Commit, path: &Path) -> Result<HistoryEntry> {
    let message = commit.message().unwrap_or_default();
    let agent = message
        .lines()
        .find_map(|line| line.strip_prefix("Agent: "))
        .map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty());
    let author = commit.author();
    Ok(HistoryEntry {
        commit: commit.id().to_string(),
        path: path.to_string_lossy().replace('\\', "/"),
        author: author.name().unwrap_or_default().to_owned(),
        email: author.email().unwrap_or_default().to_owned(),
        time: commit.time().seconds(),
        summary: message.lines().next().unwrap_or_default().to_owned(),
        agent,
    })
}

/// Сколько байт начала Markdown-файла отдаёт снимок: хватает на frontmatter и заголовок.
pub const SNAPSHOT_HEAD: usize = 4096;

/// Файл пространства в снимке для дерева.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SnapshotEntry {
    pub path: String,
    pub head: Option<String>,
}

/// Версия файла для слияния.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Revision {
    /// Общий предок локальной ветки и `origin/main`.
    Base,
    /// Локальная ветка.
    Ours,
    /// `origin/main`.
    Theirs,
}

/// Готовое содержимое файлов для rebase: путь → текст, `None` — удалить.
pub type Resolutions = std::collections::HashMap<String, Option<String>>;

/// Чем закончился rebase на `origin/main`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum RebaseOutcome {
    /// Локальная ветка уже содержит `origin/main`.
    UpToDate,
    /// Локальных коммитов не было — ветка просто передвинута.
    FastForwarded,
    /// Локальные коммиты переложены поверх `origin/main`.
    Rebased { commits: usize },
    /// Конфликт: rebase отменён, рабочая копия как до него. Слияние — в P-08.
    Conflict { paths: Vec<String> },
}

/// Чем закончился push.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum PushOutcome {
    Pushed,
    /// Хостинг отклонил push: non-fast-forward или защита ветки.
    Rejected {
        reason: String,
    },
}

/// Callback-и с учётными данными. libgit2 зовёт callback повторно при неудаче,
/// поэтому вторая попытка с тем же токеном — сразу ошибка, без бесконечного цикла.
fn callbacks<'a>(credentials: Option<&'a GitCredentials>, attempts: &'a Cell<u8>) -> RemoteCallbacks<'a> {
    let mut callbacks = RemoteCallbacks::new();
    callbacks.credentials(move |_url, _username, allowed| {
        let Some(credentials) = credentials else {
            return Err(git2::Error::from_str("нужен вход на хостинг"));
        };
        if !allowed.contains(CredentialType::USER_PASS_PLAINTEXT) {
            return Err(git2::Error::from_str("хостинг не принимает вход по токену"));
        }
        attempts.set(attempts.get() + 1);
        if attempts.get() > 1 {
            return Err(git2::Error::from_str("токен не подошёл — войдите заново"));
        }
        Cred::userpass_plaintext(&credentials.username, credentials.token.expose())
    });
    callbacks
}

/// Рабочая копия репозитория данных.
pub struct Repo {
    repo: Repository,
}

impl Repo {
    /// Клонирует `main` из `url` в `path`. Переводы строк не трогаются, даже если в системном
    /// конфиге git стоит `core.autocrlf=true` (так на Windows): файлы данных сверяются байт-в-байт.
    pub fn clone(url: &str, path: &Path, credentials: Option<&GitCredentials>) -> Result<Self> {
        let existed = path.exists();
        // Папка уже была git-репозиторием (повторное подключение пространства в ту же папку,
        // прошлый клон, чей конфиг остался) — `origin` там уже есть, и init с origin_url упал бы
        // с «remote 'origin' already exists». Убираем старый remote: URL пересоздадим своим.
        if let Ok(previous) = Repository::open(path) {
            let _ = previous.remote_delete(REMOTE);
        }
        let mut init = git2::RepositoryInitOptions::new();
        init.initial_head(BRANCH).origin_url(url);
        let repo = Repository::init_opts(path, &init)?;
        {
            let mut config = repo.config()?;
            config.set_bool("core.autocrlf", false)?;
            config.set_str("core.eol", "lf")?;
            config.set_str(&format!("branch.{BRANCH}.remote"), REMOTE)?;
            config.set_str(&format!("branch.{BRANCH}.merge"), LOCAL_REF)?;
        }
        let this = Self { repo };
        let result = this.fetch(credentials).and_then(|()| {
            let upstream = this.upstream_oid()?.ok_or(Error::NoUpstream)?;
            this.repo.reference(LOCAL_REF, upstream, true, "clone")?;
            this.repo.set_head(LOCAL_REF)?;
            let mut checkout = CheckoutBuilder::new();
            checkout.force();
            this.repo.checkout_head(Some(&mut checkout))?;
            Ok(())
        });
        if let Err(error) = result {
            // Не оставлять полупустую папку: следующий клон в то же место должен пройти.
            if !existed {
                let _ = std::fs::remove_dir_all(path);
            }
            return Err(error);
        }
        Ok(this)
    }

    pub fn open(path: &Path) -> Result<Self> {
        Ok(Self {
            repo: Repository::open(path)?,
        })
    }

    pub fn path(&self) -> &Path {
        self.repo.workdir().unwrap_or_else(|| self.repo.path())
    }

    /// Обновляет `origin/main`.
    pub fn fetch(&self, credentials: Option<&GitCredentials>) -> Result<()> {
        let attempts = Cell::new(0);
        let mut options = FetchOptions::new();
        options.remote_callbacks(callbacks(credentials, &attempts));
        let mut remote = self.repo.find_remote(REMOTE)?;
        remote
            .fetch(
                &[format!("+{LOCAL_REF}:{UPSTREAM_REF}")],
                Some(&mut options),
                None,
            )
            .map_err(network)?;
        Ok(())
    }

    pub fn status(&self) -> Result<Status> {
        let mut options = StatusOptions::new();
        options
            .include_untracked(true)
            .recurse_untracked_dirs(true)
            .include_ignored(false);
        let changed = self.repo.statuses(Some(&mut options))?.len();
        let (ahead, behind) = match (self.head_oid()?, self.upstream_oid()?) {
            (Some(local), Some(upstream)) => self.repo.graph_ahead_behind(local, upstream)?,
            (Some(local), None) => (self.count_commits(local)?, 0),
            _ => (0, 0),
        };
        Ok(Status {
            changed,
            ahead,
            behind,
        })
    }

    /// Изменённые, новые и удалённые файлы — по одному на путь.
    pub fn changes(&self) -> Result<Vec<ChangedFile>> {
        let mut options = StatusOptions::new();
        options
            .include_untracked(true)
            .recurse_untracked_dirs(true)
            .include_ignored(false);
        let mut files = Vec::new();
        for entry in self.repo.statuses(Some(&mut options))?.iter() {
            let Ok(path) = entry.path() else { continue };
            let status = entry.status();
            let state = if status.is_wt_deleted() || status.is_index_deleted() {
                ChangeState::Deleted
            } else if status.is_wt_new() || status.is_index_new() {
                ChangeState::Added
            } else {
                ChangeState::Modified
            };
            files.push(ChangedFile {
                path: path.to_owned(),
                state,
            });
        }
        files.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(files)
    }

    /// Файл в последнем коммите; `None` — его там нет.
    pub fn read_head(&self, path: &str) -> Result<Option<String>> {
        let relative = checked_path(path)?;
        let Some(head) = self.head_oid()? else {
            return Ok(None);
        };
        let tree = self.repo.find_commit(head)?.tree()?;
        let entry = match tree.get_path(&relative) {
            Ok(entry) => entry,
            Err(error) if error.code() == ErrorCode::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        let blob = self.repo.find_blob(entry.id())?;
        Ok(Some(String::from_utf8_lossy(blob.content()).into_owned()))
    }

    /// Файл на общей базе, на локальной ветке или в `origin/main`; `None` — его там нет.
    pub fn read_at(&self, revision: Revision, path: &str) -> Result<Option<String>> {
        let relative = checked_path(path)?;
        let oid = match revision {
            Revision::Ours => self.head_oid()?,
            Revision::Theirs => self.upstream_oid()?,
            Revision::Base => match (self.head_oid()?, self.upstream_oid()?) {
                (Some(local), Some(upstream)) => match self.repo.merge_base(local, upstream) {
                    Ok(oid) => Some(oid),
                    Err(error) if error.code() == ErrorCode::NotFound => None,
                    Err(error) => return Err(error.into()),
                },
                _ => None,
            },
        };
        let Some(oid) = oid else { return Ok(None) };
        self.read_blob(oid, &relative)
    }

    fn read_blob(&self, commit: Oid, relative: &Path) -> Result<Option<String>> {
        let tree = self.repo.find_commit(commit)?.tree()?;
        let entry = match tree.get_path(relative) {
            Ok(entry) => entry,
            Err(error) if error.code() == ErrorCode::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        let blob = self.repo.find_blob(entry.id())?;
        Ok(Some(String::from_utf8_lossy(blob.content()).into_owned()))
    }

    /// Хэш вершины `main`; `None` — коммитов ещё нет.
    pub fn head(&self) -> Result<Option<String>> {
        Ok(self.head_oid()?.map(|oid| oid.to_string()))
    }

    /// Вернуть `main` и рабочую копию к коммиту — откат нумерации черновиков после отказа push.
    pub fn reset_hard(&self, commit: &str) -> Result<()> {
        let oid = Oid::from_str(commit)?;
        let object = self.repo.find_object(oid, None)?;
        self.repo.reset(&object, git2::ResetType::Hard, None)?;
        Ok(())
    }

    /// Файлы рабочей копии под каталогом (`""` — все), пути через `/`, без `.git`.
    pub fn list_files(&self, dir: &str) -> Result<Vec<String>> {
        let root = self.path().to_path_buf();
        let start = if dir.is_empty() {
            root.clone()
        } else {
            root.join(checked_path(dir)?)
        };
        let mut files = Vec::new();
        let mut stack = vec![start];
        while let Some(current) = stack.pop() {
            let entries = match std::fs::read_dir(&current) {
                Ok(entries) => entries,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
                Err(error) => return Err(Error::Other(error.to_string())),
            };
            for entry in entries {
                let entry = entry.map_err(|e| Error::Other(e.to_string()))?;
                let path = entry.path();
                if entry.file_name() == ".git" {
                    continue;
                }
                if path.is_dir() {
                    stack.push(path);
                } else if let Ok(relative) = path.strip_prefix(&root) {
                    let parts: Vec<_> = relative
                        .components()
                        .map(|c| c.as_os_str().to_string_lossy())
                        .collect();
                    files.push(parts.join("/"));
                }
            }
        }
        files.sort();
        Ok(files)
    }

    /// Снимок для дерева: все файлы и начало Markdown-файлов (frontmatter и первый `#`) одним вызовом.
    pub fn snapshot(&self) -> Result<Vec<SnapshotEntry>> {
        let mut entries = Vec::new();
        for path in self.list_files("")? {
            let head = if path.ends_with(".md") {
                let bytes =
                    std::fs::read(self.path().join(&path)).map_err(|e| Error::Other(e.to_string()))?;
                let mut end = bytes.len().min(SNAPSHOT_HEAD);
                // Не резать посреди символа UTF-8.
                while end < bytes.len() && end > 0 && (bytes[end] & 0b1100_0000) == 0b1000_0000 {
                    end -= 1;
                }
                Some(String::from_utf8_lossy(&bytes[..end]).into_owned())
            } else {
                None
            };
            entries.push(SnapshotEntry { path, head });
        }
        Ok(entries)
    }

    /// История файла как `git log --follow`: коммиты, где он менялся, с учётом переименований.
    /// Новые сверху; `limit` — сколько записей вернуть.
    pub fn file_history(&self, path: &str, limit: usize) -> Result<Vec<HistoryEntry>> {
        let mut current = checked_path(path)?;
        let Some(head) = self.head_oid()? else {
            return Ok(Vec::new());
        };
        let mut walk = self.repo.revwalk()?;
        walk.push(head)?;
        walk.set_sorting(git2::Sort::TIME | git2::Sort::TOPOLOGICAL)?;
        let mut entries = Vec::new();
        for oid in walk {
            if entries.len() >= limit {
                break;
            }
            let commit = self.repo.find_commit(oid?)?;
            let tree = commit.tree()?;
            let Some(id) = tree.get_path(&current).ok().map(|e| e.id()) else {
                continue;
            };
            let parent_tree = match commit.parent(0) {
                Ok(parent) => Some(parent.tree()?),
                Err(_) => None,
            };
            let parent_id = parent_tree
                .as_ref()
                .and_then(|t| t.get_path(&current).ok().map(|e| e.id()));
            if parent_id == Some(id) {
                continue;
            }
            entries.push(history_entry(&commit, &current)?);
            let Some(parent_tree) = parent_tree else { break };
            if parent_id.is_none() {
                // Файла не было в родителе: создан здесь или переименован — ищем старое имя.
                let mut diff = self
                    .repo
                    .diff_tree_to_tree(Some(&parent_tree), Some(&tree), None)?;
                diff.find_similar(Some(git2::DiffFindOptions::new().renames(true)))?;
                let old = diff.deltas().find_map(|delta| {
                    let renamed = delta.status() == git2::Delta::Renamed;
                    let to = delta.new_file().path()?;
                    (renamed && to == current.as_path())
                        .then(|| delta.old_file().path().map(Path::to_path_buf))?
                });
                match old {
                    Some(old) => current = old,
                    None => break,
                }
            }
        }
        Ok(entries)
    }

    /// Коммиты от вершины назад до `from` (не включая его), новые сверху, не больше `limit`.
    /// `from` не найден в истории (например, после force-push) — просто последние `limit`.
    pub fn commits_since(&self, from: Option<&str>, limit: usize) -> Result<Vec<CommitEntry>> {
        let Some(head) = self.head_oid()? else {
            return Ok(Vec::new());
        };
        let mut walk = self.repo.revwalk()?;
        walk.push(head)?;
        walk.set_sorting(git2::Sort::TIME | git2::Sort::TOPOLOGICAL)?;
        if let Some(from) = from {
            if let Ok(oid) = Oid::from_str(from) {
                if self.repo.find_commit(oid).is_ok() {
                    walk.hide(oid)?;
                }
            }
        }
        let mut entries = Vec::new();
        for oid in walk.take(limit) {
            let commit = self.repo.find_commit(oid?)?;
            let parent = commit.parent(0).ok();
            let parent_tree = match &parent {
                Some(p) => Some(p.tree()?),
                None => None,
            };
            let diff = self
                .repo
                .diff_tree_to_tree(parent_tree.as_ref(), Some(&commit.tree()?), None)?;
            let paths = diff
                .deltas()
                .filter_map(|d| d.new_file().path().or_else(|| d.old_file().path()))
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .collect();
            let base = history_entry(&commit, Path::new(""))?;
            entries.push(CommitEntry {
                commit: base.commit,
                parent: parent.map(|p| p.id().to_string()),
                author: base.author,
                email: base.email,
                time: base.time,
                summary: base.summary,
                agent: base.agent,
                paths,
            });
        }
        Ok(entries)
    }

    /// Файл на коммите — для «Сравнить» и «Вернуть эту версию». `None` — файла там нет.
    pub fn read_at_commit(&self, commit: &str, path: &str) -> Result<Option<String>> {
        let relative = checked_path(path)?;
        self.read_blob(Oid::from_str(commit)?, &relative)
    }

    /// Полные тексты многих файлов одним вызовом — для графа ссылок. Нет файла — `None`.
    pub fn read_many(&self, paths: &[String]) -> Result<Vec<(String, Option<String>)>> {
        paths
            .iter()
            .map(|path| Ok((path.clone(), self.read_work(path)?)))
            .collect()
    }

    /// Перенести файл или папку внутри рабочей копии (переименование, drag-and-drop).
    pub fn move_path(&self, from: &str, to: &str) -> Result<()> {
        let source = self.path().join(checked_path(from)?);
        let target = self.path().join(checked_path(to)?);
        if target.exists() {
            return Err(Error::Other(format!("{to} уже существует")));
        }
        if let Some(dir) = target.parent() {
            std::fs::create_dir_all(dir).map_err(|e| Error::Other(e.to_string()))?;
        }
        std::fs::rename(&source, &target).map_err(|e| Error::Other(e.to_string()))
    }

    /// Удалить файл или папку целиком. Вернуть можно из истории git.
    pub fn remove_path(&self, path: &str) -> Result<()> {
        let full = self.path().join(checked_path(path)?);
        let result = if full.is_dir() {
            std::fs::remove_dir_all(&full)
        } else {
            std::fs::remove_file(&full)
        };
        match result {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(Error::Other(error.to_string())),
        }
    }

    /// Записать файл в рабочую копию; `None` — удалить.
    pub fn write_work(&self, path: &str, text: Option<&str>) -> Result<()> {
        let full = self.path().join(checked_path(path)?);
        match text {
            Some(text) => {
                if let Some(dir) = full.parent() {
                    std::fs::create_dir_all(dir).map_err(|e| Error::Other(e.to_string()))?;
                }
                std::fs::write(&full, text).map_err(|e| Error::Other(e.to_string()))
            }
            None => match std::fs::remove_file(&full) {
                Ok(()) => Ok(()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(error) => Err(Error::Other(error.to_string())),
            },
        }
    }

    /// Файл в рабочей копии; `None` — его нет.
    pub fn read_work(&self, path: &str) -> Result<Option<String>> {
        let full = self.path().join(checked_path(path)?);
        match std::fs::read(&full) {
            Ok(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(Error::Other(error.to_string())),
        }
    }

    /// Коммит только этих путей (новые, изменённые, удалённые). Остальные правки остаются вне коммита.
    pub fn commit_paths(&self, paths: &[String], message: &str, author: &Author) -> Result<Option<Oid>> {
        let mut index = self.repo.index()?;
        for path in paths {
            let relative = checked_path(path)?;
            if self.path().join(&relative).exists() {
                index.add_path(&relative)?;
            } else {
                index.remove_path(&relative)?;
            }
        }
        index.write()?;
        self.commit_index(index, message, author)
    }

    /// Коммитит все изменения, включая новые и удалённые файлы. `None` — коммитить нечего.
    pub fn commit_all(&self, message: &str, author: &Author) -> Result<Option<Oid>> {
        let mut index = self.repo.index()?;
        index.add_all(["*"].iter(), IndexAddOption::DEFAULT, None)?;
        index.update_all(["*"].iter(), None)?;
        index.write()?;
        self.commit_index(index, message, author)
    }

    fn commit_index(&self, mut index: git2::Index, message: &str, author: &Author) -> Result<Option<Oid>> {
        let tree_id = index.write_tree()?;
        let parent = match self.head_oid()? {
            Some(oid) => Some(self.repo.find_commit(oid)?),
            None => None,
        };
        if let Some(parent) = &parent {
            if parent.tree_id() == tree_id {
                return Ok(None);
            }
        }
        let tree = self.repo.find_tree(tree_id)?;
        let signature = author.signature()?;
        let parents: Vec<_> = parent.iter().collect();
        let oid = self
            .repo
            .commit(Some("HEAD"), &signature, &signature, message, &tree, &parents)?;
        Ok(Some(oid))
    }

    /// Перекладывает локальные коммиты на `origin/main`. Рабочая копия должна быть чистой.
    pub fn rebase_onto_upstream(&self, author: &Author) -> Result<RebaseOutcome> {
        self.rebase_with_resolutions(author, &Resolutions::new())
    }

    /// Rebase, в котором конфликт в файле из `resolutions` решается готовым текстом
    /// (`None` — удалить файл). Готовый текст считает слияние в `@pixo/core` (M1).
    pub fn rebase_with_resolutions(
        &self,
        author: &Author,
        resolutions: &Resolutions,
    ) -> Result<RebaseOutcome> {
        if self.status()?.changed > 0 {
            return Err(Error::DirtyWorktree);
        }
        let upstream = self.upstream_oid()?.ok_or(Error::NoUpstream)?;
        let Some(local) = self.head_oid()? else {
            self.move_branch(upstream)?;
            return Ok(RebaseOutcome::FastForwarded);
        };
        if local == upstream || self.repo.graph_descendant_of(local, upstream)? {
            return Ok(RebaseOutcome::UpToDate);
        }
        if self.repo.graph_descendant_of(upstream, local)? {
            self.move_branch(upstream)?;
            return Ok(RebaseOutcome::FastForwarded);
        }

        // От ссылки, а не от хэша: иначе libgit2 не знает, какую ветку передвинуть после rebase.
        let branch = self
            .repo
            .reference_to_annotated_commit(&self.repo.find_reference(LOCAL_REF)?)?;
        let onto = self.repo.find_annotated_commit(upstream)?;
        let mut options = RebaseOptions::new();
        let mut checkout = CheckoutBuilder::new();
        checkout.safe();
        options.checkout_options(checkout);
        let mut rebase = self
            .repo
            .rebase(Some(&branch), Some(&onto), None, Some(&mut options))?;
        let signature = author.signature()?;
        let mut commits = 0;
        while let Some(operation) = rebase.next() {
            operation?;
            let mut index = self.repo.index()?;
            if index.has_conflicts() {
                for path in conflict_paths(&index)? {
                    let Some(content) = resolutions.get(&path) else {
                        continue;
                    };
                    let relative = checked_path(&path)?;
                    let full = self.path().join(&relative);
                    index.conflict_remove(&relative)?;
                    match content {
                        Some(text) => {
                            if let Some(dir) = full.parent() {
                                std::fs::create_dir_all(dir).map_err(|e| Error::Other(e.to_string()))?;
                            }
                            std::fs::write(&full, text).map_err(|e| Error::Other(e.to_string()))?;
                            index.add_path(&relative)?;
                        }
                        None => {
                            let _ = std::fs::remove_file(&full);
                            let _ = index.remove_path(&relative);
                        }
                    }
                }
                index.write()?;
            }
            if index.has_conflicts() {
                let paths = conflict_paths(&index)?;
                rebase.abort()?;
                return Ok(RebaseOutcome::Conflict { paths });
            }
            match rebase.commit(None, &signature, None) {
                Ok(_) => commits += 1,
                // Изменение уже есть в origin/main — пустой коммит пропускаем.
                Err(error) if error.code() == ErrorCode::Applied => {}
                Err(error) => {
                    rebase.abort()?;
                    return Err(error.into());
                }
            }
        }
        rebase.finish(Some(&signature))?;
        Ok(RebaseOutcome::Rebased { commits })
    }

    /// Коммит файлов в новую ветку от `origin/main`, без рабочей копии и без `main`:
    /// импорт и предложения на утверждение (M8, «Отказ по правам»). `None` — удалить файл.
    /// Возвращает хэш коммита.
    pub fn commit_to_branch(
        &self,
        branch: &str,
        files: &[(String, Option<String>)],
        message: &str,
        author: &Author,
    ) -> Result<String> {
        let refname = branch_ref(branch)?;
        let base = self.upstream_oid()?.ok_or(Error::NoUpstream)?;
        let parent = self.repo.find_commit(base)?;
        let mut update = git2::build::TreeUpdateBuilder::new();
        for (path, text) in files {
            let relative = checked_path(path)?;
            let relative = relative.to_string_lossy().replace('\\', "/");
            match text {
                Some(text) => {
                    let blob = self.repo.blob(text.as_bytes())?;
                    update.upsert(&relative, blob, git2::FileMode::Blob);
                }
                None => {
                    update.remove(&relative);
                }
            }
        }
        let tree_id = update.create_updated(&self.repo, &parent.tree()?)?;
        let tree = self.repo.find_tree(tree_id)?;
        let signature = author.signature()?;
        let oid = self
            .repo
            .commit(None, &signature, &signature, message, &tree, &[&parent])?;
        if self.repo.find_reference(&refname).is_ok() {
            return Err(Error::Other(format!("Ветка {branch} уже есть")));
        }
        self.repo.reference(&refname, oid, false, "propose")?;
        Ok(oid.to_string())
    }

    /// Отправляет ветку в `origin` под тем же именем (новая ветка для MR).
    pub fn push_branch(&self, branch: &str, credentials: Option<&GitCredentials>) -> Result<PushOutcome> {
        let refname = branch_ref(branch)?;
        let attempts = Cell::new(0);
        let rejected: std::cell::RefCell<Option<String>> = std::cell::RefCell::new(None);
        let mut callbacks = callbacks(credentials, &attempts);
        callbacks.push_update_reference(|_refname, status| {
            if let Some(message) = status {
                *rejected.borrow_mut() = Some(message.to_owned());
            }
            Ok(())
        });
        let mut options = PushOptions::new();
        options.remote_callbacks(callbacks);
        let mut remote = self.repo.find_remote(REMOTE)?;
        let result = remote.push(&[format!("{refname}:{refname}")], Some(&mut options));
        drop(options);
        match result {
            Err(error) => Err(network(error)),
            Ok(()) => Ok(match rejected.into_inner() {
                Some(reason) => PushOutcome::Rejected { reason },
                None => PushOutcome::Pushed,
            }),
        }
    }

    /// Пути, которые `main` меняет относительно `origin/main`, — что уйдёт push (policy-check).
    pub fn outgoing(&self) -> Result<Vec<String>> {
        let (Some(head), Some(upstream)) = (self.head_oid()?, self.upstream_oid()?) else {
            return Ok(Vec::new());
        };
        let ours = self.repo.find_commit(head)?.tree()?;
        let theirs = self.repo.find_commit(upstream)?.tree()?;
        let diff = self.repo.diff_tree_to_tree(Some(&theirs), Some(&ours), None)?;
        let mut paths: Vec<String> = diff
            .deltas()
            .filter_map(|d| d.new_file().path().or_else(|| d.old_file().path()))
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .collect();
        paths.sort();
        paths.dedup();
        Ok(paths)
    }

    /// Адрес `origin` — по нему ищется проект на хостинге для MR.
    pub fn origin_url(&self) -> Result<String> {
        let remote = self.repo.find_remote(REMOTE)?;
        remote
            .url()
            .map(str::to_owned)
            .map_err(|_| Error::Other("У origin нет адреса".into()))
    }

    /// Отправляет `main` в `origin/main`.
    pub fn push(&self, credentials: Option<&GitCredentials>) -> Result<PushOutcome> {
        let attempts = Cell::new(0);
        let rejected: std::cell::RefCell<Option<String>> = std::cell::RefCell::new(None);
        let mut callbacks = callbacks(credentials, &attempts);
        callbacks.push_update_reference(|_refname, status| {
            if let Some(message) = status {
                *rejected.borrow_mut() = Some(message.to_owned());
            }
            Ok(())
        });
        let mut options = PushOptions::new();
        options.remote_callbacks(callbacks);
        let mut remote = self.repo.find_remote(REMOTE)?;
        let result = remote.push(&[format!("{LOCAL_REF}:{LOCAL_REF}")], Some(&mut options));
        drop(options);
        match result {
            Err(error) if error.code() == ErrorCode::NotFastForward => Ok(PushOutcome::Rejected {
                reason: "non-fast-forward".into(),
            }),
            Err(error) => Err(network(error)),
            Ok(()) => match rejected.into_inner() {
                Some(reason) => Ok(PushOutcome::Rejected { reason }),
                None => {
                    // Удалённая ветка теперь там же, где локальная.
                    if let Some(local) = self.head_oid()? {
                        self.repo.reference(UPSTREAM_REF, local, true, "push")?;
                    }
                    Ok(PushOutcome::Pushed)
                }
            },
        }
    }

    fn head_oid(&self) -> Result<Option<Oid>> {
        match self.repo.refname_to_id(LOCAL_REF) {
            Ok(oid) => Ok(Some(oid)),
            Err(error) if error.code() == ErrorCode::NotFound => Ok(None),
            Err(error) => Err(error.into()),
        }
    }

    fn upstream_oid(&self) -> Result<Option<Oid>> {
        match self.repo.refname_to_id(UPSTREAM_REF) {
            Ok(oid) => Ok(Some(oid)),
            Err(error) if error.code() == ErrorCode::NotFound => Ok(None),
            Err(error) => Err(error.into()),
        }
    }

    fn count_commits(&self, from: Oid) -> Result<usize> {
        let mut walk = self.repo.revwalk()?;
        walk.push(from)?;
        Ok(walk.count())
    }

    /// Передвигает `main` на `target` и обновляет рабочую копию (без потери локальных правок —
    /// вызывается только при чистой копии).
    fn move_branch(&self, target: Oid) -> Result<()> {
        let commit = self.repo.find_commit(target)?;
        let mut checkout = CheckoutBuilder::new();
        checkout.safe();
        self.repo.checkout_tree(commit.as_object(), Some(&mut checkout))?;
        self.repo.reference(LOCAL_REF, target, true, "fast-forward")?;
        self.repo.set_head(LOCAL_REF)?;
        Ok(())
    }
}

/// Ошибка сетевой операции: «не удалось подключиться» libgit2 относит к классу ОС —
/// в clone, fetch и push это тоже «нет сети».
fn network(error: git2::Error) -> Error {
    if error.class() == git2::ErrorClass::Os {
        return Error::Offline(error.message().to_owned());
    }
    error.into()
}

/// Путь от корня рабочей копии без `..` и абсолютных частей.
/// `refs/heads/<ветка>` с проверкой имени: только безопасные символы, без `..` и `main`.
fn branch_ref(branch: &str) -> Result<String> {
    let valid = !branch.is_empty()
        && branch != BRANCH
        && !branch.contains("..")
        && !branch.starts_with('/')
        && !branch.ends_with('/')
        && branch
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_' | '.'));
    if !valid {
        return Err(Error::Other(format!("Недопустимое имя ветки: {branch}")));
    }
    Ok(format!("refs/heads/{branch}"))
}

fn checked_path(path: &str) -> Result<PathBuf> {
    let relative = Path::new(path);
    if path.is_empty() || relative.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err(Error::BadPath(path.to_owned()));
    }
    Ok(relative.to_path_buf())
}

fn conflict_paths(index: &git2::Index) -> Result<Vec<String>> {
    let mut paths = Vec::new();
    for conflict in index.conflicts()? {
        let conflict = conflict?;
        let entry = conflict.our.or(conflict.their).or(conflict.ancestor);
        if let Some(entry) = entry {
            paths.push(String::from_utf8_lossy(&entry.path).into_owned());
        }
    }
    paths.sort();
    paths.dedup();
    Ok(paths)
}
