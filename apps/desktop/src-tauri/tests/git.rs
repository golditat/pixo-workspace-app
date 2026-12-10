//! Интеграционные тесты git-слоя на локальном bare-репозитории с двумя клиентами.

use std::fs;
use std::path::{Path, PathBuf};

use git2::Repository;
use pixo_workspace_lib::auth::GitCredentials;
use pixo_workspace_lib::error::Error;
use pixo_workspace_lib::git::{Author, ChangeState, ChangedFile, PushOutcome, RebaseOutcome, Repo, Status};
use pixo_workspace_lib::secret::Secret;
use tempfile::TempDir;

const TASK: &str = "---\nid: TASK-0142\ntitle: Выплаты исполнителям через СБП\nstatus: todo\nassignee: ivan-petrov\n---\nОписание.\n";

fn author(name: &str) -> Author {
    Author {
        name: name.into(),
        email: format!("{name}@example.com"),
    }
}

/// bare-origin с одним коммитом в main.
fn origin(dir: &Path) -> String {
    let bare = dir.join("origin.git");
    Repository::init_bare(&bare).unwrap();
    let seed = dir.join("seed");
    let repo = Repository::init(&seed).unwrap();
    repo.set_head("refs/heads/main").unwrap();
    let mut remote = repo.remote("origin", bare.to_str().unwrap()).unwrap();
    fs::create_dir_all(seed.join("tasks")).unwrap();
    fs::write(seed.join("tasks/TASK-0142.md"), TASK).unwrap();
    fs::write(seed.join("workspace.yml"), "version: 1\n").unwrap();
    let seeded = Repo::open(&seed).unwrap();
    seeded
        .commit_all("Начальный коммит", &author("seed"))
        .unwrap()
        .unwrap();
    remote.push(&["refs/heads/main:refs/heads/main"], None).unwrap();
    bare.to_str().unwrap().to_owned()
}

struct World {
    _dir: TempDir,
    url: String,
    root: PathBuf,
}

impl World {
    fn new() -> Self {
        let dir = TempDir::new().unwrap();
        let root = dir.path().to_path_buf();
        let url = origin(&root);
        Self { _dir: dir, url, root }
    }

    fn client(&self, name: &str) -> Repo {
        Repo::clone(&self.url, &self.root.join(name), None).unwrap()
    }
}

fn edit(repo: &Repo, path: &str, from: &str, to: &str) {
    let file = repo.path().join(path);
    let text = fs::read_to_string(&file).unwrap();
    assert!(text.contains(from), "{from} нет в {path}");
    fs::write(file, text.replace(from, to)).unwrap();
}

fn read(repo: &Repo, path: &str) -> String {
    fs::read_to_string(repo.path().join(path)).unwrap()
}

#[test]
fn clone_gives_clean_copy_of_main() {
    let world = World::new();
    let repo = world.client("a");
    assert_eq!(
        repo.status().unwrap(),
        Status {
            changed: 0,
            ahead: 0,
            behind: 0
        }
    );
    assert_eq!(read(&repo, "tasks/TASK-0142.md"), TASK);
}

/// Повторное подключение пространства в ту же папку: origin уже существует — клон должен
/// пройти, а не падать с «remote 'origin' already exists».
#[test]
fn clone_into_same_folder_reconnects() {
    let world = World::new();
    let folder = world.root.join("a");
    Repo::clone(&world.url, &folder, None).unwrap();
    let again = Repo::clone(&world.url, &folder, None).unwrap();
    assert_eq!(
        again.status().unwrap(),
        Status {
            changed: 0,
            ahead: 0,
            behind: 0
        }
    );
    assert_eq!(read(&again, "tasks/TASK-0142.md"), TASK);
}

#[test]
fn commit_all_tracks_new_changed_and_deleted_files() {
    let world = World::new();
    let repo = world.client("a");
    assert_eq!(repo.commit_all("пусто", &author("a")).unwrap(), None);

    edit(&repo, "tasks/TASK-0142.md", "status: todo", "status: in-progress");
    fs::write(
        repo.path().join("tasks/TASK-0143.md"),
        "---\nid: TASK-0143\n---\n",
    )
    .unwrap();
    fs::remove_file(repo.path().join("workspace.yml")).unwrap();
    assert_eq!(repo.status().unwrap().changed, 3);

    let oid = repo
        .commit_all("task(TASK-0142): status todo → in-progress", &author("a"))
        .unwrap();
    assert!(oid.is_some());
    assert_eq!(
        repo.status().unwrap(),
        Status {
            changed: 0,
            ahead: 1,
            behind: 0
        }
    );
    let git = Repository::open(repo.path()).unwrap();
    let head = git.head().unwrap().peel_to_commit().unwrap();
    assert_eq!(
        head.message().unwrap(),
        "task(TASK-0142): status todo → in-progress"
    );
    assert_eq!(head.author().name().unwrap(), "a");
    assert!(head.tree().unwrap().get_name("workspace.yml").is_none());
}

