//! Compat stub for `sysinfo`.
//!
//! The sandbox does not expose host memory, CPU or OS details, so every call
//! reports "unavailable". Pumpkin's telemetry and crash reports print zeroes.

use std::fmt;

/// A host information error.
#[derive(Debug)]
pub struct Error(String);

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Error {}

/// One CPU core.
#[derive(Debug, Clone, Default)]
pub struct Cpu {
    name: String,
    brand: String,
    vendor_id: String,
}

impl Cpu {
    #[must_use]
    pub fn brand(&self) -> &str {
        &self.brand
    }

    #[must_use]
    pub fn vendor_id(&self) -> &str {
        &self.vendor_id
    }

    #[must_use]
    pub fn name(&self) -> &str {
        &self.name
    }

    #[must_use]
    pub fn frequency(&self) -> u64 {
        0
    }

    #[must_use]
    pub fn cpu_usage(&self) -> f32 {
        0.0
    }
}

/// The host system. It holds no data in this build.
#[derive(Debug, Clone, Default)]
pub struct System {
    cpus: Vec<Cpu>,
}

/// What part of the system to refresh.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RefreshKind {
    All,
    None,
}

impl System {
    /// Always fails: the sandbox exposes no host information.
    pub fn new_all() -> Result<Self, Error> {
        Err(Error("host information is not available in this build".into()))
    }

    /// Always fails, for the same reason as [`System::new_all`].
    pub fn new() -> Self {
        Self::default()
    }

    pub fn long_os_version() -> Result<String, Error> {
        Err(Error("host information is not available in this build".into()))
    }

    pub fn name() -> Result<String, Error> {
        Err(Error("host information is not available in this build".into()))
    }

    pub fn os_version() -> Result<String, Error> {
        Err(Error("host information is not available in this build".into()))
    }

    pub fn kernel_version() -> Result<String, Error> {
        Err(Error("host information is not available in this build".into()))
    }

    #[must_use]
    pub fn total_memory(&self) -> u64 {
        0
    }

    #[must_use]
    pub fn used_memory(&self) -> u64 {
        0
    }

    #[must_use]
    pub fn available_memory(&self) -> u64 {
        0
    }

    #[must_use]
    pub fn free_memory(&self) -> u64 {
        0
    }

    #[must_use]
    pub fn total_swap(&self) -> u64 {
        0
    }

    #[must_use]
    pub fn used_swap(&self) -> u64 {
        0
    }

    #[must_use]
    pub fn free_swap(&self) -> u64 {
        0
    }

    #[must_use]
    pub fn cpus(&self) -> &[Cpu] {
        &self.cpus
    }

    #[must_use]
    pub fn physical_core_count(&self) -> Option<usize> {
        None
    }

    pub fn refresh_all(&mut self) {}

    pub fn refresh_memory(&mut self) {}

    pub fn refresh_cpu_all(&mut self) {}
}
