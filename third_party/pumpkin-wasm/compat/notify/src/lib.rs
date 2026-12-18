//! Compat stub for `notify`.
//!
//! The sandbox has no filesystem events, so a watcher never starts and never
//! fires. Pumpkin treats a failed watcher as "hot reload unavailable".

use std::fmt;
use std::path::Path;

pub mod event {
    /// What changed about the data of a file.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub enum DataChange {
        Any,
        Size,
        Content,
        Other,
    }

    /// What changed about the metadata of a file.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub enum MetadataKind {
        Any,
        AccessTime,
        WriteTime,
        Permissions,
        Ownership,
        Extended,
        Other,
    }

    /// How a name changed.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub enum RenameMode {
        Any,
        To,
        From,
        Both,
        Other,
    }

    /// The modify sub-kind.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub enum ModifyKind {
        Any,
        Data(DataChange),
        Metadata(MetadataKind),
        Name(RenameMode),
        Other,
    }
}

use event::ModifyKind;

/// What kind of create event happened.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CreateKind {
    Any,
    File,
    Folder,
    Other,
}

/// What kind of remove event happened.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RemoveKind {
    Any,
    File,
    Folder,
    Other,
}

/// What kind of access event happened.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccessKind {
    Any,
    Read,
    Open,
    Close,
    Other,
}

/// The kind of a filesystem event.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EventKind {
    Any,
    Access(AccessKind),
    Create(CreateKind),
    Modify(ModifyKind),
    Remove(RemoveKind),
    Other,
}

/// A filesystem event.
#[derive(Debug, Clone)]
pub struct Event {
    pub kind: EventKind,
    pub paths: Vec<std::path::PathBuf>,
}

impl Event {
    #[must_use]
    pub fn need_rescan(&self) -> bool {
        false
    }
}

/// A watcher error.
#[derive(Debug)]
pub struct Error(String);

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Error {}

/// How deep to watch.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RecursiveMode {
    Recursive,
    NonRecursive,
}

/// The watcher operations Pumpkin uses.
pub trait Watcher {
    fn watch(&mut self, path: &Path, recursive_mode: RecursiveMode) -> Result<(), Error>;
    fn unwatch(&mut self, path: &Path) -> Result<(), Error>;
}

/// The watcher type returned by [`recommended_watcher`].
pub struct RecommendedWatcher {
    _private: [u8; 0],
}

impl Watcher for RecommendedWatcher {
    fn watch(&mut self, _path: &Path, _recursive_mode: RecursiveMode) -> Result<(), Error> {
        Err(Error("filesystem events are not available in this build".into()))
    }

    fn unwatch(&mut self, _path: &Path) -> Result<(), Error> {
        Err(Error("filesystem events are not available in this build".into()))
    }
}

/// Always fails: there is no event source in the sandbox.
pub fn recommended_watcher<F>(_handler: F) -> Result<RecommendedWatcher, Error>
where
    F: FnMut(Result<Event, Error>) + Send + 'static,
{
    Err(Error("filesystem events are not available in this build".into()))
}

/// Always fails, for callers that pick a watcher kind by name.
pub fn new_watcher<F>(_poll: std::time::Duration, _handler: F) -> Result<RecommendedWatcher, Error>
where
    F: FnMut(Result<Event, Error>) + Send + 'static,
{
    Err(Error("filesystem events are not available in this build".into()))
}