#[test]
fn push_then_fetch_and_fast_forward_on_second_client() {
    let world = World::new();
    let a = world.client("a");
    let b = world.client("b");

    edit(&a, "tasks/TASK-0142.md", "status: todo", "status: in-progress");
    a.commit_all("task(TASK-0142): status", &author("a")).unwrap();
    assert_eq!(a.push(None).unwrap(), PushOutcome::Pushed);
    assert_eq!(a.status().unwrap().ahead, 0);

    b.fetch(None).unwrap();
    assert_eq!(
        b.status().unwrap(),
        Status {
            changed: 0,
            ahead: 0,
            behind: 1
        }
    );
    assert_eq!(
        b.rebase_onto_upstream(&author("b")).unwrap(),
        RebaseOutcome::FastForwarded
    );
    assert!(read(&b, "tasks/TASK-0142.md").contains("status: in-progress"));
    assert_eq!(
        b.rebase_onto_upstream(&author("b")).unwrap(),
        RebaseOutcome::UpToDate
    );
}

/// Два клиента меняют разные поля одной задачи, разделённые хотя бы одной строкой, — git сливает
/// их сам, оба изменения в main. Соседние строки git считает конфликтом (см. следующий тест):
/// полный критерий M1 «разные поля — без диалога» закрывает попольное слияние frontmatter в P-08.
#[test]
fn two_clients_change_different_fields_and_both_land_in_main() {
    let world = World::new();
    let a = world.client("a");
    let b = world.client("b");

    edit(
        &a,
        "tasks/TASK-0142.md",
        "title: Выплаты",
        "title: Выплаты по СБП",
    );
    a.commit_all("task(TASK-0142): title", &author("a")).unwrap();
    edit(
        &b,
        "tasks/TASK-0142.md",
        "assignee: ivan-petrov",
        "assignee: alexey-k",
    );
    b.commit_all("task(TASK-0142): assignee", &author("b")).unwrap();

    assert_eq!(a.push(None).unwrap(), PushOutcome::Pushed);
    assert_eq!(
        b.push(None).unwrap(),
        PushOutcome::Rejected {
            reason: "non-fast-forward".into()
        }
    );

    b.fetch(None).unwrap();
    assert_eq!(
        b.status().unwrap(),
        Status {
            changed: 0,
            ahead: 1,
            behind: 1
        }
    );
    assert_eq!(
        b.rebase_onto_upstream(&author("b")).unwrap(),
        RebaseOutcome::Rebased { commits: 1 }
    );
    assert_eq!(b.push(None).unwrap(), PushOutcome::Pushed);

    a.fetch(None).unwrap();
    a.rebase_onto_upstream(&author("a")).unwrap();
    let text = read(&a, "tasks/TASK-0142.md");
    assert!(text.contains("title: Выплаты по СБП"), "{text}");
    assert!(text.contains("assignee: alexey-k"), "{text}");
    assert_eq!(read(&b, "tasks/TASK-0142.md"), text);
}

#[test]
fn adjacent_lines_conflict_until_field_merge_in_p08() {
    let world = World::new();
    let a = world.client("a");
    let b = world.client("b");
    edit(&a, "tasks/TASK-0142.md", "status: todo", "status: in-progress");
    a.commit_all("a", &author("a")).unwrap();
    a.push(None).unwrap();
    edit(
        &b,
        "tasks/TASK-0142.md",
        "assignee: ivan-petrov",
        "assignee: alexey-k",
    );
    b.commit_all("b", &author("b")).unwrap();
    b.fetch(None).unwrap();
    assert!(matches!(
        b.rebase_onto_upstream(&author("b")).unwrap(),
        RebaseOutcome::Conflict { .. }
    ));
}

