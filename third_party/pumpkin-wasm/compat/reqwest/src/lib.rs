//! Compat stub for `reqwest`.
//!
//! The browser sandbox has no HTTP stack. Every request fails with the same
//! kind of error the real client returns when the network is down, so Pumpkin's
//! telemetry, update check, auth and skin lookups simply report "unavailable".

pub use url::Url;
use std::fmt;
use std::future::Future;
use std::pin::Pin;
use std::task::{Context, Poll};

/// A response header map. It is always empty.
#[derive(Debug, Clone, Copy, Default)]
pub struct HeaderMap;

impl HeaderMap {
    #[must_use]
    pub fn get<K: AsRef<str>>(&self, _key: K) -> Option<&HeaderValue> {
        None
    }
}

/// One response header value.
#[derive(Debug, Clone, Copy)]
pub struct HeaderValue;

impl HeaderValue {
    pub fn to_str(&self) -> Result<&str, Error> {
        Err(Error("no headers in this build".into()))
    }
}

/// Header names and values.
pub mod header {
    /// An HTTP header name.
    pub type HeaderName = String;

    /// An HTTP header value.
    pub type HeaderValue = String;

    pub const ACCEPT: &str = "accept";
    pub const CONTENT_TYPE: &str = "content-type";
    pub const USER_AGENT: &str = "user-agent";
    pub const AUTHORIZATION: &str = "authorization";
}

/// A request error.
#[derive(Debug)]
pub struct Error(String);

impl Error {
    #[must_use]
    pub fn is_timeout(&self) -> bool {
        false
    }

