//! Compat stub for `libloading`.
//!
//! The browser build cannot load native plugin libraries, so construction always
//! fails with the platform error. Pumpkin treats that as "no plugins loaded".

use std::ffi::OsStr;
use std::fmt;

/// Why a library could not be loaded.
#[derive(Debug)]
pub struct Error(String);

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Error {}

/// A loaded library handle. It never holds a real handle in this build.
pub struct Library {
    _private: [u8; 0],
}

impl Library {
    /// Always fails: there is no dynamic loader in the sandbox.
    ///
    /// # Safety
    ///
    /// The caller keeps the same contract as the real `libloading`.
    pub unsafe fn new<P: AsRef<OsStr>>(_path: P) -> Result<Self, Error> {
        Err(Error("native plugin libraries are not supported in this build".into()))
    }

    /// Always fails, because no library can be opened.
    ///
    /// # Safety
    ///
    /// The caller keeps the same contract as the real `libloading`.
    pub unsafe fn get<T>(&self, _symbol: &[u8]) -> Result<Symbol<'_, T>, Error> {
        Err(Error("native plugin libraries are not supported in this build".into()))
    }
}

/// A symbol from a library.
pub struct Symbol<'a, T> {
    _marker: std::marker::PhantomData<&'a T>,
}

impl<T> std::ops::Deref for Symbol<'_, T> {
    type Target = T;

    fn deref(&self) -> &T {
        unreachable!("a symbol can never be produced in this build")
    }
}