#[test]
fn conflict_aborts_rebase_and_keeps_local_work() {
    let world = World::new();
    let a = world.client("a");
    let b = world.client("b");

    edit(&a, "tasks/TASK-0142.md", "status: todo", "status: done");
    a.commit_all("a", &author("a")).unwrap();
    a.push(None).unwrap();
    edit(&b, "tasks/TASK-0142.md", "status: todo", "status: in-review");
    b.commit_all("b", &author("b")).unwrap();

    b.fetch(None).unwrap();
    let outcome = b.rebase_onto_upstream(&author("b")).unwrap();
    assert_eq!(
        outcome,
        RebaseOutcome::Conflict {
            paths: vec!["tasks/TASK-0142.md".into()]
        }
    );
    // Работа не теряется: локальный коммит и файл на месте, rebase не висит.
    assert!(read(&b, "tasks/TASK-0142.md").contains("status: in-review"));
    assert_eq!(
        b.status().unwrap(),
        Status {
            changed: 0,
            ahead: 1,
            behind: 1
        }
    );
    assert_eq!(
        Repository::open(b.path()).unwrap().state(),
        git2::RepositoryState::Clean
    );
}

#[test]
fn change_already_in_main_is_skipped_on_rebase() {
    let world = World::new();
    let a = world.client("a");
    let b = world.client("b");
    for (repo, name) in [(&a, "a"), (&b, "b")] {
        edit(repo, "tasks/TASK-0142.md", "status: todo", "status: done");
        repo.commit_all(&format!("та же правка от {name}"), &author(name))
            .unwrap();
    }
    a.push(None).unwrap();
    b.fetch(None).unwrap();
    assert_eq!(
        b.rebase_onto_upstream(&author("b")).unwrap(),
        RebaseOutcome::Rebased { commits: 0 }
    );
    assert_eq!(b.status().unwrap().ahead, 0);
}

#[test]
fn rebase_requires_clean_copy_and_upstream() {
    let world = World::new();
    let a = world.client("a");
    edit(&a, "tasks/TASK-0142.md", "status: todo", "status: done");
    assert!(matches!(
        a.rebase_onto_upstream(&author("a")),
        Err(Error::DirtyWorktree)
    ));

    let dir = TempDir::new().unwrap();
    Repository::init(dir.path()).unwrap();
    let empty = Repo::open(dir.path()).unwrap();
    assert_eq!(
        empty.status().unwrap(),
        Status {
            changed: 0,
            ahead: 0,
            behind: 0
        }
    );
    assert!(matches!(
        empty.rebase_onto_upstream(&author("a")),
        Err(Error::NoUpstream)
    ));
}

#[test]
fn local_commits_without_upstream_are_counted() {
    let dir = TempDir::new().unwrap();
    let git = Repository::init(dir.path()).unwrap();
    git.set_head("refs/heads/main").unwrap();
    let repo = Repo::open(dir.path()).unwrap();
    fs::write(dir.path().join("a.md"), "a\n").unwrap();
    repo.commit_all("первый", &author("a")).unwrap();
    assert_eq!(
        repo.status().unwrap(),
        Status {
            changed: 0,
            ahead: 1,
            behind: 0
        }
    );
}

#[test]
fn open_and_clone_errors_are_reported() {
    let dir = TempDir::new().unwrap();
    assert!(matches!(Repo::open(&dir.path().join("нет")), Err(Error::Git(_))));
    assert!(Repo::clone("/нет/такого/репозитория", &dir.path().join("x"), None).is_err());
}

/// Критерий M1: токен не попадает ни в один файл. Учётные данные идут только через callback.
#[test]
fn token_never_lands_in_repository_files() {
    let world = World::new();
    let token = "glpat-test-token-1234567890";
    let credentials = GitCredentials {
        username: "oauth2".into(),
        token: Secret::new(token),
    };
    let repo = Repo::clone(&world.url, &world.root.join("a"), Some(&credentials)).unwrap();
    edit(&repo, "tasks/TASK-0142.md", "status: todo", "status: done");
    repo.commit_all("c", &author("a")).unwrap();
    repo.fetch(Some(&credentials)).unwrap();
    repo.push(Some(&credentials)).unwrap();
    for entry in walk(&world.root) {
        let bytes = fs::read(&entry).unwrap();
        assert!(
            !bytes.windows(token.len()).any(|w| w == token.as_bytes()),
            "токен найден в {}",
            entry.display()
        );
    }
    assert!(!format!("{credentials:?}").contains(token));
}

