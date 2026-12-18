//! Compat stub for `webpki-root-certs`.
//!
//! The list is empty: a browser uses its own root store, and this crate is only
//! read by the Android configuration path.

/// One trusted root certificate in DER form.
#[derive(Debug, Clone, Copy)]
pub struct Cert(pub &'static [u8]);

impl AsRef<[u8]> for Cert {
    fn as_ref(&self) -> &[u8] {
        self.0
    }
}

/// The trusted roots. Empty in this build.
pub static TLS_SERVER_ROOT_CERTS: &[Cert] = &[];