    #[must_use]
    pub fn is_connect(&self) -> bool {
        true
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Error {}

/// The parts of the status type Pumpkin reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StatusCode(u16);

impl std::fmt::Display for StatusCode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl StatusCode {
    pub const OK: Self = Self(200);
    pub const UNAUTHORIZED: Self = Self(401);
    pub const NOT_FOUND: Self = Self(404);
    pub const NO_CONTENT: Self = Self(204);
    pub const INTERNAL_SERVER_ERROR: Self = Self(500);
    pub const BAD_REQUEST: Self = Self(400);
    pub const FORBIDDEN: Self = Self(403);

    #[must_use]
    pub const fn as_u16(self) -> u16 {
        self.0
    }

    #[must_use]
    pub const fn is_success(self) -> bool {
        self.0 >= 200 && self.0 < 300
    }

    #[must_use]
    pub const fn is_client_error(self) -> bool {
        self.0 >= 400 && self.0 < 500
    }

    #[must_use]
    pub const fn is_server_error(self) -> bool {
        self.0 >= 500 && self.0 < 600
    }

    #[must_use]
    pub const fn is_redirection(self) -> bool {
        self.0 >= 300 && self.0 < 400
    }

    #[must_use]
    pub const fn is_informational(self) -> bool {
        self.0 >= 100 && self.0 < 200
    }
}

/// A TLS certificate. Only used by native configuration paths.
#[derive(Debug, Clone)]
pub struct Certificate;

impl Certificate {
    pub fn from_der(_bytes: &[u8]) -> Result<Self, Error> {
        Err(Error("no TLS in this build".into()))
    }
}

/// A finished response. It is never produced by the stub, only named by types.
pub struct Response {
    _private: [u8; 0],
}

impl Response {
    pub async fn json<T>(&self) -> Result<T, Error> {
        Err(Error("no network in this build".into()))
    }

    pub async fn bytes(&self) -> Result<Vec<u8>, Error> {
        Err(Error("no network in this build".into()))
    }

    #[must_use]
    pub fn headers(&self) -> HeaderMap {
        HeaderMap
    }

    pub async fn text(&self) -> Result<String, Error> {
        Err(Error("no network in this build".into()))
    }

    #[must_use]
    pub fn status(&self) -> StatusCode {
        StatusCode(0)
    }

    pub fn error_for_status(self) -> Result<Self, Error> {
        Err(Error("no network in this build".into()))
    }
}

/// A request that has not been sent.
pub struct RequestBuilder {
    _private: [u8; 0],
}

impl RequestBuilder {
    pub fn header<K, V>(self, _key: K, _value: V) -> Self {
        self
    }

    pub fn headers(self, _headers: ()) -> Self {
        self
    }

    pub fn json<T: serde::Serialize + ?Sized>(self, _body: &T) -> Self {
        self
    }

    pub fn body<T: Into<Vec<u8>>>(self, _body: T) -> Self {
        self
    }

    pub fn query<T: serde::Serialize + ?Sized>(self, _query: &T) -> Self {
        self
    }

    pub fn bearer_auth(self, _token: &str) -> Self {
        self
    }

    pub fn timeout(self, _duration: std::time::Duration) -> Self {
        self
    }

    pub fn send(self) -> SendFuture {
        SendFuture
    }
}

/// The future for a sent request.
pub struct SendFuture;

impl Future for SendFuture {
    type Output = Result<Response, Error>;

    fn poll(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Self::Output> {
        Poll::Ready(Err(Error("no network in this build".into())))
    }
}

/// The HTTP client handle.
#[derive(Clone, Debug, Default)]
pub struct Client;

impl Client {
    #[must_use]
    pub fn new() -> Self {
        Self
    }

    #[must_use]
    pub fn builder() -> ClientBuilder {
        ClientBuilder
    }

    pub fn get<U: AsRef<str>>(&self, _url: U) -> RequestBuilder {
        RequestBuilder { _private: [] }
    }

    pub fn post<U: AsRef<str>>(&self, _url: U) -> RequestBuilder {
        RequestBuilder { _private: [] }
    }

    pub fn put<U: AsRef<str>>(&self, _url: U) -> RequestBuilder {
        RequestBuilder { _private: [] }
    }
}

/// Builds a [`Client`].
#[derive(Clone, Copy, Debug, Default)]
pub struct ClientBuilder;

impl ClientBuilder {
    pub fn build(self) -> Result<Client, Error> {
        Ok(Client)
    }

    pub fn user_agent(self, _agent: &str) -> Self {
        self
    }

    pub fn timeout(self, _duration: std::time::Duration) -> Self {
        self
    }

    pub fn connect_timeout(self, _duration: std::time::Duration) -> Self {
        self
    }

    pub fn tls_certs_only<I>(self, _certs: I) -> Self {
        self
    }

    pub fn danger_accept_invalid_certs(self, _accept: bool) -> Self {
        self
    }
}

/// The blocking client surface Pumpkin's data build script uses.
pub mod blocking {
    use super::{Error, StatusCode};

    /// A blocking client. It cannot reach the network.
    #[derive(Clone, Debug, Default)]
    pub struct Client;

    impl Client {
        #[must_use]
        pub fn new() -> Self {
            Self
        }

        #[must_use]
        pub fn builder() -> ClientBuilder {
            ClientBuilder
        }

        pub fn get<U: AsRef<str>>(&self, _url: U) -> RequestBuilder {
            RequestBuilder
        }

        pub fn post<U: AsRef<str>>(&self, _url: U) -> RequestBuilder {
            RequestBuilder
        }
    }

    /// Builds a blocking client.
    #[derive(Clone, Copy, Debug, Default)]
    pub struct ClientBuilder;

    impl ClientBuilder {
        pub fn build(self) -> Result<Client, Error> {
            Ok(Client)
        }

        pub fn timeout(self, _duration: std::time::Duration) -> Self {
            self
        }

        pub fn user_agent(self, _agent: &str) -> Self {
            self
        }
    }

    /// A blocking request that has not been sent.
    pub struct RequestBuilder;

    impl RequestBuilder {
        pub fn header<K, V>(self, _key: K, _value: V) -> Self {
            self
        }

        pub fn json<T: serde::Serialize + ?Sized>(self, _body: &T) -> Self {
            self
        }

        pub fn send(self) -> Result<Response, Error> {
            Err(Error("no network in this build".into()))
        }
    }

    /// A blocking response. It is never produced.
    pub struct Response {
        _private: [u8; 0],
    }

    impl Response {
        pub fn json<T>(&self) -> Result<T, Error> {
            Err(Error("no network in this build".into()))
        }

        pub fn text(&self) -> Result<String, Error> {
            Err(Error("no network in this build".into()))
        }

        pub fn bytes(&self) -> Result<Vec<u8>, Error> {
            Err(Error("no network in this build".into()))
        }

        #[must_use]
        pub fn status(&self) -> StatusCode {
            StatusCode(0)
        }

        pub fn error_for_status(self) -> Result<Self, Error> {
            Err(Error("no network in this build".into()))
        }
    }
}