fn walk(dir: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            files.extend(walk(&path));
        } else {
            files.push(path);
        }
    }
    files
}

#[test]
fn changes_read_and_commit_selected_paths() {
    let world = World::new();
    let repo = world.client("a");
    edit(&repo, "tasks/TASK-0142.md", "status: todo", "status: done");
    fs::write(repo.path().join("tasks/TASK-0143.md"), "новая\n").unwrap();
    fs::remove_file(repo.path().join("workspace.yml")).unwrap();
    assert_eq!(
        repo.changes().unwrap(),
        vec![
            ChangedFile {
                path: "tasks/TASK-0142.md".into(),
                state: ChangeState::Modified
            },
            ChangedFile {
                path: "tasks/TASK-0143.md".into(),
                state: ChangeState::Added
            },
            ChangedFile {
                path: "workspace.yml".into(),
                state: ChangeState::Deleted
            },
        ]
    );
    assert_eq!(
        repo.read_head("tasks/TASK-0142.md").unwrap().as_deref(),
        Some(TASK)
    );
    assert!(repo
        .read_work("tasks/TASK-0142.md")
        .unwrap()
        .unwrap()
        .contains("status: done"));
    assert_eq!(repo.read_head("tasks/TASK-0143.md").unwrap(), None);
    assert_eq!(repo.read_work("workspace.yml").unwrap(), None);

    // Коммит одного файла и одного удаления: третий остаётся вне коммита.
    repo.commit_paths(
        &["tasks/TASK-0142.md".into()],
        "task(TASK-0142): status todo → done",
        &author("a"),
    )
    .unwrap()
    .unwrap();
    repo.commit_paths(
        &["workspace.yml".into()],
        "config: delete workspace.yml",
        &author("a"),
    )
    .unwrap();
    assert_eq!(
        repo.changes().unwrap(),
        vec![ChangedFile {
            path: "tasks/TASK-0143.md".into(),
            state: ChangeState::Added
        }]
    );
    assert_eq!(
        repo.status().unwrap(),
        Status {
            changed: 1,
            ahead: 2,
            behind: 0
        }
    );
    assert!(repo
        .read_head("tasks/TASK-0142.md")
        .unwrap()
        .unwrap()
        .contains("status: done"));
    assert_eq!(
        repo.commit_paths(&["tasks/TASK-0142.md".into()], "пусто", &author("a"))
            .unwrap(),
        None
    );
}

#[test]
fn paths_outside_repository_are_refused() {
    let world = World::new();
    let repo = world.client("a");
    for bad in ["../secret", "/etc/passwd", "", "tasks/../../x"] {
        assert!(matches!(repo.read_work(bad), Err(Error::BadPath(_))), "{bad}");
        assert!(matches!(repo.read_head(bad), Err(Error::BadPath(_))), "{bad}");
        assert!(matches!(
            repo.commit_paths(&[bad.into()], "x", &author("a")),
            Err(Error::BadPath(_))
        ));
    }
}

#[test]
fn unreachable_host_is_offline() {
    let dir = TempDir::new().unwrap();
    let error = Repo::clone(
        "http://127.0.0.1:9/pixo/knowledge.git",
        &dir.path().join("x"),
        None,
    )
    .err()
    .expect("клон с недоступного хоста должен упасть");
    assert!(matches!(error, Error::Offline(_)), "{error:?}");
    assert_eq!(error.kind(), "offline");
    assert!(
        !dir.path().join("x").exists(),
        "после неудачного клона папка удалена"
    );
}

