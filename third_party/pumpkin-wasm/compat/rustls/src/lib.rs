//! Compat stub for `rustls`.
//!
//! A tab talks TLS through the browser, not through this crate, so only the
//! provider setup that Pumpkin calls at start-up is needed.

/// Cryptography providers.
pub mod crypto {
    /// The provider handle.
    #[derive(Debug, Clone, Copy, Default)]
    pub struct CryptoProvider;

    impl CryptoProvider {
        /// Accepts the provider. Nothing is installed, because nothing needs it.
        pub fn install_default(self) -> Result<(), Self> {
            Ok(())
        }
    }

    /// The ring provider.
    pub mod ring {
        /// Returns the provider handle.
        #[must_use]
        pub fn default_provider() -> super::CryptoProvider {
            super::CryptoProvider
        }
    }

    /// The aws-lc provider.
    pub mod aws_lc_rs {
        /// Returns the provider handle.
        #[must_use]
        pub fn default_provider() -> super::CryptoProvider {
            super::CryptoProvider
        }
    }
}
