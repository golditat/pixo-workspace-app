//! Клон не превращает LF в CRLF, даже если глобальный конфиг git просит `core.autocrlf=true`
//! (так настроен git на Windows). Отдельный файл — отдельный процесс: путь поиска конфигов глобальный.

use std::fs;

use git2::{ConfigLevel, Repository};
use pixo_workspace_lib::git::{Author, Repo};
use tempfile::TempDir;

#[test]
fn clone_keeps_lf_with_global_autocrlf() {
    let config_dir = TempDir::new().unwrap();
    fs::write(
        config_dir.path().join(".gitconfig"),
        "[core]\n\tautocrlf = true\n",
    )
    .unwrap();
    // SAFETY: тест один в процессе, другие потоки libgit2 ещё не работают.
    unsafe {
        git2::opts::set_search_path(ConfigLevel::Global, config_dir.path()).unwrap();
        git2::opts::set_search_path(ConfigLevel::System, config_dir.path()).unwrap();
        git2::opts::set_search_path(ConfigLevel::XDG, config_dir.path()).unwrap();
    }

    let dir = TempDir::new().unwrap();
    let bare = dir.path().join("origin.git");
    Repository::init_bare(&bare).unwrap();
    let seed = dir.path().join("seed");
    let repo = Repository::init(&seed).unwrap();
    repo.config().unwrap().set_bool("core.autocrlf", false).unwrap();
    repo.set_head("refs/heads/main").unwrap();
    fs::write(seed.join("task.md"), "---\nid: TASK-0001\n---\nТекст\n").unwrap();
    Repo::open(&seed)
        .unwrap()
        .commit_all(
            "init",
            &Author {
                name: "a".into(),
                email: "a@example.com".into(),
            },
        )
        .unwrap();
    repo.remote("origin", bare.to_str().unwrap())
        .unwrap()
        .push(&["refs/heads/main:refs/heads/main"], None)
        .unwrap();

    let clone = Repo::clone(bare.to_str().unwrap(), &dir.path().join("work"), None).unwrap();
    let bytes = fs::read(clone.path().join("task.md")).unwrap();
    assert!(!bytes.contains(&b'\r'), "в клоне появились CRLF");
    assert_eq!(clone.status().unwrap().changed, 0);
}