/// Критерий M1 через Rust: конфликт соседних строк решается готовым текстом из слияния в core.
#[test]
fn rebase_applies_resolutions_for_conflicting_files() {
    use pixo_workspace_lib::git::{Resolutions, Revision};
    let world = World::new();
    let a = world.client("a");
    let b = world.client("b");
    edit(&a, "tasks/TASK-0142.md", "status: todo", "status: in-progress");
    a.commit_all("a", &author("a")).unwrap();
    a.push(None).unwrap();
    edit(
        &b,
        "tasks/TASK-0142.md",
        "assignee: ivan-petrov",
        "assignee: alexey-k",
    );
    b.commit_all("b", &author("b")).unwrap();
    b.fetch(None).unwrap();

    // Три версии для слияния.
    assert_eq!(
        b.read_at(Revision::Base, "tasks/TASK-0142.md")
            .unwrap()
            .as_deref(),
        Some(TASK)
    );
    assert!(b
        .read_at(Revision::Ours, "tasks/TASK-0142.md")
        .unwrap()
        .unwrap()
        .contains("alexey-k"));
    assert!(b
        .read_at(Revision::Theirs, "tasks/TASK-0142.md")
        .unwrap()
        .unwrap()
        .contains("in-progress"));
    assert_eq!(b.read_at(Revision::Theirs, "нет.md").unwrap(), None);

    let merged = TASK
        .replace("status: todo", "status: in-progress")
        .replace("ivan-petrov", "alexey-k");
    let mut resolutions = Resolutions::new();
    resolutions.insert("tasks/TASK-0142.md".into(), Some(merged.clone()));
    assert_eq!(
        b.rebase_with_resolutions(&author("b"), &resolutions).unwrap(),
        RebaseOutcome::Rebased { commits: 1 }
    );
    assert_eq!(read(&b, "tasks/TASK-0142.md"), merged);
    assert_eq!(
        b.status().unwrap(),
        Status {
            changed: 0,
            ahead: 1,
            behind: 0
        }
    );
    assert_eq!(b.push(None).unwrap(), PushOutcome::Pushed);

    // Решение «удалить файл».
    edit(&a, "workspace.yml", "version: 1", "version: 2");
    a.commit_all("a2", &author("a")).unwrap();
    a.fetch(None).unwrap();
    a.rebase_onto_upstream(&author("a")).unwrap();
    a.push(None).unwrap();
    edit(&b, "workspace.yml", "version: 1", "version: 3");
    b.commit_all("b2", &author("b")).unwrap();
    b.fetch(None).unwrap();
    let mut delete = Resolutions::new();
    delete.insert("workspace.yml".into(), None);
    assert!(matches!(
        b.rebase_with_resolutions(&author("b"), &delete).unwrap(),
        RebaseOutcome::Rebased { .. }
    ));
    assert!(!b.path().join("workspace.yml").exists());

    // Решение не для того файла — конфликт остаётся, rebase отменён.
    edit(&a, "tasks/TASK-0142.md", "status: in-progress", "status: done");
    a.commit_all("a3", &author("a")).unwrap();
    a.fetch(None).unwrap();
    a.rebase_onto_upstream(&author("a")).unwrap();
    a.push(None).unwrap();
    edit(
        &b,
        "tasks/TASK-0142.md",
        "status: in-progress",
        "status: in-review",
    );
    b.commit_all("b3", &author("b")).unwrap();
    b.fetch(None).unwrap();
    let mut wrong = Resolutions::new();
    wrong.insert("другой.md".into(), Some("x".into()));
    assert_eq!(
        b.rebase_with_resolutions(&author("b"), &wrong).unwrap(),
        RebaseOutcome::Conflict {
            paths: vec!["tasks/TASK-0142.md".into()]
        }
    );
    assert_eq!(
        Repository::open(b.path()).unwrap().state(),
        git2::RepositoryState::Clean
    );
}

#[test]
fn read_at_without_upstream_or_commits() {
    use pixo_workspace_lib::git::Revision;
    let dir = TempDir::new().unwrap();
    Repository::init(dir.path()).unwrap();
    let repo = Repo::open(dir.path()).unwrap();
    for revision in [Revision::Base, Revision::Ours, Revision::Theirs] {
        assert_eq!(repo.read_at(revision, "a.md").unwrap(), None);
    }
    assert!(matches!(
        repo.read_at(Revision::Ours, "../x"),
        Err(Error::BadPath(_))
    ));
}

