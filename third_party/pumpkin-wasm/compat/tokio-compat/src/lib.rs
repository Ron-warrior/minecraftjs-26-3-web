//! Compat layer for Pumpkin's `tokio` calls in the browser.
//!
//! Files that need it start with `use pumpkin_tokio_compat as tokio;` under a
//! `target_arch = "wasm32"` gate, so on a normal computer the real `tokio` crate
//! is used and nothing changes.
//!
//! Everything that works in a tab (`sync`, `time`, `task`, `io`, the macros) is
//! re-exported from the real crate. The two parts that cannot work — sockets and
//! the filesystem — get the same shapes, but they report "unsupported".

pub use tokio::io;
pub use tokio::join;
pub use tokio::pin;
pub use tokio::runtime;
pub use tokio::select;
pub use tokio::spawn;
pub use tokio::sync;
pub use tokio::time;
pub use tokio::try_join;

/// Work that may be moved off the async thread.
pub mod task {
    pub use tokio::task::JoinHandle;

    /// Runs the closure on the current thread.
    ///
    /// The real function gives that thread away to blocking work. A tab has one
    /// thread, so the closest correct behaviour is to run the work now.
    pub fn block_in_place<F, R>(f: F) -> R
    where
        F: FnOnce() -> R,
    {
        f()
    }
}

/// Sockets. None of them can open in the sandbox.
pub mod net {
    use std::io;
    use std::net::SocketAddr;

    fn unsupported() -> io::Error {
        io::Error::new(
            io::ErrorKind::Unsupported,
            "network sockets are not available in this build",
        )
    }

    /// A TCP listener that never binds.
    #[derive(Debug)]
    pub struct TcpListener {
        _private: [u8; 0],
    }

    impl TcpListener {
        pub async fn bind<T: std::fmt::Debug>(_addr: T) -> io::Result<Self> {
            Err(unsupported())
        }

        pub fn from_std(_listener: std::net::TcpListener) -> io::Result<Self> {
            Err(unsupported())
        }

        pub fn local_addr(&self) -> io::Result<SocketAddr> {
            Err(unsupported())
        }

        pub async fn accept(&self) -> io::Result<(TcpStream, SocketAddr)> {
            Err(unsupported())
        }
    }

    /// A TCP stream that never connects.
    #[derive(Debug)]
    pub struct TcpStream {
        _private: [u8; 0],
    }

    impl TcpStream {
        pub async fn connect<T: std::fmt::Debug>(_addr: T) -> io::Result<Self> {
            Err(unsupported())
        }

        pub fn from_std(_stream: std::net::TcpStream) -> io::Result<Self> {
            Err(unsupported())
        }

        pub fn peer_addr(&self) -> io::Result<SocketAddr> {
            Err(unsupported())
        }

        pub fn local_addr(&self) -> io::Result<SocketAddr> {
            Err(unsupported())
        }

        pub fn set_nodelay(&self, _nodelay: bool) -> io::Result<()> {
            Err(unsupported())
        }

        pub fn writable(&self) -> io::Result<()> {
            Err(unsupported())
        }

        pub fn readable(&self) -> io::Result<()> {
            Err(unsupported())
        }

        /// Splits the stream into a read half and a write half.
        pub fn into_split(self) -> (OwnedReadHalf, OwnedWriteHalf) {
            (OwnedReadHalf { _private: [] }, OwnedWriteHalf { _private: [] })
        }
    }

    /// The read side of a split stream. It never has data.
    #[derive(Debug)]
    pub struct OwnedReadHalf {
        _private: [u8; 0],
    }

    impl tokio::io::AsyncRead for OwnedReadHalf {
        fn poll_read(
            self: std::pin::Pin<&mut Self>,
            _cx: &mut std::task::Context<'_>,
            _buf: &mut tokio::io::ReadBuf<'_>,
        ) -> std::task::Poll<io::Result<()>> {
            std::task::Poll::Ready(Err(unsupported()))
        }
    }

    /// The write side of a split stream. It drops every byte.
    #[derive(Debug)]
    pub struct OwnedWriteHalf {
        _private: [u8; 0],
    }

    impl tokio::io::AsyncWrite for OwnedWriteHalf {
        fn poll_write(
            self: std::pin::Pin<&mut Self>,
            _cx: &mut std::task::Context<'_>,
            _buf: &[u8],
        ) -> std::task::Poll<io::Result<usize>> {
            std::task::Poll::Ready(Err(unsupported()))
        }

        fn poll_flush(
            self: std::pin::Pin<&mut Self>,
            _cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<io::Result<()>> {
            std::task::Poll::Ready(Ok(()))
        }

        fn poll_shutdown(
            self: std::pin::Pin<&mut Self>,
            _cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<io::Result<()>> {
            std::task::Poll::Ready(Ok(()))
        }
    }

    /// A UDP socket that never binds.
    #[derive(Debug)]
    pub struct UdpSocket {
        _private: [u8; 0],
    }

    impl UdpSocket {
        pub async fn bind<T: std::fmt::Debug>(_addr: T) -> io::Result<Self> {
            Err(unsupported())
        }

        pub fn from_std(_socket: std::net::UdpSocket) -> io::Result<Self> {
            Err(unsupported())
        }

        pub fn local_addr(&self) -> io::Result<SocketAddr> {
            Err(unsupported())
        }

        pub async fn recv_from(&self, _buf: &mut [u8]) -> io::Result<(usize, SocketAddr)> {
            Err(unsupported())
        }

        pub async fn send_to<A: std::fmt::Debug>(&self, _buf: &[u8], _target: A) -> io::Result<usize> {
            Err(unsupported())
        }

        pub fn set_broadcast(&self, _broadcast: bool) -> io::Result<()> {
            Err(unsupported())
        }
    }
}

/// The filesystem. Pumpkin's writes fail instead of being dropped silently.
pub mod fs {
    use std::io;
    use std::path::Path;

    fn unsupported() -> io::Error {
        io::Error::new(
            io::ErrorKind::Unsupported,
            "the filesystem is not available in this build",
        )
    }

    pub async fn read<P: AsRef<Path>>(_path: P) -> io::Result<Vec<u8>> {
        Err(unsupported())
    }

    pub async fn read_to_string<P: AsRef<Path>>(_path: P) -> io::Result<String> {
        Err(unsupported())
    }

    pub async fn write<P: AsRef<Path>, C: AsRef<[u8]>>(_path: P, _contents: C) -> io::Result<()> {
        Err(unsupported())
    }

    pub async fn create_dir<P: AsRef<Path>>(_path: P) -> io::Result<()> {
        Err(unsupported())
    }

    pub async fn create_dir_all<P: AsRef<Path>>(_path: P) -> io::Result<()> {
        Err(unsupported())
    }

    pub async fn remove_file<P: AsRef<Path>>(_path: P) -> io::Result<()> {
        Err(unsupported())
    }

    pub async fn remove_dir_all<P: AsRef<Path>>(_path: P) -> io::Result<()> {
        Err(unsupported())
    }

    pub async fn rename<P: AsRef<Path>, Q: AsRef<Path>>(_from: P, _to: Q) -> io::Result<()> {
        Err(unsupported())
    }

    pub async fn metadata<P: AsRef<Path>>(_path: P) -> io::Result<std::fs::Metadata> {
        Err(unsupported())
    }
}
