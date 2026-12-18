//! Compat stub for `rustyline`.
//!
//! A browser tab has no terminal, so the console reader never starts. Pumpkin
//! falls back to its plain logger, which writes through the normal log sink.
//! Every type here has the same shape as the real crate, so Pumpkin's own
//! completions, highlighting and history code still compiles and runs.

use std::borrow::Cow;
use std::fmt;
use std::marker::PhantomData;

/// The crate result type.
pub type Result<T> = std::result::Result<T, Error>;

/// A line editor error.
#[derive(Debug)]
pub struct Error(String);

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Error {}

/// The readline error type.
pub mod error {
    /// What went wrong while reading a line.
    #[derive(Debug)]
    pub enum ReadlineError {
        Eof,
        Interrupted,
        WindowResized,
        Io(std::io::Error),
        Eof2,
        Other(String),
    }

    impl std::fmt::Display for ReadlineError {
        fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            write!(f, "{self:?}")
        }
    }

    impl std::error::Error for ReadlineError {}
}

pub use error::ReadlineError;

/// The editing mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EditMode {
    Emacs,
    Vi,
}

/// How completions are offered.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CompletionType {
    Circular,
    List,
}

/// What the editor sees around the cursor.
pub struct Context<'a> {
    pub history: &'a [&'a str],
}

/// The editor configuration.
#[derive(Debug, Clone, Default)]
pub struct Config;

impl Config {
    #[must_use]
    pub fn builder() -> ConfigBuilder {
        ConfigBuilder(Config)
    }
}

/// Builds a [`Config`].
pub struct ConfigBuilder(Config);

impl ConfigBuilder {
    #[must_use]
    pub fn auto_add_history(self, _value: bool) -> Self {
        self
    }

    #[must_use]
    pub fn completion_type(self, _value: CompletionType) -> Self {
        self
    }

    #[must_use]
    pub fn edit_mode(self, _value: EditMode) -> Self {
        self
    }

    #[must_use]
    pub fn max_history_size(self, _value: usize) -> Self {
        self
    }

    #[must_use]
    pub fn build(self) -> Config {
        self.0
    }
}

/// Line completion.
pub trait Completer {
    type Candidate;

    fn complete(
        &self,
        _line: &str,
        _pos: usize,
        _ctx: &Context<'_>,
    ) -> Result<(usize, Vec<Self::Candidate>)> {
        Ok((0, Vec::new()))
    }
}

/// Inline hinting.
pub trait Hinter {
    type Hint;

    fn hint(&self, _line: &str, _pos: usize, _ctx: &Context<'_>) -> Option<Self::Hint> {
        None
    }
}

/// Syntax colouring.
pub trait Highlighter {
    fn highlight<'l>(&self, line: &'l str, _pos: usize) -> Cow<'l, str> {
        Cow::Borrowed(line)
    }

    fn highlight_hint<'h>(&self, hint: &'h str) -> Cow<'h, str> {
        Cow::Borrowed(hint)
    }

    fn highlight_prompt<'b, 's: 'b, 'p: 'b>(&'s self, prompt: &'p str, _default: bool) -> Cow<'b, str> {
        Cow::Borrowed(prompt)
    }
}

/// Multi-line validation.
pub trait Validator {}

/// Everything the editor needs from Pumpkin's helper type.
pub trait Helper: Completer + Hinter + Highlighter + Validator {}

/// A printer that can write while the editor waits for input.
pub trait ExternalPrinter {
    fn print(&mut self, msg: String) -> Result<()>;
}

/// The handle the editor returns from `create_external_printer`.
pub struct ExternalPrinterHandle {
    _private: [u8; 0],
}

impl ExternalPrinter for ExternalPrinterHandle {
    fn print(&mut self, _msg: String) -> Result<()> {
        Ok(())
    }
}

/// History storage.
pub mod history {
    use super::{Error, Result};

    /// The history operations the editor needs.
    pub trait History {
        fn add(&mut self, _entry: &str) -> Result<bool> {
            Ok(true)
        }

        fn len(&self) -> usize {
            0
        }

        fn is_empty(&self) -> bool {
            true
        }
    }

    /// In-memory history.
    #[derive(Debug, Clone, Default)]
    pub struct MemHistory;

    impl History for MemHistory {}

    /// File-backed history. It stays empty in this build.
    #[derive(Debug, Clone, Default)]
    pub struct FileHistory;

    impl FileHistory {
        pub fn new() -> Result<Self> {
            Ok(Self)
        }
    }

    impl History for FileHistory {}

    /// Saves the history. It never writes a file.
    pub fn save_history<H: History, P: AsRef<std::path::Path>>(
        _history: &H,
        _path: P,
    ) -> Result<()> {
        Err(Error("no filesystem in this build".into()))
    }
}

/// Completion types, under the module path the real crate uses.
pub mod completion {
    pub use crate::Completer;
}

/// Highlighting types, under the module path the real crate uses.
pub mod highlight {
    pub use crate::Highlighter;
}

/// Hint types, under the module path the real crate uses.
pub mod hint {
    pub use crate::Hinter;
}

/// Validation types, under the module path the real crate uses.
pub mod validate {
    pub use crate::Validator;
}

/// Config types, under the module path the real crate uses.
pub mod config {
    pub use crate::{Config, ConfigBuilder};
}

/// The line editor. It refuses to start, because there is no terminal.
pub struct Editor<H: Helper, I: history::History> {
    helper: Option<H>,
    _history: PhantomData<I>,
}

impl<H: Helper, I: history::History> Editor<H, I> {
    /// Always fails: there is no terminal in the sandbox.
    pub fn with_config(_config: Config) -> Result<Self> {
        Err(Error("no terminal in this build".into()))
    }

    pub fn set_helper(&mut self, helper: Option<H>) {
        self.helper = helper;
    }

    pub fn helper_mut(&mut self) -> Option<&mut H> {
        self.helper.as_mut()
    }

    /// Always fails, for the same reason as [`Editor::with_config`].
    pub fn create_external_printer(&mut self) -> Result<ExternalPrinterHandle> {
        Err(Error("no terminal in this build".into()))
    }

    pub fn add_history_entry<S: AsRef<str> + Into<String>>(&mut self, _entry: S) -> Result<bool> {
        Ok(false)
    }

    pub fn readline(&mut self, _prompt: &str) -> std::result::Result<String, ReadlineError> {
        Err(ReadlineError::Eof)
    }

    pub fn save_history<P: AsRef<std::path::Path>>(&mut self, _path: P) -> Result<()> {
        Err(Error("no filesystem in this build".into()))
    }

    pub fn load_history<P: AsRef<std::path::Path>>(&mut self, _path: P) -> Result<()> {
        Err(Error("no filesystem in this build".into()))
    }
}