#[test]
fn head_list_write_and_reset() {
    let world = World::new();
    let repo = world.client("a");
    let mark = repo.head().unwrap().unwrap();
    assert_eq!(
        repo.list_files("").unwrap(),
        vec!["tasks/TASK-0142.md", "workspace.yml"]
    );
    assert_eq!(repo.list_files("tasks").unwrap(), vec!["tasks/TASK-0142.md"]);
    assert_eq!(repo.list_files("нет").unwrap(), Vec::<String>::new());

    repo.write_work("tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.md", Some("черновик\n"))
        .unwrap();
    repo.write_work("tasks/TASK-0142.md", None).unwrap();
    repo.write_work("tasks/TASK-0142.md", None).unwrap();
    assert_eq!(
        repo.list_files("tasks").unwrap(),
        vec!["tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.md"]
    );
    repo.commit_all("нумерация", &author("a")).unwrap();
    assert_ne!(repo.head().unwrap().unwrap(), mark);

    // Откат: ветка и файлы как были.
    repo.reset_hard(&mark).unwrap();
    assert_eq!(repo.head().unwrap().unwrap(), mark);
    assert_eq!(repo.list_files("tasks").unwrap(), vec!["tasks/TASK-0142.md"]);
    assert_eq!(
        repo.status().unwrap(),
        Status {
            changed: 0,
            ahead: 0,
            behind: 0
        }
    );
    assert!(repo.reset_hard("не-хэш").is_err());
    assert!(matches!(
        repo.write_work("../x", Some("x")),
        Err(Error::BadPath(_))
    ));
    assert!(matches!(repo.list_files("../x"), Err(Error::BadPath(_))));

    let dir = TempDir::new().unwrap();
    Repository::init(dir.path()).unwrap();
    assert_eq!(Repo::open(dir.path()).unwrap().head().unwrap(), None);
}

#[test]
fn snapshot_move_and_remove() {
    use pixo_workspace_lib::git::{SnapshotEntry, SNAPSHOT_HEAD};
    let world = World::new();
    let repo = world.client("a");
    // Длинный файл с кириллицей: начало обрезается по границе символа.
    let long = format!("---\ntitle: Длинный\n---\n{}", "я".repeat(SNAPSHOT_HEAD));
    repo.write_work("docs/long.md", Some(&long)).unwrap();
    fs::write(repo.path().join("docs/logo.png"), [0u8, 159, 146, 150]).unwrap();
    let snapshot = repo.snapshot().unwrap();
    assert_eq!(
        snapshot.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(),
        vec![
            "docs/logo.png",
            "docs/long.md",
            "tasks/TASK-0142.md",
            "workspace.yml"
        ]
    );
    assert_eq!(
        snapshot[0],
        SnapshotEntry {
            path: "docs/logo.png".into(),
            head: None
        }
    );
    let head = snapshot[1].head.as_deref().unwrap();
    assert!(head.starts_with("---\ntitle: Длинный"));
    assert!(head.len() <= SNAPSHOT_HEAD && !head.contains('\u{FFFD}'));
    assert_eq!(snapshot[2].head.as_deref(), Some(TASK));

    // Перенос папки целиком, с двоичным файлом.
    repo.move_path("docs", "archive/docs").unwrap();
    assert_eq!(
        fs::read(repo.path().join("archive/docs/logo.png")).unwrap(),
        vec![0u8, 159, 146, 150]
    );
    assert!(!repo.path().join("docs").exists());
    assert!(repo
        .move_path("archive/docs/long.md", "tasks/TASK-0142.md")
        .is_err());
    assert!(matches!(repo.move_path("../x", "y"), Err(Error::BadPath(_))));

    let many = repo
        .read_many(&["archive/docs/long.md".into(), "нет.md".into()])
        .unwrap();
    assert_eq!(many[0].1.as_deref(), Some(long.as_str()));
    assert_eq!(many[1], ("нет.md".to_string(), None));
    assert!(matches!(repo.read_many(&["../x".into()]), Err(Error::BadPath(_))));

    repo.remove_path("archive").unwrap();
    repo.remove_path("archive").unwrap();
    repo.remove_path("workspace.yml").unwrap();
    assert_eq!(repo.list_files("").unwrap(), vec!["tasks/TASK-0142.md"]);
    assert!(matches!(repo.remove_path("/etc"), Err(Error::BadPath(_))));
}

/// История как `git log --follow`: правки, переименование, коммит агента, старые версии.
#[test]
fn file_history_follows_renames() {
    let world = World::new();
    let repo = world.client("a");
    let mut seconds = 1_800_000_000;
    let commit = |repo: &Repo, message: &str, name: &str, seconds: i64| {
        let git = Repository::open(repo.path()).unwrap();
        let mut index = git.index().unwrap();
        index
            .add_all(["*"].iter(), git2::IndexAddOption::DEFAULT, None)
            .unwrap();
        index.update_all(["*"].iter(), None).unwrap();
        index.write().unwrap();
        let tree = git.find_tree(index.write_tree().unwrap()).unwrap();
        let sig =
            git2::Signature::new(name, &format!("{name}@example.com"), &git2::Time::new(seconds, 0)).unwrap();
        let parent = git.head().unwrap().peel_to_commit().unwrap();
        git.commit(Some("HEAD"), &sig, &sig, message, &tree, &[&parent])
            .unwrap()
            .to_string()
    };

    fs::create_dir_all(repo.path().join("docs")).unwrap();
    fs::write(repo.path().join("docs/spec.md"), "v1\n").unwrap();
    seconds += 60;
    let first = commit(&repo, "docs: create spec", "Иван Петров", seconds);
    fs::write(repo.path().join("docs/other.md"), "x\n").unwrap();
    seconds += 60;
    commit(&repo, "docs: create other", "Мария", seconds);
    fs::write(repo.path().join("docs/spec.md"), "v2 — поток выплаты уточнён\n").unwrap();
    seconds += 60;
    commit(&repo, "Уточнён поток выплаты", "Иван Петров", seconds);
    fs::rename(
        repo.path().join("docs/spec.md"),
        repo.path().join("docs/sbp-spec.md"),
    )
    .unwrap();
    seconds += 60;
    commit(&repo, "docs: rename spec → sbp-spec", "Мария", seconds);
    fs::write(
        repo.path().join("docs/sbp-spec.md"),
        "v2 — поток выплаты уточнён\n[[TASK-0147]]\n",
    )
    .unwrap();
    seconds += 60;
    let agent = commit(
        &repo,
        "Добавлена ссылка на TASK-0147\n\nAgent: digest\nAgent-Run: https://ci/1",
        "pixo-workspace-agents[bot]",
        seconds,
    );

    let history = repo.file_history("docs/sbp-spec.md", 50).unwrap();
    assert_eq!(
        history
            .iter()
            .map(|e| (e.summary.as_str(), e.path.as_str()))
            .collect::<Vec<_>>(),
        vec![
            ("Добавлена ссылка на TASK-0147", "docs/sbp-spec.md"),
            ("docs: rename spec → sbp-spec", "docs/sbp-spec.md"),
            ("Уточнён поток выплаты", "docs/spec.md"),
            ("docs: create spec", "docs/spec.md"),
        ]
    );
    assert_eq!(history[0].agent.as_deref(), Some("digest"));
    assert_eq!(history[0].commit, agent);
    assert_eq!(history[2].author, "Иван Петров");
    assert_eq!(history[2].time, seconds - 120);
    assert_eq!(history[2].agent, None);
    assert_eq!(repo.file_history("docs/sbp-spec.md", 2).unwrap().len(), 2);

    // Версия на старом коммите — по старому пути.
    assert_eq!(
        repo.read_at_commit(&first, "docs/spec.md").unwrap().as_deref(),
        Some("v1\n")
    );
    assert_eq!(repo.read_at_commit(&first, "docs/sbp-spec.md").unwrap(), None);
    assert!(repo.read_at_commit("не-хэш", "docs/spec.md").is_err());
    assert!(matches!(repo.file_history("../x", 5), Err(Error::BadPath(_))));
    assert_eq!(repo.file_history("docs/нет.md", 5).unwrap(), Vec::new());

    let dir = TempDir::new().unwrap();
    Repository::init(dir.path()).unwrap();
    assert_eq!(
        Repo::open(dir.path()).unwrap().file_history("a.md", 5).unwrap(),
        Vec::new()
    );
}

#[test]
fn commits_since_lists_changed_paths_after_mark() {
    let world = World::new();
    let repo = world.client("a");
    let mark = repo.head().unwrap().unwrap();
    edit(
        &repo,
        "tasks/TASK-0142.md",
        "assignee: ivan-petrov",
        "assignee: margarita-p",
    );
    fs::create_dir_all(repo.path().join("comments/TASK-0142")).unwrap();
    fs::write(
        repo.path()
            .join("comments/TASK-0142/20261029T101200Z-ivan-petrov.md"),
        "---\nauthor: ivan-petrov\ncreated: 2026-10-29T10:12:00Z\n---\n@margarita-p глянь\n",
    )
    .unwrap();
    repo.commit_all("task(TASK-0142): assign\n\nAgent: statuses\n", &author("ivan"))
        .unwrap();
    fs::remove_file(repo.path().join("workspace.yml")).unwrap();
    repo.commit_all("chore: remove", &author("ivan")).unwrap();

    let commits = repo.commits_since(Some(&mark), 10).unwrap();
    assert_eq!(commits.len(), 2);
    assert_eq!(commits[0].paths, vec!["workspace.yml".to_owned()]);
    assert_eq!(
        commits[1].paths,
        vec![
            "comments/TASK-0142/20261029T101200Z-ivan-petrov.md".to_owned(),
            "tasks/TASK-0142.md".to_owned()
        ]
    );
    assert_eq!(commits[1].parent.as_deref(), Some(mark.as_str()));
    assert_eq!(commits[1].agent.as_deref(), Some("statuses"));
    assert_eq!(commits[1].email, "ivan@example.com");

    // Без отметки и с неизвестной — последние коммиты; первый — без родителя.
    let all = repo.commits_since(None, 10).unwrap();
    assert_eq!(all.len(), 3);
    assert_eq!(all[2].parent, None);
    assert_eq!(all[2].paths.len(), 2);
    assert_eq!(repo.commits_since(Some("zzz"), 1).unwrap().len(), 1);
    assert_eq!(
        repo.commits_since(Some("0123456789012345678901234567890123456789"), 10)
            .unwrap()
            .len(),
        3
    );
}

#[test]
fn commit_to_branch_leaves_main_and_work_copy_alone() {
    let world = World::new();
    let repo = world.client("a");
    let main_before = repo.head().unwrap().unwrap();
    let sha = repo
        .commit_to_branch(
            "import/margarita-p/20261104-120000",
            &[
                (
                    "tasks/TASK-0200.md".into(),
                    Some("---\nid: TASK-0200\n---\n".into()),
                ),
                ("workspace.yml".into(), None),
            ],
            "tasks: import 1 from jira",
            &author("margarita"),
        )
        .unwrap();
    assert_eq!(repo.head().unwrap().unwrap(), main_before);
    assert!(!repo.path().join("tasks/TASK-0200.md").exists());
    assert!(repo.path().join("workspace.yml").exists());

    let git = Repository::open(repo.path()).unwrap();
    let commit = git.find_commit(git2::Oid::from_str(&sha).unwrap()).unwrap();
    let tree = commit.tree().unwrap();
    assert!(tree.get_path(Path::new("tasks/TASK-0200.md")).is_ok());
    assert!(tree.get_path(Path::new("tasks/TASK-0142.md")).is_ok());
    assert!(tree.get_path(Path::new("workspace.yml")).is_err());
    assert_eq!(commit.parent_id(0).unwrap().to_string(), main_before);

    assert!(matches!(
        repo.push_branch("import/margarita-p/20261104-120000", None)
            .unwrap(),
        PushOutcome::Pushed
    ));
    let origin = Repository::open_bare(&world.url).unwrap();
    assert_eq!(
        origin
            .refname_to_id("refs/heads/import/margarita-p/20261104-120000")
            .unwrap()
            .to_string(),
        sha
    );
    assert_eq!(
        origin.refname_to_id("refs/heads/main").unwrap().to_string(),
        main_before
    );
    assert!(repo.origin_url().unwrap().ends_with("origin.git"));

    // Повтор имени, main, «..» и пути вне репозитория — отказ.
    for bad in [
        "import/margarita-p/20261104-120000",
        "main",
        "a/../b",
        "bad name",
        "",
    ] {
        assert!(
            repo.commit_to_branch(bad, &[], "x", &author("m")).is_err(),
            "{bad}"
        );
    }
    assert!(matches!(
        repo.commit_to_branch("ok", &[("../x".into(), Some("x".into()))], "x", &author("m")),
        Err(Error::BadPath(_))
    ));
}

#[test]
fn outgoing_lists_paths_ahead_of_origin() {
    let world = World::new();
    let repo = world.client("a");
    assert!(repo.outgoing().unwrap().is_empty());
    edit(&repo, "tasks/TASK-0142.md", "status: todo", "status: in-progress");
    fs::write(repo.path().join("docs.md"), "x").unwrap();
    fs::remove_file(repo.path().join("workspace.yml")).unwrap();
    repo.commit_all("change", &author("a")).unwrap();
    assert_eq!(
        repo.outgoing().unwrap(),
        vec![
            "docs.md".to_owned(),
            "tasks/TASK-0142.md".to_owned(),
            "workspace.yml".to_owned()
        ]
    );
}
